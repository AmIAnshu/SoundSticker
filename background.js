// MV3 Service Worker (background.js) for SoundSticker:
// - Registers declarativeNetRequest session rules so YouTube player/search & googlevideo fetches work with zero HTTP 403
// - Proxies YouTube search (All / Videos / Short / Shorts + Load More + Autocomplete), MyInstants search/MP3, and CSP-safe thumbnails
// - Streams full YouTube MP4 videos in 512 KB chunks with keepalive heartbeats directly into WhatsApp Web's trimmer
import {
  ANDROID_USER_AGENT,
  searchYouTube,
  continueYouTubeSearch,
  suggestYouTube,
  resolveYouTubeVideo,
  resolveYouTubeStream,
  parseYouTubeUrl,
  isAllowedVideoStreamUrl,
} from "./src/providers/youtube.js";
import { searchMyInstants, isAllowedMyInstantsAudioUrl } from "./src/providers/myinstants.js";
import { resolveInstagramStream, isAllowedInstagramMediaUrl } from "./src/providers/instagram.js";
import { DEFAULT_HELPER_URL, normalizeHelperUrl, checkHelperHealth, fetchClipFromHelper } from "./src/providers/helper.js";

const WA_URL = "https://web.whatsapp.com/";
const SETTINGS_KEY = "waas_settings_v1";
const PENDING_OPEN_KEY = "waas_pending_open_v1";
const DEFAULT_SETTINGS = {
  helperUrl: DEFAULT_HELPER_URL,
};

const MAX_VIDEO_BYTES = 80 * 1024 * 1024; // 80 MB safety cap (~20-25 min at 360p)
const MAX_THUMB_BYTES = 2 * 1024 * 1024;  // 2 MB thumbnail cap
const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB meme sound cap
const STREAM_CHUNK_BYTES = 512 * 1024;    // 512 KB chunks for smooth progress & low memory
const READ_STALL_MS = 45000;              // 45s per-chunk read timeout
const KEEPALIVE_MS = 15000;               // 15s port ping keeps MV3 SW awake on slow links

function isAuthorizedSender(sender) {
  if (!sender || sender.id !== chrome.runtime.id) return false;
  const tabUrl = sender.tab?.url || "";
  const senderUrl = sender.url || "";
  if (tabUrl.startsWith(WA_URL)) return true;
  if (senderUrl.startsWith(`chrome-extension://${chrome.runtime.id}/`)) return true;
  return false;
}

const memPendingOpen = new Set();
let rulesReadyPromise = null;

function tabsSendMessageSafe(tabId, msg) {
  return new Promise((resolve, reject) => {
    try {
      chrome.tabs.sendMessage(tabId, msg, (res) => {
        const err = chrome.runtime && chrome.runtime.lastError;
        if (err) reject(new Error(err.message || "Tab message failed"));
        else resolve(res);
      });
    } catch (e) {
      reject(e);
    }
  });
}

async function addPendingOpen(tabId) {
  memPendingOpen.add(tabId);
  if (chrome.storage?.session) {
    try {
      const { [PENDING_OPEN_KEY]: ids = [] } = await chrome.storage.session.get({ [PENDING_OPEN_KEY]: [] });
      if (!ids.includes(tabId)) {
        await chrome.storage.session.set({ [PENDING_OPEN_KEY]: ids.concat(tabId).slice(-20) });
      }
    } catch { /* ignore */ }
  }
}

async function consumePendingOpen(tabId) {
  let found = memPendingOpen.delete(tabId);
  if (chrome.storage?.session) {
    try {
      const { [PENDING_OPEN_KEY]: ids = [] } = await chrome.storage.session.get({ [PENDING_OPEN_KEY]: [] });
      if (ids.includes(tabId)) {
        found = true;
        await chrome.storage.session.set({ [PENDING_OPEN_KEY]: ids.filter((id) => id !== tabId) });
      }
    } catch { /* ignore */ }
  }
  return found;
}

