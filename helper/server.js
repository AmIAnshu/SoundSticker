// Optional zero-dependency local yt-dlp helper server for SoundSticker.
// Start with: node helper/server.js
// Provides instant 1-2s trimmed 360p MP4 downloads for YouTube clips on http://127.0.0.1:3847
import http from "node:http";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { parseYouTubeUrl } from "../src/providers/youtube.js";

const PORT = Number(process.env.PORT || 3847);
const HOST = "127.0.0.1";
const MAX_CLIP_SPAN_SEC = 120; // cap single clip request to 2 minutes

function runProcess(cmd, args, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { shell: false, windowsHide: true });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`${cmd} timed out after ${timeoutMs / 1000}s`));
    }, timeoutMs);

    child.stdout.on("data", (d) => { stdout += d.toString(); });
    child.stderr.on("data", (d) => { stderr += d.toString(); });
    child.on("error", (err) => { clearTimeout(timer); reject(err); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(stderr.trim() || `${cmd} exited with code ${code}`));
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

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
  });
  res.end(payload);
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
    });
    res.end();
    return;
  }

  const parsedUrl = new URL(req.url || "/", `http://${HOST}:${PORT}`);

  if (req.method === "GET" && parsedUrl.pathname === "/health") {
    const yt = await checkYtdlp();
    return sendJson(res, 200, { ok: true, version: "1.0.0", ytdlp: yt.installed, ytdlpVersion: yt.version });
  }

  if (req.method === "GET" && parsedUrl.pathname === "/clip") {
    const rawUrl = parsedUrl.searchParams.get("url");
    const yt = parseYouTubeUrl(rawUrl || "");
    if (!yt) {
      return sendJson(res, 400, { error: "Invalid YouTube URL" });
    }

    const start = Math.max(0, Number(parsedUrl.searchParams.get("start") || yt.startSec || 0));
    const endRaw = parsedUrl.searchParams.get("end");
    const end = endRaw != null ? Math.max(start + 1, Number(endRaw)) : start + 15;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end - start > MAX_CLIP_SPAN_SEC) {
      return sendJson(res, 400, { error: `Clip range must be <= ${MAX_CLIP_SPAN_SEC} seconds` });
    }

    const tmpId = crypto.randomBytes(8).toString("hex");
    const outFile = path.join(os.tmpdir(), `waas-${yt.videoId}-${tmpId}.mp4`);

    try {
      const args = [
        "--no-playlist",
        "-f", "18/best[height<=480][ext=mp4]/best[ext=mp4]/best",
        "--download-sections", `*${start}-${end}`,
        "--force-keyframes-at-cuts",
        "-o", outFile,
        yt.canonicalUrl,
      ];
      await runProcess("yt-dlp", args, 90000);
      const data = await fs.readFile(outFile);
      res.writeHead(200, {
        "Content-Type": "video/mp4",
        "Content-Length": String(data.length),
        "Content-Disposition": `attachment; filename="yt-${yt.videoId}.mp4"`,
        "Access-Control-Allow-Origin": "*",
      });
      res.end(data);
    } catch (err) {
      sendJson(res, 500, { error: String(err?.message || err) });
    } finally {
      await fs.unlink(outFile).catch(() => {});
    }
    return;
  }

  sendJson(res, 404, { error: "Not found" });
});

server.listen(PORT, HOST, async () => {
  const yt = await checkYtdlp();
  console.log(`[SoundSticker Helper] Listening on http://${HOST}:${PORT}`);
  console.log(yt.installed ? `[yt-dlp] Detected v${yt.version}` : "[yt-dlp] NOT FOUND in PATH — install yt-dlp to enable fast downloads");
});
