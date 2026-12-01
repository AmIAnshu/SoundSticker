// Pure YouTube URL parser, real YouTube search engine (filters + continuation Load More + autocomplete),
// and direct MP4 stream resolver. Runs in MV3 Service Worker (background.js) and Node.js unit tests.

export const ANDROID_USER_AGENT = "com.google.android.youtube/20.10.38 (Linux; U; Android 15) gzip";

const WEB_CLIENT = {
  clientName: "WEB",
  clientVersion: "2.20250101.00.00",
  hl: "en",
  gl: "US",
};

// Real YouTube search filter protobuf params (`params` in youtubei/v1/search, `sp` in HTML /results)
export const SEARCH_FILTERS = {
  videos: { apiParam: "EgIQAQ==", htmlSp: "EgIQAQ%253D%253D" }, // Type: Video
  short: { apiParam: "EgQQARgB", htmlSp: "EgQQARgB" },          // Type: Video + Under 4 minutes
  all: { apiParam: null, htmlSp: null },                        // Videos + Shorts blended
  shorts: { apiParam: null, htmlSp: null },                     // Shorts shelf & #shorts
};

const YT_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtu.be",
]);

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const GOOGLEVIDEO_HOST_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.googlevideo\.com$/;

/**
 * Strictly validate a direct YouTube media stream URL against SSRF (must be https://*.googlevideo.com).
 */
export function isAllowedVideoStreamUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string" || rawUrl.length > 4096) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== "443") return false;
    return GOOGLEVIDEO_HOST_RE.test(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

async function fetchWithTimeout(fetchImpl, url, opts = {}, timeoutMs = 15000) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...opts, signal: ac.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Parse a YouTube timestamp query param like "45", "1m20s", "1h2m3s" into seconds.
 */
export function parseTimeParam(raw) {
  if (raw == null || raw === "") return 0;
  const s = String(raw).trim().toLowerCase();
  if (/^\d+(\.\d+)?$/.test(s)) return Math.max(0, Math.floor(Number(s)));
  const match = s.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
  if (!match) return 0;
  const h = Number(match[1] || 0);
  const m = Number(match[2] || 0);
  const sec = Number(match[3] || 0);
  return h * 3600 + m * 60 + sec;
}

/**
 * Parse a YouTube URL (watch, shorts, embed, live, youtu.be).
 * Returns { videoId, startSec, canonicalUrl } or null if input is not a YouTube URL.
 */
export function parseYouTubeUrl(input) {
  if (!input || typeof input !== "string" || input.length > 2048) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate) && /^(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(candidate)) {
    candidate = "https://" + candidate;
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!YT_HOSTS.has(host)) return null;

  let videoId = null;
  const pathParts = parsed.pathname.split("/").filter(Boolean);

  if (host === "youtu.be" || host === "www.youtu.be") {
    videoId = pathParts[0] || null;
  } else if (pathParts[0] === "watch") {
    videoId = parsed.searchParams.get("v");
  } else if (["shorts", "embed", "live", "v"].includes(pathParts[0])) {
    videoId = pathParts[1] || null;
  }

  if (!videoId || !VIDEO_ID_RE.test(videoId)) return null;

  const startSec = parseTimeParam(parsed.searchParams.get("t") || parsed.searchParams.get("start"));
  return {
    videoId,
    startSec,
    canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
  };
}

/**
 * Convert a YouTube duration text like "0:14" or "1:02:30" into seconds.
 */
