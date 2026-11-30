import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

// Load convert.js in a minimal browser-like VM sandbox to test computeDrawRect directly
function loadConvertInternals() {
  const code = fs.readFileSync(new URL("../src/convert.js", import.meta.url), "utf8");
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
    performance: { now: () => 0 },
  };
  vm.runInNewContext(code, sandbox);
  return sandbox.window.WAAS._internals;
}

const { computeDrawRect } = loadConvertInternals();

test("computeDrawRect handles Fit (ajustar) on 16:9 landscape video", () => {
  const r = computeDrawRect(640, 360, "ajustar", 512, null);
  assert.equal(r.sx, 0);
  assert.equal(r.sy, 0);
  assert.equal(r.sw, 640);
  assert.equal(r.sh, 360);
  assert.equal(r.dw, 512);
  assert.equal(r.dh, 288);
  assert.equal(r.dx, 0);
  assert.equal(r.dy, 112);
});

test("computeDrawRect handles Center Crop (recortar) on 16:9 landscape video", () => {
  const r = computeDrawRect(640, 360, "recortar", 512, null);
  assert.equal(r.dh, 512);
  assert.ok(r.dw > 512);
  assert.ok(r.dx < 0);
  assert.equal(r.dy, 0);
});

test("computeDrawRect handles Manual 1:1 square crop off-center cleanly filling 512x512", () => {
  // Crop a 360x360 square starting at x=280 (right side of a 640x360 video)
  const crop = { x: 280 / 640, y: 0, w: 360 / 640, h: 1 };
  const r = computeDrawRect(640, 360, "manual", 512, crop);
  assert.ok(Math.abs(r.sx - 280) < 0.01);
  assert.equal(r.sy, 0);
  assert.ok(Math.abs(r.sw - 360) < 0.01);
  assert.ok(Math.abs(r.sh - 360) < 0.01);
  assert.ok(Math.abs(r.dw - 512) < 0.01);
  assert.ok(Math.abs(r.dh - 512) < 0.01);
  assert.ok(Math.abs(r.dx) < 0.01);
  assert.ok(Math.abs(r.dy) < 0.01);
});

test("computeDrawRect handles Manual freeform crop (letterbox removal) centered without stretching", () => {
  // Crop a 320x160 (2:1) horizontal strip out of a 640x360 frame
  const crop = { x: 0.25, y: 0.25, w: 0.5, h: 160 / 360 };
  const r = computeDrawRect(640, 360, "manual", 512, crop);
  assert.equal(r.sx, 160);
  assert.equal(r.sy, 90);
  assert.equal(r.sw, 320);
  assert.ok(Math.abs(r.sh - 160) < 0.01);
  assert.equal(r.dw, 512);
  assert.ok(Math.abs(r.dh - 256) < 0.01);
  assert.equal(r.dx, 0);
  assert.ok(Math.abs(r.dy - 128) < 0.01);
});

test("computeDrawRect clamps out-of-bounds manual crop safely", () => {
  const r = computeDrawRect(640, 360, "manual", 512, { x: -0.5, y: 0.8, w: 2.0, h: 0.9 });
  assert.equal(r.sx, 0);
  assert.ok(r.sx + r.sw <= 640.001);
  assert.ok(r.sy + r.sh <= 360.001);
  assert.ok(r.dw <= 512.001 && r.dh <= 512.001);
});
