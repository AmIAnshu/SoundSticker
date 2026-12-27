import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

function loadAddonInternals(relPath) {
  const code = fs.readFileSync(new URL(relPath, import.meta.url), "utf8");
  const noopEl = () => ({
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {},
    append() {},
    appendChild() {},
    replaceChildren() {},
    setAttribute() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    value: "",
    textContent: "",
    innerHTML: "",
    disabled: false,
    style: {},
    dataset: {},
  });
  const sandbox = {
    window: {
      __onNativeEvent() {},
      __onNativeResponse() {},
      SSAddons: {},
    },
    document: {
      getElementById: () => null,
      createElement: noopEl,
      createElementNS: noopEl,
      addEventListener() {},
    },
    localStorage: {
      _m: new Map(),
      getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
      setItem(k, v) { this._m.set(k, String(v)); },
      removeItem(k) { this._m.delete(k); },
    },
    console,
    Math,
    Number,
    String,
    Array,
    Object,
    JSON,
    Date,
    RegExp,
    Promise,
    Set,
    Map,
    encodeURIComponent,
    URL,
    setTimeout,
    clearTimeout,
  };
  vm.runInNewContext(code, sandbox);
  return sandbox.window.SSAddons;
}

const normal = loadAddonInternals("../android/app/src/main/assets/studio/normal-stickers.js").normal;
const dl = loadAddonInternals("../android/app/src/main/assets/studio/downloader.js").downloader;
const captionPath = new URL("../android/app/src/main/assets/studio/caption-editor.js", import.meta.url);
const cap = fs.existsSync(captionPath) ? loadAddonInternals("../android/app/src/main/assets/studio/caption-editor.js").captionEditor : null;

test("normal.computePackCapacity caps pack import at 30 and warns when library full", () => {
  const ok = normal.computePackCapacity(10, 17, 100, 30);
  assert.equal(ok.importCount, 17);
  assert.equal(ok.truncated, false);
  assert.equal(ok.willOverflow, false);
  assert.equal(ok.warning, "");

  const trunc = normal.computePackCapacity(10, 45, 100, 30);
  assert.equal(trunc.importCount, 30);
  assert.equal(trunc.truncated, true);
  assert.equal(trunc.willOverflow, false);
  assert.match(trunc.warning, /30/);

  const tight = normal.computePackCapacity(95, 12, 100, 30);
  assert.equal(tight.importCount, 5);
  assert.equal(tight.remaining, 5);
  assert.equal(tight.willOverflow, true);
  assert.match(tight.warning, /5/);

  const full = normal.computePackCapacity(100, 10, 100, 30);
  assert.equal(full.importCount, 0);
  assert.equal(full.willOverflow, true);
});

test("normal.isGifSticker detects GIF stickers by type or URL extension", () => {
  assert.equal(normal.isGifSticker({ type: "gif", imageUrl: "https://cdn.stickers.gg/a.png" }), true);
  assert.equal(normal.isGifSticker({ type: "", imageUrl: "https://cdn.stickers.gg/a.GIF?v=1" }), true);
  assert.equal(normal.isGifSticker({ type: "png", imageUrl: "https://cdn.stickers.gg/a.png" }), false);
});

test("downloader.classifyDownloadUrl identifies YouTube, Instagram Reels, and invalid URLs", () => {
  assert.equal(dl.classifyDownloadUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "youtube");
  assert.equal(dl.classifyDownloadUrl("https://youtu.be/dQw4w9WgXcQ"), "youtube");
  assert.equal(dl.classifyDownloadUrl("https://youtube.com/shorts/dQw4w9WgXcQ"), "youtube");
  assert.equal(dl.classifyDownloadUrl("https://www.instagram.com/reel/ABC123xyz/"), "instagram");
  assert.equal(dl.classifyDownloadUrl("https://www.instagram.com/share/reel/XYZ987/"), "instagram");
  assert.equal(dl.classifyDownloadUrl("https://evil.com/video.mp4"), "invalid");
  assert.equal(dl.classifyDownloadUrl(""), "invalid");
});