export function parseDurationText(text) {
  if (!text || typeof text !== "string") return null;
  const parts = text.trim().split(":").map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function readText(obj) {
  if (!obj) return "";
  if (typeof obj === "string") return obj;
  if (typeof obj.simpleText === "string") return obj.simpleText;
  if (typeof obj.content === "string") return obj.content;
  if (Array.isArray(obj.runs)) return obj.runs.map((r) => r.text || "").join("");
  return "";
}

/**
 * Extract `var ytInitialData = {...};` from YouTube HTML using balanced-brace scanning.
 */
export function extractYtInitialData(html) {
  if (!html || typeof html !== "string") return null;
  const markers = ["var ytInitialData = ", 'window["ytInitialData"] = ', "ytInitialData = "];
  let startIdx = -1;
  for (const marker of markers) {
    const pos = html.indexOf(marker);
    if (pos !== -1) {
      startIdx = html.indexOf("{", pos + marker.length);
      if (startIdx !== -1) break;
    }
  }
  if (startIdx === -1) return null;

  let depth = 0;
  let inStr = false;
  let escaped = false;
  for (let i = startIdx; i < html.length; i++) {
    const ch = html[i];
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(startIdx, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/**
 * Parse YouTube search JSON (either HTML ytInitialData or youtubei/v1/search response)
 * into separate `videos`, `shorts`, and pagination `continuationToken`.
 */
export function parseYouTubeSearchPage(json) {
  const videos = [];
  const shorts = [];
  const seen = new Set();
  let continuationToken = null;

  function walk(node, depth = 0) {
    if (!node || typeof node !== "object" || depth > 40) return;

    if (node.videoRenderer && typeof node.videoRenderer === "object") {
      const vr = node.videoRenderer;
      const durationText = readText(vr.lengthText);
      if (vr.videoId && VIDEO_ID_RE.test(vr.videoId) && durationText && !seen.has(vr.videoId)) {
        seen.add(vr.videoId);
        const thumbs = vr.thumbnail?.thumbnails || [];
        const bestThumb = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${vr.videoId}/mqdefault.jpg`;
        videos.push({
          provider: "youtube",
          videoId: vr.videoId,
          title: readText(vr.title) || "Untitled video",
          channel: readText(vr.ownerText) || readText(vr.longBylineText) || "",
          durationText,
          durationSec: parseDurationText(durationText),
          viewsText: readText(vr.shortViewCountText) || readText(vr.viewCountText) || "",
          publishedText: readText(vr.publishedTimeText) || "",
          thumbnail: bestThumb.startsWith("//") ? "https:" + bestThumb : bestThumb,
          url: `https://www.youtube.com/watch?v=${vr.videoId}`,
          isShort: false,
        });
      }
      return;
    }

    if (node.shortsLockupViewModel && typeof node.shortsLockupViewModel === "object") {
      const sl = node.shortsLockupViewModel;
      const videoId =
        sl.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId ||
        (typeof sl.entityId === "string" ? sl.entityId.replace(/^shorts-shelf-item-/, "") : null);
      if (videoId && VIDEO_ID_RE.test(videoId) && !seen.has(videoId)) {
        seen.add(videoId);
        const title =
          readText(sl.overlayMetadata?.primaryText) ||
          String(sl.accessibilityText || "").split(",")[0].trim() ||
          "YouTube Short";
        const viewsText = readText(sl.overlayMetadata?.secondaryText) || "";
        const thumbs = sl.thumbnail?.sources || sl.onTap?.innertubeCommand?.reelWatchEndpoint?.thumbnail?.thumbnails || [];
        const bestThumb = thumbs[0]?.url || `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
        shorts.push({
          provider: "youtube",
          videoId,
          title,
          channel: "YouTube Shorts",
          durationText: "Short",
          durationSec: null,
          viewsText,
          publishedText: "",
          thumbnail: bestThumb.startsWith("//") ? "https:" + bestThumb : bestThumb,
          url: `https://www.youtube.com/watch?v=${videoId}`,
          isShort: true,
        });
      }
      return;
    }

    if (node.reelItemRenderer && typeof node.reelItemRenderer === "object") {
      const rr = node.reelItemRenderer;
      const videoId = rr.videoId;
      if (videoId && VIDEO_ID_RE.test(videoId) && !seen.has(videoId)) {
        seen.add(videoId);
        const thumbs = rr.thumbnail?.thumbnails || [];
        const bestThumb = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
        shorts.push({
          provider: "youtube",
          videoId,
          title: readText(rr.headline) || "YouTube Short",
          channel: "YouTube Shorts",
          durationText: "Short",
          durationSec: null,
          viewsText: readText(rr.viewCountText) || "",
          publishedText: "",
          thumbnail: bestThumb.startsWith("//") ? "https:" + bestThumb : bestThumb,
          url: `https://www.youtube.com/watch?v=${videoId}`,
          isShort: true,
        });
      }
      return;
    }

    if (!continuationToken && node.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token) {
      continuationToken = node.continuationItemRenderer.continuationEndpoint.continuationCommand.token;
      return;
    }

    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }

    for (const val of Object.values(node)) {
      if (val && typeof val === "object") walk(val, depth + 1);
    }
  }

  walk(json);
  return { videos, shorts, continuationToken };
}

