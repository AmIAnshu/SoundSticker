// Direct zero-login Instagram Reel / Video Post parser & stream resolver for SoundSticker Extension.
// Uses Instagram's public logged-out Relay GraphQL query with strict SSRF host validation.

const IG_APP_ID = "936619743392459";
const IG_ASBD_ID = "359341";
const GQL_DOC_ID = "27130156389949648";
const GQL_FRIENDLY_NAME = "PolarisLoggedOutDesktopWWWPostRootContentQuery";
const SHORTCODE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

const SHORTCODE_RE = /^[A-Za-z0-9_-]{5,32}$/;
const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{4,64}$/;
const IG_PAGE_HOSTS = new Set(["instagram.com", "www.instagram.com", "m.instagram.com", "instagr.am", "www.instagr.am"]);
const IG_MEDIA_HOST_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.(cdninstagram\.com|fbcdn\.net)$/;

/**
 * Strictly validate an Instagram CDN MP4 URL against SSRF (https://*.cdninstagram.com or *.fbcdn.net).
 */
export function isAllowedInstagramMediaUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string" || rawUrl.length > 4096) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== "443") return false;
    return IG_MEDIA_HOST_RE.test(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Strictly validate an Instagram page/share URL.
 */
export function isAllowedInstagramPageUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string" || rawUrl.length > 2048) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== "443") return false;
    return IG_PAGE_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Parse an Instagram Reel / Video Post / IGTV / Share URL.
 * Returns { shortcode, shareUrl, canonicalUrl, kind } or null.
 */
export function parseInstagramUrl(input) {
  if (!input || typeof input !== "string" || input.length > 2048) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  const tokenMatch = trimmed.match(/(https?:\/\/\S+|(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\/\S+)/i);
  const rawToken = (tokenMatch ? tokenMatch[1] : trimmed).replace(/[.,!?)\];"'<>]+$/, "");
  const candidate = /^https?:\/\//i.test(rawToken) ? rawToken : "https://" + rawToken;

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!IG_PAGE_HOSTS.has(host) || parsed.username || parsed.password) return null;

  const parts = parsed.pathname.split("/").filter(Boolean);
  if (!parts.length) return null;

  if (parts[0].toLowerCase() === "share") {
    const hasSubKind = parts.length >= 3 && ["reel", "reels", "p", "tv"].includes(parts[1].toLowerCase());
    const token = hasSubKind ? parts[2] : parts[1];
    if (!token || !SHARE_TOKEN_RE.test(token)) return null;
    const cleanPath = hasSubKind ? `/share/${parts[1].toLowerCase()}/${token}/` : `/share/${token}/`;
    const shareUrl = `https://www.instagram.com${cleanPath}`;
    return { shortcode: null, shareUrl, canonicalUrl: shareUrl, kind: "share" };
  }

  const kindIdx = ["reel", "reels", "p", "tv"].includes(parts[0].toLowerCase())
    ? 0
    : (parts.length >= 3 && ["reel", "reels", "p", "tv"].includes(parts[1].toLowerCase()) ? 1 : -1);
  if (kindIdx === -1 || kindIdx + 1 >= parts.length) return null;

  const rawKind = parts[kindIdx].toLowerCase();
  const kind = rawKind === "reels" ? "reel" : rawKind;
  const shortcode = parts[kindIdx + 1];
  if (!SHORTCODE_RE.test(shortcode)) return null;

  return {
    shortcode,
    shareUrl: null,
    canonicalUrl: `https://www.instagram.com/${kind}/${shortcode}/`,
    kind,
  };
}

/**
 * Convert an Instagram shortcode to its numeric BigInt media_id string.
 */
export function shortcodeToMediaId(shortcode) {
  if (!shortcode || !SHORTCODE_RE.test(shortcode)) {
    throw new Error("Invalid Instagram shortcode");
  }
  let id = 0n;
  for (const ch of shortcode) {
    const idx = SHORTCODE_ALPHABET.indexOf(ch);
    if (idx < 0) throw new Error("Invalid character in Instagram shortcode");
    id = id * 64n + BigInt(idx);
  }
  return id.toString();
}

function pickBestVideoUrl(obj) {
  if (!obj || typeof obj !== "object") return null;
  if (Array.isArray(obj.video_versions)) {
    for (const v of obj.video_versions) {
      if (v && isAllowedInstagramMediaUrl(v.url)) return v.url;
    }
  }
  if (isAllowedInstagramMediaUrl(obj.video_url)) return obj.video_url;
  return null;
}

/**
 * Extract normalized MP4 stream metadata from Instagram's GraphQL response.
 */
export function extractInstagramMediaFromGraphql(json, shortcode) {
  const info = json?.data?.xig_polaris_media?.if_not_gated_logged_out || json?.data?.xdt_shortcode_media;
  if (!info || typeof info !== "object") return null;

  let videoUrl = pickBestVideoUrl(info);
  if (!videoUrl && Array.isArray(info.carousel_media)) {
    for (const item of info.carousel_media) {
      videoUrl = pickBestVideoUrl(item);
      if (videoUrl) break;
    }
  }
  if (!videoUrl) return null;

  const author = info.user?.username || info.owner?.username || "";
  const rawCaption =
    info.caption?.text ||
    info.edge_media_to_caption?.edges?.[0]?.node?.text ||
    "";
  const cleanTitle = String(rawCaption).replace(/\s+/g, " ").trim().slice(0, 72) ||
    (author ? `Instagram Reel (@${author})` : `Instagram Reel (${shortcode})`);

  return {
    shortcode,
    title: cleanTitle,
    author,
    url: videoUrl,
    mimeType: "video/mp4",
    contentLength: null,
  };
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
 * Resolve a public Instagram Reel/Post URL into a direct playable MP4 stream URL.
 */
export async function resolveInstagramStream(urlInput, { fetchImpl = fetch } = {}) {
  let parsed = parseInstagramUrl(urlInput);
  if (!parsed) throw new Error("Not a valid Instagram Reel or post link");

  if (!parsed.shortcode && parsed.shareUrl) {
    const shareRes = await fetchWithTimeout(fetchImpl, parsed.shareUrl, { method: "GET", credentials: "omit" }, 12000);
    if (shareRes.url && isAllowedInstagramPageUrl(shareRes.url)) {
      const resolved = parseInstagramUrl(shareRes.url);
      if (resolved?.shortcode) parsed = resolved;
    }
    if (!parsed.shortcode) {
      throw new Error("Could not resolve Instagram share link. Open the Reel and copy its direct link.");
    }
  }

  const { shortcode } = parsed;
  if (shortcode.length > 28) {
    throw new Error("Private Instagram posts cannot be loaded without login. Try a public Reel link.");
  }
  const mediaId = shortcodeToMediaId(shortcode);

  // Step 0: Initialize session LSD token & cookies from Instagram homepage
  const r0 = await fetchWithTimeout(fetchImpl, "https://www.instagram.com/", {
    method: "GET",
    headers: { Accept: "text/html,application/xhtml+xml" },
  });
  const homeHtml = await r0.text();
  let lsd = "";
  const eqMatch = homeHtml.match(/<script\b[^>]{0,120}\bid="__eqmc"[^>]{0,120}>(\{[\s\S]{1,1000}?\})<\/script>/);
  if (eqMatch) {
    try { lsd = JSON.parse(eqMatch[1]).l || ""; } catch { /* ignore */ }
  }
  if (!lsd) {
    const lsdMatch = homeHtml.match(/\["LSD",\[\],\{"token":"([^"]{4,80})"\}/);
    lsd = lsdMatch ? lsdMatch[1] : "";
  }
  if (!lsd) throw new Error("Could not initialize public Instagram session.");

  // Step 1: Accessibility check (also ensures csrftoken cookie is set in browser cookie jar)
  const referer = `https://www.instagram.com/reel/${shortcode}/`;
  const r1 = await fetchWithTimeout(
    fetchImpl,
    `https://www.instagram.com/api/v1/web/get_ruling_for_content/?content_type=MEDIA&target_id=${mediaId}&__waas=1`,
    {
      method: "GET",
      headers: {
        "X-IG-App-ID": IG_APP_ID,
        "X-ASBD-ID": IG_ASBD_ID,
        "X-IG-WWW-Claim": "0",
        Origin: "https://www.instagram.com",
        Referer: referer,
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Site": "same-origin",
        Accept: "*/*",
      },
    }
  );
  // Extract csrftoken if running in Node (in browser SW, cookies are managed automatically)
  const setCookies = typeof r1.headers?.getSetCookie === "function" ? r1.headers.getSetCookie() : [];
  const r0Cookies = typeof r0.headers?.getSetCookie === "function" ? r0.headers.getSetCookie() : [];
  const allCookies = [...r0Cookies, ...setCookies].map((c) => c.split(";")[0]).filter(Boolean);
  const csrfMatch = allCookies.join("; ").match(/csrftoken=([^;]+)/);
  const csrf = csrfMatch ? csrfMatch[1] : "";

  // Step 2: Public logged-out Relay GraphQL query
  const body = new URLSearchParams({
    lsd,
    fb_api_caller_class: "RelayModern",
    fb_api_req_friendly_name: GQL_FRIENDLY_NAME,
    server_timestamps: "true",
    variables: JSON.stringify({ media_id: mediaId }),
    doc_id: GQL_DOC_ID,
  });

  const headers = {
    "Content-Type": "application/x-www-form-urlencoded",
    "X-IG-App-ID": IG_APP_ID,
    "X-ASBD-ID": IG_ASBD_ID,
    "X-IG-WWW-Claim": "0",
    "X-FB-LSD": lsd,
    "X-FB-Friendly-Name": GQL_FRIENDLY_NAME,
    "X-Requested-With": "XMLHttpRequest",
    Origin: "https://www.instagram.com",
    Referer: referer,
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-origin",
    Accept: "*/*",
  };
  if (csrf) headers["X-CSRFToken"] = csrf;
  if (allCookies.length) headers.Cookie = allCookies.join("; ");

  const r2 = await fetchWithTimeout(fetchImpl, "https://www.instagram.com/api/graphql?__waas=1", {
    method: "POST",
    headers,
    body,
  });
  if (!r2.ok) throw new Error(`Instagram API returned HTTP ${r2.status}`);
  const txt = await r2.text();
  if (!txt.trimStart().startsWith("{")) {
    throw new Error("Instagram temporarily blocked the anonymous lookup — try again in a moment.");
  }

  const json = JSON.parse(txt);
  const stream = extractInstagramMediaFromGraphql(json, shortcode);
  if (stream) return stream;

  const gated = json?.data?.xig_polaris_media?.if_not_gated_logged_out;
  if (!gated) {
    throw new Error("This Instagram Reel is private or restricted (login required). Only public Reels are supported.");
  }
  throw new Error("This Instagram post has no video track (photo-only post). Paste a public Reel or video link.");
}
