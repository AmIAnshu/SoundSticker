import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

function loadFestive() {
  const code = fs.readFileSync(
    new URL("../android/app/src/main/assets/studio/festive.js", import.meta.url),
    "utf8"
  );
  const sandbox = { window: {}, Date, Number };
  vm.runInNewContext(code, sandbox);
  return sandbox.window.SoundStickerFestive;
}

test("holiday layer is on from Dec 1 through Jan 6 only", () => {
  const { isFestiveSeason } = loadFestive();
  const on = (y, m, d) => isFestiveSeason(new Date(y, m - 1, d, 12));

  assert.equal(on(2026, 11, 30), false, "Nov 30 is before the season");
  assert.equal(on(2026, 12, 1), true, "Dec 1 starts the season");
  assert.equal(on(2026, 12, 25), true, "Christmas Day");
  assert.equal(on(2026, 12, 31), true, "New Year's Eve");
  assert.equal(on(2027, 1, 1), true, "New Year's Day");
  assert.equal(on(2027, 1, 6), true, "Jan 6 is the last festive day");
  assert.equal(on(2027, 1, 7), false, "Jan 7 ends the season");
  assert.equal(on(2027, 7, 15), false, "mid-year is never festive");
});

test("invalid dates fall back to the current date instead of throwing", () => {
  const { isFestiveSeason } = loadFestive();
  assert.equal(typeof isFestiveSeason(new Date("nope")), "boolean");
  assert.equal(typeof isFestiveSeason(undefined), "boolean");
});
