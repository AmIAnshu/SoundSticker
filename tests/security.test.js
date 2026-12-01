import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  parseYouTubeUrl,
  parseYouTubeSearchPage,
  selectBestMuxedFormat,
  isAllowedVideoStreamUrl,
} from "../src/providers/youtube.js";
import { parseMyInstantsHtml, isAllowedMyInstantsAudioUrl } from "../src/providers/myinstants.js";
import { normalizeHelperUrl } from "../src/providers/helper.js";
import { createHelperServer, isAllowedCorsOrigin } from "../helper/server.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("BREACH [SSRF]: YouTube video stream allowlist rejects internal IPs, userinfo smuggling, and non-googlevideo hosts", () => {
  assert.equal(isAllowedVideoStreamUrl("https://rr1---sn-a5mekn7k.googlevideo.com/videoplayback?itag=18"), true);

  const attacks = [
    "http://rr1---sn.googlevideo.com/videoplayback",
    "https://127.0.0.1/videoplayback",
    "https://169.254.169.254/latest/meta-data/",
    "https://evil.com/googlevideo.com/video.mp4",
    "https://rr1.googlevideo.com@evil.com/video.mp4",
    "https://rr1.googlevideo.com:8443/video.mp4",
    "https://googlevideo.com/video.mp4",
    "file:///etc/passwd",
    "javascript:alert(1)",
  ];
  for (const url of attacks) {
    assert.equal(isAllowedVideoStreamUrl(url), false, `Should reject SSRF stream URL: ${url}`);
  }

  const poisoned = {
    streamingData: {
      formats: [
        { itag: 18, mimeType: "video/mp4", url: "https://169.254.169.254/latest/meta-data/" },
        { itag: 18, mimeType: "video/mp4", url: "https://evil.com/fake.mp4" },
      ],
    },
  };
  assert.equal(selectBestMuxedFormat(poisoned), null);
});

test("BREACH [SSRF + Traversal]: MyInstants URL validator blocks path traversal, %2e encoding, userinfo, and alt ports", () => {
  assert.equal(isAllowedMyInstantsAudioUrl("https://www.myinstants.com/media/sounds/vine-boom.mp3"), true);

  const attacks = [
    "http://www.myinstants.com/media/sounds/vine-boom.mp3",
    "https://www.myinstants.com/media/sounds/../../etc/passwd.mp3",
    "https://www.myinstants.com/media/sounds/%2e%2e/secret.mp3",
    "https://www.myinstants.com\\media\\sounds\\evil.mp3",
    "https://user:pass@www.myinstants.com/media/sounds/vine-boom.mp3",
    "https://www.myinstants.com:8443/media/sounds/vine-boom.mp3",
    "https://127.0.0.1/media/sounds/vine-boom.mp3",
    "https://www.myinstants.com/media/sounds/xss.html",
  ];
  for (const url of attacks) {
    assert.equal(isAllowedMyInstantsAudioUrl(url), false, `Should reject MyInstants attack URL: ${url}`);
  }
});

test("BREACH [ReDoS]: parseMyInstantsHtml handles 200 KB adversarial HTML without catastrophic backtracking", () => {
  const adversarial = "play('/media/sounds/a.mp3') " + "x".repeat(200_000);
  const t0 = performance.now();
  const res = parseMyInstantsHtml(adversarial, 24);
  const elapsed = performance.now() - t0;
  assert.deepEqual(res, []);
  assert.ok(elapsed < 150, `Expected <150ms, took ${elapsed.toFixed(1)}ms`);
});

