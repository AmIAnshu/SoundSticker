// Optional zero-dependency local yt-dlp helper server for SoundSticker.
// Start with: node helper/server.js
// Provides instant 1-2s trimmed 360p MP4 downloads for YouTube clips on http://127.0.0.1:3847
import http from "node:http";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { parseYouTubeUrl } from "../src/providers/youtube.js";

const PORT = Number(process.env.PORT || 3847);
const HOST = "127.0.0.1";
const MAX_CLIP_SPAN_SEC = 120;         // cap single clip request to 2 minutes
const MAX_OUTPUT_BYTES = 25 * 1024 * 1024; // 25 MB max output file
const MAX_CONCURRENT_CLIPS = 2;        // prevent CPU/disk exhaustion
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 15;

const ALLOWED_EXTENSION_ORIGIN_RE = /^chrome-extension:\/\/[a-p]{32}$/;

/**
 * Only permit CORS from WhatsApp Web or Chromium extensions (blocks arbitrary websites from
 * invoking http://127.0.0.1:3847/clip via cross-origin fetch / CSRF).
 */
export function isAllowedCorsOrigin(origin) {
  if (!origin || typeof origin !== "string") return false;
  return origin === "https://web.whatsapp.com" || ALLOWED_EXTENSION_ORIGIN_RE.test(origin);
}

function runProcess(cmd, args, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { shell: false, windowsHide: true });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`${cmd} timed out after ${timeoutMs / 1000}s`));
    }, timeoutMs);

    child.stdout.on("data", (d) => { if (stdout.length < 65536) stdout += d.toString(); });
    child.stderr.on("data", (d) => { if (stderr.length < 65536) stderr += d.toString(); });
    child.on("error", (err) => { clearTimeout(timer); reject(err); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${cmd} exited with code ${code}`));
    });
  });
}

async function checkYtdlp() {
  try {
    const { stdout } = await runProcess("yt-dlp", ["--version"], 5000);
    return { installed: true, version: stdout.trim() };
  } catch {
    return { installed: false, version: null };
  }
}

export function createHelperServer({ rateMax = RATE_MAX_REQUESTS } = {}) {
  let activeClips = 0;
  let clipTimestamps = [];

  function corsHeadersFor(origin) {
    const base = {
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
      "Vary": "Origin",
    };
    if (origin && isAllowedCorsOrigin(origin)) {
      base["Access-Control-Allow-Origin"] = origin;
    }
    return base;
  }

  function sendJson(res, status, body, origin) {
    const payload = JSON.stringify(body);
    res.writeHead(status, {
      "Content-Type": "application/json",
      ...corsHeadersFor(origin),
    });
    res.end(payload);
  }

  return http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    // Block cross-site requests from untrusted web origins
    if (origin && !isAllowedCorsOrigin(origin)) {
      return sendJson(res, 403, { error: "Origin not allowed" }, null);
    }

    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        ...corsHeadersFor(origin),
        "Access-Control-Allow-Methods": "GET, OPTIONS",
      });
      res.end();
      return;
    }

    const parsedUrl = new URL(req.url || "/", `http://${HOST}:${PORT}`);

    if (req.method === "GET" && parsedUrl.pathname === "/health") {
      const yt = await checkYtdlp();
      return sendJson(res, 200, { ok: true, version: "1.6.0", ytdlp: yt.installed, ytdlpVersion: yt.version }, origin);
    }

    if (req.method === "GET" && parsedUrl.pathname === "/clip") {
      // Rate limit & concurrency protection against local DoS
      const now = Date.now();
      clipTimestamps = clipTimestamps.filter((ts) => now - ts < RATE_WINDOW_MS);
      if (clipTimestamps.length >= rateMax) {
        return sendJson(res, 429, { error: "Rate limit exceeded. Try again shortly." }, origin);
      }
      if (activeClips >= MAX_CONCURRENT_CLIPS) {
        return sendJson(res, 429, { error: "Too many concurrent downloads in progress." }, origin);
      }

      const rawUrl = parsedUrl.searchParams.get("url");
      const yt = parseYouTubeUrl(rawUrl || "");
      if (!yt) {
        return sendJson(res, 400, { error: "Invalid YouTube URL" }, origin);
      }

      const startRaw = parsedUrl.searchParams.get("start");
      const start = startRaw != null && startRaw !== "" ? Number(startRaw) : (yt.startSec || 0);
      const endRaw = parsedUrl.searchParams.get("end");
      const end = endRaw != null && endRaw !== "" ? Number(endRaw) : start + 15;
      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start < 0 ||
        end <= start ||
        end - start > MAX_CLIP_SPAN_SEC
      ) {
        return sendJson(res, 400, { error: `Clip range must be valid and <= ${MAX_CLIP_SPAN_SEC} seconds` }, origin);
      }

      clipTimestamps.push(now);
      activeClips++;
      const tmpId = crypto.randomBytes(12).toString("hex");
      const outFile = path.join(os.tmpdir(), `waas-${yt.videoId}-${tmpId}.mp4`);

      try {
        const args = [
          "--no-playlist",
          "--max-filesize", "25M",
          "-f", "18/best[height<=480][ext=mp4]/best[ext=mp4]/best",
          "--download-sections", `*${start}-${end}`,
          "--force-keyframes-at-cuts",
          "-o", outFile,
          "--",
          yt.canonicalUrl,
        ];
        await runProcess("yt-dlp", args, 90000);
        const stat = await fs.stat(outFile);
        if (stat.size > MAX_OUTPUT_BYTES) {
          return sendJson(res, 413, { error: "Downloaded clip exceeds 25 MB limit" }, origin);
        }
        const data = await fs.readFile(outFile);
        res.writeHead(200, {
          "Content-Type": "video/mp4",
          "Content-Length": String(data.length),
          "Content-Disposition": `attachment; filename="yt-${yt.videoId}.mp4"`,
          ...corsHeadersFor(origin),
        });
        res.end(data);
      } catch {
        // Generic error avoids leaking local filesystem paths or stderr internals
        sendJson(res, 500, { error: "Could not download requested clip" }, origin);
      } finally {
        activeClips = Math.max(0, activeClips - 1);
        await fs.unlink(outFile).catch(() => {});
      }
      return;
    }

    sendJson(res, 404, { error: "Not found" }, origin);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = createHelperServer();
  server.listen(PORT, HOST, async () => {
    const yt = await checkYtdlp();
    console.log(`[SoundSticker Helper] Listening on http://${HOST}:${PORT}`);
    console.log(yt.installed ? `[yt-dlp] Detected v${yt.version}` : "[yt-dlp] NOT FOUND in PATH — install yt-dlp to enable fast downloads");
  });
}
