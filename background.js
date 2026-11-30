// MV3 Service Worker (background.js):
// - Registers declarativeNetRequest session rules so YouTube player & googlevideo fetches work with zero HTTP 403
// - Proxies YouTube search (HTML + Innertube fallback), MyInstants search/MP3, and CSP-safe thumbnails
// - Streams full YouTube MP4 videos in 512 KB chunks directly into WhatsApp Web's trimmer (no tab redirect!)
import {
  ANDROID_USER_AGENT,
  searchYouTube,
  continueYouTubeSearch,
  suggestYouTube,
  resolveYouTubeVideo,
  resolveYouTubeStream,
  parseYouTubeUrl,
} from "./src/providers/youtube.js";
import { searchMyInstants, isAllowedMyInstantsAudioUrl } from "./src/providers/myinstants.js";
import { DEFAULT_HELPER_URL, checkHelperHealth, fetchClipFromHelper } from "./src/providers/helper.js";

const WA_URL = "https://web.whatsapp.com/";
const SETTINGS_KEY = "waas_settings_v1";
const DEFAULT_SETTINGS = {
  helperUrl: DEFAULT_HELPER_URL,
};

const MAX_VIDEO_BYTES = 80 * 1024 * 1024; // 80 MB safety cap (~20-25 min at 360p)
const STREAM_CHUNK_BYTES = 512 * 1024;    // 512 KB chunks for smooth progress & low memory

const pendingOpen = new Set();
let rulesReadyPromise = null;

async function logToStorage(level, event, data) {
  const entry = { ts: new Date().toISOString(), level, event, run: null, session: "background", data };
  const { log = [] } = await chrome.storage.local.get({ log: [] });
  log.push(entry);
  await chrome.storage.local.set({ log: log.slice(-5000) });
}

function bytesToBase64(bytes) {
  const CHUNK = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

function sanitizeFilename(title, fallback = "youtube-video", ext = ".mp4") {
  const clean = String(title || "")
    .replace(/[^a-z0-9 _-]+/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  return (clean || fallback) + ext;
}

// Configure DNR session rules so Chrome/Brave strips chrome-extension:// Origin and uses Android UA
// ONLY on our extension's YouTube player/search/googlevideo fetches (never touching user YouTube tabs).
async function ensureHeaderRules() {
  if (rulesReadyPromise) return rulesReadyPromise;
  rulesReadyPromise = (async () => {
    if (!chrome.declarativeNetRequest?.updateSessionRules) return;
    const ruleIds = [101, 102, 103];
    const rules = [
      {
        id: 101,
        priority: 1,
        action: {
          type: "modifyHeaders",
          requestHeaders: [
            { header: "origin", operation: "remove" },
            { header: "referer", operation: "remove" },
            { header: "user-agent", operation: "set", value: ANDROID_USER_AGENT },
          ],
        },
        condition: {
          urlFilter: "||youtube.com/youtubei/v1/player?*__waas=1",
          resourceTypes: ["xmlhttprequest", "other"],
        },
      },
      {
        id: 102,
        priority: 1,
        action: {
          type: "modifyHeaders",
          requestHeaders: [
            { header: "origin", operation: "remove" },
            { header: "referer", operation: "remove" },
          ],
        },
        condition: {
          urlFilter: "||youtube.com/youtubei/v1/search?*__waas=1",
          resourceTypes: ["xmlhttprequest", "other"],
        },
      },
      {
        id: 103,
        priority: 1,
        action: {
          type: "modifyHeaders",
          requestHeaders: [
            { header: "origin", operation: "remove" },
            { header: "referer", operation: "remove" },
            { header: "user-agent", operation: "set", value: ANDROID_USER_AGENT },
          ],
        },
        condition: {
          urlFilter: "||googlevideo.com/videoplayback",
          excludedInitiatorDomains: [
            "youtube.com",
            "www.youtube.com",
            "m.youtube.com",
            "music.youtube.com",
            "youtube-nocookie.com",
            "youtu.be",
          ],
          resourceTypes: ["xmlhttprequest", "other"],
        },
      },
    ];
    try {
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: ruleIds,
        addRules: rules,
      });
    } catch (e) {
      rulesReadyPromise = null;
      await logToStorage("error", "bg:dnr-error", { error: String(e?.message || e) });
    }
  })();
  return rulesReadyPromise;
}

