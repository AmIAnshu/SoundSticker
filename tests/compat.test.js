import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");

function loadConvertInternals() {
  const code = fs.readFileSync(path.join(ROOT, "src", "convert.js"), "utf8");
  const sandbox = {
    window: {},
    console,
    TextEncoder,
    Uint8Array,
    Uint32Array,
    Float32Array,
    DataView,
    WeakMap,
    Map,
    Set,
    Promise,
    DOMException,
    Math,
    Number,
    String,
    Array,
    Object,
    JSON,
    BigInt,
    crypto: globalThis.crypto,
    performance: { now: () => 0 },
  };
  vm.runInNewContext(code, sandbox);
  return sandbox.window.WAAS._internals;
}

const internals = loadConvertInternals();

test("sameFrameFp tolerates Brave Shields ±2 canvas farbling noise but detects real frame changes", () => {
  const a = new Uint8Array([100, 150, 200, 255, 10, 20, 30, 255]);
  const braveNoisy = new Uint8Array([101, 149, 202, 255, 11, 19, 30, 255]);
  const changed = new Uint8Array([100, 150, 205, 255, 10, 20, 30, 255]);

  assert.equal(internals.sameFrameFp(a, braveNoisy), true);
  assert.equal(internals.sameFrameFp(a, changed), false);
  assert.equal(internals.sameFrameFp(a, new Uint8Array([1, 2])), false);
});

test("buildOggOpus produces valid RFC 3533/7845 OggS/OpusHead/OpusTags container", () => {
  const dummyPacket = new Uint8Array([0xf8, 0xff, 0xfe]);
  const ogg = internals.buildOggOpus([dummyPacket, dummyPacket], 312, 1920);
  const ascii = new TextDecoder().decode(ogg.subarray(0, 128));
  assert.ok(ascii.startsWith("OggS"), "Starts with OggS magic");
  assert.ok(ascii.includes("OpusHead"), "Contains OpusHead header");
  assert.ok(ascii.includes("OpusTags"), "Contains OpusTags header");
  assert.ok(ogg.byteLength > 80);
});

test("buildAnimatedWebp + exifWhatsApp + readChunks round-trip cleanly", () => {
  const fakePayload = new Uint8Array([0x56, 0x50, 0x38, 0x20, 0x04, 0x00, 0x00, 0x00, 1, 2, 3, 4]);
  const exif = internals.exifWhatsApp({ "sticker-pack-id": "test-id", emojis: ["🔊"] });
  const webp = internals.buildAnimatedWebp([{ payload: fakePayload, hasAlpha: false, durationMs: 100 }], exif, 512);
  const chunks = internals.readChunks(webp);
  const tags = Array.from(chunks, (c) => c.fourcc);
  assert.deepEqual(tags, ["VP8X", "ANIM", "ANMF", "EXIF"]);
});

test("manifest.json is valid MV3 and every referenced script and icon exists", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(Number(manifest.minimum_chrome_version) >= 111);
  assert.ok(fs.existsSync(path.join(ROOT, manifest.background.service_worker)));
  assert.ok(fs.existsSync(path.join(ROOT, manifest.options_page)));
  for (const iconPath of Object.values(manifest.icons)) {
    assert.ok(fs.existsSync(path.join(ROOT, iconPath)), `Missing icon: ${iconPath}`);
  }
  for (const cs of manifest.content_scripts) {
    for (const jsPath of cs.js) {
      assert.ok(fs.existsSync(path.join(ROOT, jsPath)), `Missing content script: ${jsPath}`);
    }
  }
});

test("extension source files comply with Trusted Types, CSP, and callback-safe Chrome messaging", () => {
  const jsFiles = [
    "background.js",
    "registro.js",
    "src/bridge.js",
    "src/convert.js",
    "src/logger.js",
    "src/main.js",
    "src/ui.js",
    "src/wa.js",
    "src/providers/helper.js",
    "src/providers/myinstants.js",
    "src/providers/youtube.js",
  ];

  for (const rel of jsFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    // Strip single-line comments before scanning for dangerous DOM/CSP APIs
    const codeOnly = src.replace(/\/\/[^\n]*/g, "");
    assert.equal(/\.(innerHTML|outerHTML|insertAdjacentHTML)\b/.test(codeOnly), false, `${rel} uses unsafe HTML sink`);
    assert.equal(/\b(eval\s*\(|new\s+Function)\b/.test(codeOnly), false, `${rel} uses CSP-blocked eval/Function`);
    assert.equal(
      /chrome\.(runtime|tabs)\.sendMessage\([^)]*\)\s*\.(then|catch)/.test(codeOnly),
      false,
      `${rel} chains Promise directly on chrome.*.sendMessage instead of callback-safe wrapper`
    );
  }
});

test("bridge.js calls sendResponse on togglePanel so background.js never falsely reloads WhatsApp", () => {
  const bridgeSrc = fs.readFileSync(path.join(ROOT, "src/bridge.js"), "utf8");
  const bgSrc = fs.readFileSync(path.join(ROOT, "background.js"), "utf8");
  assert.match(bridgeSrc, /onMessage\.addListener\([^)]*sendResponse/);
  assert.match(bridgeSrc, /sendResponse\(\{\s*ok:\s*true\s*\}\)/);
  assert.match(bgSrc, /receiving end does not exist/i);
});