test("downloader.classifyDownloadUrl rejects spoofed hosts and embedded redirect URLs", () => {
  assert.equal(dl.classifyDownloadUrl("https://notyoutube.com/watch?v=dQw4w9WgXcQ"), "invalid");
  assert.equal(dl.classifyDownloadUrl("https://evil-instagram.com/reel/ABC123/"), "invalid");
  assert.equal(dl.classifyDownloadUrl("https://evil.com/redirect?u=https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "invalid");
  assert.equal(dl.classifyDownloadUrl("https://evil.com/youtube.com/watch?v=dQw4w9WgXcQ"), "invalid");
  assert.equal(dl.classifyDownloadUrl("https://www.instagram.com/share/XYZ123"), "instagram");
  assert.equal(dl.classifyDownloadUrl("Check this out https://www.instagram.com/reel/ABC123xyz/"), "instagram");
  assert.equal(dl.classifyDownloadUrl("https://m.youtube.com/watch?v=dQw4w9WgXcQ"), "youtube");
  assert.equal(dl.isHttpUrl("https://tiktok.com/@foo/video/123"), true);
  assert.equal(dl.isHttpUrl("funny cat video"), false);
});

test("normal-stickers.js passes localFit mode to saveStaticStickerFromCache and uses clean new pack for pack imports", () => {
  const nsSrc = fs.readFileSync(new URL("../android/app/src/main/assets/studio/normal-stickers.js", import.meta.url), "utf8");
  assert.match(nsSrc, /nativeCall\("saveStaticStickerFromCache",\s*\[cacheFileName,\s*label,\s*ns\.selectedPackId,\s*safeFit\]\)/);
  assert.match(nsSrc, /saveCachedSticker\(ns\.localPicked\.cacheFileName,[\s\S]{0,120}ns\.localFit\)/);
  assert.match(nsSrc, /saveCachedSticker\(dl\.cacheFileName,[\s\S]{0,120}"ajustar"\)/);
  assert.match(nsSrc, /importOnlineStickerPack",\s*\[detail\.slug,\s*""/);
});

test("downloader.shouldShowQualitySelector enables picker only for YouTube video", () => {
  const opts = [{ id: "v_1080", height: 1080 }, { id: "v_720", height: 720 }];
  assert.equal(dl.shouldShowQualitySelector("youtube", "video", opts), true);
  assert.equal(dl.shouldShowQualitySelector("youtube", "audio", opts), false);
  assert.equal(dl.shouldShowQualitySelector("instagram", "video", opts), false);
  assert.equal(dl.shouldShowQualitySelector("instagram", "audio", opts), false);
  assert.equal(dl.shouldShowQualitySelector("youtube", "video", []), false);
});

test("downloader.formatBytes and formatQualityChip format human-readable labels", () => {
  assert.equal(dl.formatBytes(0), "");
  assert.equal(dl.formatBytes(850_000), "850 KB");
  assert.equal(dl.formatBytes(12_400_000), "12.4 MB");
  assert.equal(dl.formatQualityChip({ label: "1080p", estimatedBytes: 53_000_000 }), "1080p · 53.0 MB");
  assert.equal(dl.formatQualityChip({ label: "720p", estimatedBytes: 0 }), "720p");
});

test("normal.normalizePackSearchTag sanitizes search queries into safe pack tags", () => {
  assert.equal(normal.normalizePackSearchTag("Cat"), "cat");
  assert.equal(normal.normalizePackSearchTag("  Cute  Cat!! "), "cute-cat");
  assert.equal(normal.normalizePackSearchTag("pepe_memes"), "pepe-memes");
  assert.equal(normal.normalizePackSearchTag("../evil?x=1"), "evil-x-1");
  assert.equal(normal.normalizePackSearchTag("   "), "");
  assert.equal(normal.normalizePackSearchTag("a".repeat(60)).length, 40);
});

test("captionEditor.wrapCaptionLines wraps words cleanly and handles explicit newlines", () => {
  assert.ok(cap, "captionEditor must exist");
  const measure = (s) => s.length * 10;
  assert.deepEqual(
    JSON.parse(JSON.stringify(cap.wrapCaptionLines("   ", 100, measure))),
    [],
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(cap.wrapCaptionLines("HELLO WORLD AGAIN", 120, measure))),
    ["HELLO WORLD", "AGAIN"],
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(cap.wrapCaptionLines("TOP LINE\nBOTTOM", 200, measure))),
    ["TOP LINE", "BOTTOM"],
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(cap.wrapCaptionLines("SUPERCALIFRAGILISTIC", 80, measure))),
    ["SUPERCAL", "IFRAGILI", "STIC"],
  );
});

test("captionEditor.clampCaptionFontSize enforces safe bounds", () => {
  assert.ok(cap, "captionEditor must exist");
  assert.equal(cap.clampCaptionFontSize(10), 24);
  assert.equal(cap.clampCaptionFontSize(120), 72);
  assert.equal(cap.clampCaptionFontSize("abc"), 44);
  assert.equal(cap.clampCaptionFontSize(36), 36);
});

