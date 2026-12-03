import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

function loadStudioUx() {
  const code = fs.readFileSync(
    new URL("../android/app/src/main/assets/studio/studio-ux.js", import.meta.url),
    "utf8"
  );
  const sandbox = {
    window: {},
    console,
    Math,
    Number,
    String,
    Array,
    Object,
    Set,
  };
  vm.runInNewContext(code, sandbox);
  return sandbox.window.SoundStickerUx;
}

test("normalizeWaChats strips device/server suffixes, excludes self/groups/LIDs, and deduplicates", () => {
  const ux = loadStudioUx();
  const chats = [
    { id: "919876543210@s.whatsapp.net", name: "You", isGroup: false },
    { id: "919111222333:2@s.whatsapp.net", name: "Alice", isGroup: false },
    { id: "919111222333@s.whatsapp.net", name: "Alice Duplicate", isGroup: false },
    { id: "120363000000000000@g.us", name: "Memes Group", isGroup: true },
    { id: "12345678901234@lid", name: "Opaque LID", isGroup: false },
    { id: "14155551234@s.whatsapp.net", name: "", isGroup: false },
    { id: "bad-jid", name: "Bad", isGroup: false },
  ];

  const normalized = JSON.parse(JSON.stringify(ux.normalizeWaChats(chats, "919876543210")));
  assert.deepEqual(normalized, [
    { target: "919111222333", label: "Alice" },
    { target: "14155551234", label: "+14155551234" },
  ]);
});

test("classifyPastePreview identifies YouTube, Instagram, plain text, and empty clipboard safely", () => {
  const ux = loadStudioUx();

  assert.deepEqual(JSON.parse(JSON.stringify(ux.classifyPastePreview("   \n "))), {
    kind: "empty",
    text: "",
    preview: "",
    badge: "",
    actionLabel: "",
  });

  const yt = ux.classifyPastePreview("  https://youtu.be/dQw4w9WgXcQ?t=5  ");
  assert.equal(yt.kind, "youtube");
  assert.equal(yt.text, "https://youtu.be/dQw4w9WgXcQ?t=5");
  assert.equal(yt.badge, "YouTube Link");
  assert.equal(yt.actionLabel, "Paste & Load");

  const ig = ux.classifyPastePreview("https://www.instagram.com/reel/Cop84x6u7CP/");
  assert.equal(ig.kind, "instagram");
  assert.equal(ig.badge, "Instagram Reel");
  assert.equal(ig.actionLabel, "Paste & Load");

  const secretText = ux.classifyPastePreview("my-private-otp-849201");
  assert.equal(secretText.kind, "text");
  assert.equal(secretText.badge, "Plain Text");
  assert.equal(secretText.actionLabel, "Paste to Search");
  assert.equal(secretText.preview, "my-private-otp-849201");

  const longText = "x".repeat(180);
  const longRes = ux.classifyPastePreview(longText);
  assert.equal(longRes.kind, "text");
  assert.ok(longRes.preview.length <= 121);
  assert.ok(longRes.preview.endsWith("…"));
});

test("paste preview keeps ytInput untouched until explicitly confirmed", async () => {
  const ux = loadStudioUx();
  const makeEl = () => {
    const classes = new Set(["hidden"]);
    const listeners = new Map();
    return {
      value: "",
      textContent: "",
      className: "",
      classList: {
        add: (...c) => c.forEach((x) => classes.add(x)),
        remove: (...c) => c.forEach((x) => classes.delete(x)),
        toggle: (c, force) => (force ? classes.add(c) : classes.delete(c)),
        contains: (c) => classes.has(c),
      },
      addEventListener: (ev, fn) => listeners.set(ev, fn),
      click: () => listeners.get("click")?.(),
    };
  };
  const els = new Map([
    ["ytPasteBtn", makeEl()],
    ["pastePreviewBox", makeEl()],
    ["pastePreviewBadge", makeEl()],
    ["pastePreviewText", makeEl()],
    ["pasteConfirmBtn", makeEl()],
    ["pasteCancelBtn", makeEl()],
    ["ytInput", makeEl()],
    ["ytStatus", makeEl()],
  ]);
  const confirmed = [];
  ux.init({
    $: (id) => els.get(id) || null,
    nativeCall: async (method) => (method === "readClipboardText" ? { ok: true, text: "secret-token-123" } : {}),
    onConfirmPaste: (info) => confirmed.push(info.text),
    onClearClip: () => {},
    getWaConnected: () => false,
    getWaPhone: () => null,
  });

  await els.get("ytPasteBtn").click();
  assert.equal(els.get("pastePreviewBox").classList.contains("hidden"), false);
  assert.equal(els.get("pastePreviewText").textContent, "secret-token-123");
  assert.equal(els.get("ytInput").value, "");
  assert.equal(confirmed.length, 0);

  els.get("pasteCancelBtn").click();
  assert.equal(els.get("pastePreviewBox").classList.contains("hidden"), true);
  assert.equal(confirmed.length, 0);

  await els.get("ytPasteBtn").click();
  els.get("pasteConfirmBtn").click();
  assert.equal(confirmed[0], "secret-token-123");
  assert.equal(els.get("pastePreviewBox").classList.contains("hidden"), true);
});
