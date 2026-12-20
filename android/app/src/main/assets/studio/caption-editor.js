// Reusable movable multi-text caption editor for Memes and locally imported static images.
// Exports pure helpers + open() on window.SSAddons.captionEditor.
(() => {
  const SIDE = 512;
  const MAX_STATIC_BYTES = 100_000;
  const MAX_LAYERS = 8;
  const QUALITY_STEPS = [0.88, 0.78, 0.68, 0.56, 0.44, 0.34, 0.24];
  const POS_PAD = 20;
  const TOUCH_PAD = 16;

  const FONT_STYLES = [
    { id: "meme", label: "Meme", weight: "900", family: 'Impact, "Arial Black", "sans-serif-black", sans-serif' },
    { id: "sans", label: "Sans", weight: "700", family: 'Roboto, "Segoe UI", system-ui, sans-serif' },
    { id: "condensed", label: "Narrow", weight: "700", family: '"sans-serif-condensed", "Roboto Condensed", "Arial Narrow", sans-serif' },
    { id: "serif", label: "Serif", weight: "700", family: '"Noto Serif", Georgia, "Times New Roman", serif' },
    { id: "mono", label: "Mono", weight: "700", family: '"Roboto Mono", "Courier New", monospace' },
    { id: "casual", label: "Casual", weight: "700", family: 'casual, "Comic Sans MS", "Trebuchet MS", sans-serif' },
    { id: "cursive", label: "Script", weight: "700", family: 'cursive, "Brush Script MT", serif' },
  ];

  function resolveFontStyle(fontId) {
    return FONT_STYLES.find((f) => f.id === fontId) || FONT_STYLES[0];
  }

  function clampCaptionFontSize(raw) {
    const n = Number(raw);
    if (!Number.isFinite(n)) return 44;
    return Math.max(24, Math.min(72, Math.round(n)));
  }

  function clampLayerPos(x, y, side = SIDE, pad = POS_PAD) {
    const max = Math.max(pad, side - pad);
    const nx = Number.isFinite(Number(x)) ? Number(x) : side / 2;
    const ny = Number.isFinite(Number(y)) ? Number(y) : side / 2;
    return {
      x: Math.max(pad, Math.min(max, Math.round(nx))),
      y: Math.max(pad, Math.min(max, Math.round(ny))),
    };
  }

  function nextLayerPosition(index, side = SIDE) {
    const i = Math.max(0, Number(index) || 0);
    if (i === 0) return { x: Math.round(side / 2), y: Math.round(side * 0.16) };
    if (i === 1) return { x: Math.round(side / 2), y: Math.round(side * 0.84) };
    if (i === 2) return { x: Math.round(side / 2), y: Math.round(side * 0.5) };
    const drift = ((i - 2) % 2 === 0 ? 1 : -1) * Math.min(90, 28 * Math.ceil((i - 2) / 2));
    return clampLayerPos(side / 2 + drift, side * 0.5 + drift * 0.8, side, 48);
  }

  function wrapCaptionLines(text, maxWidth, measureFn, maxLines = 4) {
    const raw = String(text || "").replace(/\r\n?/g, "\n").trim();
    if (!raw) return [];
    const safeMaxW = Math.max(1, Number(maxWidth) || 460);
    const measure = typeof measureFn === "function" ? measureFn : (s) => s.length * 12;
    const lines = [];
    for (const para of raw.split("\n")) {
      const words = para.trim().split(/\s+/).filter(Boolean);
      if (!words.length) continue;
      let current = "";
      for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (measure(candidate) <= safeMaxW) {
          current = candidate;
          continue;
        }
        if (current) {
          lines.push(current);
          current = "";
        }
        if (measure(word) <= safeMaxW) {
          current = word;
        } else {
          let chunk = "";
          for (const ch of word) {
            const next = chunk + ch;
            if (chunk && measure(next) > safeMaxW) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk = next;
            }
          }
          if (chunk) current = chunk;
        }
        if (lines.length >= maxLines) break;
      }
      if (current && lines.length < maxLines) lines.push(current);
      if (lines.length >= maxLines) break;
    }
    return lines.slice(0, maxLines);
  }

  function hitTestLayer(layers, px, py, boundsById, touchPad = TOUCH_PAD) {
    if (!Array.isArray(layers) || !boundsById) return null;
    for (let i = layers.length - 1; i >= 0; i--) {
      const layer = layers[i];
      const b = boundsById[layer.id];
      if (!b) continue;
      if (
        px >= b.left - touchPad &&
        px <= b.right + touchPad &&
        py >= b.top - touchPad &&
        py <= b.bottom + touchPad
      ) {
        return layer.id;
      }
    }
    return null;
  }

  function sanitizeLabel(raw, fallback = "Sticker") {
    const s = String(raw || "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 64);
    return s || fallback;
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

  function computeStaticDrawRect(srcW, srcH, fitMode, side) {
    const internals = window.WAAS?._internals;
    if (internals?.computeDrawRect) {
      return internals.computeDrawRect(srcW, srcH, fitMode, side, null);
    }
    const scale = fitMode === "recortar"
      ? Math.max(side / srcW, side / srcH)
      : Math.min(side / srcW, side / srcH);
    const dw = srcW * scale;
    const dh = srcH * scale;
    return { sx: 0, sy: 0, sw: srcW, sh: srcH, dx: (side - dw) / 2, dy: (side - dh) / 2, dw, dh };
  }

  const SSAddons = (window.SSAddons = window.SSAddons || {});
  const api = (SSAddons.captionEditor = {
    FONT_STYLES,
    MAX_LAYERS,
    resolveFontStyle,
    clampCaptionFontSize,
    clampLayerPos,
    nextLayerPosition,
    wrapCaptionLines,
    hitTestLayer,
    open: () => Promise.reject(new Error("Caption editor not ready")),
  });

  // DOM boot (skipped cleanly in Node VM unit tests)
  const modal = document.getElementById("nsCaptionModal");
  if (!modal || !window.SSBridge) return;

  const $ = (id) => document.getElementById(id);
  const { call: nativeCall, on: onNativeEvent } = window.SSBridge;

  const state = {
    open: false,
    saving: false,
    img: null,
    title: "Sticker",
    fitMode: "ajustar",
    source: "meme_caption",
    packId: "",
    packLabel: "No pack (All)",
    onSaved: null,
    onPackChange: null,
    tool: "text", // "text" | "style" | "frame"
    layers: [],
    activeId: null,
    nextSeq: 1,
    boundsById: {},
    drag: null, // { id, pointerId, offsetX, offsetY }
  };

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function setStatus(msg, tone = "") {
    const box = $("nsCapStatus");
    if (!box) return;
    box.textContent = msg || "";
    box.className = "addon-banner" + (tone ? " addon-banner--" + tone : "") + (msg ? "" : " hidden");
  }

  function activeLayer() {
    return state.layers.find((l) => l.id === state.activeId) || null;
  }

  function makeLayer(index, seedText = "") {
    const pos = nextLayerPosition(index, SIDE);
    return {
      id: `txt_${state.nextSeq++}`,
      text: seedText,
      x: pos.x,
      y: pos.y,
      fontSize: 44,
      color: "#ffffff",
      outline: true,
      fontId: "meme",
    };
  }

  function buildFontChips() {
    const row = $("nsCapFontRow");
    if (!row) return;
    row.replaceChildren();
    for (const f of FONT_STYLES) {
      const btn = el("button", "ns-cap-font-chip", f.label);
      btn.type = "button";
      btn.dataset.nsCapFont = f.id;
      btn.style.fontFamily = f.family;
      btn.style.fontWeight = f.weight;
      btn.addEventListener("click", () => {
        const layer = activeLayer();
        if (!layer) return;
        layer.fontId = f.id;
        syncControls();
        renderCanvas(true);
      });
      row.appendChild(btn);
    }
  }

  function renderLayerPills() {
    const wrap = $("nsCapLayers");
    if (!wrap) return;
    wrap.replaceChildren();
    state.layers.forEach((layer, idx) => {
      const snippet = layer.text.replace(/\s+/g, " ").trim();
      const short = snippet.length > 14 ? `${snippet.slice(0, 13)}…` : snippet;
      const label = short ? `${idx + 1}. ${short}` : `Text ${idx + 1}`;
      const pill = el("button", "ns-cap-pill" + (layer.id === state.activeId ? " on" : ""), label);
      pill.type = "button";
      pill.addEventListener("click", () => {
        state.activeId = layer.id;
        syncControls();
        renderCanvas(true);
      });
      wrap.appendChild(pill);
    });
    const addBtn = $("nsCapAddLayerBtn");
    if (addBtn) addBtn.disabled = state.layers.length >= MAX_LAYERS;
    const delBtn = $("nsCapDeleteLayerBtn");
    if (delBtn) delBtn.disabled = state.layers.length === 0 || !activeLayer();
  }

  function syncControls() {
    renderLayerPills();
    const layer = activeLayer();
    const hasLayer = Boolean(layer);
    const textIn = $("nsCapTextIn");
    const sizeIn = $("nsCapSizeIn");
    const outlineBtn = $("nsCapOutlineBtn");
    textIn.disabled = !hasLayer;
    sizeIn.disabled = !hasLayer;
    outlineBtn.disabled = !hasLayer;
    if (layer) {
      if (textIn.value !== layer.text) textIn.value = layer.text;
      sizeIn.value = String(layer.fontSize);
      $("nsCapSizeVal").textContent = `${layer.fontSize} px`;
      outlineBtn.setAttribute("aria-pressed", String(layer.outline));
      outlineBtn.classList.toggle("on", Boolean(layer.outline));
      outlineBtn.textContent = layer.outline ? "Outline: On" : "Outline: Off";
      modal.querySelectorAll("[data-ns-cap-color]").forEach((b) => {
        b.disabled = false;
        b.classList.toggle("on", b.dataset.nsCapColor === layer.color);
      });
      modal.querySelectorAll("[data-ns-cap-font]").forEach((b) => {
        b.disabled = false;
        b.classList.toggle("on", b.dataset.nsCapFont === layer.fontId);
      });
    } else {
      textIn.value = "";
      $("nsCapSizeVal").textContent = "44 px";
      outlineBtn.classList.remove("on");
      modal.querySelectorAll("[data-ns-cap-color]").forEach((b) => { b.disabled = true; b.classList.remove("on"); });
      modal.querySelectorAll("[data-ns-cap-font]").forEach((b) => { b.disabled = true; b.classList.remove("on"); });
    }
    modal.querySelectorAll("[data-ns-cap-fit]").forEach((b) => {
      b.classList.toggle("on", b.dataset.nsCapFit === state.fitMode);
    });
    const packVal = $("nsCapPackVal");
    if (packVal) packVal.textContent = state.packLabel || "No pack (All)";
  }

  function setCapTool(tool) {
    const safe = tool === "style" || tool === "frame" ? tool : "text";
    state.tool = safe;
    modal.querySelectorAll("[data-cap-tool]").forEach((btn) => {
      const on = btn.dataset.capTool === safe;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    $("capPanelText")?.classList.toggle("hidden", safe !== "text");
    $("capPanelStyle")?.classList.toggle("hidden", safe !== "style");
    $("capPanelFrame")?.classList.toggle("hidden", safe !== "frame");
  }

  async function syncPackLabel() {
    if (!state.packId) {
      state.packLabel = "No pack (All)";
      const packVal = $("nsCapPackVal");
      if (packVal) packVal.textContent = state.packLabel;
      return;
    }
    try {
      const res = await nativeCall("listStickers", []);
      const found = (res.packs || []).find((p) => p.id === state.packId);
      state.packLabel = found ? found.name : "No pack (All)";
    } catch (_) {
      state.packLabel = "Selected pack";
    }
    const packVal = $("nsCapPackVal");
    if (packVal) packVal.textContent = state.packLabel;
  }

  function renderCanvas(showSelection = true) {
    const canvas = $("nsCaptionCanvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, SIDE, SIDE);

    const img = state.img;
    if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
      const r = computeStaticDrawRect(img.naturalWidth, img.naturalHeight, state.fitMode, SIDE);
      ctx.drawImage(img, r.sx, r.sy, r.sw, r.sh, r.dx, r.dy, r.dw, r.dh);
    }

    const bounds = {};
    for (const layer of state.layers) {
      const font = resolveFontStyle(layer.fontId);
      const fontSize = clampCaptionFontSize(layer.fontSize);
      const lineHeight = Math.round(fontSize * 1.15);
      const maxWidth = SIDE - 36;
      ctx.font = `${font.weight} ${fontSize}px ${font.family}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineJoin = "round";
      ctx.miterLimit = 2;

      const lines = wrapCaptionLines(layer.text, maxWidth, (s) => ctx.measureText(s).width, 4);
      if (!lines.length) {
        if (showSelection && layer.id === state.activeId) {
          bounds[layer.id] = {
            left: layer.x - 68,
            right: layer.x + 68,
            top: layer.y - 24,
            bottom: layer.y + 24,
          };
        }
        continue;
      }

      const blockH = lines.length * lineHeight;
      const maxLineW = lines.reduce((acc, line) => Math.max(acc, ctx.measureText(line).width), 24);
      const topY = layer.y - blockH / 2 + lineHeight / 2;
      const strokeColor = layer.color === "#111111" ? "#ffffff" : "#111111";

      for (let i = 0; i < lines.length; i++) {
        const y = topY + i * lineHeight;
        const line = lines[i];
        if (layer.outline) {
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = Math.max(4, Math.round(fontSize * 0.16));
          ctx.strokeText(line, layer.x, y);
        }
        ctx.fillStyle = layer.color;
        ctx.fillText(line, layer.x, y);
      }

      const halfW = Math.min(SIDE / 2, maxLineW / 2 + 10);
      const halfH = blockH / 2 + 6;
      bounds[layer.id] = {
        left: layer.x - halfW,
        right: layer.x + halfW,
        top: layer.y - halfH,
        bottom: layer.y + halfH,
      };
    }

    state.boundsById = bounds;

    if (showSelection && state.activeId && bounds[state.activeId]) {
      const b = bounds[state.activeId];
      const rx = Math.max(4, b.left);
      const ry = Math.max(4, b.top);
      const rw = Math.max(24, Math.min(SIDE - 4, b.right) - rx);
      const rh = Math.max(24, Math.min(SIDE - 4, b.bottom) - ry);
      ctx.save();
      ctx.strokeStyle = "#d93a2f";
      ctx.lineWidth = 2.5;
      ctx.setLineDash([8, 6]);
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.setLineDash([]);
      // Subtle corner handles matching the focused editor mockup
      const h = 8;
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "#d93a2f";
      ctx.lineWidth = 2;
      for (const [cx, cy] of [[rx, ry], [rx + rw, ry], [rx, ry + rh], [rx + rw, ry + rh]]) {
        ctx.fillRect(cx - h / 2, cy - h / 2, h, h);
        ctx.strokeRect(cx - h / 2, cy - h / 2, h, h);
      }
      ctx.restore();
    }
  }

  function pointerToCanvas(canvas, evt) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: SIDE / 2, y: SIDE / 2 };
    return {
      x: ((evt.clientX - rect.left) / rect.width) * SIDE,
      y: ((evt.clientY - rect.top) / rect.height) * SIDE,
    };
  }

  function closeEditor() {
    if (!state.open && modal.classList.contains("hidden")) return;
    modal.classList.add("hidden");
    state.open = false;
    state.saving = false;
    state.drag = null;
    state.onSaved = null;
    state.onPackChange = null;
    state.boundsById = {};
    if (state.img) {
      state.img.onload = null;
      state.img.onerror = null;
      state.img.src = "";
      state.img = null;
    }
    setStatus("");
    document.body.classList.remove("perf-paused");
    try { window.AndroidStudio?.setBottomNavVisible?.(true); } catch (_) {}
  }

  async function openEditor(opts) {
    const img = new Image();
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Timed out loading image")), 10000);
      img.onload = () => { clearTimeout(timer); resolve(); };
      img.onerror = () => { clearTimeout(timer); reject(new Error("Could not load image")); };
      img.src = opts.localUrl;
    });

    state.open = true;
    state.saving = false;
    state.img = img;
    state.title = sanitizeLabel(opts.title, "Sticker");
    state.fitMode = opts.fitMode === "recortar" ? "recortar" : "ajustar";
    state.source = opts.source || "meme_caption";
    state.packId = opts.packId || "";
    state.onSaved = typeof opts.onSaved === "function" ? opts.onSaved : null;
    state.onPackChange = typeof opts.onPackChange === "function" ? opts.onPackChange : null;
    state.drag = null;

    const first = makeLayer(0, "");
    state.layers = [first];
    state.activeId = first.id;

    $("nsCaptionTitle").textContent = "Edit sticker";
    $("nsCapNameIn").value = state.title;
    $("nsCapSaveBtn").disabled = false;
    setStatus("");
    setCapTool("text");
    syncControls();
    syncPackLabel();
    document.body.classList.add("perf-paused");
    try { window.AndroidStudio?.setBottomNavVisible?.(false); } catch (_) {}
    modal.classList.remove("hidden");
    renderCanvas(true);
  }

  async function saveStickerFromCanvas() {
    if (!state.img || state.saving) return;
    state.saving = true;
    const btn = $("nsCapSaveBtn");
    btn.disabled = true;
    setStatus("Encoding 512×512 WebP sticker…");
    try {
      // Export WITHOUT selection outline!
      renderCanvas(false);
      const canvas = $("nsCaptionCanvas");
      let bestBlob = null;
      for (const q of QUALITY_STEPS) {
        const blob = await new Promise((resolve, reject) => {
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("WebP encoding failed"))), "image/webp", q);
        });
        bestBlob = blob;
        if (blob.size <= MAX_STATIC_BYTES) break;
      }
      if (!bestBlob || bestBlob.size > MAX_STATIC_BYTES) {
        throw new Error(`Sticker exceeds 100 KB WhatsApp limit (${Math.round((bestBlob?.size || 0) / 1000)} KB). Try Fit mode or shorter text.`);
      }
      const b64 = await blobToBase64(bestBlob);
      const label = sanitizeLabel($("nsCapNameIn").value, state.title || "Sticker");
      const info = JSON.stringify({
        tipo: "image",
        ajuste: state.fitMode,
        lado: SIDE,
        isAnimated: false,
        webpBytes: bestBlob.size,
        oggBytes: 0,
        source: state.source,
      });
      await nativeCall("saveSticker", [label, b64, "", info, "", "", state.packId]);
      const cb = state.onSaved;
      closeEditor();
      if (cb) await cb(label);
    } catch (e) {
      setStatus(e.message || "Could not save sticker", "err");
      state.saving = false;
      btn.disabled = false;
      renderCanvas(true);
    }
  }

  // ---- Wire DOM events ----
  buildFontChips();

  $("nsCapCloseBtn")?.addEventListener("click", closeEditor);
  $("nsCapCancelBtn")?.addEventListener("click", closeEditor);

  modal.querySelectorAll("[data-cap-tool]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setCapTool(btn.dataset.capTool);
      btn.blur?.();
    });
  });

  $("nsCapPackBtn")?.addEventListener("click", () => {
    if (!window.SSBridge?.openPackPicker) return;
    window.SSBridge.openPackPicker({
      mode: "select",
      current: state.packId,
      onDone: async (pid) => {
        state.packId = pid || "";
        if (state.packId) localStorage.setItem("ss_last_pack", state.packId);
        else localStorage.removeItem("ss_last_pack");
        await syncPackLabel();
        if (state.onPackChange) await state.onPackChange(state.packId);
      },
    });
  });

  $("nsCapAddLayerBtn").addEventListener("click", () => {
    if (state.layers.length >= MAX_LAYERS) return;
    const layer = makeLayer(state.layers.length, "");
    state.layers.push(layer);
    state.activeId = layer.id;
    setCapTool("text");
    syncControls();
    renderCanvas(true);
    $("nsCapTextIn").focus?.();
  });

  $("nsCapDeleteLayerBtn").addEventListener("click", () => {
    if (!state.activeId) return;
    state.layers = state.layers.filter((l) => l.id !== state.activeId);
    state.activeId = state.layers.length ? state.layers[state.layers.length - 1].id : null;
    syncControls();
    renderCanvas(true);
  });

  $("nsCapTextIn").addEventListener("input", (e) => {
    const layer = activeLayer();
    if (!layer) return;
    layer.text = e.target.value;
    renderLayerPills();
    renderCanvas(true);
  });

  $("nsCapSizeIn").addEventListener("input", (e) => {
    const layer = activeLayer();
    if (!layer) return;
    layer.fontSize = clampCaptionFontSize(e.target.value);
    $("nsCapSizeVal").textContent = `${layer.fontSize} px`;
    renderCanvas(true);
  });

  modal.querySelectorAll("[data-ns-cap-color]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const layer = activeLayer();
      if (!layer) return;
      layer.color = btn.dataset.nsCapColor;
      syncControls();
      renderCanvas(true);
    });
  });

  $("nsCapOutlineBtn").addEventListener("click", () => {
    const layer = activeLayer();
    if (!layer) return;
    layer.outline = !layer.outline;
    syncControls();
    renderCanvas(true);
  });

  modal.querySelectorAll("[data-ns-cap-fit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.fitMode = btn.dataset.nsCapFit;
      syncControls();
      renderCanvas(true);
    });
  });

  // Direct drag-to-move via Pointer Events on the 512x512 preview canvas
  const canvas = $("nsCaptionCanvas");
  canvas.addEventListener("pointerdown", (e) => {
    if (!state.open || !state.layers.length) return;
    const pt = pointerToCanvas(canvas, e);
    const hitId = hitTestLayer(state.layers, pt.x, pt.y, state.boundsById, TOUCH_PAD);
    if (!hitId) return;
    const layer = state.layers.find((l) => l.id === hitId);
    if (!layer) return;
    state.activeId = hitId;
    state.drag = { id: hitId, pointerId: e.pointerId, offsetX: layer.x - pt.x, offsetY: layer.y - pt.y };
    try { canvas.setPointerCapture?.(e.pointerId); } catch (_) {}
    syncControls();
    renderCanvas(true);
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!state.drag || state.drag.pointerId !== e.pointerId) return;
    const layer = state.layers.find((l) => l.id === state.drag.id);
    if (!layer) return;
    const pt = pointerToCanvas(canvas, e);
    const clamped = clampLayerPos(pt.x + state.drag.offsetX, pt.y + state.drag.offsetY, SIDE, POS_PAD);
    layer.x = clamped.x;
    layer.y = clamped.y;
    renderCanvas(true);
  });

  const endDrag = (e) => {
    if (!state.drag || (e.pointerId !== undefined && state.drag.pointerId !== e.pointerId)) return;
    try { canvas.releasePointerCapture?.(state.drag.pointerId); } catch (_) {}
    state.drag = null;
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);

  $("nsCapSaveBtn").addEventListener("click", saveStickerFromCanvas);

  api.open = openEditor;
  api.close = closeEditor;
})();