chrome.runtime.onInstalled.addListener(() => { rulesReadyPromise = null; ensureHeaderRules(); });
chrome.runtime.onStartup.addListener(() => { rulesReadyPromise = null; ensureHeaderRules(); });
ensureHeaderRules();

async function getSettings() {
  const res = await chrome.storage.local.get({ [SETTINGS_KEY]: DEFAULT_SETTINGS });
  return { ...DEFAULT_SETTINGS, ...(res[SETTINGS_KEY] || {}) };
}

async function saveSettings(patch) {
  const current = await getSettings();
  const next = { ...current, ...(patch || {}) };
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

async function togglePanelIn(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { waas: "togglePanel" });
  } catch (e) {
    await logToStorage("warn", "bg:tab-missing-scripts", { error: String(e?.message || e) });
    await chrome.tabs.reload(tabId);
    pendingOpen.add(tabId);
  }
}

chrome.action.onClicked.addListener(async (tab) => {
  try {
    if (tab && tab.url && tab.url.startsWith(WA_URL)) return await togglePanelIn(tab.id);
    const [waTab] = await chrome.tabs.query({ url: WA_URL + "*" });
    if (waTab) {
      await chrome.tabs.update(waTab.id, { active: true });
      await chrome.windows.update(waTab.windowId, { focused: true });
      return await togglePanelIn(waTab.id);
    }
    const created = await chrome.tabs.create({ url: WA_URL });
    pendingOpen.add(created.id);
  } catch (e) {
    await logToStorage("error", "bg:action-error", { error: String(e?.stack || e) });
  }
});

