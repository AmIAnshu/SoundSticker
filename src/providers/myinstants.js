// MyInstants meme soundboard search provider (direct MP3 URLs, zero backend).

const BASE_ORIGIN = "https://www.myinstants.com";

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Parse MyInstants HTML search/trending page into normalized audio clip items.
 * Ensures every returned audioUrl points strictly to https://www.myinstants.com/media/sounds/...
 */
export function parseMyInstantsHtml(html, limit = 24) {
  if (!html || typeof html !== "string") return [];

  const results = [];
  const seen = new Set();

  // Match instant cards: button with onclick="play('/media/sounds/...mp3', ...)" and link/title
  const cardRe = /play\(\s*'(\/media\/sounds\/[^']+\.mp3)'[\s\S]*?<a[^>]+href="(\/en\/instant\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = cardRe.exec(html)) !== null && results.length < limit) {
    const soundPath = match[1];
    const pagePath = match[2];
    const rawTitle = match[3].replace(/<[^>]+>/g, "");
    const title = decodeHtmlEntities(rawTitle) || "Meme Sound";

    if (!soundPath.startsWith("/media/sounds/") || soundPath.includes("..")) continue;
    const audioUrl = BASE_ORIGIN + soundPath;
    if (seen.has(audioUrl)) continue;
    seen.add(audioUrl);

    results.push({
      provider: "myinstants",
      id: soundPath.split("/").pop().replace(/\.mp3$/i, ""),
      title,
      audioUrl,
      pageUrl: BASE_ORIGIN + pagePath,
    });
  }

  // Fallback pattern if page layout varies (extract play() + aria-label/title on same button)
  if (results.length === 0) {
    const btnRe = /onclick="play\(\s*'(\/media\/sounds\/[^']+\.mp3)'[^"]*"[^>]*title="([^"]+)"/gi;
    while ((match = btnRe.exec(html)) !== null && results.length < limit) {
      const soundPath = match[1];
      const title = decodeHtmlEntities(match[2].replace(/^Play\s+/i, "").replace(/\s+sound$/i, "")) || "Meme Sound";
      if (!soundPath.startsWith("/media/sounds/") || soundPath.includes("..")) continue;
      const audioUrl = BASE_ORIGIN + soundPath;
      if (seen.has(audioUrl)) continue;
      seen.add(audioUrl);
      results.push({
        provider: "myinstants",
        id: soundPath.split("/").pop().replace(/\.mp3$/i, ""),
        title,
        audioUrl,
        pageUrl: BASE_ORIGIN,
      });
    }
  }

  return results;
}

/**
 * Search MyInstants meme soundboard. Empty query returns trending sounds.
 */
export async function searchMyInstants(query, { fetchImpl = fetch, limit = 24 } = {}) {
  const q = String(query || "").trim();
  const url = q
    ? `${BASE_ORIGIN}/en/search/?name=${encodeURIComponent(q)}`
    : `${BASE_ORIGIN}/en/index/us/`;

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 15000);
  try {
    const res = await fetchImpl(url, {
      credentials: "omit",
      headers: { Accept: "text/html" },
      signal: ac.signal,
    });
    if (!res.ok) {
      throw new Error(`MyInstants search failed (HTTP ${res.status})`);
    }
    const html = await res.text();
    return parseMyInstantsHtml(html, limit);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Validate that an audio URL is a safe MyInstants sound URL before fetching.
 */
export function isAllowedMyInstantsAudioUrl(url) {
  try {
    const parsed = new URL(url);
    return (
      parsed.origin === BASE_ORIGIN &&
      parsed.pathname.startsWith("/media/sounds/") &&
      !parsed.pathname.includes("..") &&
      /\.(mp3|ogg|wav|m4a)$/i.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}