async function logToStorage(level, event, data) {
  try {
    const entry = { ts: new Date().toISOString(), level, event, run: null, session: "background", data };
    const { log = [] } = await chrome.storage.local.get({ log: [] });
    log.push(entry);
    await chrome.storage.local.set({ log: log.slice(-5000) });
  } catch { /* ignore quota errors */ }
}

function bytesToBase64(bytes) {
  const CHUNK = 0x4000; // 16 KB — safe argument count across all JS engines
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

// Configure DNR session rules so Chrome/Brave/Edge/Opera strips chrome-extension:// Origin and sets Android UA
// ONLY on our extension's YouTube player/search/googlevideo fetches (never affecting user YouTube tabs).
async function ensureHeaderRules() {
  if (rulesReadyPromise) return rulesReadyPromise;
  rulesReadyPromise = (async () => {
    if (!chrome.declarativeNetRequest?.updateSessionRules) return;
    const coreRules = [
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
        id: 104,
        priority: 1,
        action: {
          type: "modifyHeaders",
          requestHeaders: [
            { header: "origin", operation: "set", value: "https://www.instagram.com" },
            { header: "referer", operation: "set", value: "https://www.instagram.com/" },
            { header: "sec-fetch-dest", operation: "set", value: "empty" },
            { header: "sec-fetch-mode", operation: "set", value: "cors" },
            { header: "sec-fetch-site", operation: "set", value: "same-origin" },
          ],
        },
        condition: {
          urlFilter: "||instagram.com/api/*__waas=1",
          resourceTypes: ["xmlhttprequest", "other"],
        },
      },
    ];
    const videoRule = {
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
    };
    try {
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [101, 102, 103, 104],
        addRules: [...coreRules, videoRule],
      });
    } catch (e) {
      // Fallback: if excludedInitiatorDomains isn't supported on an older browser, still register core rules
      try {
        await chrome.declarativeNetRequest.updateSessionRules({
          removeRuleIds: [101, 102, 103, 104],
          addRules: coreRules,
        });
      } catch (e2) {
        rulesReadyPromise = null;
        await logToStorage("error", "bg:dnr-error", { error: String(e2?.message || e?.message || e) });
      }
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
  const next = { helperUrl: current.helperUrl };
  if (patch && typeof patch === "object" && Object.prototype.hasOwnProperty.call(patch, "helperUrl")) {
    next.helperUrl = normalizeHelperUrl(patch.helperUrl);
  }
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

async function togglePanelIn(tabId) {
  try {
    await tabsSendMessageSafe(tabId, { waas: "togglePanel" });
  } catch (e) {
    const msg = String(e?.message || e);
    await logToStorage("warn", "bg:toggle-panel-err", { error: msg });
    // Only reload if the tab genuinely has no content script injected yet (e.g. tab opened before install)
    if (/receiving end does not exist|could not establish connection/i.test(msg)) {
      await addPendingOpen(tabId);
      await chrome.tabs.reload(tabId);
    }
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
    await addPendingOpen(created.id);
  } catch (e) {
    await logToStorage("error", "bg:action-error", { error: String(e?.stack || e) });
  }
});

function isAllowedThumbUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === "https:" &&
      !parsed.username &&
      !parsed.password &&
      /(^|\.)(ytimg\.com|ggpht\.com|googleusercontent\.com|youtube\.com)$/i.test(parsed.hostname)
    );
  } catch {
    return false;
  }
}