test("BREACH [DoS]: YouTube parser caps deep JSON nesting and oversized URLs safely", () => {
  // Deeply nested JSON (200 levels) must not throw stack overflow
  let nested = { leaf: true };
  for (let i = 0; i < 200; i++) nested = { child: nested };
  const page = parseYouTubeSearchPage(nested);
  assert.deepEqual(page.videos, []);
  assert.deepEqual(page.shorts, []);

  // Oversized URL (>2048 chars) rejected immediately
  assert.equal(parseYouTubeUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ&pad=" + "a".repeat(3000)), null);
});

test("BREACH [SSRF / Smuggling]: normalizeHelperUrl blocks non-local HTTP, credential smuggling, and bad schemes", () => {
  assert.equal(normalizeHelperUrl("http://127.0.0.1:3847"), "http://127.0.0.1:3847");
  assert.equal(normalizeHelperUrl("https://helper.example.com/"), "https://helper.example.com");

  for (const bad of [
    "http://169.254.169.254:80",
    "http://10.0.0.1:3847",
    "https://admin:secret@helper.example.com",
    "http://user:pass@localhost:3847",
    "file:///etc/passwd",
    "javascript:alert(1)",
  ]) {
    assert.throws(() => normalizeHelperUrl(bad), `Should reject helperUrl: ${bad}`);
  }
});

test("BREACH [CORS + CSRF + Rate Limit + Input Validation]: live helper server enforces origin allowlist and bounds", async () => {
  assert.equal(isAllowedCorsOrigin("https://web.whatsapp.com"), true);
  assert.equal(isAllowedCorsOrigin("chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"), true);
  assert.equal(isAllowedCorsOrigin("https://evil.com"), false);
  assert.equal(isAllowedCorsOrigin("http://localhost:3000"), false);
  assert.equal(isAllowedCorsOrigin("chrome-extension://invalid-id"), false);

  const server = createHelperServer({ rateMax: 3 });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Cross-site attack from untrusted website -> 403 Forbidden, NO wildcard CORS
    const evilRes = await fetch(`${base}/health`, { headers: { Origin: "https://evil-attacker.com" } });
    assert.equal(evilRes.status, 403);
    assert.equal(evilRes.headers.get("access-control-allow-origin"), null);

    // 2. Trusted WhatsApp Web origin -> 200 OK with strict echoed Origin & security headers
    const okRes = await fetch(`${base}/health`, { headers: { Origin: "https://web.whatsapp.com" } });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get("access-control-allow-origin"), "https://web.whatsapp.com");
    assert.equal(okRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(okRes.headers.get("cache-control"), "no-store");

    // 3. Command injection / bad URL on /clip -> 400 Bad Request
    const cmdInj = await fetch(`${base}/clip?url=${encodeURIComponent("https://www.youtube.com/watch?v=dQw4w9WgXcQ;calc.exe")}`);
    assert.equal(cmdInj.status, 400);

    // 4. Negative / inverted / oversized clip spans -> 400 Bad Request
    const negStart = await fetch(`${base}/clip?url=${encodeURIComponent("https://www.youtube.com/watch?v=dQw4w9WgXcQ")}&start=-5&end=10`);
    assert.equal(negStart.status, 400);
    const hugeSpan = await fetch(`${base}/clip?url=${encodeURIComponent("https://www.youtube.com/watch?v=dQw4w9WgXcQ")}&start=0&end=999`);
    assert.equal(hugeSpan.status, 400);
    const inverted = await fetch(`${base}/clip?url=${encodeURIComponent("https://www.youtube.com/watch?v=dQw4w9WgXcQ")}&start=20&end=10`);
    assert.equal(inverted.status, 400);

    // 5. Cross-site preflight OPTIONS from untrusted origin -> 403 Forbidden
    const optEvil = await fetch(`${base}/clip`, { method: "OPTIONS", headers: { Origin: "https://phishing.site" } });
    assert.equal(optEvil.status, 403);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("BREACH [Access Control + Mass Assignment + Origin Isolation + CSPRNG]: extension source hardening invariants", () => {
  const bg = fs.readFileSync(path.join(ROOT, "background.js"), "utf8");
  assert.match(bg, /function isAuthorizedSender\(sender\)/, "background.js must define isAuthorizedSender");
  assert.match(bg, /if \(!isAuthorizedSender\(port\.sender\)\)/, "onConnect must enforce sender auth");
  assert.match(bg, /if \(!isAuthorizedSender\(sender\)\)/, "onMessage must enforce sender auth");
  assert.match(bg, /normalizeHelperUrl\(patch\.helperUrl\)/, "saveSettings must allowlist and validate helperUrl");
  assert.doesNotMatch(bg, /\{\s*\.\.\.current,\s*\.\.\.\(patch/, "saveSettings must not spread untrusted patch object");
  assert.match(bg, /mime\.includes\("svg"\)/, "fetchThumbAsDataUrl must reject SVG XSS payloads");
  assert.match(bg, /isAllowedVideoStreamUrl\(res\.url\)/, "streamYouTubeToPort must verify post-redirect stream host");
  assert.match(bg, /MAX_AUDIO_BYTES/, "fetchMedia must enforce audio size cap");

  const bridge = fs.readFileSync(path.join(ROOT, "src/bridge.js"), "utf8");
  assert.match(bridge, /ev\.origin !== "https:\/\/web\.whatsapp\.com"/, "bridge.js must enforce strict WhatsApp Web origin");

  const conv = fs.readFileSync(path.join(ROOT, "src/convert.js"), "utf8");
  assert.doesNotMatch(conv, /Math\.random\(\)/, "convert.js should use CSPRNG instead of Math.random");
});