test("addons.css enables vertical flex scrolling on addon-shell matching studio.css", () => {
  const css = fs.readFileSync(new URL("../android/app/src/main/assets/studio/addons.css", import.meta.url), "utf8");
  const shellMatch = css.match(/\.addon-shell\s*\{([^}]*)\}/);
  assert.ok(shellMatch, ".addon-shell rule must exist");
  const body = shellMatch[1];
  assert.match(body, /flex\s*:\s*1\b/);
  assert.match(body, /min-height\s*:\s*0\b/);
  assert.match(body, /overflow-y\s*:\s*auto\b/);
  assert.match(css, /\.addon-shell\s*>\s*\*(?:,\s*[^{]+)?\s*\{[^}]*flex-shrink\s*:\s*0/);
});

test("captionEditor exposes at least 6 distinct font styles with safe fallback", () => {
  assert.ok(cap, "caption-editor.js must export window.SSAddons.captionEditor");
  assert.ok(Array.isArray(cap.FONT_STYLES) && cap.FONT_STYLES.length >= 6);
  const ids = new Set(cap.FONT_STYLES.map((f) => f.id));
  const families = new Set(cap.FONT_STYLES.map((f) => f.family));
  assert.equal(ids.size, cap.FONT_STYLES.length, "Font style ids must be unique");
  assert.equal(families.size, cap.FONT_STYLES.length, "Font style families must be unique");
  assert.equal(cap.resolveFontStyle("serif").id, "serif");
  assert.equal(cap.resolveFontStyle("unknown-font").id, cap.FONT_STYLES[0].id);
});

test("captionEditor clamps dragged layer positions inside safe canvas bounds", () => {
  assert.ok(cap, "captionEditor must exist");
  assert.deepEqual(JSON.parse(JSON.stringify(cap.clampLayerPos(-50, 999, 512, 20))), { x: 20, y: 492 });
  assert.deepEqual(JSON.parse(JSON.stringify(cap.clampLayerPos(256, 120, 512, 20))), { x: 256, y: 120 });
});

test("captionEditor hitTestLayer selects topmost overlapping layer with touch padding", () => {
  assert.ok(cap, "captionEditor must exist");
  const layers = [{ id: "l1" }, { id: "l2" }];
  const boundsMap = {
    l1: { left: 100, top: 100, right: 300, bottom: 180 },
    l2: { left: 150, top: 120, right: 350, bottom: 200 },
  };
  // Overlap point chooses topmost layer (l2)
  assert.equal(cap.hitTestLayer(layers, 200, 150, boundsMap, 16), "l2");
  // Touch padding around l1 outside l2 hits l1
  assert.equal(cap.hitTestLayer(layers, 92, 110, boundsMap, 16), "l1");
  // Far miss returns null
  assert.equal(cap.hitTestLayer(layers, 10, 480, boundsMap, 16), null);
});

test("captionEditor nextLayerPosition staggers multiple layers so they remain visible", () => {
  assert.ok(cap, "captionEditor must exist");
  const p0 = cap.nextLayerPosition(0, 512);
  const p1 = cap.nextLayerPosition(1, 512);
  const p2 = cap.nextLayerPosition(2, 512);
  assert.notEqual(p0.y, p1.y);
  assert.notEqual(p1.y, p2.y);
  assert.ok(p0.y < p2.y && p2.y < p1.y, "First layer top, second bottom, third center");
});

test("addons.css disables touch scrolling on caption canvas for drag gestures", () => {
  const css = fs.readFileSync(new URL("../android/app/src/main/assets/studio/addons.css", import.meta.url), "utf8");
  const m = css.match(/\.ns-caption-canvas\s*\{([^}]*)\}/);
  assert.ok(m, ".ns-caption-canvas rule must exist");
  assert.match(m[1], /touch-action\s*:\s*none\b/);
});

test("index.html loads caption-editor.js before normal-stickers.js and offers local image captioning", () => {
  const html = fs.readFileSync(new URL("../android/app/src/main/assets/studio/index.html", import.meta.url), "utf8");
  const capIdx = html.indexOf('./caption-editor.js');
  const nsIdx = html.indexOf('./normal-stickers.js');
  assert.ok(capIdx > 0 && nsIdx > capIdx, "caption-editor.js must load before normal-stickers.js");
  assert.match(html, /id="nsLocalCaptionBtn"/);
  assert.match(html, /id="nsCapAddLayerBtn"/);
  assert.match(html, /id="nsCapFontRow"/);
});

