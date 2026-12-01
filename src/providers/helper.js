// Optional local/self-hosted yt-dlp helper client for instant trimmed YouTube downloads.

export const DEFAULT_HELPER_URL = "http://localhost:3847";
const MAX_CLIP_BYTES = 25 * 1024 * 1024; // 25 MB safety cap

/**
 * Normalize and validate a helper server URL.
 * Allows http://localhost, http://127.0.0.1, or https:// custom self-hosted endpoints.
 */
export function normalizeHelperUrl(raw) {
  const trimmed = String(raw || DEFAULT_HELPER_URL).trim().replace(/\/+$/, "");
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid helper URL");
  }
  const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.username || parsed.password) {
    throw new Error("Helper URL must not contain embedded credentials");
  }
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocal)) {
    throw new Error("Helper URL must be http://localhost, http://127.0.0.1, or https://");
  }
  return parsed.origin;
}

/**
 * Check if the local/self-hosted yt-dlp helper server is reachable.
 */
export async function checkHelperHealth(baseUrl = DEFAULT_HELPER_URL, { fetchImpl = fetch, timeoutMs = 2000 } = {}) {
  let origin;
  try {
    origin = normalizeHelperUrl(baseUrl);
  } catch (e) {
    return { ok: false, error: e.message };
  }

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${origin}/health`, { signal: ac.signal });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = await res.json();
    return {
      ok: !!data.ok,
      version: data.version || null,
      ytdlp: !!data.ytdlp,
      origin,
    };
  } catch (e) {
    return { ok: false, error: e.name === "AbortError" ? "Timed out" : String(e.message || e) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Download a YouTube clip via the companion yt-dlp helper server.
 */
export async function fetchClipFromHelper(baseUrl, { url, start, end }, { fetchImpl = fetch } = {}) {
  const origin = normalizeHelperUrl(baseUrl);
  const qs = new URLSearchParams({ url });
  if (Number.isFinite(start) && start >= 0) qs.set("start", String(start));
  if (Number.isFinite(end) && end > 0) qs.set("end", String(end));

  const res = await fetchImpl(`${origin}/clip?${qs.toString()}`);
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errJson = await res.json();
      if (errJson.error) detail = errJson.error;
    } catch {
      /* ignore non-JSON body */
    }
    throw new Error(`Helper download failed: ${detail}`);
  }

  const buf = await res.arrayBuffer();
  if (buf.byteLength === 0) throw new Error("Helper returned an empty clip");
  if (buf.byteLength > MAX_CLIP_BYTES) {
    throw new Error(`Downloaded clip is too large (${Math.round(buf.byteLength / 1e6)} MB, max 25 MB). Try a shorter start/end range.`);
  }

  const mimeType = res.headers.get("content-type") || "video/mp4";
  const disp = res.headers.get("content-disposition") || "";
  const fnMatch = disp.match(/filename="?([^";]+)"?/i);
  const filename = fnMatch ? fnMatch[1] : "youtube-clip.mp4";

  return {
    bytes: new Uint8Array(buf),
    mimeType: mimeType.split(";")[0].trim(),
    filename,
  };
}