async function fetchThumbAsDataUrl(url) {
  const parsed = new URL(url);
  if (!/(^|\.)(ytimg\.com|ggpht\.com|youtube\.com)$/i.test(parsed.hostname)) {
    throw new Error("Unsupported thumbnail host");
  }
  const res = await fetch(url, { credentials: "omit" });
  if (!res.ok) throw new Error(`Thumbnail HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const mime = (res.headers.get("content-type") || "image/jpeg").split(";")[0];
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

// ============================================================ Chunked Streaming Port for YouTube Video Downloads
function concatBuffers(list, totalLen) {
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const part of list) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

async function streamYouTubeToPort(port, msg, signal) {
  const post = (obj) => {
    try { port.postMessage(obj); } catch { /* port closed */ }
  };

  let videoId = msg.videoId;
  let startSec = msg.startSec || 0;
  if (!videoId && msg.url) {
    const parsed = parseYouTubeUrl(msg.url);
    if (!parsed) throw new Error("Not a valid YouTube link");
    videoId = parsed.videoId;
    startSec = parsed.startSec || 0;
  }
  if (!videoId) throw new Error("Missing YouTube video ID");

  await ensureHeaderRules();
  post({ type: "status", message: "Fetching video stream info…" });

  let streamInfo = null;
  let directError = null;
  try {
    streamInfo = await resolveYouTubeStream(videoId);
  } catch (e) {
    directError = e;
  }

  // Optional fallback to local yt-dlp helper if direct stream failed AND helper is running
  if (!streamInfo) {
    const settings = await getSettings();
    const helperUrl = msg.helperUrl || settings.helperUrl;
    const health = await checkHelperHealth(helperUrl);
    if (health.ok && health.ytdlp) {
      post({ type: "status", message: "Direct stream unavailable — downloading via local yt-dlp helper…" });
      const clip = await fetchClipFromHelper(helperUrl, {
        url: `https://www.youtube.com/watch?v=${videoId}`,
        start: msg.start,
        end: msg.end,
      });
      const total = clip.bytes.byteLength;
      for (let off = 0; off < total; off += STREAM_CHUNK_BYTES) {
        if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
        const slice = clip.bytes.subarray(off, Math.min(total, off + STREAM_CHUNK_BYTES));
        post({
          type: "chunk",
          base64: bytesToBase64(slice),
          loaded: Math.min(total, off + slice.byteLength),
          total,
          title: msg.title || clip.filename,
        });
      }
      post({
        type: "done",
        mimeType: clip.mimeType || "video/mp4",
        filename: clip.filename || sanitizeFilename(msg.title, `yt-${videoId}`),
        title: msg.title || clip.filename,
        startSec,
        total,
      });
      return;
    }
    throw directError || new Error("Could not load video stream from YouTube");
  }

  const title = streamInfo.title || msg.title || `YouTube (${videoId})`;
  const filename = sanitizeFilename(title, `yt-${videoId}`, ".mp4");
  const mimeType = streamInfo.mimeType || "video/mp4";

  if (streamInfo.contentLength && streamInfo.contentLength > MAX_VIDEO_BYTES) {
    throw new Error(
      `This video is too large (${Math.round(streamInfo.contentLength / 1e6)} MB, max ${Math.round(MAX_VIDEO_BYTES / 1e6)} MB). Try a shorter video or use the optional local yt-dlp helper to download a range.`
    );
  }

  post({ type: "status", message: `Downloading “${title}”…`, title, total: streamInfo.contentLength || 0 });

  const res = await fetch(streamInfo.url, {
    method: "GET",
    credentials: "omit",
    signal,
  });

  if (!res.ok) {
    throw new Error(`Video download failed (HTTP ${res.status})`);
  }

  const headerLen = Number(res.headers.get("content-length") || 0);
  const total = headerLen || streamInfo.contentLength || 0;
  if (total > MAX_VIDEO_BYTES) {
    await res.body?.cancel().catch(() => {});
    throw new Error(
      `This video is too large (${Math.round(total / 1e6)} MB, max ${Math.round(MAX_VIDEO_BYTES / 1e6)} MB). Try a shorter video.`
    );
  }

  const reader = res.body.getReader();
  let loaded = 0;
  let pending = [];
  let pendingLen = 0;

  const flush = () => {
    if (!pendingLen) return;
    const joined = pending.length === 1 ? pending[0] : concatBuffers(pending, pendingLen);
    pending = [];
    pendingLen = 0;
    post({
      type: "chunk",
      base64: bytesToBase64(joined),
      loaded,
      total,
      title,
    });
  };

  try {
    while (true) {
      if (signal.aborted) {
        await reader.cancel().catch(() => {});
        throw new DOMException("Cancelled", "AbortError");
      }
      const { done, value } = await reader.read();
      if (done) break;
      loaded += value.byteLength;
      if (loaded > MAX_VIDEO_BYTES) {
        await reader.cancel().catch(() => {});
        throw new Error(`Video exceeded ${Math.round(MAX_VIDEO_BYTES / 1e6)} MB limit. Try a shorter meme video.`);
      }
      pending.push(value);
      pendingLen += value.byteLength;
      if (pendingLen >= STREAM_CHUNK_BYTES) flush();
    }
    flush();
  } finally {
    try { reader.releaseLock(); } catch { /* ignore */ }
  }

  post({
    type: "done",
    mimeType,
    filename,
    title,
    durationSec: streamInfo.durationSec,
    startSec,
    total: loaded,
  });
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "waas-stream") return;
  let ac = null;

  port.onDisconnect.addListener(() => {
    if (ac) ac.abort();
  });

  port.onMessage.addListener((msg) => {
    if (!msg || typeof msg !== "object") return;
    if (msg.action === "cancel") {
      if (ac) ac.abort();
      return;
    }
    if (msg.action === "downloadYouTube") {
      if (ac) ac.abort();
      ac = new AbortController();
      streamYouTubeToPort(port, msg, ac.signal).catch((err) => {
        const isAbort = err && err.name === "AbortError";
        if (!isAbort) {
          logToStorage("error", "bg:stream-error", { videoId: msg.videoId, error: String(err?.message || err) });
        }
        try {
          port.postMessage({
            type: "error",
            cancelled: isAbort,
            error: isAbort ? "Download cancelled" : String(err?.message || err),
          });
        } catch { /* port closed */ }
      });
    }
  });
});

