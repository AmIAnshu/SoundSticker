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
  const bounded = html.length > 512 * 1024 ? html.slice(0, 512 * 1024) : html;

  const results = [];
  const seen = new Set();

  // Bounded window (0..600 chars) prevents quadratic ReDoS backtracking on crafted HTML
  const cardRe = /play\(\s*'(\/media\/sounds\/[^'\r\n]{1,200}\.mp3)'[\s\S]{0,600}?<a[^>]{0,300}href="(\/en\/instant\/[^"\r\n]{1,200})"[^>]{0,200}>([\s\S]{0,200}?)<\/a>/gi;
  let match;
  while ((match = cardRe.exec(bounded)) !== null && results.length < limit) {
    const soundPath = match[1];
    const pagePath = match[2];
    const rawTitle = match[3].replace(/<[^>]{0,200}>/g, "");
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
    const btnRe = /onclick="play\(\s*'(\/media\/sounds\/[^'\r\n]{1,200}\.mp3)'[^"]{0,200}"[^>]{0,200}title="([^"]{1,200})"/gi;
    while ((match = btnRe.exec(bounded)) !== null && results.length < limit) {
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
  if (!url || typeof url !== "string" || url.length > 512) return false;
  const lower = url.toLowerCase();
  if (lower.includes("%2e") || lower.includes("\\")) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.origin === BASE_ORIGIN &&
      !parsed.username &&
      !parsed.password &&
      (!parsed.port || parsed.port === "443") &&
      parsed.pathname.startsWith("/media/sounds/") &&
      !parsed.pathname.includes("..") &&
      /\.(mp3|ogg|wav|m4a)$/i.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}
