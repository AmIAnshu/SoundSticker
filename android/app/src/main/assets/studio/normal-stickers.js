// Regular Stickers tab (local import, meme templates, online sticker packs).
// Strictly isolated from studio.js; talks to Android via window.SSBridge.
(() => {
  const MAX_TOTAL = 100;
  const MAX_PACK = 30;
  const MAX_ANIM_BYTES = 490_000;
  const ANIM_SIDE = 512;

  function computePackCapacity(currentCount, packCount, maxTotal = MAX_TOTAL, maxPack = MAX_PACK) {
    const cur = Math.max(0, Number(currentCount) || 0);
    const totalInPack = Math.max(0, Number(packCount) || 0);
    const remaining = Math.max(0, maxTotal - cur);
    const cappedPack = Math.min(totalInPack, maxPack);
    const truncated = totalInPack > maxPack;
    const willOverflow = cappedPack > remaining;
    const importCount = Math.min(cappedPack, remaining);
    let warning = "";
    if (remaining === 0) {
      warning = `My Stickers is full (${maxTotal}/${maxTotal}). Delete some stickers before importing.`;
    } else if (willOverflow) {
      warning = `Only ${remaining} slot${remaining === 1 ? "" : "s"} left in My Stickers (${cur}/${maxTotal}). Importing first ${importCount} stickers only.`;
    } else if (truncated) {
      warning = `WhatsApp allows up to ${maxPack} stickers per pack. Importing first ${maxPack} of ${totalInPack}.`;
    }
    return { importCount, remaining, truncated, willOverflow, warning };
  }

  function isGifSticker(item) {
    if (!item) return false;
    if (String(item.type || "").toLowerCase() === "gif") return true;
    const u = String(item.imageUrl || item.image || item.file || "").split("?")[0].toLowerCase();
    return u.endsWith(".gif");
  }

  function sanitizeLabel(raw, fallback = "Sticker") {
    const s = String(raw || "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 64);
    return s || fallback;
  }

  function normalizePackSearchTag(raw) {
    return String(raw || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/g, "");
  }

  const SSAddons = (window.SSAddons = window.SSAddons || {});
  SSAddons.normal = {
    computePackCapacity,
    isGifSticker,
    sanitizeLabel,
    normalizePackSearchTag,
  };

  // DOM boot (skipped cleanly in Node VM unit tests)
  const root = document.getElementById("sectionNormal");
  if (!root || !window.SSBridge) return;

  const $ = (id) => document.getElementById(id);
  const { call: nativeCall, on: onNativeEvent } = window.SSBridge;

  const ns = {
    subtab: "memes", // "memes" | "packs" (local import now lives inside Create -> Silent Sticker)
    packTag: "trending",
    packPage: 1,
    packNextPage: null,
    selectedPackId: localStorage.getItem("ss_last_pack") || "",
    packs: [],
    totalSaved: 0,
    memesLoaded: false,
    packsLoaded: false,
    importing: false,
    localPicked: null, // { localUrl, cacheFileName, filename, mimeType, kind }
    localFit: "ajustar",
    activePackDetail: null,
    lastImportedPack: null,
    activeStatusId: "nsStatus",
    lastSavedPreferStatic: true,
  };

  function scrollAddonTop() {
    const shell = root.querySelector(".addon-shell");
    if (shell) shell.scrollTop = 0;
  }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function setStatus(id, msg, tone = "") {
    const box = $(id);
    if (!box) return;
    box.textContent = msg || "";
    box.classList.toggle("hidden", !msg);
    box.className = "addon-banner" + (tone ? " addon-banner--" + tone : "") + (msg ? "" : " hidden");
  }

  function showQuickWaBar(barId, titleId, stickerName, preferStatic) {
    ns.lastSavedPreferStatic = Boolean(preferStatic);
    const titleEl = $(titleId);
    if (titleEl) titleEl.textContent = `Saved "${sanitizeLabel(stickerName)}"`;
    $(barId)?.classList.remove("hidden");
  }

  async function saveToWhatsAppFromAddon(btn, statusId) {
    if (!btn) return;
    btn.disabled = true;
    try {
      const res = await nativeCall("saveToWhatsAppTray", [ns.selectedPackId || "", Boolean(ns.lastSavedPreferStatic)]);
      setStatus(statusId, res.message || "Saved to WhatsApp Sticker Tray", "ok");
      window.SSBridge?.showToast?.(res.message || "Saved to WhatsApp Sticker Tray");
    } catch (e) {
      if (e.name !== "AbortError") setStatus(statusId, e.message || "Could not open WhatsApp sticker importer", "err");
    } finally {
      btn.disabled = false;
    }
  }

  async function refreshPacks() {
    try {
      const res = await nativeCall("listStickers", []);
      ns.packs = Array.isArray(res.packs) ? res.packs : [];
      ns.totalSaved = Array.isArray(res.stickers) ? res.stickers.length : 0;
      renderPackSelect();
    } catch (_) {
      // Keep UI usable offline/during early load
    }
  }

  function renderPackSelect() {
    if (ns.selectedPackId && !ns.packs.some((p) => p.id === ns.selectedPackId)) {
      ns.selectedPackId = "";
    }
    const found = ns.packs.find((p) => p.id === ns.selectedPackId);
    const label = found ? `Pack: ${found.name}` : "Pack: All";
    document.querySelectorAll(".pack-chip-text").forEach((elNode) => {
      elNode.textContent = label;
    });
  }

  function openTargetPackPicker() {
    if (!window.SSBridge?.openPackPicker) return;
    window.SSBridge.openPackPicker({
      mode: "select",
      current: ns.selectedPackId,
      onDone: async (pid) => {
        ns.selectedPackId = pid || "";
        if (ns.selectedPackId) localStorage.setItem("ss_last_pack", ns.selectedPackId);
        else localStorage.removeItem("ss_last_pack");
        await refreshPacks();
      },
    });
  }

  // ---- Silent 512x512 animated WebP encoder (uses WAAS._internals without modifying convert.js) ----
  function makeChunk(fourcc, data) {
    const out = new Uint8Array(8 + data.length + (data.length & 1));
    for (let i = 0; i < 4; i++) out[i] = fourcc.charCodeAt(i);
    new DataView(out.buffer).setUint32(4, data.length, true);
    out.set(data, 8);
    return out;
  }

  function concatBytes(parts) {
    const len = parts.reduce((a, p) => a + p.length, 0);
    const out = new Uint8Array(len);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }

  async function blobToBase64(blob) {
    const buf = new Uint8Array(await blob.arrayBuffer());
    const CHUNK = 0x4000;
    let bin = "";
    for (let i = 0; i < buf.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, buf.subarray(i, i + CHUNK));
    }
    return btoa(bin);
  }

  async function encodeCanvasFrame(canvas, quality) {
    const internals = window.WAAS?._internals;
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("WebP encoding failed"))), "image/webp", quality);
    });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const parts = internals.readChunks(bytes).filter((c) => c.fourcc === "ALPH" || c.fourcc === "VP8 " || c.fourcc === "VP8L");
    if (!parts.some((c) => c.fourcc === "VP8 " || c.fourcc === "VP8L")) {
      throw new Error("Encoded frame missing WebP payload");
    }
    return {
      payload: concatBytes(parts.map((c) => makeChunk(c.fourcc, c.data))),
      hasAlpha: parts.some((c) => c.fourcc === "ALPH" || c.fourcc === "VP8L"),
    };
  }

  async function encodeSilentAnimatedWebpFromFile(file, kind, fitMode, onProgress) {
    // Prefer WAAS's high-FPS (24–30 fps) hardware playback pipeline when available!
    if (window.WAAS?.analyze && window.WAAS?.create && window.WAAS?.release) {
      let dur = 5;
      if (kind === "video" && window.WAAS.probeVideo) {
        try {
          const p = await window.WAAS.probeVideo(file);
          if (Number.isFinite(p?.duration) && p.duration > 0) dur = Math.min(6, p.duration);
        } catch (_) {}
      }
      const an = await window.WAAS.analyze({
        visual: { kind, file, start: 0, dur },
        audio: null,
        mode: fitMode === "recortar" ? "recortar" : "ajustar",
        onProgress: (msg) => onProgress?.(msg),
      });
      try {
        const pick = an.auto || { side: ANIM_SIDE, fps: 24 };
        const res = await window.WAAS.create(an, {
          side: pick.side,
          fps: pick.fps,
          packName: "SoundSticker",
          publisher: "SoundSticker",
          onProgress: (msg) => onProgress?.(msg),
        });
        return { webpBlob: res.webp, bytes: res.info.webpBytes, frames: res.info.cuadros, fps: res.info.fps };
      } finally {
        window.WAAS.release(an);
      }
    }
    const internals = window.WAAS?._internals;
    if (!internals?.buildAnimatedWebp || !internals?.computeDrawRect || !internals?.readChunks || !internals?.exifWhatsApp) {
      throw new Error("Sticker encoder not available");
    }
    const canvas = document.createElement("canvas");
    canvas.width = ANIM_SIDE;
    canvas.height = ANIM_SIDE;
    const ctx = canvas.getContext("2d");

    const drawBitmaps = [];
    const durations = [];

    if (kind === "gif" && typeof ImageDecoder !== "undefined") {
      const decType = file.type || "image/gif";
      const supported = typeof ImageDecoder.isTypeSupported === "function"
        ? await ImageDecoder.isTypeSupported(decType).catch(() => false)
        : true;
      if (supported) {
        const dec = new ImageDecoder({ data: await file.arrayBuffer(), type: decType });
        try {
          await dec.completed;
          await dec.tracks.ready;
          const track = dec.tracks.selectedTrack;
          const totalFrames = Math.min(track?.frameCount || 1, 90);
          const step = Math.max(1, Math.ceil(totalFrames / 24));
          for (let i = 0; i < totalFrames; i += step) {
            onProgress?.(`Reading frame ${drawBitmaps.length + 1}…`);
            const res = await dec.decode({ frameIndex: i });
            const img = res.image;
            try {
              const bmp = await createImageBitmap(img);
              const baseMs = img.duration != null ? img.duration / 1000 : 0;
              const durMs = Math.max(40, Math.round((baseMs > 10 ? baseMs : 100) * step));
              drawBitmaps.push(bmp);
              durations.push(durMs);
            } finally {
              img.close();
            }
            if (drawBitmaps.length >= 24) break;
          }
        } finally {
          dec.close();
        }
      }
    }
    if (!drawBitmaps.length) {
      // Video (or GIF fallback via <video>)
      const url = URL.createObjectURL(file);
      const v = document.createElement("video");
      v.muted = true;
      v.playsInline = true;
      v.preload = "auto";
      v.src = url;
      try {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("Timed out reading media file")), 8000);
          v.onloadedmetadata = () => { clearTimeout(timer); resolve(); };
          v.onerror = () => { clearTimeout(timer); reject(new Error("Could not read video file")); };
        });
        const rawDur = v.duration;
        const maxDur = Number.isFinite(rawDur) && rawDur > 0 ? Math.min(rawDur, 5) : 3;
        const count = Math.max(4, Math.min(20, Math.round(maxDur * 6)));
        const stepSec = maxDur / count;
        for (let i = 0; i < count; i++) {
          onProgress?.(`Capturing frame ${i + 1}/${count}…`);
          const target = Math.min(maxDur, Math.max(0.01, i * stepSec));
          if (Math.abs(v.currentTime - target) > 0.005 || v.readyState < 2) {
            await new Promise((r) => {
              const timer = setTimeout(() => { v.onseeked = null; r(); }, 1500);
              v.onseeked = () => { clearTimeout(timer); v.onseeked = null; r(); };
              v.currentTime = target;
            });
          }
          if (v.readyState < 2) continue;
          const bmp = await createImageBitmap(v);
          drawBitmaps.push(bmp);
          durations.push(Math.max(40, Math.round(stepSec * 1000)));
        }
      } finally {
        v.onloadedmetadata = null;
        v.onerror = null;
        v.onseeked = null;
        v.removeAttribute("src");
        v.load();
        URL.revokeObjectURL(url);
      }
    }

    if (!drawBitmaps.length) throw new Error("No frames could be decoded");
    const exif = internals.exifWhatsApp({ "sticker-pack-name": "SoundSticker", "sticker-pack-publisher": "SoundSticker" });
    const qualities = [0.68, 0.52, 0.38, 0.26, 0.16];
    let bestBytes = null;
    try {
      for (const q of qualities) {
        onProgress?.(`Encoding 512×512 WebP (q=${Math.round(q * 100)})…`);
        const frames = [];
        for (let i = 0; i < drawBitmaps.length; i++) {
          const bmp = drawBitmaps[i];
          const rect = internals.computeDrawRect(bmp.width, bmp.height, fitMode, ANIM_SIDE, null);
          ctx.clearRect(0, 0, ANIM_SIDE, ANIM_SIDE);
          ctx.drawImage(bmp, rect.sx, rect.sy, rect.sw, rect.sh, rect.dx, rect.dy, rect.dw, rect.dh);
          const enc = await encodeCanvasFrame(canvas, q);
          frames.push({ payload: enc.payload, hasAlpha: enc.hasAlpha, durationMs: durations[i] });
        }
        const webp = internals.buildAnimatedWebp(frames, exif, ANIM_SIDE);
        bestBytes = webp;
        if (webp.length <= MAX_ANIM_BYTES) {
          return { webpBlob: new Blob([webp], { type: "image/webp" }), bytes: webp.length, frames: frames.length };
        }
      }
      throw new Error(`Animated sticker is too large (${Math.round((bestBytes?.length || 0) / 1000)} KB, max 500 KB). Try a shorter clip.`);
    } finally {
      drawBitmaps.forEach((b) => b.close?.());
    }
  }

  async function saveCachedSticker(cacheFileName, title, isAnimated, localUrl, mimeType, fitMode = "ajustar") {
    const label = sanitizeLabel(title, "Sticker");
    const safeFit = fitMode === "recortar" ? "recortar" : "ajustar";
    if (!isAnimated) {
      const res = await nativeCall("saveStaticStickerFromCache", [cacheFileName, label, ns.selectedPackId, safeFit]);
      await refreshPacks();
      return res;
    }
    const fetchRes = await fetch(localUrl);
    if (!fetchRes.ok) throw new Error("Could not read cached animation");
    const blob = await fetchRes.blob();
    const kind = (mimeType || blob.type || "").includes("gif") ? "gif" : "video";
    const file = new File([blob], label + (kind === "gif" ? ".gif" : ".mp4"), { type: mimeType || blob.type });
    const enc = await encodeSilentAnimatedWebpFromFile(file, kind, safeFit, (msg) => {
      setStatus(ns.activeStatusId || "nsStatus", msg);
    });
    const b64 = await blobToBase64(enc.webpBlob);
    const info = JSON.stringify({
      tipo: kind,
      ajuste: safeFit,
      lado: ANIM_SIDE,
      cuadros: enc.frames,
      isAnimated: true,
      webpBytes: enc.bytes,
      oggBytes: 0,
      source: "regular",
    });
    const res = await nativeCall("saveSticker", [label, b64, "", info, "", "", ns.selectedPackId]);
    await refreshPacks();
    return res;
  }

  // ---- Subtab switching (Explore: Memes | Packs) ----
  function switchSubtab(tab) {
    const safeTab = tab === "packs" ? "packs" : "memes";
    ns.subtab = safeTab;
    root.querySelectorAll("[data-ns-tab]").forEach((btn) => {
      const on = btn.dataset.nsTab === safeTab;
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    $("nsPanelMemes").classList.toggle("hidden", safeTab !== "memes");
    $("nsPanelPacks").classList.toggle("hidden", safeTab !== "packs");
    setStatus("nsStatus", "");
    if (safeTab === "memes" && !ns.memesLoaded) loadMemes("");
    if (safeTab === "packs" && !ns.packsLoaded) loadPacks(ns.packTag, 1);
  }

  // ---- Local Import (Progressive Disclosure inside Create -> Silent Sticker) ----
  function renderLocalPreview() {
    const pickCard = $("nsPickLocalBtn");
    const pickedArea = $("nsLocalPickedArea");
    const wrap = $("nsLocalPreview");
    const saveBtn = $("nsLocalSaveBtn");
    const capBtn = $("nsLocalCaptionBtn");
    if (!ns.localPicked) {
      if (pickCard) pickCard.classList.remove("hidden");
      if (pickedArea) pickedArea.classList.add("hidden");
      wrap.classList.add("hidden");
      saveBtn.disabled = true;
      if (capBtn) capBtn.classList.add("hidden");
      return;
    }
    if (pickCard) pickCard.classList.add("hidden");
    if (pickedArea) pickedArea.classList.remove("hidden");
    wrap.classList.remove("hidden");
    wrap.replaceChildren();
    const isVid = ns.localPicked.kind === "video";
    const isStaticImg = ns.localPicked.kind === "image";
    const media = document.createElement(isVid ? "video" : "img");
    media.className = isVid ? "ns-preview-vid" : "ns-preview-img";
    media.src = ns.localPicked.localUrl;
    if (isVid) {
      media.muted = true;
      media.loop = true;
      media.autoplay = true;
      media.playsInline = true;
    }
    wrap.appendChild(media);
    const kindLabel = isVid ? "Animated video · 512×512" : ns.localPicked.kind === "gif" ? "Animated GIF · 512×512" : "Static photo · 512×512";
    wrap.appendChild(el("div", "ns-pack-card-title", ns.localPicked.filename));
    wrap.appendChild(el("div", "addon-sub", kindLabel));
    saveBtn.disabled = false;
    if (capBtn) capBtn.classList.toggle("hidden", !isStaticImg);
  }

  async function openLocalCaptionEditor() {
    if (!ns.localPicked || ns.localPicked.kind !== "image") return;
    if (!SSAddons.captionEditor?.open) {
      setStatus("nsLocalStatus", "Caption editor unavailable", "err");
      return;
    }
    const btn = $("nsLocalCaptionBtn");
    btn.disabled = true;
    try {
      const title = $("nsLocalTitle").value || ns.localPicked.filename.replace(/\.[^.]+$/, "");
      await SSAddons.captionEditor.open({
        localUrl: ns.localPicked.localUrl,
        title,
        fitMode: ns.localFit,
        source: "local_caption",
        packId: ns.selectedPackId,
        onPackChange: async (pid) => {
          ns.selectedPackId = pid || "";
          await refreshPacks();
        },
        onSaved: async (savedLabel) => {
          await refreshPacks();
          setStatus("nsLocalStatus", "");
          showQuickWaBar("nsLocalWaBar", "nsLocalWaTitle", savedLabel, true);
          window.SSBridge?.showToast?.(`Saved "${savedLabel}"`);
        },
      });
    } catch (e) {
      setStatus("nsLocalStatus", e.message || "Could not open caption editor", "err");
    } finally {
      btn.disabled = false;
    }
  }

  async function pickLocalRegularMedia() {
    try {
      const res = await nativeCall("pickLocalMedia", ["image/*,video/*"]);
      const mime = String(res.mimeType || "").toLowerCase();
      const name = String(res.filename || "").toLowerCase();
      const kind = mime.startsWith("video/") ? "video" : (mime.includes("gif") || name.endsWith(".gif")) ? "gif" : "image";
      ns.localPicked = {
        localUrl: res.localUrl,
        cacheFileName: res.cacheFileName,
        filename: res.filename || "media",
        mimeType: res.mimeType || "",
        kind,
      };
      $("nsLocalTitle").value = sanitizeLabel(res.filename.replace(/\.[^.]+$/, ""), "My Sticker");
      renderLocalPreview();
      setStatus("nsLocalStatus", "");
    } catch (e) {
      if (e.name !== "AbortError") setStatus("nsLocalStatus", e.message || "Could not open file", "err");
    }
  }

  async function saveLocalPicked() {
    if (!ns.localPicked) return;
    const btn = $("nsLocalSaveBtn");
    btn.disabled = true;
    setStatus("nsLocalStatus", "Converting to WhatsApp sticker…");
    try {
      ns.activeStatusId = "nsLocalStatus";
      const isAnim = ns.localPicked.kind === "gif" || ns.localPicked.kind === "video";
      const title = $("nsLocalTitle").value || ns.localPicked.filename;
      await saveCachedSticker(ns.localPicked.cacheFileName, title, isAnim, ns.localPicked.localUrl, ns.localPicked.mimeType, ns.localFit);
      const clean = sanitizeLabel(title);
      setStatus("nsLocalStatus", "");
      showQuickWaBar("nsLocalWaBar", "nsLocalWaTitle", clean, !isAnim);
      window.SSBridge?.showToast?.(`Saved "${clean}"`);
    } catch (e) {
      setStatus("nsLocalStatus", e.message || "Failed to save sticker", "err");
    } finally {
      ns.activeStatusId = "nsStatus";
      btn.disabled = false;
    }
  }

  // ---- Meme Templates & Online Sticker Search ----
  async function loadMemes(query) {
    ns.memesLoaded = true;
    const grid = $("nsMemeGrid");
    grid.replaceChildren();
    setStatus("nsStatus", query ? `Searching "${query}"…` : "Loading trending meme templates…");
    try {
      const [memeRes, stickerRes] = await Promise.all([
        nativeCall("searchMemeTemplates", [query || ""]),
        query ? nativeCall("searchOnlineStickers", [query]).catch(() => ({ items: [] })) : Promise.resolve({ items: [] }),
      ]);
      const memes = Array.isArray(memeRes.items) ? memeRes.items : [];
      const stickers = Array.isArray(stickerRes.items) ? stickerRes.items : [];
      setStatus("nsStatus", "");
      if (!memes.length && !stickers.length) {
        setStatus("nsStatus", "No templates or stickers found. Try another keyword.", "warn");
        return;
      }

      for (const item of memes) {
        grid.appendChild(buildTile({
          name: item.name,
          imageUrl: item.imageUrl,
          badge: "MEME",
          sourceKind: "meme",
          isAnimated: false,
        }));
      }
      for (const item of stickers) {
        const anim = isGifSticker(item);
        grid.appendChild(buildTile({
          name: item.name,
          imageUrl: item.imageUrl,
          badge: anim ? "GIF" : "STK",
          sourceKind: "sticker",
          isAnimated: anim,
        }));
      }
    } catch (e) {
      setStatus("nsStatus", e.message || "Failed to load templates", "err");
    }
  }

  function buildTile(item) {
    const btn = el("button", "ns-tile");
    btn.type = "button";
    const wrap = el("div", "ns-tile-thumb-wrap");
    const img = el("img", "ns-tile-thumb");
    img.src = item.imageUrl;
    img.alt = item.name;
    img.loading = "lazy";
    wrap.appendChild(img);
    if (item.badge) wrap.appendChild(el("span", "ns-badge", item.badge));
    btn.appendChild(wrap);
    btn.appendChild(el("span", "ns-tile-name", item.name));
    btn.addEventListener("click", () => {
      if (item.sourceKind === "meme") openMemeCaptionEditor(item, btn);
      else saveOnlineItem(item, btn);
    });
    return btn;
  }

  async function saveOnlineItem(item, tileBtn) {
    tileBtn.disabled = true;
    setStatus("nsStatus", `Saving "${item.name}"…`);
    try {
      const dl = await nativeCall("downloadImageToCache", [item.imageUrl, item.name, item.sourceKind]);
      await saveCachedSticker(dl.cacheFileName, item.name, item.isAnimated, dl.localUrl, dl.mimeType, "ajustar");
      setStatus("nsStatus", "");
      showQuickWaBar("nsQuickWaBar", "nsQuickWaTitle", item.name, !item.isAnimated);
      window.SSBridge?.showToast?.(`Saved "${item.name}"`);
    } catch (e) {
      setStatus("nsStatus", e.message || "Could not save sticker", "err");
    } finally {
      tileBtn.disabled = false;
    }
  }

  // ---- Meme Caption Editor (shared caption-editor.js module) ----
  async function openMemeCaptionEditor(item, tileBtn) {
    if (!SSAddons.captionEditor?.open) {
      setStatus("nsStatus", "Caption editor unavailable", "err");
      return;
    }
    tileBtn.disabled = true;
    setStatus("nsStatus", `Opening "${item.name}"…`);
    try {
      const dl = await nativeCall("downloadImageToCache", [item.imageUrl, item.name, "meme"]);
      setStatus("nsStatus", "");
      await SSAddons.captionEditor.open({
        localUrl: dl.localUrl,
        title: item.name,
        fitMode: "ajustar",
        source: "meme_caption",
        packId: ns.selectedPackId,
        onPackChange: async (pid) => {
          ns.selectedPackId = pid || "";
          await refreshPacks();
        },
        onSaved: async (savedLabel) => {
          await refreshPacks();
          setStatus("nsStatus", "");
          showQuickWaBar("nsQuickWaBar", "nsQuickWaTitle", savedLabel, true);
          window.SSBridge?.showToast?.(`Saved "${savedLabel}"`);
        },
      });
    } catch (e) {
      setStatus("nsStatus", e.message || "Could not open meme template", "err");
    } finally {
      tileBtn.disabled = false;
    }
  }

  // ---- Online Sticker Packs ----
  async function loadPacks(tag, page) {
    const rawTag = String(tag || "").trim();
    const safeTag = normalizePackSearchTag(rawTag) || "trending";
    const isPreset = safeTag === "trending" || safeTag === "latest";
    ns.packsLoaded = true;
    ns.packTag = safeTag;
    ns.packPage = page;
    $("nsPackDetail").classList.add("hidden");
    $("nsPackListWrap").classList.remove("hidden");
    if (page === 1) scrollAddonTop();
    root.querySelectorAll("[data-ns-pack-tag]").forEach((b) => {
      b.classList.toggle("on", b.dataset.nsPackTag === safeTag);
    });
    const clearBtn = $("nsPackSearchClearBtn");
    if (clearBtn) clearBtn.classList.toggle("hidden", isPreset && !$("nsPackSearchIn")?.value.trim());
    const list = $("nsPackList");
    if (page === 1) list.replaceChildren();
    setStatus("nsStatus", isPreset ? `Loading ${safeTag} sticker packs…` : `Searching "${rawTag || safeTag}" sticker packs…`);
    try {
      const res = await nativeCall("listOnlineStickerPacks", [safeTag, page]);
      if (res.tag) ns.packTag = normalizePackSearchTag(res.tag) || safeTag;
      ns.packNextPage = res.nextPage || null;
      const packs = Array.isArray(res.packs) ? res.packs : [];
      for (const p of packs) {
        list.appendChild(buildPackCard(p));
      }
      $("nsPacksMoreBtn").classList.toggle("hidden", !ns.packNextPage);
      if (!packs.length && page === 1) {
        setStatus("nsStatus", isPreset ? "No sticker packs found." : `No sticker packs found for "${rawTag || safeTag}".`, "warn");
      } else {
        setStatus("nsStatus", "");
      }
    } catch (e) {
      setStatus("nsStatus", e.message || "Could not load sticker packs", "err");
    }
  }

  function buildPackCard(pack) {
    const card = el("div", "ns-pack-card");
    const hdr = el("div", "ns-pack-card-hdr");
    const info = el("div", "grow");
    info.style.minWidth = "0";
    info.appendChild(el("div", "ns-pack-card-title", pack.name));
    info.appendChild(el("div", "addon-sub", `${pack.count} stickers`));
    hdr.appendChild(info);
    const openBtn = el("button", "btn btn--secondary btn--sm", "Open");
    openBtn.type = "button";
    openBtn.addEventListener("click", () => openPackDetail(pack.slug));
    hdr.appendChild(openBtn);
    card.appendChild(hdr);

    const strip = el("div", "ns-pack-strip");
    for (const url of (pack.previews || []).slice(0, 5)) {
      const img = el("img");
      img.src = url;
      img.alt = "";
      img.loading = "lazy";
      strip.appendChild(img);
    }
    card.appendChild(strip);
    return card;
  }

  function updatePackDetailControls(detail) {
    if (!detail) return;
    const staticCount = (detail.stickers || []).filter((s) => !isGifSticker(s)).length;
    const gifCount = Math.max(Number(detail.totalAnimatedCount) || 0, (detail.stickers || []).length - staticCount);
    $("nsDetailSub").textContent = gifCount > 0
      ? `${staticCount} static stickers ready (${gifCount} GIFs skipped for pack compatibility) · saves as new pack`
      : `${staticCount} stickers ready to import · saves as new pack`;
    const cap = computePackCapacity(ns.totalSaved, staticCount, MAX_TOTAL, MAX_PACK);
    setStatus("nsDetailWarn", cap.warning, cap.warning ? "warn" : "");
    $("nsImportPackBtn").disabled = ns.importing || cap.importCount === 0 || staticCount === 0;
    $("nsImportPackBtn").textContent = cap.importCount > 0 ? `Download pack (${cap.importCount})` : "Library full";
  }

  async function openPackDetail(slug) {
    setStatus("nsStatus", "Loading pack details…");
    try {
      await refreshPacks();
      const detail = await nativeCall("getOnlineStickerPack", [slug]);
      ns.activePackDetail = detail;
      ns.lastImportedPack = null;
      $("nsPackListWrap").classList.add("hidden");
      $("nsPackDetail").classList.remove("hidden");
      scrollAddonTop();
      $("nsDetailTitle").textContent = detail.name;
      updatePackDetailControls(detail);
      $("nsAddWaBtn").classList.add("hidden");
      $("nsImportProgressWrap").classList.add("hidden");

      const grid = $("nsDetailGrid");
      grid.replaceChildren();
      for (const s of (detail.stickers || [])) {
        const anim = isGifSticker(s);
        grid.appendChild(buildTile({
          name: s.name,
          imageUrl: s.imageUrl,
          badge: anim ? "GIF" : "",
          sourceKind: "sticker",
          isAnimated: anim,
        }));
      }
      setStatus("nsStatus", "");
    } catch (e) {
      setStatus("nsStatus", e.message || "Could not load pack", "err");
    }
  }

  async function importActivePack() {
    const detail = ns.activePackDetail;
    if (!detail || ns.importing) return;
    ns.importing = true;
    $("nsImportPackBtn").disabled = true;
    $("nsImportProgressWrap").classList.remove("hidden");
    $("nsImportBarIn").style.width = "0%";
    $("nsImportPhase").textContent = "Starting…";
    $("nsAddWaBtn").classList.add("hidden");
    try {
      // Always import full online packs into their own clean pack (never mix with existing Audio Stickers packs).
      const res = await nativeCall("importOnlineStickerPack", [detail.slug, "", detail.name]);
      await refreshPacks();
      if (res.cancelled) {
        if ((res.imported || 0) >= 3 && res.pack?.id) {
          ns.lastImportedPack = res.pack;
          $("nsAddWaBtn").classList.remove("hidden");
        }
        setStatus("nsStatus", `Import cancelled (${res.imported || 0} saved).`, "warn");
      } else {
        ns.lastImportedPack = res.pack;
        const notes = [];
        if (res.skippedAnimated) notes.push(`${res.skippedAnimated} GIFs skipped`);
        if (res.truncatedByCap) notes.push(`stopped at ${MAX_TOTAL}-sticker library limit`);
        const extra = notes.length ? ` (${notes.join(", ")})` : "";
        setStatus("nsStatus", `Imported ${res.imported} stickers into "${res.pack.name}"${extra}.`, res.truncatedByCap ? "warn" : "ok");
        if (res.imported >= 3) $("nsAddWaBtn").classList.remove("hidden");
      }
    } catch (e) {
      setStatus("nsStatus", e.message || "Pack import failed", "err");
    } finally {
      ns.importing = false;
      updatePackDetailControls(ns.activePackDetail);
      $("nsImportProgressWrap").classList.add("hidden");
    }
  }

  async function addImportedPackToWhatsApp() {
    if (!ns.lastImportedPack?.id) return;
    try {
      await nativeCall("addStickerPackToWhatsApp", [ns.lastImportedPack.id]);
      setStatus("nsStatus", `Opened WhatsApp to add "${ns.lastImportedPack.name}".`, "ok");
    } catch (e) {
      setStatus("nsStatus", e.message || "Could not add pack to WhatsApp", "err");
    }
  }

  // ---- Wire DOM listeners ----
  root.querySelectorAll("[data-ns-tab]").forEach((btn) => {
    btn.addEventListener("click", () => switchSubtab(btn.dataset.nsTab));
  });
  $("nsPackChipBtn")?.addEventListener("click", openTargetPackPicker);
  $("nsLocalPackChip")?.addEventListener("click", openTargetPackPicker);
  $("nsPickLocalBtn")?.addEventListener("click", pickLocalRegularMedia);
  $("nsLocalChangeBtn")?.addEventListener("click", pickLocalRegularMedia);
  $("nsLocalCaptionBtn")?.addEventListener("click", openLocalCaptionEditor);
  $("nsLocalSaveBtn")?.addEventListener("click", saveLocalPicked);
  $("nsLocalSaveWaBtn")?.addEventListener("click", () => saveToWhatsAppFromAddon($("nsLocalSaveWaBtn"), "nsLocalStatus"));
  $("nsQuickSaveWaBtn")?.addEventListener("click", () => saveToWhatsAppFromAddon($("nsQuickSaveWaBtn"), "nsStatus"));
  document.querySelectorAll("[data-ns-fit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      ns.localFit = btn.dataset.nsFit;
      document.querySelectorAll("[data-ns-fit]").forEach((b) => b.classList.toggle("on", b.dataset.nsFit === ns.localFit));
    });
  });

  const runMemeSearch = () => loadMemes($("nsSearchIn").value.trim());
  $("nsSearchBtn").addEventListener("click", runMemeSearch);
  $("nsSearchIn").addEventListener("keydown", (e) => { if (e.key === "Enter") runMemeSearch(); });

  const runPackSearch = () => {
    const q = $("nsPackSearchIn").value.trim();
    if (!q) {
      loadPacks("trending", 1);
      return;
    }
    loadPacks(q, 1);
  };
  $("nsPackSearchBtn").addEventListener("click", runPackSearch);
  $("nsPackSearchIn").addEventListener("keydown", (e) => { if (e.key === "Enter") runPackSearch(); });
  $("nsPackSearchIn").addEventListener("input", () => {
    $("nsPackSearchClearBtn").classList.toggle("hidden", !$("nsPackSearchIn").value.trim());
  });
  $("nsPackSearchClearBtn").addEventListener("click", () => {
    $("nsPackSearchIn").value = "";
    $("nsPackSearchClearBtn").classList.add("hidden");
    loadPacks("trending", 1);
  });

  root.querySelectorAll("[data-ns-pack-tag]").forEach((btn) => {
    btn.addEventListener("click", () => {
      $("nsPackSearchIn").value = "";
      $("nsPackSearchClearBtn").classList.add("hidden");
      loadPacks(btn.dataset.nsPackTag, 1);
    });
  });
  $("nsPacksMoreBtn").addEventListener("click", () => {
    if (ns.packNextPage) loadPacks(ns.packTag, ns.packNextPage);
  });
  $("nsDetailBackBtn").addEventListener("click", () => {
    $("nsPackDetail").classList.add("hidden");
    $("nsPackListWrap").classList.remove("hidden");
    scrollAddonTop();
  });
  $("nsImportPackBtn").addEventListener("click", importActivePack);
  $("nsCancelImportBtn").addEventListener("click", () => nativeCall("cancelStickerImport", []).catch(() => {}));
  $("nsAddWaBtn").addEventListener("click", addImportedPackToWhatsApp);

  onNativeEvent("packImportProgress", (d) => {
    const pct = d.total > 0 ? Math.min(100, Math.round((d.current / d.total) * 100)) : 0;
    $("nsImportBarIn").style.width = `${pct}%`;
    $("nsImportPhase").textContent = d.phase || `${d.current}/${d.total}`;
  });

  SSAddons.refreshPacks = refreshPacks;
  SSAddons.onNormalShown = () => {
    refreshPacks();
    if (ns.subtab === "memes" && !ns.memesLoaded) loadMemes("");
    if (ns.subtab === "packs" && !ns.packsLoaded) loadPacks(ns.packTag, 1);
  };
  refreshPacks();
})();