test("simplified v2.0.0-beta.2 UX keeps 4 bottom tabs, top-bar Settings gear, unified Create, and 3-tab Caption dock", () => {
  const html = fs.readFileSync(new URL("../android/app/src/main/assets/studio/index.html", import.meta.url), "utf8");
  const navXml = fs.readFileSync(new URL("../android/app/src/main/res/menu/bottom_nav.xml", import.meta.url), "utf8");
  const navItems = navXml.match(/<item\b/g) || [];
  assert.equal(navItems.length, 4, "Bottom navigation must stay at 4 clean tabs");
  assert.match(html, /id="openSettingsBtn"/);
  assert.match(html, /id="settingsBackBtn"/);
  assert.match(html, /data-create-mode="audio"/);
  assert.match(html, /data-create-mode="silent"/);
  assert.match(html, /id="nsPackChipBtn"/);
  assert.match(html, /data-cap-tool="text"/);
  assert.match(html, /data-cap-tool="style"/);
  assert.match(html, /data-cap-tool="frame"/);
  assert.match(html, /id="resSaveWaBtn"/);
  assert.match(html, /id="libSaveWaBtn"/);
  assert.match(html, /id="nsLocalSaveWaBtn"/);
  assert.match(html, /id="nsQuickSaveWaBtn"/);
});

test("android convert.js targets 512x512 <= 500 KB tray limit and prioritizes 24-30 FPS", () => {
  const code = fs.readFileSync(new URL("../android/app/src/main/assets/studio/convert.js", import.meta.url), "utf8");
  const sandbox = { window: {}, console, Math, Number, String, Array, Object, Uint8Array, DataView, BigInt, TextEncoder };
  vm.runInNewContext(code, sandbox);
  const { limits, _internals } = sandbox.window.WAAS;
  assert.equal(limits.SIDE, 512);
  assert.deepEqual(Array.from(limits.SIDES), [512]);
  assert.ok(limits.MAX_STICKER_BYTES <= 500_000, "Animated tray stickers must stay <= 500 KB");
  assert.ok(limits.MAX_AUDIO_BYTES <= 262_144, "Tray sticker sounds must stay <= 256 KB");
  assert.ok(limits.FPS_LIST.includes(30) && limits.FPS_LIST.includes(24), "FPS_LIST must include 30 and 24 FPS");
  assert.equal(_internals.captureFpsFor(1), 30, "Short clips must capture at 30 FPS");
  assert.equal(_internals.captureFpsFor(6.5), 30, "Mid clips must capture at 30 FPS");
  assert.equal(_internals.captureFpsFor(10), 30, "Full 10s clips must capture at 30 FPS (no 24 FPS cap)");
  assert.ok(_internals.score(512, 24, 0.12) > _internals.score(512, 16, 0.60), "24 FPS must outrank lower FPS");
  assert.ok(_internals.score(512, 30, 0.12) > _internals.score(512, 24, 0.60), "30 FPS must outrank 24 FPS");
});

test("StickerContentProvider never pads WhatsApp packs with starter logo stickers", () => {
  const kt = fs.readFileSync(
    new URL("../android/app/src/main/java/com/soundsticker/app/StickerContentProvider.kt", import.meta.url),
    "utf8"
  );
  assert.doesNotMatch(kt, /STARTER_FILES|starter_1\.webp|starter_2\.webp|starter_static_/, "No starter logo padding allowed");
  assert.match(kt, /animStickers\.size\s*>=\s*StickerStorage\.MIN_TRAY_STICKERS/);
  assert.match(kt, /staticStickers\.size\s*>=\s*StickerStorage\.MIN_TRAY_STICKERS/);
});

test("mobile UI QA layout guards: 2-row Library actions, vertical wa-quick-bar, safe Caption stage", () => {
  const html = fs.readFileSync(new URL("../android/app/src/main/assets/studio/index.html", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../android/app/src/main/assets/studio/addons.css", import.meta.url), "utf8");
  assert.match(html, /id="libActions"\s+class="lib-action-bar"/);
  assert.match(html, /id="nsLocalSaveBtn"\s+class="btn btn--primary btn--grow"/);
  assert.match(html, /id="nsImportPackBtn"\s+class="btn btn--primary btn--grow"/);
  assert.match(css, /\.cap-stage\s*\{[^}]*overflow-y\s*:\s*auto/);
  assert.match(css, /\.wa-quick-bar\s*\{[^}]*flex-direction\s*:\s*column/);
  assert.match(css, /\.ns-cap-font-row\s*\{[^}]*scrollbar-width\s*:\s*none/);
});