// ============================================================ Standard RPC Messages
async function handleRequest(msg, sender) {
  switch (msg.waas) {
    case "openLog":
      chrome.runtime.openOptionsPage();
      return { ok: true };

    case "pageReady":
      if (sender.tab && pendingOpen.has(sender.tab.id)) {
        pendingOpen.delete(sender.tab.id);
        chrome.tabs.sendMessage(sender.tab.id, { waas: "togglePanel" }).catch(() => {});
      }
      return { ok: true };

    case "getSettings":
      return { ok: true, settings: await getSettings() };

    case "saveSettings":
      return { ok: true, settings: await saveSettings(msg.settings) };

    case "helperHealth": {
      const settings = await getSettings();
      const health = await checkHelperHealth(msg.helperUrl || settings.helperUrl);
      return { ok: true, health };
    }

    case "search": {
      if (msg.provider === "youtube") {
        await ensureHeaderRules();
        const result = await searchYouTube(msg.query, { filter: msg.filter || "all" });
        return {
          ok: true,
          items: result.items,
          continuationToken: result.continuationToken,
          filter: result.filter,
        };
      }
      if (msg.provider === "myinstants") {
        const items = await searchMyInstants(msg.query, { limit: msg.limit || 24 });
        return { ok: true, items, continuationToken: null };
      }
      throw new Error(`Unknown search provider: ${msg.provider}`);
    }

    case "loadMore": {
      await ensureHeaderRules();
      const result = await continueYouTubeSearch(msg.continuationToken, { filter: msg.filter || "all" });
      return {
        ok: true,
        items: result.items,
        continuationToken: result.continuationToken,
      };
    }

    case "suggest": {
      const suggestions = await suggestYouTube(msg.query, { limit: msg.limit || 7 });
      return { ok: true, suggestions };
    }

    case "resolveYouTubeUrl": {
      const item = await resolveYouTubeVideo(msg.url);
      return { ok: true, item };
    }

    case "fetchThumb": {
      const dataUrl = await fetchThumbAsDataUrl(msg.url);
      return { ok: true, dataUrl };
    }

    case "fetchMedia": {
      if (msg.provider === "myinstants") {
        if (!isAllowedMyInstantsAudioUrl(msg.url)) {
          throw new Error("Blocked audio URL: not a valid MyInstants sound URL");
        }
        const res = await fetch(msg.url, { credentials: "omit" });
        if (!res.ok) throw new Error(`Failed to download sound (HTTP ${res.status})`);
        const bytes = new Uint8Array(await res.arrayBuffer());
        const mimeType = (res.headers.get("content-type") || "audio/mpeg").split(";")[0];
        const filename = sanitizeFilename(msg.title, "meme-sound", ".mp3");
        return { ok: true, base64: bytesToBase64(bytes), mimeType, filename };
      }
      throw new Error(`Unsupported media provider: ${msg.provider}`);
    }

    default:
      return null;
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object" || !msg.waas) return;
  handleRequest(msg, sender)
    .then((res) => { if (res !== null) sendResponse(res); })
    .catch((err) => {
      logToStorage("error", "bg:rpc-error", { cmd: msg.waas, error: String(err?.message || err) });
      sendResponse({ ok: false, error: String(err?.message || err) });
    });
  return true;
});