/**
 * Legacy helper returning a flat balanced list (videos prioritized over Shorts).
 */
export function parseYouTubeSearchResponse(json, limit = 20) {
  const { videos, shorts } = parseYouTubeSearchPage(json);
  const combined = [...videos, ...shorts];
  return combined.slice(0, limit);
}

/**
 * Interleave regular videos with a bounded number of Shorts so Shorts never drown out real videos.
 */
export function blendVideosAndShorts(videos, shorts, maxShorts = 6) {
  const out = [];
  const seen = new Set();
  const cappedShorts = shorts.slice(0, maxShorts);
  let vi = 0;
  let si = 0;

  while (vi < videos.length || si < cappedShorts.length) {
    // 3 videos, then 1 short
    for (let k = 0; k < 3 && vi < videos.length; k++) {
      const v = videos[vi++];
      if (!seen.has(v.videoId)) { seen.add(v.videoId); out.push(v); }
    }
    if (si < cappedShorts.length) {
      const s = cappedShorts[si++];
      if (!seen.has(s.videoId)) { seen.add(s.videoId); out.push(s); }
    }
  }
  return out;
}

async function fetchSearchPageRaw(query, { apiParam = null, htmlSp = null, fetchImpl = fetch } = {}) {
  // 1. Primary: real YouTube Innertube Search API (DNR Rule 102 strips Origin/Referer)
  try {
    const body = { context: { client: WEB_CLIENT }, query };
    if (apiParam) body.params = apiParam;

    const res = await fetchWithTimeout(
      fetchImpl,
      "https://www.youtube.com/youtubei/v1/search?prettyPrint=false&__waas=1",
      {
        method: "POST",
        credentials: "omit",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      15000
    );
    if (res.ok) {
      const json = await res.json();
      const page = parseYouTubeSearchPage(json);
      if (page.videos.length > 0 || page.shorts.length > 0) return page;
    }
  } catch {
    // Fall through to HTML GET fallback
  }

  // 2. Fallback: HTML GET search results page (never triggers CORS Origin rejection)
  const spPart = htmlSp ? `&sp=${htmlSp}` : "";
  const htmlUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&hl=en${spPart}`;
  const res = await fetchWithTimeout(
    fetchImpl,
    htmlUrl,
    {
      method: "GET",
      credentials: "omit",
      headers: { "Accept-Language": "en-US,en;q=0.9" },
    },
    15000
  );
  if (!res.ok) {
    throw new Error(`YouTube search failed (HTTP ${res.status})`);
  }
  const html = await res.text();
  const ytData = extractYtInitialData(html);
  if (!ytData) throw new Error("Could not parse YouTube search results");
  return parseYouTubeSearchPage(ytData);
}

/**
 * Search YouTube with real search filters:
 * - filter="all": blends real YouTube videos + Shorts cleanly, with Load More pagination for videos
 * - filter="videos": full YouTube videos only (20 per page + Load More)
 * - filter="short": videos under 4 minutes (20 per page + Load More — great for memes!)
 * - filter="shorts": YouTube Shorts
 *
 * Returns { items, continuationToken, filter }.
 */
export async function searchYouTube(query, { filter = "all", fetchImpl = fetch } = {}) {
  const q = String(query || "").trim();
  if (!q) return { items: [], continuationToken: null, filter };

  if (filter === "videos") {
    const page = await fetchSearchPageRaw(q, { ...SEARCH_FILTERS.videos, fetchImpl });
    return { items: page.videos, continuationToken: page.continuationToken, filter };
  }

  if (filter === "short") {
    const page = await fetchSearchPageRaw(q, { ...SEARCH_FILTERS.short, fetchImpl });
    return { items: page.videos, continuationToken: page.continuationToken, filter };
  }

  if (filter === "shorts") {
    const page = await fetchSearchPageRaw(q, { fetchImpl });
    const items = page.shorts.length > 0 ? page.shorts : page.videos.filter((v) => v.durationSec != null && v.durationSec <= 65);
    return { items, continuationToken: page.continuationToken, filter };
  }

  // Default "all": fetch real Videos page AND Shorts shelf in parallel so both Videos & Shorts appear!
  const [vidPage, rawPage] = await Promise.all([
    fetchSearchPageRaw(q, { ...SEARCH_FILTERS.videos, fetchImpl }).catch(() => ({ videos: [], shorts: [], continuationToken: null })),
    fetchSearchPageRaw(q, { fetchImpl }).catch(() => ({ videos: [], shorts: [], continuationToken: null })),
  ]);

  const videos = vidPage.videos.length > 0 ? vidPage.videos : rawPage.videos;
  const shorts = rawPage.shorts.length > 0 ? rawPage.shorts : vidPage.shorts;
  const items = blendVideosAndShorts(videos, shorts, 6);
  const continuationToken = vidPage.continuationToken || rawPage.continuationToken || null;

  return { items, continuationToken, filter: "all" };
}

/**
 * Fetch the next page of YouTube search results using a continuation token ("Load More").
 */
export async function continueYouTubeSearch(continuationToken, { filter = "all", fetchImpl = fetch } = {}) {
  if (!continuationToken || typeof continuationToken !== "string") {
    return { items: [], continuationToken: null };
  }

  const res = await fetchWithTimeout(
    fetchImpl,
    "https://www.youtube.com/youtubei/v1/search?prettyPrint=false&__waas=1",
    {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        context: { client: WEB_CLIENT },
        continuation: continuationToken,
      }),
    },
    15000
  );
  if (!res.ok) {
    throw new Error(`Load more failed (HTTP ${res.status})`);
  }
  const json = await res.json();
  const page = parseYouTubeSearchPage(json);
  const items = filter === "shorts"
    ? (page.shorts.length > 0 ? page.shorts : page.videos)
    : filter === "videos" || filter === "short"
      ? page.videos
      : blendVideosAndShorts(page.videos, page.shorts, 4);

  return {
    items,
    continuationToken: page.continuationToken,
  };
}

/**
 * Real YouTube search autocomplete suggestions.
 */
export async function suggestYouTube(query, { fetchImpl = fetch, limit = 7 } = {}) {
  const q = String(query || "").trim();
  if (q.length < 2) return [];
  const url = `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&q=${encodeURIComponent(q)}`;
  try {
    const res = await fetchWithTimeout(fetchImpl, url, { credentials: "omit" }, 4000);
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data) || !Array.isArray(data[1])) return [];
    return data[1].filter((s) => typeof s === "string").slice(0, limit);
  } catch {
    return [];
  }
}

/**
 * Resolve metadata for a pasted YouTube URL using YouTube's public oEmbed endpoint.
 */
export async function resolveYouTubeVideo(input, { fetchImpl = fetch } = {}) {
  const parsed = parseYouTubeUrl(input);
  if (!parsed) throw new Error("Not a valid YouTube video URL");

  let title = `YouTube Video (${parsed.videoId})`;
  let channel = "";
  let thumbnail = `https://i.ytimg.com/vi/${parsed.videoId}/mqdefault.jpg`;

  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(parsed.canonicalUrl)}&format=json`;
    const res = await fetchImpl(oembedUrl, { credentials: "omit" });
    if (res.ok) {
      const meta = await res.json();
      if (meta.title) title = meta.title;
      if (meta.author_name) channel = meta.author_name;
      if (meta.thumbnail_url) thumbnail = meta.thumbnail_url;
    }
  } catch {
    // Fallback to basic metadata
  }

  return {
    provider: "youtube",
    videoId: parsed.videoId,
    startSec: parsed.startSec,
    title,
    channel,
    durationText: "",
    durationSec: null,
    thumbnail,
    url: parsed.canonicalUrl,
  };
}

/**
 * Pick the best muxed (video+audio) MP4 stream from a youtubei/v1/player response.
 * Prefers itag 18 (360p H.264/AAC MP4 — ideal size and quality for 512x512 WhatsApp stickers).
 */
export function selectBestMuxedFormat(playerJson) {
  const formats = playerJson?.streamingData?.formats;
  if (!Array.isArray(formats) || formats.length === 0) return null;

  const direct = formats.filter((f) => typeof f.url === "string" && isAllowedVideoStreamUrl(f.url));
  if (direct.length === 0) return null;

  const itag18 = direct.find((f) => f.itag === 18);
  if (itag18) return itag18;

  const mp4 = direct.find((f) => String(f.mimeType || "").toLowerCase().includes("video/mp4"));
  return mp4 || direct[0];
}

/**
 * Resolve a direct playable MP4 stream URL for a YouTube videoId via Innertube ANDROID client.
 */
export async function resolveYouTubeStream(videoId, { fetchImpl = fetch } = {}) {
  if (!videoId || !VIDEO_ID_RE.test(videoId)) {
    throw new Error("Invalid YouTube video ID");
  }

  const clientConfigs = [
    {
      clientName: "ANDROID",
      clientVersion: "20.10.38",
      androidSdkVersion: 35,
      hl: "en",
      gl: "US",
    },
    {
      clientName: "ANDROID_TESTSUITE",
      clientVersion: "1.9",
      androidSdkVersion: 30,
      hl: "en",
      gl: "US",
    },
  ];

  let lastReason = "Could not obtain playable stream from YouTube";

  for (const client of clientConfigs) {
    try {
      const res = await fetchWithTimeout(
        fetchImpl,
        "https://www.youtube.com/youtubei/v1/player?prettyPrint=false&__waas=1",
        {
          method: "POST",
          credentials: "omit",
          headers: {
            "Content-Type": "application/json",
            "User-Agent": ANDROID_USER_AGENT,
          },
          body: JSON.stringify({
            videoId,
            context: { client },
          }),
        },
        15000
      );

      if (!res.ok) {
        lastReason = `YouTube player API returned HTTP ${res.status}`;
        continue;
      }

      const json = await res.json();
      const status = json?.playabilityStatus?.status;
      if (status !== "OK") {
        lastReason = json?.playabilityStatus?.reason || `Video unavailable (${status || "unknown"})`;
        continue;
      }

      const fmt = selectBestMuxedFormat(json);
      if (!fmt) {
        lastReason = "No direct MP4 format available for this video";
        continue;
      }

      const details = json.videoDetails || {};
      return {
        videoId,
        title: details.title || `YouTube Video (${videoId})`,
        author: details.author || "",
        durationSec: Number(details.lengthSeconds) || null,
        url: fmt.url,
        itag: fmt.itag,
        mimeType: String(fmt.mimeType || "video/mp4").split(";")[0].trim(),
        contentLength: fmt.contentLength ? Number(fmt.contentLength) : null,
        width: fmt.width || null,
        height: fmt.height || null,
      };
    } catch (e) {
      lastReason = String(e?.message || e);
    }
  }

  throw new Error(lastReason);
}
