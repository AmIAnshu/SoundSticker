// Media Downloader tab (YouTube with quality selector, Instagram Reels instant download, .m4a audio only).
// Strictly isolated from studio.js; talks to Android via window.SSBridge.
(() => {
  const HISTORY_KEY = "ss_downloads_history";
  const MAX_HISTORY = 20;

  const YT_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtu.be"]);
  const IG_HOSTS = new Set(["instagram.com", "www.instagram.com", "m.instagram.com", "instagr.am", "www.instagr.am"]);

  function extractCandidateUrl(input) {
    const s = String(input || "").trim();
    if (!s) return "";
    const m = s.match(/(https?:\/\/\S+|(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be|instagram\.com|instagr\.am)\/\S+)/i);
    if (!m) return "";
    const raw = m[1].replace(/[.,!?\]);"'>]+$/, "");
    return /^https?:\/\//i.test(raw) ? raw : "https://" + raw;
  }

  function isHttpUrl(input) {
    return /^https?:\/\/\S+/i.test(String(input || "").trim());
  }

  function classifyDownloadUrl(input) {
    const candidate = extractCandidateUrl(input);
    if (!candidate) return "invalid";
    try {
      const u = new URL(candidate);
      if (u.username || u.password) return "invalid";
      const host = u.hostname.toLowerCase();
      const path = u.pathname || "/";
      if (YT_HOSTS.has(host)) {
        if (host.endsWith("youtu.be") && path.length > 1) return "youtube";
        if (/^\/(?:watch|shorts\/|embed\/|live\/)/i.test(path)) return "youtube";
        return "invalid";
      }
      if (IG_HOSTS.has(host)) {
        if (/^\/(?:[^/]+\/)?(?:reel|reels|p|tv|share)\/[^/]+/i.test(path)) return "instagram";
        return "invalid";
      }
    } catch (_) {
      // Fallback for environments without full URL support (should not happen in Node/WebView)
    }
    return "invalid";
  }

  function formatBytes(bytes) {
    const b = Number(bytes) || 0;
    if (b <= 0) return "";
    if (b >= 1e6) return (b / 1e6).toFixed(1) + " MB";
    return Math.round(b / 1000) + " KB";
  }

  function formatQualityChip(opt) {
    if (!opt) return "";
    const label = String(opt.label || "");
    const size = formatBytes(opt.estimatedBytes);
    return size ? `${label} · ${size}` : label;
  }

  // Quality selector appears ONLY for YouTube video downloads (Instagram Reels download instantly!).
  function shouldShowQualitySelector(platform, mode, videoOptions) {
    return platform === "youtube" && mode === "video" && Array.isArray(videoOptions) && videoOptions.length > 0;
  }

  const SSAddons = (window.SSAddons = window.SSAddons || {});
  SSAddons.downloader = { classifyDownloadUrl, isHttpUrl, formatBytes, formatQualityChip, shouldShowQualitySelector };

  // DOM boot (skipped cleanly in Node VM unit tests)
  const root = document.getElementById("sectionDownloader");
  if (!root || !window.SSBridge) return;

  const $ = (id) => document.getElementById(id);
  const { call: nativeCall, on: onNativeEvent } = window.SSBridge;

  const dl = {
    mode: "video", // "video" | "audio"
    probing: false,
    downloading: false,
    probe: null,
    selectedOptionId: "",
    lastResult: null,
    history: loadHistory(),
  };

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function loadHistory() {
    try {
      const arr = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
      return Array.isArray(arr) ? arr.slice(0, MAX_HISTORY) : [];
    } catch (_) {
      return [];
    }
  }

  function pushHistory(entry) {
    dl.history = [entry, ...dl.history.filter((x) => x.displayName !== entry.displayName)].slice(0, MAX_HISTORY);
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(dl.history));
    } catch (_) {}
    renderHistory();
  }

  function setStatus(msg, tone = "") {
    const box = $("dlStatus");
    if (!box) return;
    box.textContent = msg || "";
    box.className = "addon-banner" + (tone ? " addon-banner--" + tone : "") + (msg ? "" : " hidden");
  }

  function setMode(mode) {
    dl.mode = mode === "audio" ? "audio" : "video";
    root.querySelectorAll("[data-dl-mode]").forEach((btn) => {
      const on = btn.dataset.dlMode === dl.mode;
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    if (dl.probe) renderProbe(dl.probe);
  }

  function renderProbe(probe) {
    const card = $("dlProbeCard");
    if (!probe) {
      card.classList.add("hidden");
      return;
    }
    card.classList.remove("hidden");
    const thumb = $("dlProbeThumb");
    if (probe.thumbnail) {
      thumb.src = probe.thumbnail;
      thumb.classList.remove("hidden");
    } else {
      thumb.classList.add("hidden");
    }
    $("dlProbeTitle").textContent = probe.title || "Media";
    const parts = [];
    if (probe.platform === "instagram") parts.push("Instagram Reel");
    else parts.push("YouTube");
    if (probe.author) parts.push(probe.author);
    if (probe.durationSec) {
      const m = Math.floor(probe.durationSec / 60);
      const s = String(probe.durationSec % 60).padStart(2, "0");
      parts.push(`${m}:${s}`);
    }
    $("dlProbeMeta").textContent = parts.join(" · ");

    const qWrap = $("dlQualityWrap");
    const qGrid = $("dlQualityGrid");
    qGrid.replaceChildren();
    const showPicker = shouldShowQualitySelector(probe.platform, dl.mode, probe.videoOptions);
    qWrap.classList.toggle("hidden", !showPicker);

    const options = dl.mode === "audio" ? (probe.audioOptions || []) : (probe.videoOptions || []);
    if (!options.length) {
      $("dlStartBtn").disabled = true;
      setStatus(dl.mode === "audio" ? "No .m4a audio stream found for this link." : "No MP4 video stream found for this link.", "warn");
      return;
    }

    if (!options.some((o) => o.id === dl.selectedOptionId)) {
      dl.selectedOptionId = options[0].id;
    }

    if (showPicker) {
      for (const opt of options) {
        const chip = el("button", "chip" + (opt.id === dl.selectedOptionId ? " on" : ""), formatQualityChip(opt));
        chip.type = "button";
        chip.addEventListener("click", () => {
          dl.selectedOptionId = opt.id;
          qGrid.querySelectorAll(".chip").forEach((c, idx) => c.classList.toggle("on", options[idx].id === opt.id));
          updateStartLabel(options.find((o) => o.id === opt.id));
        });
        qGrid.appendChild(chip);
      }
    }

    $("dlStartBtn").disabled = dl.downloading;
    updateStartLabel(options.find((o) => o.id === dl.selectedOptionId) || options[0]);
  }

  function updateStartLabel(opt) {
    if (!opt) return;
    const size = formatBytes(opt.estimatedBytes);
    const kindLabel = opt.kind === "audio" ? "Download Audio (.m4a)" : `Download ${opt.label}`;
    const labelEl = $("dlStartLabel") || $("dlStartBtn");
    labelEl.textContent = size ? `${kindLabel} · ${size}` : kindLabel;
  }

  function renderResult(res) {
    const box = $("dlResultCard");
    if (!res) {
      box.classList.add("hidden");
      return;
    }
    box.classList.remove("hidden");
    const size = formatBytes(res.sizeBytes);
    $("dlResultTitle").textContent = `Saved to Gallery (${res.folder})`;
    $("dlResultSub").textContent = size ? `${res.displayName} · ${size}` : res.displayName;
  }

  function renderHistory() {
    const wrap = $("dlHistoryWrap");
    const list = $("dlHistoryList");
    if (!dl.history.length) {
      wrap.classList.add("hidden");
      return;
    }
    wrap.classList.remove("hidden");
    list.replaceChildren();
    for (const h of dl.history) {
      const row = el("div", "dl-history-item");
      const badge = el("span", "dl-history-badge" + (h.kind === "audio" ? " dl-history-badge--audio" : ""), h.kind === "audio" ? "M4A" : "MP4");
      row.appendChild(badge);
      const info = el("div", "grow");
      info.style.minWidth = "0";
      const t = el("div", "ns-pack-card-title", h.title || h.displayName);
      info.appendChild(t);
      const meta = [h.folder, formatBytes(h.sizeBytes)].filter(Boolean).join(" · ");
      info.appendChild(el("div", "addon-sub", meta));
      row.appendChild(info);
      list.appendChild(row);
    }
  }

  async function runDownload(probe, option) {
    if (!probe || !option || dl.downloading) return;
    dl.downloading = true;
    dl.lastResult = null;
    renderResult(null);
    $("dlStartBtn").disabled = true;
    $("dlProgressWrap").classList.remove("hidden");
    $("dlBarIn").style.width = "0%";
    $("dlPhase").textContent = "Starting download…";
    $("dlPct").textContent = "";
    setStatus("");

    try {
      const res = await nativeCall("startMediaDownload", [probe.probeId, option.id]);
      dl.lastResult = res;
      renderResult(res);
      pushHistory({
        title: res.title || probe.title,
        displayName: res.displayName,
        folder: res.folder,
        kind: res.kind,
        sizeBytes: res.sizeBytes,
        platform: res.platform,
        ts: Date.now(),
      });
      setStatus(`Saved ${res.displayName} to ${res.folder}!`, "ok");
    } catch (e) {
      if (e.name === "AbortError") setStatus("Download cancelled.", "warn");
      else setStatus(e.message || "Download failed", "err");
    } finally {
      dl.downloading = false;
      $("dlProgressWrap").classList.add("hidden");
      const currentOpts = dl.probe ? (dl.mode === "audio" ? (dl.probe.audioOptions || []) : (dl.probe.videoOptions || [])) : [];
      $("dlStartBtn").disabled = !currentOpts.length;
    }
  }

  async function handleGo(rawInput) {
    const query = String(rawInput ?? $("dlInput").value).trim();
    if (!query || dl.probing || dl.downloading) return;

    const kind = classifyDownloadUrl(query);
    if (kind === "invalid") {
      if (isHttpUrl(query)) {
        setStatus("Only YouTube and Instagram Reel links are supported.", "warn");
        return;
      }
      // Treat non-URL text as YouTube search
      await searchYouTubeForDownload(query);
      return;
    }

    $("dlSearchResults").classList.add("hidden");
    dl.probing = true;
    dl.probe = null;
    renderProbe(null);
    renderResult(null);
    setStatus(kind === "instagram" ? "Fetching Instagram Reel…" : "Fetching video qualities…");
    try {
      const probe = await nativeCall("probeDownloadUrl", [query]);
      dl.probe = probe;
      // Instagram Reels download INSTANTLY with zero quality selector step!
      if (probe.platform === "instagram" || probe.instantDownload) {
        const opts = dl.mode === "audio" ? probe.audioOptions : probe.videoOptions;
        if (!opts?.length) {
          setStatus("No downloadable stream found for this Reel.", "warn");
          return;
        }
        renderProbe(probe);
        await runDownload(probe, opts[0]);
      } else {
        setStatus("");
        renderProbe(probe);
        // For YouTube audio-only (.m4a), auto-start or let user tap 1-tap Download
        if (dl.mode === "audio" && probe.audioOptions?.length) {
          setStatus("Ready to download .m4a audio.", "ok");
        }
      }
    } catch (e) {
      setStatus(e.message || "Could not load link", "err");
    } finally {
      dl.probing = false;
    }
  }

  async function searchYouTubeForDownload(q) {
    setStatus(`Searching YouTube for "${q}"…`);
    const wrap = $("dlSearchResults");
    wrap.replaceChildren();
    wrap.classList.remove("hidden");
    try {
      const res = await nativeCall("searchYouTube", [q, "videos"]);
      const items = Array.isArray(res.items) ? res.items : [];
      setStatus(items.length ? "Tap a video to choose quality or download .m4a audio." : "No videos found.", items.length ? "" : "warn");
      for (const item of items.slice(0, 12)) {
        const row = el("button", "dl-history-item");
        row.type = "button";
        row.style.width = "100%";
        row.style.textAlign = "left";
        row.style.cursor = "pointer";
        const thumb = el("img", "dl-probe-thumb");
        thumb.style.width = "72px";
        thumb.style.height = "42px";
        thumb.src = item.thumbnail;
        thumb.alt = "";
        thumb.loading = "lazy";
        row.appendChild(thumb);
        const info = el("div", "grow");
        info.style.minWidth = "0";
        info.appendChild(el("div", "ns-pack-card-title", item.title));
        info.appendChild(el("div", "addon-sub", [item.channel, item.durationText].filter(Boolean).join(" · ")));
        row.appendChild(info);
        row.addEventListener("click", () => {
          $("dlInput").value = item.url;
          handleGo(item.url);
        });
        wrap.appendChild(row);
      }
    } catch (e) {
      setStatus(e.message || "YouTube search failed", "err");
    }
  }

  // ---- Wire DOM listeners ----
  root.querySelectorAll("[data-dl-mode]").forEach((btn) => {
    btn.addEventListener("click", () => setMode(btn.dataset.dlMode));
  });
  $("dlGoBtn").addEventListener("click", () => handleGo());
  $("dlInput").addEventListener("keydown", (e) => { if (e.key === "Enter") handleGo(); });
  $("dlPasteBtn").addEventListener("click", async () => {
    try {
      const res = await nativeCall("readClipboardText", []);
      const txt = String(res.text || "").trim();
      if (!txt) {
        setStatus("Clipboard is empty. Copy a YouTube or Instagram Reel link first.", "warn");
        return;
      }
      $("dlInput").value = txt;
      if (classifyDownloadUrl(txt) !== "invalid") {
        handleGo(txt);
      }
    } catch (_) {}
  });
  $("dlStartBtn").addEventListener("click", () => {
    if (!dl.probe) return;
    const opts = dl.mode === "audio" ? (dl.probe.audioOptions || []) : (dl.probe.videoOptions || []);
    const chosen = opts.find((o) => o.id === dl.selectedOptionId) || opts[0];
    if (chosen) runDownload(dl.probe, chosen);
  });
  $("dlCancelBtn").addEventListener("click", () => nativeCall("cancelMediaDownload", []).catch(() => {}));
  $("dlShareBtn").addEventListener("click", async () => {
    if (!dl.lastResult?.downloadId) return;
    try {
      await nativeCall("shareDownloadedFile", [dl.lastResult.downloadId]);
    } catch (e) {
      setStatus(e.message || "Could not share file", "err");
    }
  });
  $("dlClearHistoryBtn").addEventListener("click", () => {
    dl.history = [];
    try { localStorage.removeItem(HISTORY_KEY); } catch (_) {}
    renderHistory();
  });

  onNativeEvent("mediaDownloadProgress", (d) => {
    const loaded = Number(d.loaded) || 0;
    const total = Number(d.total) || 0;
    const phase = String(d.phase || "Downloading…");
    const isFinalizing = /^(?:Merging|Extracting|Finalizing|Saving)/i.test(phase);
    const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : (isFinalizing ? 100 : 0);
    $("dlBarIn").style.width = total > 0 || isFinalizing ? `${pct}%` : "40%";
    $("dlPhase").textContent = phase;
    $("dlPct").textContent = total > 0 ? `${pct}% · ${formatBytes(loaded)} / ${formatBytes(total)}` : formatBytes(loaded);
  });

  renderHistory();
})();