async function fetchThumbAsDataUrl(rawUrl) {
  const url = String(rawUrl || "").startsWith("//") ? "https:" + rawUrl : String(rawUrl || "");
  if (!isAllowedThumbUrl(url)) {
    throw new Error("Unsupported thumbnail host");
  }
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 10000);
  try {
    const res = await fetch(url, { credentials: "omit", signal: ac.signal });
    if (!res.ok) throw new Error(`Thumbnail HTTP ${res.status}`);
    if (res.url && !isAllowedThumbUrl(res.url)) {
      throw new Error("Blocked thumbnail redirect to untrusted host");
    }
    const mime = (res.headers.get("content-type") || "image/jpeg").split(";")[0].trim().toLowerCase();
    if (!mime.startsWith("image/") || mime.includes("svg")) {
      throw new Error("Unsupported thumbnail media type");
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > MAX_THUMB_BYTES) {
      throw new Error("Thumbnail exceeds 2 MB limit");
    }
    return `data:${mime};base64,${bytesToBase64(bytes)}`;
  } finally {
    clearTimeout(timer);
  }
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

function readWithTimeout(reader, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Video download stalled — please try again.")), ms);
    reader.read().then(
      (res) => { clearTimeout(t); resolve(res); },
      (err) => { clearTimeout(t); reject(err); }
    );
  });
}

async function streamYouTubeToPort(port, msg, signal) {
  const post = (obj) => {
    try { port.postMessage(obj); } catch { /* port closed */ }
  };

  // Keep MV3 service worker alive during slow downloads
  const keepalive = setInterval(() => post({ type: "ping" }), KEEPALIVE_MS);

  try {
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
        `This video is too large (${Math.round(streamInfo.contentLength / 1e6)} MB, max ${Math.round(MAX_VIDEO_BYTES / 1e6)} MB). Try a shorter video or use the optional local yt-dlp helper.`
      );
    }

    if (!isAllowedVideoStreamUrl(streamInfo.url)) {
      throw new Error("Blocked untrusted video stream host");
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
    if (res.url && !isAllowedVideoStreamUrl(res.url)) {
      await res.body?.cancel?.().catch(() => {});
      throw new Error("Blocked video redirect to untrusted host");
    }
    if (!res.body) {
      throw new Error("Browser returned an empty download stream");
    }

    const headerLen = Number(res.headers.get("content-length") || 0);
    const total = headerLen || streamInfo.contentLength || 0;
    if (total > MAX_VIDEO_BYTES) {
      await res.body.cancel().catch(() => {});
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
        const { done, value } = await readWithTimeout(reader, READ_STALL_MS);
        if (done) break;
        loaded += value.byteLength;
        if (loaded > MAX_VIDEO_BYTES) {
          await reader.cancel().catch(() => {});
          throw new Error(`Video exceeded ${Math.round(MAX_VIDEO_BYTES / 1e6)} MB limit. Try a shorter video.`);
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
  } finally {
    clearInterval(keepalive);
  }
}

async function streamInstagramToPort(port, msg, signal) {
  const post = (obj) => {
    try { port.postMessage(obj); } catch { /* port closed */ }
  };
  const keepalive = setInterval(() => post({ type: "ping" }), KEEPALIVE_MS);

  try {
    if (!msg.url) throw new Error("Missing Instagram Reel URL");
    await ensureHeaderRules();
    post({ type: "status", message: "Fetching Instagram Reel…" });

    const streamInfo = await resolveInstagramStream(msg.url);
    if (!isAllowedInstagramMediaUrl(streamInfo.url)) {
      throw new Error("Blocked untrusted Instagram media host");
    }

    const title = streamInfo.title || `Instagram Reel (${streamInfo.shortcode})`;
    const filename = sanitizeFilename(title, `ig-${streamInfo.shortcode}`, ".mp4");
    post({ type: "status", message: `Downloading “${title}”…`, title, total: streamInfo.contentLength || 0 });

    const res = await fetch(streamInfo.url, { method: "GET", credentials: "omit", signal });
    if (!res.ok) throw new Error(`Instagram video download failed (HTTP ${res.status})`);
    if (res.url && !isAllowedInstagramMediaUrl(res.url)) {
      await res.body?.cancel?.().catch(() => {});
      throw new Error("Blocked Instagram video redirect to untrusted host");
    }
    if (!res.body) throw new Error("Browser returned an empty Instagram video stream");

    const total = Number(res.headers.get("content-length") || 0);
    if (total > MAX_VIDEO_BYTES) {
      await res.body.cancel().catch(() => {});
      throw new Error("Instagram video exceeds 80 MB limit.");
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
      post({ type: "chunk", base64: bytesToBase64(joined), loaded, total, title });
    };

    try {
      while (true) {
        if (signal.aborted) {
          await reader.cancel().catch(() => {});
          throw new DOMException("Cancelled", "AbortError");
        }
        const { done, value } = await readWithTimeout(reader, READ_STALL_MS);
        if (done) break;
        loaded += value.byteLength;
        if (loaded > MAX_VIDEO_BYTES) {
          await reader.cancel().catch(() => {});
          throw new Error("Instagram video exceeded 80 MB limit.");
        }
        pending.push(value);
        pendingLen += value.byteLength;
        if (pendingLen >= STREAM_CHUNK_BYTES) flush();
      }
      flush();
    } finally {
      try { reader.releaseLock(); } catch { /* ignore */ }
    }

    post({ type: "done", mimeType: "video/mp4", filename, title, durationSec: null, startSec: 0, total: loaded });
  } finally {
    clearInterval(keepalive);
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "waas-stream") return;
  if (!isAuthorizedSender(port.sender)) {
    try { port.disconnect(); } catch { /* ignore */ }
    return;
  }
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
    if (msg.action === "downloadYouTube" || msg.action === "downloadInstagram") {
      if (ac) ac.abort();
      ac = new AbortController();
      const runner = msg.action === "downloadInstagram"
        ? streamInstagramToPort(port, msg, ac.signal)
        : streamYouTubeToPort(port, msg, ac.signal);
      runner.catch((err) => {
        const isAbort = err && err.name === "AbortError";
        if (!isAbort) {
          logToStorage("error", "bg:stream-error", { action: msg.action, error: String(err?.message || err) });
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
      if (sender.tab && (await consumePendingOpen(sender.tab.id))) {
        tabsSendMessageSafe(sender.tab.id, { waas: "togglePanel" }).catch(() => {});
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
        const ac = new AbortController();
        const t = setTimeout(() => ac.abort(), 15000);
        try {
          const res = await fetch(msg.url, { credentials: "omit", signal: ac.signal });
          if (!res.ok) throw new Error(`Failed to download sound (HTTP ${res.status})`);
          if (res.url && !isAllowedMyInstantsAudioUrl(res.url)) {
            throw new Error("Blocked audio redirect to untrusted host");
          }
          const contentLen = Number(res.headers.get("content-length") || 0);
          if (contentLen > MAX_AUDIO_BYTES) throw new Error("Audio exceeds 10 MB safety limit");
          const bytes = new Uint8Array(await res.arrayBuffer());
          if (bytes.byteLength > MAX_AUDIO_BYTES) throw new Error("Audio exceeds 10 MB safety limit");
          const mimeType = (res.headers.get("content-type") || "audio/mpeg").split(";")[0];
          const filename = sanitizeFilename(msg.title, "meme-sound", ".mp3");
          return { ok: true, base64: bytesToBase64(bytes), mimeType, filename };
        } finally {
          clearTimeout(t);
        }
      }
      throw new Error(`Unsupported media provider: ${msg.provider}`);
    }

    default:
      return { ok: false, error: `Unknown command: ${String(msg.waas)}` };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object" || !msg.waas) return;
  if (!isAuthorizedSender(sender)) {
    sendResponse({ ok: false, error: "Unauthorized sender" });
    return false;
  }
  handleRequest(msg, sender)
    .then((res) => sendResponse(res))
    .catch((err) => {
      logToStorage("error", "bg:rpc-error", { cmd: msg.waas, error: String(err?.message || err) });
      sendResponse({ ok: false, error: String(err?.message || err) });
    });
  return true;
});
