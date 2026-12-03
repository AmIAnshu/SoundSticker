// SoundSticker Android Studio v1.8.0 — Focused Mobile Studio, Bulk Send & Verified Auto-Updater.
(() => {
  const WAAS = (window.WAAS = window.WAAS || {});
  const $ = (id) => document.getElementById(id);
  const MIN_LEN = 0.3;
  const MAX_STICKER_SEC = 10.0;
  const DEFAULT_LEN = 5.0;

  // ============================================================ Native Android RPC Bridge
  const pendingRpc = new Map();
  const eventListeners = new Map();

  window.__onNativeResponse = (reqId, res) => {
    const p = pendingRpc.get(reqId);
    if (!p) return;
    pendingRpc.delete(reqId);
    if (res && res.ok) p.resolve(res);
    else {
      const err = new Error((res && res.error) || "Action failed");
      if (res && res.cancelled) err.name = "AbortError";
      p.reject(err);
    }
  };

  window.__onNativeEvent = (name, data) => {
    const set = eventListeners.get(name);
    if (set) set.forEach((fn) => { try { fn(data); } catch (e) { console.error(e); } });
  };

  function onNativeEvent(name, fn) {
    if (!eventListeners.has(name)) eventListeners.set(name, new Set());
    eventListeners.get(name).add(fn);
  }

  function nativeCall(method, args = []) {
    return new Promise((resolve, reject) => {
      if (!window.AndroidStudio || typeof window.AndroidStudio[method] !== "function") {
        return reject(new Error("Android bridge unavailable (" + method + ")"));
      }
      const reqId = "m_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
      pendingRpc.set(reqId, { resolve, reject });
      try {
        window.AndroidStudio[method](reqId, ...args);
      } catch (e) {
        pendingRpc.delete(reqId);
        reject(e);
      }
    });
  }

  async function blobToBase64(blob) {
    if (!blob) return "";
    const buf = new Uint8Array(await blob.arrayBuffer());
    const CHUNK = 0x4000;
    let bin = "";
    for (let i = 0; i < buf.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, buf.subarray(i, i + CHUNK));
    }
    return btoa(bin);
  }

  async function fetchLocalFile(localUrl, filename, mimeType) {
    const res = await fetch(localUrl);
    if (!res.ok) throw new Error("Could not read cached media (HTTP " + res.status + ")");
    const blob = await res.blob();
    return new File([blob], filename || "media", { type: mimeType || blob.type || "application/octet-stream" });
  }

  const fmtT = (t) => (t >= 60 ? Math.floor(t / 60) + ":" + (t % 60).toFixed(2).padStart(5, "0") : t.toFixed(2) + " s");
  const fmtB = (b) => (b >= 1e6 ? (b / 1e6).toFixed(2) + " MB" : Math.round(b / 1000) + " KB");
  const looksLikeYtUrl = (s) => /(?:youtube\.com\/(?:watch\?|shorts\/|embed\/|live\/)|youtu\.be\/)/i.test(String(s || "").trim());
  const looksLikeIgUrl = (s) => /(?:instagram\.com|instagr\.am)\/(?:[^/\s]+\/)?(?:reel|reels|p|tv|share)\//i.test(String(s || "").trim());

  // ============================================================ App State
  const state = {
    inEditor: false,
    editorTool: "trim",
    ytFilter: "all",
    ytItems: [],
    ytSeen: new Set(),
    ytToken: null,
    homeMode: "default", // "default" | "search" | "sounds"
    loadedTitle: "",
    sourceCacheFileName: null,
    visualKind: null, // "video" | "image" | "gif"
    visualFile: null,
    visualUrl: null,
    gifDuration: 0,
    audioFile: null,
    audioSeparate: false,
    vDur: 0, vOffset: 0, vStart: 0, vEnd: 0, vPh: 0, vStopAt: null,
    aDur: 0, aStart: 0, aEnd: 0, aPh: 0, aPeaks: null, aPeakMax: 1, aUrl: null, aStopAt: null,
    mode: "recortar",
    crop: { vw: 0, vh: 0, x: 0, y: 0, w: 0, h: 0, lock: true, hasFrame: false, mediaKey: "" },
    activeHistoryEntry: null,
    creating: false,
    createAbort: null,
    result: null,
    resultUrls: [],
    waConnected: false,
    waPhone: null,
    waState: "unlinked",
    updateInfo: null,
    updatingApk: false,
  };

  // ============================================================ Toast & Centered Sent Modal
  let toastTimer = null;
  function showToast(msg) {
    const bar = $("toastBar");
    bar.textContent = msg;
    bar.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => bar.classList.add("hidden"), 2500);
  }

  function showSentPopup(recipientName, count = 1) {
    if (recipientName === "YOU") {
      $("sentModalMsg").textContent = count > 1
        ? `${count} stickers sent to (YOU)`
        : "Sticker sent to (YOU)";
    } else {
      $("sentModalMsg").textContent = count > 1
        ? `${count} stickers sent to ${recipientName}`
        : `Sticker sent to ${recipientName}`;
    }
    $("sentModalBackdrop").classList.remove("hidden");
  }

  $("sentModalDoneBtn").addEventListener("click", () => $("sentModalBackdrop").classList.add("hidden"));
  $("sentModalBackdrop").addEventListener("click", (ev) => {
    if (ev.target === $("sentModalBackdrop")) $("sentModalBackdrop").classList.add("hidden");
  });

  // ============================================================ Dark / Light Theme Toggle
  function applyTheme(theme) {
    const t = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", t);
    localStorage.setItem("ss_theme", t);
    window.AndroidStudio?.setAppTheme?.(t);
  }
  applyTheme(localStorage.getItem("ss_theme") || "dark");
  $("themeToggleBtn").addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme");
    const next = cur === "light" ? "dark" : "light";
    applyTheme(next);
  });

  // Restore Pack/Author metadata & phone
  $("packIn").value = localStorage.getItem("ss_pack") || "";
  $("authorIn").value = localStorage.getItem("ss_author") || "";
  $("waPhoneIn").value = localStorage.getItem("ss_phone") || "";
  $("packIn").addEventListener("change", () => localStorage.setItem("ss_pack", $("packIn").value));
  $("authorIn").addEventListener("change", () => localStorage.setItem("ss_author", $("authorIn").value));
  $("waPhoneIn").addEventListener("change", () => localStorage.setItem("ss_phone", $("waPhoneIn").value));

  // ============================================================ Automatic In-App Updater + What's New
  let dismissedUpdateTag = sessionStorage.getItem("ss_dismissed_update") || "";

  const WHATS_NEW_FLASH = {
    "1.8.1": [
      "Fixed dark mode bottom navigation bar",
      "Removed theme switch popup",
      "Redesigned sent popup",
      "Locked app to 60fps for smoother battery",
      "Replaced Trending YT with Recent History",
      "Default crop set to Fill 1:1",
      "New SoundSticker app icon",
    ],
  };

  function parseFlashBullets(rawNotes, version) {
    const lines = String(rawNotes || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.startsWith("- ") || l.startsWith("* "))
      .map((l) =>
        l.replace(/^[-*]\s+/, "")
          .replace(/\*\*/g, "")
          .replace(/`/g, "")
          .trim()
      )
      .filter((l) => l && !/\.apk|\.zip|sha-256|bytes|chrom[e:]/i.test(l))
      .slice(0, 7);
    if (lines.length) return lines;
    return WHATS_NEW_FLASH[version] || ["Performance and bug fixes"];
  }

  function renderFlashList(ulEl, bullets) {
    ulEl.textContent = "";
    for (const text of bullets) {
      const li = document.createElement("li");
      li.textContent = text;
      ulEl.append(li);
    }
  }

  function showWhatsNewIfNeeded() {
    const curVer = String(window.AndroidStudio?.getAppVersion?.() || "").trim() || "1.8.1";
    const lastSeen = localStorage.getItem("ss_last_seen_version") || "";
    if (lastSeen === curVer) return;
    const bullets = WHATS_NEW_FLASH[curVer];
    if (!bullets || !bullets.length) {
      localStorage.setItem("ss_last_seen_version", curVer);
      return;
    }
    $("whatsNewTitle").textContent = `What's new in v${curVer}`;
    renderFlashList($("whatsNewList"), bullets);
    $("whatsNewModalBackdrop").classList.remove("hidden");
  }

  function dismissWhatsNew() {
    const curVer = String(window.AndroidStudio?.getAppVersion?.() || "").trim() || "1.8.1";
    localStorage.setItem("ss_last_seen_version", curVer);
    $("whatsNewModalBackdrop").classList.add("hidden");
  }
  $("whatsNewDoneBtn").addEventListener("click", dismissWhatsNew);
  $("whatsNewModalBackdrop").addEventListener("click", (ev) => {
    if (ev.target === $("whatsNewModalBackdrop")) dismissWhatsNew();
  });

  function openUpdateModal(res) {
    $("updateModalTitle").textContent = `Update v${res.latestVersion} available`;
    $("updateModalSub").textContent = res.apkSizeBytes
      ? `Download size: ${fmtB(res.apkSizeBytes)}`
      : "Ready to install";
    renderFlashList($("updateNotesList"), parseFlashBullets(res.releaseNotes, res.latestVersion));
    $("updateModalBar").classList.add("hidden");
    $("updateModalBackdrop").classList.remove("hidden");
  }

  function dismissUpdatePrompt() {
    $("updateBanner").classList.add("hidden");
    $("updateModalBackdrop").classList.add("hidden");
    if (state.updateInfo?.tagName) {
      dismissedUpdateTag = state.updateInfo.tagName;
      sessionStorage.setItem("ss_dismissed_update", dismissedUpdateTag);
    }
  }

  async function startAppUpdateInstall() {
    if (state.updatingApk || !state.updateInfo?.downloadUrl) return;
    state.updatingApk = true;
    $("updateNowBtn").disabled = true;
    $("updateModalNowBtn").disabled = true;
    $("updateNowBtn").textContent = "Downloading…";
    $("updateModalNowBtn").textContent = "Downloading…";
    $("updateBar").classList.remove("hidden");
    $("updateModalBar").classList.remove("hidden");
    $("updateBarIn").style.width = "5%";
    $("updateModalBarIn").style.width = "5%";
    try {
      const res = await nativeCall("downloadAndInstallUpdate", [state.updateInfo.downloadUrl]);
      const msg = res.status === "permission_required"
        ? "Allow 'Install unknown apps' in Settings, then tap Update now again"
        : "Installer opened — tap Update to keep chats and stickers";
      $("updateSub").textContent = msg;
      $("updateModalSub").textContent = msg;
      if (res.status === "permission_required") {
        showToast("Allow 'Install unknown apps' in Settings");
      }
    } catch (e) {
      const errMsg = "Update failed: " + e.message;
      $("updateSub").textContent = errMsg;
      $("updateModalSub").textContent = errMsg;
      showToast(errMsg);
    } finally {
      state.updatingApk = false;
      $("updateNowBtn").disabled = false;
      $("updateModalNowBtn").disabled = false;
      $("updateNowBtn").textContent = "Update Now";
      $("updateModalNowBtn").textContent = "Update now";
    }
  }

  async function checkForUpdates(manual = false) {
    if (manual) {
      $("checkUpdateBtn").textContent = "Checking…";
      $("checkUpdateBtn").disabled = true;
    }
    try {
      const res = await nativeCall("checkAppUpdate");
      state.updateInfo = res;
      if (res.hasUpdate && res.downloadUrl) {
        if (manual || res.tagName !== dismissedUpdateTag) {
          $("updateTitle").textContent = `Update v${res.latestVersion} available`;
          $("updateSub").textContent = res.apkSizeBytes
            ? `v${res.latestVersion} · ${fmtB(res.apkSizeBytes)}`
            : `v${res.latestVersion} ready`;
          $("updateBanner").classList.remove("hidden");
          openUpdateModal(res);
        }
      } else if (manual) {
        showToast(`You're on the latest version (v${res.currentVersion})`);
      }
    } catch (e) {
      if (manual) showToast("Update check failed: " + e.message);
    } finally {
      if (manual) {
        $("checkUpdateBtn").textContent = "Check updates";
        $("checkUpdateBtn").disabled = false;
      }
    }
  }

  onNativeEvent("updateProgress", (d) => {
    const pct = Math.max(0, Math.min(100, Number(d.pct) || 0));
    $("updateBar").classList.remove("hidden");
    $("updateModalBar").classList.remove("hidden");
    $("updateBarIn").style.width = pct + "%";
    $("updateModalBarIn").style.width = pct + "%";
    const statusTxt = pct < 100
      ? `Downloading update… ${pct}%`
      : "Verifying signature & opening installer…";
    $("updateSub").textContent = statusTxt;
    $("updateModalSub").textContent = statusTxt;
  });

  $("updateDismissBtn").addEventListener("click", dismissUpdatePrompt);
  $("updateModalLaterBtn").addEventListener("click", dismissUpdatePrompt);
  $("updateModalBackdrop").addEventListener("click", (ev) => {
    if (ev.target === $("updateModalBackdrop") && !state.updatingApk) {
      $("updateModalBackdrop").classList.add("hidden");
    }
  });
  $("updateNowBtn").addEventListener("click", startAppUpdateInstall);
  $("updateModalNowBtn").addEventListener("click", startAppUpdateInstall);
  $("checkUpdateBtn").addEventListener("click", () => checkForUpdates(true));

  // ============================================================ Native Pure-Kotlin WhatsApp Audio Bridge
  let waPollTimer = null;

  function syncWaUi() {
    const conn = state.waConnected;
    $("waStatusPill").className = "wa-pill" + (conn ? " ok" : "");
    $("waPillText").textContent = conn
      ? "WA Ready"
      : (state.waState === "connecting" ? "Linking…" : "Link WA");

    $("sendAudioWaBtn").textContent = conn
      ? "🔊 Send Audio Sticker to You (Self Chat)"
      : "🔊 Link WhatsApp & Send Audio Sticker";

    if (conn) {
      const masked = state.waPhone ? `+${state.waPhone}` : "WhatsApp";
      $("waNudgeText").textContent = `Linked (${masked}) · Ready for Self Chat & forwarding`;
      $("waNudgeBar").querySelector(".wa-nudge-cta").textContent = "Manage ›";
    } else {
      $("waNudgeText").textContent = "Link WhatsApp once (🇮🇳 +91) to send Audio Stickers";
      $("waNudgeBar").querySelector(".wa-nudge-cta").textContent = "Setup ›";
    }

    $("waModalUnlinked").classList.toggle("hidden", conn);
    $("waModalConnected").classList.toggle("hidden", !conn);
    if (conn && state.waPhone) {
      $("waConnPhone").textContent = `Connected (+${state.waPhone})`;
    }
  }

  async function refreshNativeWaStatus() {
    try {
      const res = await nativeCall("getNativeWaStatus");
      const wasConnected = state.waConnected;
      state.waConnected = !!res.connected;
      state.waState = res.state || "unlinked";
      state.waPhone = res.phone || null;
      syncWaUi();
      if (res.pairingCode && !state.waConnected) {
        $("waCodeText").textContent = res.pairingCode;
        $("waCodeBox").classList.remove("hidden");
        $("waStep2").classList.add("on");
        $("waStep3").classList.add("on");
        $("waModalStatus").textContent = "Waiting for confirmation in WhatsApp…";
        $("waModalStatus").className = "status";
      } else if (state.waConnected && !wasConnected && !$("waModal").classList.contains("hidden")) {
        $("waModalStatus").textContent = "✓ Connected! You can now send tap-to-play 🔊 Audio Stickers.";
        $("waModalStatus").className = "status ok";
        setTimeout(() => closeWaModal(), 1200);
      } else if (res.error && !state.waConnected && !$("waModal").classList.contains("hidden")) {
        $("waModalStatus").textContent = res.error;
        $("waModalStatus").className = "status err";
      }
    } catch { /* ignore */ }
  }

  function openWaModal() {
    $("waModal").classList.remove("hidden");
    $("waModalStatus").textContent = "";
    refreshNativeWaStatus();
    clearInterval(waPollTimer);
    waPollTimer = setInterval(refreshNativeWaStatus, 2000);
  }

  function closeWaModal() {
    $("waModal").classList.add("hidden");
    clearInterval(waPollTimer);
    waPollTimer = null;
  }

  $("waStatusPill").addEventListener("click", openWaModal);
  $("waNudgeBar").addEventListener("click", openWaModal);
  $("waModalClose").addEventListener("click", closeWaModal);
  $("waModal").addEventListener("click", (ev) => { if (ev.target === $("waModal")) closeWaModal(); });

  (() => {
    const savedCc = localStorage.getItem("ss_cc");
    if (savedCc !== null && $("waCountryCode")) {
      const hasOpt = [...$("waCountryCode").options].some((o) => o.value === savedCc);
      if (hasOpt) $("waCountryCode").value = savedCc;
    }
    const savedLocal = localStorage.getItem("ss_phone_local");
    if (savedLocal && $("waPhoneIn")) $("waPhoneIn").value = savedLocal;
  })();

  function buildFullPairingPhone(countryCode, rawInput) {
    const trimmed = String(rawInput || "").trim();
    const hasExplicitPlus = trimmed.startsWith("+");
    let digits = trimmed.replace(/\D/g, "");
    if (!digits) return "";
    const cc = String(countryCode || "").replace(/\D/g, "");
    if (hasExplicitPlus || !cc) return digits.replace(/^0+/, "");
    digits = digits.replace(/^0+/, "");
    if (digits.startsWith(cc) && digits.length >= 11 && digits.length >= cc.length + 9) return digits;
    return cc + digits;
  }

  $("waCountryCode").addEventListener("change", () => {
    const cc = $("waCountryCode").value;
    localStorage.setItem("ss_cc", cc);
    $("waPhoneIn").placeholder = cc ? "Phone number (e.g. 9876543210)" : "Full code + number (e.g. 919876543210)";
  });

  $("waGetCodeBtn").addEventListener("click", async () => {
    const cc = $("waCountryCode").value;
    const rawPhone = $("waPhoneIn").value.trim();
    const phone = buildFullPairingPhone(cc, rawPhone);
    if (!phone || phone.length < 7 || phone.length > 15) {
      $("waModalStatus").textContent = cc
        ? `Enter a valid phone number for +${cc}.`
        : "Enter your full WhatsApp number with country code (e.g. 919876543210).";
      $("waModalStatus").className = "status err";
      return;
    }
    localStorage.setItem("ss_cc", cc);
    localStorage.setItem("ss_phone_local", rawPhone);
    $("waGetCodeBtn").disabled = true;
    $("waCodeBox").classList.add("hidden");
    $("waStep2").classList.add("on");
    $("waModalStatus").textContent = `Connecting (+${phone}) & generating 8-digit code…`;
    $("waModalStatus").className = "status";
    try {
      const res = await nativeCall("requestWaPairingCode", [phone]);
      $("waCodeText").textContent = res.code;
      $("waCodeBox").classList.remove("hidden");
      $("waStep3").classList.add("on");
      window.AndroidStudio?.copyToClipboard(res.code.replace("-", ""));
      $("waModalStatus").textContent = "✓ Code copied! Paste it in WhatsApp → Linked Devices → Link with phone number.";
      $("waModalStatus").className = "status ok";
    } catch (e) {
      $("waModalStatus").textContent = "Error: " + e.message;
      $("waModalStatus").className = "status err";
    } finally {
      $("waGetCodeBtn").disabled = false;
    }
  });

  $("waCopyCodeBtn").addEventListener("click", () => {
    const code = $("waCodeText").textContent.replace(/[^A-Z0-9]/g, "");
    window.AndroidStudio?.copyToClipboard(code);
    $("waCopyCodeBtn").textContent = "✓ Copied";
    setTimeout(() => { $("waCopyCodeBtn").textContent = "📋 Copy Code"; }, 1400);
  });

  $("waOpenAppBtn").addEventListener("click", () => window.AndroidStudio?.openWhatsAppApp());

  $("waUnlinkBtn").addEventListener("click", async () => {
    $("waUnlinkBtn").disabled = true;
    try {
      await nativeCall("logoutNativeWa");
      state.waConnected = false;
      state.waPhone = null;
      state.waState = "unlinked";
      $("waCodeBox").classList.add("hidden");
      $("waStep2").classList.remove("on");
      $("waStep3").classList.remove("on");
      syncWaUi();
      $("waModalStatus").textContent = "Unlinked from WhatsApp.";
      $("waModalStatus").className = "status";
    } finally {
      $("waUnlinkBtn").disabled = false;
    }
  });

  // ============================================================ Home Hub & Navigation State
  function setHomeMode(mode) {
    state.homeMode = mode;
    $("homeQuickArea").classList.toggle("hidden", mode !== "default");
    $("ytResultsWrap").classList.toggle("hidden", mode !== "search");
    $("homeSoundsWrap").classList.toggle("hidden", mode !== "sounds");
    $("homeHistoryWrap").classList.toggle("hidden", mode !== "history");
    $("ytFilters").classList.toggle("hidden", mode !== "search");
    if (mode === "default") {
      $("ytStatus").classList.add("hidden");
    }
  }

  function enterEditor(tool = "trim") {
    state.inEditor = true;
    $("mainAppBar").classList.add("hidden");
    $("updateBanner").classList.add("hidden");
    $("homeHub").classList.add("hidden");
    $("editorShell").classList.remove("hidden");
    window.AndroidStudio?.setBottomNavVisible(false);
    $("editorClipTitle").textContent = state.loadedTitle || "Sticker Clip";
    setEditorTool(tool);
  }

  function exitEditor() {
    stopPlayback();
    state.inEditor = false;
    $("editorShell").classList.add("hidden");
    $("homeHub").classList.remove("hidden");
    $("mainAppBar").classList.remove("hidden");
    if (state.updateInfo?.hasUpdate && state.updateInfo.tagName !== dismissedUpdateTag) {
      $("updateBanner").classList.remove("hidden");
    }
    window.AndroidStudio?.setBottomNavVisible(true);
  }

  $("editorBackBtn").addEventListener("click", exitEditor);
  $("editorChangeBtn").addEventListener("click", () => {
    exitEditor();
    setHomeMode("default");
  });

  function updateStageForTool() {
    const showManualCrop = state.editorTool === "crop" && state.mode === "manual";
    $("cropStageWrap").classList.toggle("hidden", !showManualCrop);
    $("cropMetaBar").classList.toggle("hidden", !showManualCrop);
    $("vidPlayer").classList.toggle("hidden", showManualCrop || state.visualKind !== "video");
    $("imgPreview").classList.toggle("hidden", showManualCrop || state.visualKind === "video");
    if (showManualCrop && state.visualFile) {
      syncCropFrame(state.visualFile.name + "|" + state.visualFile.size, false);
    }
  }

  function setEditorTool(tool) {
    state.editorTool = tool;
    $("editorToolTabs").querySelectorAll("button[data-tool]").forEach((b) => {
      b.classList.toggle("active", b.dataset.tool === tool);
    });
    $("panelTrim").classList.toggle("hidden", tool !== "trim");
    $("panelCrop").classList.toggle("hidden", tool !== "crop");
    $("panelSound").classList.toggle("hidden", tool !== "sound");
    updateStageForTool();
    if (tool === "sound") {
      if (state.audioSeparate) layoutAudioTrack();
      if (!$("miList").childNodes.length) doMyInstantsSearch(false);
    }
  }

  $("editorToolTabs").addEventListener("click", (ev) => {
    const btn = ev.target.closest("button[data-tool]");
    if (btn) setEditorTool(btn.dataset.tool);
  });

  $("packMetaBtn").addEventListener("click", () => {
    $("packMetaRow").classList.toggle("hidden");
  });

  // ============================================================ Home Paste, Search & Gallery
  function setYtStatus(msg, frac = 0, cls = "") {
    if (!msg) {
      $("ytStatus").classList.add("hidden");
      $("ytBar").classList.add("hidden");
      return;
    }
    $("ytStatus").classList.remove("hidden");
    $("ytStatus").textContent = msg;
    $("ytStatus").className = "status" + (cls ? " " + cls : "");
    if (frac > 0) {
      $("ytBar").classList.remove("hidden");
      $("ytBarIn").style.width = Math.min(100, Math.round(frac * 100)) + "%";
    } else {
      $("ytBar").classList.add("hidden");
      $("ytBarIn").style.width = "0%";
    }
  }

  let acTimer = null;
  function hideAc() {
    clearTimeout(acTimer);
    $("acMenu").classList.add("hidden");
    $("acMenu").textContent = "";
  }

  function updateSearchBtnLabel() {
    const v = $("ytInput").value.trim();
    $("ytSearchBtn").textContent = looksLikeIgUrl(v) ? "Load Reel" : looksLikeYtUrl(v) ? "Load" : "Go";
  }

  $("ytInput").addEventListener("input", () => {
    const v = $("ytInput").value.trim();
    updateSearchBtnLabel();
    clearTimeout(acTimer);
    if (v.length < 2 || looksLikeYtUrl(v) || looksLikeIgUrl(v)) { hideAc(); return; }
    acTimer = setTimeout(async () => {
      try {
        const res = await nativeCall("suggestYouTube", [v]);
        const list = res.suggestions || [];
        if ($("ytInput").value.trim() !== v || !list.length) { hideAc(); return; }
        $("acMenu").textContent = "";
        for (const s of list) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "ac-item";
          b.textContent = "🔍 " + s;
          b.addEventListener("pointerdown", (e) => {
            e.preventDefault();
            $("ytInput").value = s;
            updateSearchBtnLabel();
            hideAc();
            doYouTubeSearchOrLoad();
          });
          $("acMenu").append(b);
        }
        $("acMenu").classList.remove("hidden");
      } catch { hideAc(); }
    }, 180);
  });
  $("ytInput").addEventListener("blur", () => setTimeout(hideAc, 150));
  $("ytInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); hideAc(); doYouTubeSearchOrLoad(); }
  });

  $("pasteLinkBtn").addEventListener("click", async () => {
    try {
      const res = await nativeCall("readClipboardText");
      const text = (res.text || "").trim();
      if (!text) {
        showToast("Clipboard is empty — copy a YT or Reel link first");
        return;
      }
      $("ytInput").value = text;
      updateSearchBtnLabel();
      hideAc();
      if (looksLikeIgUrl(text) || looksLikeYtUrl(text)) {
        doYouTubeSearchOrLoad();
      } else {
        showToast("Pasted! Tap Go to search YouTube.");
      }
    } catch {
      $("ytInput").focus();
      showToast("Tap inside box and press Paste");
    }
  });

  $("ytFilters").addEventListener("click", (ev) => {
    const btn = ev.target.closest("button[data-filter]");
    if (!btn) return;
    state.ytFilter = btn.dataset.filter;
    $("ytFilters").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === btn));
    if ($("ytInput").value.trim() && !looksLikeYtUrl($("ytInput").value.trim()) && !looksLikeIgUrl($("ytInput").value.trim())) {
      doYouTubeSearchOrLoad();
    }
  });

  $("ytBackHomeBtn").addEventListener("click", () => setHomeMode("default"));
  $("soundsBackHomeBtn").addEventListener("click", () => setHomeMode("default"));
  $("historyBackHomeBtn").addEventListener("click", () => setHomeMode("default"));

  // ============================================================ Recent History (Played & Clipped)
  const HISTORY_STORAGE_KEY = "ss_recent_history";
  const MAX_HISTORY_ITEMS = 20;

  function loadHistoryEntries() {
    try {
      const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveHistoryEntries(items) {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(items.slice(0, MAX_HISTORY_ITEMS)));
    } catch { /* ignore storage quota */ }
  }

  function formatHistoryAge(ts) {
    const mins = Math.max(0, Math.floor((Date.now() - (ts || 0)) / 60000));
    if (mins < 1) return "Just now";
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
  }

  function recordHistoryEntry(entry) {
    if (!entry || !entry.key) return;
    const list = loadHistoryEntries().filter((x) => x && x.key !== entry.key);
    list.unshift({
      key: entry.key,
      source: entry.source || "Clip",
      title: String(entry.title || "Untitled clip").slice(0, 120),
      videoId: entry.videoId || "",
      url: entry.url || "",
      thumbnail: entry.thumbnail || "",
      stickered: !!entry.stickered,
      ts: Date.now(),
    });
    saveHistoryEntries(list);
    if (state.homeMode === "history") renderHistoryList();
  }

  function renderHistoryList() {
    const items = loadHistoryEntries();
    const listEl = $("historyList");
    listEl.textContent = "";
    $("historyClearBtn").classList.toggle("hidden", !items.length);
    if (!items.length) {
      $("historyStatus").textContent = "No history yet — play a video or create a sticker to see it here.";
      return;
    }
    $("historyStatus").textContent = "Tap any item to reload it into the studio.";
    for (const item of items) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "history-row";

      if (item.thumbnail) {
        const img = document.createElement("img");
        img.className = "history-thumb";
        img.src = item.thumbnail;
        img.alt = "";
        img.loading = "lazy";
        row.append(img);
      } else {
        const ico = document.createElement("span");
        ico.className = "history-ico";
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("width", "16");
        svg.setAttribute("height", "16");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "currentColor");
        svg.setAttribute("stroke-width", "1.8");
        const poly = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
        poly.setAttribute("points", "6 4 20 12 6 20 6 4");
        svg.appendChild(poly);
        ico.append(svg);
        row.append(ico);
      }

      const body = document.createElement("span");
      body.className = "history-body";
      const ttl = document.createElement("div");
      ttl.className = "history-title";
      ttl.textContent = item.title;
      const meta = document.createElement("div");
      meta.className = "history-meta";
      const tag = item.stickered ? `${item.source} · Sticker created` : item.source;
      meta.textContent = `${tag} · ${formatHistoryAge(item.ts)}`;
      body.append(ttl, meta);

      row.append(body);
      row.addEventListener("click", () => {
        if (item.source === "YouTube" && (item.videoId || item.url)) {
          $("ytInput").value = item.url || `https://youtu.be/${item.videoId}`;
          updateSearchBtnLabel();
          downloadYouTubeItem(item.videoId || item.url, item.title, 0, null, item.thumbnail || "");
        } else if (item.source === "Reel" && item.url) {
          $("ytInput").value = item.url;
          updateSearchBtnLabel();
          downloadInstagramUrl(item.url);
        } else {
          showToast("Local clip from gallery — pick the file again or check My Stickers");
        }
      });
      listEl.append(row);
    }
  }

  $("openHistoryTile").addEventListener("click", () => {
    renderHistoryList();
    setHomeMode("history");
  });

  $("historyClearBtn").addEventListener("click", () => {
    saveHistoryEntries([]);
    renderHistoryList();
  });

  $("openSoundsTile").addEventListener("click", () => {
    setHomeMode("sounds");
    if (!$("homeMiList").childNodes.length) doMyInstantsSearch(true);
  });

  function renderYtCards(items, replace) {
    if (replace) {
      $("ytGrid").textContent = "";
      state.ytItems = [];
      state.ytSeen.clear();
    }
    for (const item of items) {
      if (!item.videoId || state.ytSeen.has(item.videoId)) continue;
      state.ytSeen.add(item.videoId);
      state.ytItems.push(item);

      const card = document.createElement("div");
      card.className = "yt-card";
      const tw = document.createElement("div");
      tw.className = "yt-thumb-wrap";
      const img = document.createElement("img");
      img.className = "yt-thumb";
      img.src = item.thumbnail;
      img.loading = "lazy";
      tw.append(img);
      if (item.durationText) {
        const pill = document.createElement("span");
        pill.className = "dur-pill" + (item.isShort ? " short" : "");
        pill.textContent = item.isShort ? "SHORT" : item.durationText;
        tw.append(pill);
      }
      const body = document.createElement("div");
      body.className = "yt-body";
      const ttl = document.createElement("div");
      ttl.className = "yt-title";
      ttl.textContent = item.title;
      const meta = document.createElement("div");
      meta.className = "yt-meta";
      meta.textContent = [item.channel, item.viewsText].filter(Boolean).join(" · ");
      body.append(ttl, meta);
      card.append(tw, body);
      card.addEventListener("click", () => downloadYouTubeItem(item.videoId, item.title, 0, card, item.thumbnail || ""));
      $("ytGrid").append(card);
    }
    $("ytMoreWrap").classList.toggle("hidden", !state.ytToken);
    setHomeMode("search");
  }

  onNativeEvent("downloadStatus", (d) => setYtStatus(d.message || "Preparing…", 0.08));
  onNativeEvent("downloadProgress", (d) => {
    const label = d.title || "video";
    if (d.total > 0) {
      const pct = Math.min(0.98, d.loaded / d.total);
      setYtStatus(`Downloading “${label}”… ${fmtB(d.loaded)} / ${fmtB(d.total)} (${Math.round(pct * 100)}%)`, pct);
    } else {
      setYtStatus(`Downloading “${label}”… ${fmtB(d.loaded)}`, 0.35);
    }
  });

  async function downloadYouTubeItem(videoIdOrUrl, title = "", fallbackStart = 0, cardEl = null, thumbUrl = "") {
    $("ytGrid").querySelectorAll(".yt-card").forEach((c) => c.classList.remove("sel"));
    if (cardEl) cardEl.classList.add("sel");
    $("ytCancelBtn").classList.remove("hidden");
    $("ytSearchBtn").disabled = true;
    setYtStatus(`Loading ${title ? "“" + title + "”" : "YouTube video"}…`, 0.05);

    try {
      const res = await nativeCall("downloadYouTube", [videoIdOrUrl, title]);
      setYtStatus("Opening video in trimmer…", 0.99);
      const file = await fetchLocalFile(res.localUrl, res.filename, res.mimeType);
      state.loadedTitle = res.title || file.name;
      state.sourceCacheFileName = res.cacheFileName || null;
      const vidId = res.videoId || (String(videoIdOrUrl).length === 11 ? videoIdOrUrl : "");
      const histThumb = thumbUrl || (vidId ? `https://i.ytimg.com/vi/${vidId}/mqdefault.jpg` : "");
      state.activeHistoryEntry = {
        key: vidId ? `yt:${vidId}` : `yt:${videoIdOrUrl}`,
        source: "YouTube",
        title: state.loadedTitle,
        videoId: vidId,
        url: vidId ? `https://youtu.be/${vidId}` : String(videoIdOrUrl),
        thumbnail: histThumb,
      };
      recordHistoryEntry(state.activeHistoryEntry);
      await loadVisualVideo(file, res.startSec || fallbackStart || 0, false);
      setYtStatus("", 0);
      enterEditor("trim");
    } catch (e) {
      const cancelled = e && e.name === "AbortError";
      setYtStatus(cancelled ? "Download cancelled." : "Load error: " + e.message, 0, cancelled ? "" : "err");
    } finally {
      $("ytCancelBtn").classList.add("hidden");
      $("ytSearchBtn").disabled = false;
    }
  }

  async function downloadInstagramUrl(rawUrl) {
    $("ytGrid").querySelectorAll(".yt-card").forEach((c) => c.classList.remove("sel"));
    $("ytCancelBtn").classList.remove("hidden");
    $("ytSearchBtn").disabled = true;
    setYtStatus("Fetching Instagram Reel…", 0.08);

    try {
      const res = await nativeCall("downloadInstagram", [rawUrl]);
      setYtStatus("Opening Reel in trimmer…", 0.99);
      const file = await fetchLocalFile(res.localUrl, res.filename, res.mimeType);
      state.loadedTitle = res.title || file.name;
      state.sourceCacheFileName = res.cacheFileName || null;
      state.activeHistoryEntry = {
        key: `ig:${rawUrl}`,
        source: "Reel",
        title: state.loadedTitle,
        url: rawUrl,
        thumbnail: "",
      };
      recordHistoryEntry(state.activeHistoryEntry);
      await loadVisualVideo(file, 0, false);
      setYtStatus("", 0);
      enterEditor("trim");
    } catch (e) {
      const cancelled = e && e.name === "AbortError";
      setYtStatus(cancelled ? "Download cancelled." : "Instagram error: " + e.message, 0, cancelled ? "" : "err");
    } finally {
      $("ytCancelBtn").classList.add("hidden");
      $("ytSearchBtn").disabled = false;
    }
  }

  $("ytCancelBtn").addEventListener("click", () => window.AndroidStudio?.cancelDownload());

  async function doYouTubeSearchOrLoad() {
    const raw = $("ytInput").value.trim();
    if (!raw) {
      showToast("Paste a link or enter a search term");
      return;
    }
    hideAc();
    if (looksLikeIgUrl(raw)) {
      await downloadInstagramUrl(raw);
      return;
    }
    if (looksLikeYtUrl(raw)) {
      await downloadYouTubeItem(raw, "");
      return;
    }
    state.ytToken = null;
    $("ytSearchBtn").disabled = true;
    setYtStatus(`Searching YouTube for “${raw}”…`, 0.15);
    try {
      const res = await nativeCall("searchYouTube", [raw, state.ytFilter]);
      state.ytToken = res.continuationToken || null;
      renderYtCards(res.items || [], true);
      const vC = state.ytItems.filter((x) => !x.isShort).length;
      const sC = state.ytItems.filter((x) => x.isShort).length;
      $("ytResultsLabel").textContent = state.ytItems.length
        ? `${[vC ? vC + " videos" : "", sC ? sC + " Shorts" : ""].filter(Boolean).join(" + ")}`
        : "No results";
      setYtStatus(state.ytItems.length ? "" : "No results found.", 0);
    } catch (e) {
      setYtStatus("Search error: " + e.message, 0, "err");
    } finally {
      $("ytSearchBtn").disabled = false;
    }
  }

  $("ytSearchBtn").addEventListener("click", doYouTubeSearchOrLoad);
  $("ytMoreBtn").addEventListener("click", async () => {
    if (!state.ytToken) return;
    $("ytMoreBtn").disabled = true;
    $("ytMoreBtn").textContent = "Loading…";
    try {
      const res = await nativeCall("loadMoreYouTube", [state.ytToken, state.ytFilter]);
      state.ytToken = res.continuationToken || null;
      renderYtCards(res.items || [], false);
    } catch (e) {
      setYtStatus("Load more error: " + e.message, 0, "err");
    } finally {
      $("ytMoreBtn").disabled = false;
      $("ytMoreBtn").textContent = "Load more videos";
      $("ytMoreWrap").classList.toggle("hidden", !state.ytToken);
    }
  });

  // Single Device Picker (supports Videos, Images, and GIFs cleanly)
  $("openGalleryBtn").addEventListener("click", async () => {
    try {
      const res = await nativeCall("pickLocalMedia", ["video/*,image/*"]);
      const file = await fetchLocalFile(res.localUrl, res.filename, res.mimeType);
      state.loadedTitle = file.name.replace(/\.[^.]+$/, "");
      state.activeHistoryEntry = {
        key: `local:${file.name}:${file.size}`,
        source: "Clip",
        title: state.loadedTitle,
        thumbnail: "",
      };
      const mime = (res.mimeType || file.type || "").toLowerCase();
      if (mime.startsWith("video/")) {
        state.sourceCacheFileName = res.cacheFileName || null;
        const keepSeparate = state.audioSeparate && !!state.audioFile && !state.visualFile;
        await loadVisualVideo(file, 0, keepSeparate);
      } else {
        state.sourceCacheFileName = null;
        await loadVisualImageOrGif(file);
      }
      recordHistoryEntry(state.activeHistoryEntry);
      enterEditor(mime.startsWith("video/") ? "trim" : "crop");
    } catch (e) {
      if (e.name !== "AbortError") showToast("File error: " + e.message);
    }
  });

  // ============================================================ MyInstants Meme Soundboard (Home + Editor)
  async function doMyInstantsSearch(homeMode) {
    const inp = $(homeMode ? "homeMiInput" : "miInput");
    const btn = $(homeMode ? "homeMiSearchBtn" : "miSearchBtn");
    const st = $(homeMode ? "homeMiStatus" : "miStatus");
    const list = $(homeMode ? "homeMiList" : "miList");

    btn.disabled = true;
    st.textContent = "Searching MyInstants…";
    st.className = "status";
    list.textContent = "";
    try {
      const res = await nativeCall("searchMyInstants", [inp.value.trim()]);
      const items = res.items || [];
      st.textContent = items.length
        ? (homeMode ? "Tap ▶ to preview or Use to pick a video/photo for this sound." : `Found ${items.length} meme sounds.`)
        : "No sounds found.";
      for (const item of items) {
        const row = document.createElement("div");
        row.className = "sound-row";
        const nm = document.createElement("span");
        nm.className = "sound-name";
        nm.textContent = item.title;

        const playBtn = document.createElement("button");
        playBtn.type = "button";
        playBtn.className = "btn-sm";
        playBtn.textContent = "▶";
        playBtn.addEventListener("click", async () => {
          playBtn.disabled = true;
          try {
            const dl = await nativeCall("downloadMyInstants", [item.audioUrl, item.title]);
            const aud = $("auxAudio");
            aud.src = dl.localUrl;
            await aud.play();
          } catch (e) {
            st.textContent = "Preview failed: " + e.message;
            st.className = "status err";
          } finally {
            playBtn.disabled = false;
          }
        });

        const useBtn = document.createElement("button");
        useBtn.type = "button";
        useBtn.className = "go-btn";
        useBtn.style.height = "36px";
        useBtn.textContent = "Use";
        useBtn.addEventListener("click", async () => {
          useBtn.disabled = true;
          try {
            const dl = await nativeCall("downloadMyInstants", [item.audioUrl, item.title]);
            const file = await fetchLocalFile(dl.localUrl, dl.filename, dl.mimeType);
            await loadSeparateAudio(file);
            if (!state.visualFile) {
              showToast(`Sound “${item.title}” ready — pick a Video or Photo!`);
              $("openGalleryBtn").click();
            } else {
              showToast(`Attached “${item.title}”`);
            }
          } catch (e) {
            st.textContent = "Error: " + e.message;
            st.className = "status err";
          } finally {
            useBtn.disabled = false;
          }
        });

        row.append(nm, playBtn, useBtn);
        list.append(row);
      }
    } catch (e) {
      st.textContent = "Search error: " + e.message;
      st.className = "status err";
    } finally {
      btn.disabled = false;
    }
  }

  $("miSearchBtn").addEventListener("click", () => doMyInstantsSearch(false));
  $("miInput").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); doMyInstantsSearch(false); } });
  $("homeMiSearchBtn").addEventListener("click", () => doMyInstantsSearch(true));
  $("homeMiInput").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); doMyInstantsSearch(true); } });

  $("pickAudioBtn").addEventListener("click", async () => {
    try {
      const res = await nativeCall("pickLocalMedia", ["audio/*"]);
      const file = await fetchLocalFile(res.localUrl, res.filename, res.mimeType);
      await loadSeparateAudio(file);
      showToast(`Audio “${file.name}” attached`);
    } catch (e) {
      if (e.name !== "AbortError") showToast("Audio error: " + e.message);
    }
  });

  $("restoreOrigAudioBtn").addEventListener("click", () => {
    if (state.visualKind !== "video" || !state.visualFile) return;
    stopPlayback();
    state.audioSeparate = false;
    state.audioFile = state.visualFile;
    $("sepAudioWrap").classList.add("hidden");
    $("restoreOrigAudioBtn").classList.add("hidden");
    $("vidPlayer").muted = false;
    clearResult();
    refreshSections();
    showToast("Restored original clip audio");
  });

  // ============================================================ Media Loading & Touch Trimmers
  function clearResult() {
    state.result = null;
    state.resultUrls.forEach((u) => URL.revokeObjectURL(u));
    state.resultUrls = [];
    $("resultBox").classList.add("hidden");
    $("createStatus").classList.add("hidden");
    $("createStatus").textContent = "";
    $("createBtn").textContent = "⚡ Create Sticker";
  }

  function refreshSections() {
    const hasVideo = state.visualKind === "video";
    $("videoTrimWrap").classList.toggle("hidden", !hasVideo);
    $("stillNote").classList.toggle("hidden", hasVideo || !state.visualFile);
    $("restoreOrigAudioBtn").classList.toggle("hidden", !(hasVideo && state.audioSeparate));

    const dur = hasVideo
      ? (state.vEnd - state.vStart)
      : state.audioSeparate && state.audioFile
        ? (state.aEnd - state.aStart)
        : state.visualKind === "gif" ? state.gifDuration : 2.0;
    $("clipDurBadge").textContent = fmtT(Math.max(0, dur));
    if (state.mode === "manual" && state.visualFile) {
      const mk = state.visualFile.name + "|" + state.visualFile.size;
      if (!state.crop.hasFrame || state.crop.mediaKey !== mk) syncCropFrame(mk, false);
    }
  }

  async function loadVisualVideo(file, initialStart = 0, separateAudio = false) {
    clearResult();
    stopPlayback();
    const meta = await WAAS.probeVideo(file);
    if (state.visualUrl) URL.revokeObjectURL(state.visualUrl);
    state.visualUrl = URL.createObjectURL(file);
    state.visualKind = "video";
    state.visualFile = file;
    state.audioSeparate = separateAudio;
    if (!separateAudio) {
      state.audioFile = file;
      $("sepAudioWrap").classList.add("hidden");
    }
    state.vDur = meta.duration;
    state.vOffset = meta.offset || 0;
    state.vStart = Math.max(0, Math.min(initialStart, Math.max(0, meta.duration - MIN_LEN)));
    state.vEnd = Math.min(meta.duration, state.vStart + DEFAULT_LEN);
    state.vPh = state.vStart;

    const vid = $("vidPlayer");
    vid.muted = separateAudio;
    vid.src = state.visualUrl;
    vid.addEventListener("loadeddata", () => {
      vid.currentTime = state.vOffset + state.vStart;
      if (state.mode === "manual") syncCropFrame(file.name + "|" + file.size, true);
    }, { once: true });

    $("mediaInfo").textContent = `${file.name} · ${fmtT(meta.duration)} · ${meta.width}×${meta.height}`;
    state.crop.mediaKey = "";
    state.crop.hasFrame = false;
    layoutVideoTrack();
    refreshSections();
    updateStageForTool();
  }

  async function loadVisualImageOrGif(file) {
    clearResult();
    stopPlayback();
    if (state.visualUrl) URL.revokeObjectURL(state.visualUrl);
    state.visualUrl = URL.createObjectURL(file);
    state.visualFile = file;
    if (!state.audioSeparate) {
      state.audioFile = null;
      $("sepAudioWrap").classList.add("hidden");
    }

    let animated = false;
    let infoText = "";
    if (WAAS.isAnimationFile(file)) {
      try {
        const g = await WAAS.probeAnimation(file);
        if (g.animated) {
          animated = true;
          state.visualKind = "gif";
          state.gifDuration = Math.min(MAX_STICKER_SEC, g.duration);
          infoText = `${file.name} · GIF ${fmtT(g.duration)} · ${g.width}×${g.height}`;
        }
      } catch { /* fall back to still image */ }
    }
    if (!animated) {
      const m = await WAAS.probeImage(file);
      state.visualKind = "image";
      infoText = `${file.name} · ${m.width}×${m.height}`;
    }

    const img = $("imgPreview");
    img.src = state.visualUrl;
    img.onload = () => {
      if (state.mode === "manual") syncCropFrame(file.name + "|" + file.size, true);
    };
    $("mediaInfo").textContent = infoText;
    state.crop.mediaKey = "";
    state.crop.hasFrame = false;
    refreshSections();
    updateStageForTool();
  }

  async function loadSeparateAudio(file) {
    clearResult();
    stopPlayback();
    const a = await WAAS.probeAudio(file);
    if (state.aUrl) URL.revokeObjectURL(state.aUrl);
    state.aUrl = URL.createObjectURL(file);
    state.audioFile = file;
    state.audioSeparate = true;
    state.aDur = a.duration;
    state.aStart = 0;
    state.aEnd = Math.min(a.duration, DEFAULT_LEN);
    state.aPh = 0;
    state.aPeaks = a.peaks;
    state.aPeakMax = a.peakMax;

    $("sepAudioWrap").classList.remove("hidden");
    $("sepAudioInfo").textContent = `${file.name} · ${fmtT(a.duration)}`;
    $("auxAudio").src = state.aUrl;
    if (state.visualKind === "video") $("vidPlayer").muted = true;
    layoutAudioTrack();
    drawAudioWave();
    refreshSections();
  }

  function layoutVideoTrack() {
    const d = state.vDur || 1;
    const pct = (x) => Math.max(0, Math.min(100, (x / d) * 100)) + "%";
    $("vSel").style.left = pct(state.vStart);
    $("vSel").style.width = Math.max(0, ((state.vEnd - state.vStart) / d) * 100) + "%";
    $("vHS").style.left = pct(state.vStart);
    $("vHE").style.left = pct(state.vEnd);
    $("vPh").style.left = pct(state.vPh);
    $("vT0").textContent = fmtT(state.vStart);
    $("vCur").textContent = "cursor " + fmtT(state.vPh);
    $("vT1").textContent = fmtT(state.vEnd);
    const clipLen = Math.max(0, state.vEnd - state.vStart);
    $("clipDurBadge").textContent = fmtT(clipLen) + (clipLen > MAX_STICKER_SEC ? " (max 10s)" : "");
  }

  function layoutAudioTrack() {
    const d = state.aDur || 1;
    const pct = (x) => Math.max(0, Math.min(100, (x / d) * 100)) + "%";
    $("aSel").style.left = pct(state.aStart);
    $("aSel").style.width = Math.max(0, ((state.aEnd - state.aStart) / d) * 100) + "%";
    $("aHS").style.left = pct(state.aStart);
    $("aHE").style.left = pct(state.aEnd);
    $("aPh").style.left = pct(state.aPh);
    $("aT0").textContent = fmtT(state.aStart);
    $("aDur").textContent = "clip " + fmtT(state.aEnd - state.aStart);
    $("aT1").textContent = fmtT(state.aEnd);
  }

  function drawAudioWave() {
    const cv = $("aWave");
    const tr = $("aTrack");
    if (!tr.clientWidth || !state.aPeaks) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(tr.clientWidth * dpr);
    cv.height = Math.round(tr.clientHeight * dpr);
    const ctx = cv.getContext("2d");
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = "#9baab4";
    const n = state.aPeaks.length, cols = cv.width, mid = cv.height / 2, norm = 1 / (state.aPeakMax || 1);
    for (let x = 0; x < cols; x++) {
      const a = Math.floor((x / cols) * n), b = Math.max(a + 1, Math.floor(((x + 1) / cols) * n));
      let p = 0;
      for (let i = a; i < b && i < n; i++) if (state.aPeaks[i] > p) p = state.aPeaks[i];
      const h = Math.max(1, p * norm * (cv.height - 6));
      ctx.fillRect(x, mid - h / 2, 1, h);
    }
  }

  let vRaf = 0, aRaf = 0;
  function stopPlayback() {
    cancelAnimationFrame(vRaf);
    cancelAnimationFrame(aRaf);
    if (!$("vidPlayer").paused) $("vidPlayer").pause();
    if (!$("auxAudio").paused) $("auxAudio").pause();
    state.vStopAt = null;
    state.aStopAt = null;
    $("vPlayClip").textContent = "▶ Play Clip";
  }

  function wireTrack(trackEl, hsEl, heEl, isVideo) {
    let drag = null;
    const apply = (ev) => {
      const r = trackEl.getBoundingClientRect();
      const dur = isVideo ? state.vDur : state.aDur;
      const x = Math.max(0, Math.min(1, (ev.clientX - r.left) / (r.width || 1))) * dur;
      if (isVideo) {
        if (drag === "s") { state.vStart = Math.max(0, Math.min(x, state.vEnd - MIN_LEN)); state.vPh = state.vStart; }
        else if (drag === "e") { state.vEnd = Math.min(dur, Math.max(x, state.vStart + MIN_LEN)); state.vPh = Math.max(state.vStart, state.vEnd - 0.03); }
        else { state.vPh = x; }
        $("vidPlayer").currentTime = state.vOffset + state.vPh;
        layoutVideoTrack();
      } else {
        if (drag === "s") { state.aStart = Math.max(0, Math.min(x, state.aEnd - MIN_LEN)); state.aPh = state.aStart; }
        else if (drag === "e") { state.aEnd = Math.min(dur, Math.max(x, state.aStart + MIN_LEN)); state.aPh = state.aEnd; }
        else { state.aPh = x; }
        layoutAudioTrack();
      }
      clearResult();
    };
    trackEl.addEventListener("pointerdown", (ev) => {
      if ((isVideo ? !state.vDur : !state.aDur) || state.creating) return;
      drag = ev.target === hsEl ? "s" : ev.target === heEl ? "e" : "p";
      try { trackEl.setPointerCapture(ev.pointerId); } catch {}
      stopPlayback();
      apply(ev);
    });
    trackEl.addEventListener("pointermove", (ev) => { if (drag) apply(ev); });
    const end = () => { drag = null; };
    trackEl.addEventListener("pointerup", end);
    trackEl.addEventListener("pointercancel", end);
  }
  wireTrack($("vTrack"), $("vHS"), $("vHE"), true);
  wireTrack($("aTrack"), $("aHS"), $("aHE"), false);

  $("vidPlayer").addEventListener("seeked", () => {
    if (state.mode === "manual" && state.visualFile) syncCropFrame(state.visualFile.name + "|" + state.visualFile.size, false);
  });

  function toggleVideoClipPlay() {
    const vid = $("vidPlayer");
    if (!vid.paused) { stopPlayback(); return; }
    stopPlayback();
    state.vStopAt = state.vEnd;
    vid.currentTime = state.vOffset + state.vStart;
    $("vPlayClip").textContent = "⏸ Pause";
    vid.play().then(() => {
      let lastTick = 0;
      const tick = (now) => {
        if (document.hidden || !state.inEditor) { stopPlayback(); return; }
        if (now - lastTick >= 16.5) {
          lastTick = now;
          state.vPh = Math.max(0, vid.currentTime - state.vOffset);
          layoutVideoTrack();
        }
        if (state.vStopAt != null && vid.currentTime >= state.vOffset + state.vStopAt) { stopPlayback(); return; }
        if (!vid.paused) vRaf = requestAnimationFrame(tick);
      };
      vRaf = requestAnimationFrame(tick);
    }).catch(() => stopPlayback());
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopPlayback();
  });

  $("vPlayClip").addEventListener("click", toggleVideoClipPlay);
  $("vidPlayer").addEventListener("click", toggleVideoClipPlay);

  $("vSetStart").addEventListener("click", () => {
    state.vStart = Math.max(0, Math.min(state.vPh, state.vEnd - MIN_LEN));
    layoutVideoTrack();
    clearResult();
  });
  $("vSetEnd").addEventListener("click", () => {
    state.vEnd = Math.min(state.vDur, Math.max(state.vPh, state.vStart + MIN_LEN));
    layoutVideoTrack();
    clearResult();
  });

  document.querySelectorAll(".snap-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!state.vDur) return;
      const sec = Number(btn.dataset.sec);
      state.vEnd = Math.min(state.vDur, state.vStart + sec);
      layoutVideoTrack();
      clearResult();
    });
  });

  $("aPlayClip").addEventListener("click", () => {
    const aud = $("auxAudio");
    if (!aud.paused) { stopPlayback(); return; }
    stopPlayback();
    aud.src = state.aUrl;
    state.aStopAt = state.aEnd;
    aud.currentTime = state.aStart;
    aud.play().then(() => {
      let lastTick = 0;
      const tick = (now) => {
        if (document.hidden || !state.inEditor) { stopPlayback(); return; }
        if (now - lastTick >= 16.5) {
          lastTick = now;
          state.aPh = aud.currentTime;
          layoutAudioTrack();
        }
        if (state.aStopAt != null && aud.currentTime >= state.aStopAt) { stopPlayback(); return; }
        if (!aud.paused) aRaf = requestAnimationFrame(tick);
      };
      aRaf = requestAnimationFrame(tick);
    }).catch(() => {});
  });

  // ============================================================ Framing & Touch Manual Cropper
  function getNormalizedCrop() {
    const c = state.crop;
    if (state.mode !== "manual" || !c.vw || !c.vh || !c.w || !c.h) return null;
    return {
      x: +(c.x / c.vw).toFixed(4),
      y: +(c.y / c.vh).toFixed(4),
      w: +(c.w / c.vw).toFixed(4),
      h: +(c.h / c.vh).toFixed(4),
    };
  }

  function layoutCropBox() {
    const c = state.crop;
    if (!c.vw || !c.vh) return;
    const box = $("cropBox");
    box.style.left = (c.x / c.vw) * 100 + "%";
    box.style.top = (c.y / c.vh) * 100 + "%";
    box.style.width = (c.w / c.vw) * 100 + "%";
    box.style.height = (c.h / c.vh) * 100 + "%";
    $("cropDim").textContent = `${Math.round(c.w)} × ${Math.round(c.h)} px${c.lock ? " (1:1)" : ""}`;

    const pcv = $("cropPreview");
    const pctx = pcv.getContext("2d");
    pctx.clearRect(0, 0, pcv.width, pcv.height);
    if (c.hasFrame && WAAS._internals?.drawFrame) {
      WAAS._internals.drawFrame(pctx, $("cropFrame"), "manual", pcv.width, getNormalizedCrop());
    }
  }

  function resetCropBox() {
    const c = state.crop;
    if (!c.vw || !c.vh) return;
    if (c.lock) {
      const side = Math.min(c.vw, c.vh);
      c.w = side; c.h = side;
      c.x = (c.vw - side) / 2;
      c.y = (c.vh - side) / 2;
    } else {
      c.x = 0; c.y = 0; c.w = c.vw; c.h = c.vh;
    }
    layoutCropBox();
  }

  function syncCropFrame(mediaKey, forceReset) {
    const src = state.visualKind === "video" ? $("vidPlayer") : $("imgPreview");
    if (!src) return;
    const vw = src.videoWidth || src.naturalWidth || 0;
    const vh = src.videoHeight || src.naturalHeight || 0;
    if (!vw || !vh) return;

    const c = state.crop;
    const isNew = forceReset || mediaKey !== c.mediaKey || vw !== c.vw || vh !== c.vh;
    c.vw = vw; c.vh = vh; c.mediaKey = mediaKey;

    const maxW = Math.min(window.innerWidth - 40, 360);
    const maxH = 220;
    const scale = Math.min(maxW / vw, maxH / vh, 1);
    $("cropStage").style.width = Math.max(120, Math.round(vw * scale)) + "px";
    $("cropStage").style.height = Math.max(90, Math.round(vh * scale)) + "px";

    const cv = $("cropFrame");
    cv.width = vw; cv.height = vh;
    const ctx = cv.getContext("2d");
    ctx.clearRect(0, 0, vw, vh);
    try { ctx.drawImage(src, 0, 0, vw, vh); c.hasFrame = true; } catch { c.hasFrame = false; }

    $("cropGrab").classList.toggle("hidden", state.visualKind !== "video");
    if (isNew || c.w <= 0 || c.h <= 0) resetCropBox();
    else layoutCropBox();
  }

  $("frameSeg").addEventListener("click", (ev) => {
    const btn = ev.target.closest("button[data-mode]");
    if (!btn) return;
    state.mode = btn.dataset.mode;
    $("frameSeg").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === btn));
    updateStageForTool();
    clearResult();
  });

  let cDrag = null;
  $("cropBox").addEventListener("pointerdown", (ev) => {
    const c = state.crop;
    if (!c.vw || !c.vh || state.creating) return;
    ev.preventDefault();
    const hnd = ev.target?.getAttribute?.("data-h") || "move";
    const r = $("cropStage").getBoundingClientRect();
    cDrag = { hnd, sx: ev.clientX, sy: ev.clientY, rw: r.width || 1, rh: r.height || 1, ox: c.x, oy: c.y, ow: c.w, oh: c.h };
    try { $("cropBox").setPointerCapture(ev.pointerId); } catch {}
  });
  $("cropBox").addEventListener("pointermove", (ev) => {
    if (!cDrag) return;
    const c = state.crop;
    const dx = ((ev.clientX - cDrag.sx) / cDrag.rw) * c.vw;
    const dy = ((ev.clientY - cDrag.sy) / cDrag.rh) * c.vh;
    const min = Math.max(20, Math.floor(Math.min(c.vw, c.vh) * 0.15));

    if (cDrag.hnd === "move") {
      c.x = Math.max(0, Math.min(c.vw - cDrag.ow, cDrag.ox + dx));
      c.y = Math.max(0, Math.min(c.vh - cDrag.oh, cDrag.oy + dy));
      layoutCropBox();
      return;
    }

    if (c.lock) {
      let ax = cDrag.ox, ay = cDrag.oy, dirX = 1, dirY = 1, raw = cDrag.ow;
      if (cDrag.hnd === "se") { ax = cDrag.ox; ay = cDrag.oy; dirX = 1; dirY = 1; raw = Math.max(cDrag.ow + dx, cDrag.oh + dy); }
      else if (cDrag.hnd === "sw") { ax = cDrag.ox + cDrag.ow; ay = cDrag.oy; dirX = -1; dirY = 1; raw = Math.max(cDrag.ow - dx, cDrag.oh + dy); }
      else if (cDrag.hnd === "ne") { ax = cDrag.ox; ay = cDrag.oy + cDrag.oh; dirX = 1; dirY = -1; raw = Math.max(cDrag.ow + dx, cDrag.oh - dy); }
      else if (cDrag.hnd === "nw") { ax = cDrag.ox + cDrag.ow; ay = cDrag.oy + cDrag.oh; dirX = -1; dirY = -1; raw = Math.max(cDrag.ow - dx, cDrag.oh - dy); }

      const maxSide = Math.max(min, Math.min(dirX === 1 ? c.vw - ax : ax, dirY === 1 ? c.vh - ay : ay));
      const side = Math.max(min, Math.min(maxSide, raw));
      c.w = side; c.h = side;
      c.x = dirX === 1 ? ax : ax - side;
      c.y = dirY === 1 ? ay : ay - side;
      layoutCropBox();
      return;
    }

    let left = cDrag.ox, top = cDrag.oy, right = cDrag.ox + cDrag.ow, bottom = cDrag.oy + cDrag.oh;
    if (cDrag.hnd.includes("w")) left = Math.max(0, Math.min(right - min, cDrag.ox + dx));
    if (cDrag.hnd.includes("e")) right = Math.min(c.vw, Math.max(left + min, cDrag.ox + cDrag.ow + dx));
    if (cDrag.hnd.includes("n")) top = Math.max(0, Math.min(bottom - min, cDrag.oy + dy));
    if (cDrag.hnd.includes("s")) bottom = Math.min(c.vh, Math.max(top + min, cDrag.oy + cDrag.oh + dy));
    c.x = left; c.y = top; c.w = right - left; c.h = bottom - top;
    layoutCropBox();
  });
  const endCropDrag = () => { if (cDrag) { cDrag = null; clearResult(); } };
  $("cropBox").addEventListener("pointerup", endCropDrag);
  $("cropBox").addEventListener("pointercancel", endCropDrag);

  $("cropLock").addEventListener("change", () => {
    const c = state.crop;
    c.lock = $("cropLock").checked;
    if (c.lock && c.vw && c.vh) {
      const side = Math.min(c.w, c.h);
      c.x = Math.max(0, Math.min(c.vw - side, c.x + (c.w - side) / 2));
      c.y = Math.max(0, Math.min(c.vh - side, c.y + (c.h - side) / 2));
      c.w = side; c.h = side;
    }
    layoutCropBox();
    clearResult();
  });
  $("cropCenter").addEventListener("click", () => {
    const c = state.crop;
    if (!c.vw || !c.vh) return;
    c.x = (c.vw - c.w) / 2;
    c.y = (c.vh - c.h) / 2;
    layoutCropBox();
    clearResult();
  });
  $("cropReset").addEventListener("click", () => { resetCropBox(); clearResult(); });
  $("cropGrab").addEventListener("click", () => {
    if (state.visualFile) syncCropFrame(state.visualFile.name + "|" + state.visualFile.size, false);
  });

  // ============================================================ Render, Auto-Save & Exports
  function setCreateStatus(msg, frac = 0, cls = "") {
    if (!msg && frac <= 0) {
      $("createStatus").classList.add("hidden");
      $("createBar").classList.add("hidden");
      return;
    }
    $("createStatus").classList.remove("hidden");
    $("createStatus").textContent = msg;
    $("createStatus").className = "status" + (cls ? " " + cls : "");
    if (frac > 0) {
      $("createBar").classList.remove("hidden");
      $("createBarIn").style.width = Math.min(100, Math.round(frac * 100)) + "%";
    } else {
      $("createBar").classList.add("hidden");
      $("createBarIn").style.width = "0%";
    }
  }

  $("createBtn").addEventListener("click", async () => {
    if (state.creating || !state.visualFile) return;
    stopPlayback();
    clearResult();
    state.creating = true;
    const ac = new AbortController();
    state.createAbort = ac;
    $("createBtn").disabled = true;
    $("cancelCreateBtn").classList.remove("hidden");
    setCreateStatus("Reading frames…", 0.05);

    try {
      const clipDur = Math.min(MAX_STICKER_SEC, Math.max(MIN_LEN, state.vEnd - state.vStart));
      const visual = state.visualKind === "image"
        ? { kind: "image", file: state.visualFile }
        : state.visualKind === "gif"
          ? { kind: "gif", file: state.visualFile, start: 0, dur: Math.min(MAX_STICKER_SEC, state.gifDuration) }
          : { kind: "video", file: state.visualFile, start: state.vStart, dur: clipDur };

      const audio = state.audioSeparate && state.audioFile
        ? { file: state.audioFile, start: state.aStart, dur: Math.min(MAX_STICKER_SEC, state.aEnd - state.aStart) }
        : state.visualKind === "video"
          ? { file: state.visualFile, start: state.vStart, dur: clipDur }
          : null;

      const an = await WAAS.analyze({
        visual,
        audio,
        fit: "repetir",
        mode: state.mode,
        crop: getNormalizedCrop(),
        signal: ac.signal,
        onProgress: (txt, frac) => setCreateStatus(txt, frac * 0.45),
      });

      let res;
      try {
        if (!an.auto) throw new Error("Clip exceeds WhatsApp's 1 MB animated sticker limit. Shorten the clip to 3–8 seconds.");
        res = await WAAS.create(an, {
          side: an.auto.side,
          fps: an.auto.fps,
          audio,
          packName: $("packIn").value,
          publisher: $("authorIn").value,
          signal: ac.signal,
          onProgress: (txt, frac) => setCreateStatus(txt, 0.45 + frac * 0.55),
        });
      } finally {
        WAAS.release(an);
      }

      state.result = res;
      const u1 = URL.createObjectURL(res.webp);
      const u2 = res.ogg ? URL.createObjectURL(res.ogg) : null;
      state.resultUrls.push(u1);
      if (u2) state.resultUrls.push(u2);

      $("resImg").src = u1;
      $("resSoundBadge").classList.toggle("hidden", !u2);
      $("previewTogetherBtn").textContent = u2 ? "▶ Replay with Sound" : "↻ Replay Sticker";
      const i = res.info;
      $("resInfo").textContent = `${fmtT(i.duracion)} · ${i.lado}×${i.lado} · ${fmtB(i.webpBytes)}${u2 ? " · Audio ON" : ""}`;

      const hasVideoClip = state.visualKind === "video" && !!state.sourceCacheFileName;
      $("shareClipBtn").classList.toggle("hidden", !hasVideoClip);
      $("saveGalleryBtn").classList.toggle("hidden", !hasVideoClip);
      $("resultBox").classList.remove("hidden");
      $("createBtn").textContent = "↻ Re-Create Sticker";
      setCreateStatus("", 0);

      // Save to My Stickers immediately so it's preserved for bulk "Send all to you"
      const webpB64 = await blobToBase64(res.webp);
      const oggB64 = res.ogg ? await blobToBase64(res.ogg) : "";
      await nativeCall("saveSticker", [
        state.loadedTitle || "Sound Sticker",
        webpB64,
        oggB64,
        JSON.stringify(res.info),
        $("packIn").value.trim(),
        $("authorIn").value.trim(),
      ]);
      if (state.activeHistoryEntry) {
        recordHistoryEntry({ ...state.activeHistoryEntry, stickered: true });
      } else {
        recordHistoryEntry({
          key: `clip:${state.loadedTitle || "sticker"}`,
          source: "Clip",
          title: state.loadedTitle || "Sound Sticker",
          stickered: true,
        });
      }
    } catch (e) {
      const cancelled = e && e.name === "AbortError";
      setCreateStatus(cancelled ? "Cancelled." : "Error: " + e.message, 0, cancelled ? "" : "err");
    } finally {
      state.creating = false;
      state.createAbort = null;
      $("createBtn").disabled = false;
      $("cancelCreateBtn").classList.add("hidden");
    }
  });

  $("cancelCreateBtn").addEventListener("click", () => state.createAbort?.abort());
  $("resultCloseBtn").addEventListener("click", () => $("resultBox").classList.add("hidden"));
  $("resultBox").addEventListener("click", (ev) => {
    if (ev.target === $("resultBox")) $("resultBox").classList.add("hidden");
  });

  function playRenderedPreview() {
    if (!state.result) return;
    const u = $("resImg").src;
    $("resImg").src = "";
    $("resImg").src = u;
    if (state.resultUrls.length >= 2) {
      const aud = $("auxAudio");
      aud.src = state.resultUrls[1];
      aud.currentTime = 0;
      aud.play().catch(() => {});
    }
  }
  $("previewTogetherBtn").addEventListener("click", playRenderedPreview);
  $("resPreviewTap").addEventListener("click", playRenderedPreview);

  $("sendAudioWaBtn").addEventListener("click", async () => {
    if (!state.result) return;
    if (!state.waConnected) { openWaModal(); return; }
    $("sendAudioWaBtn").disabled = true;
    const origTxt = $("sendAudioWaBtn").textContent;
    $("sendAudioWaBtn").textContent = "Sending to Self Chat…";
    try {
      const webpB64 = await blobToBase64(state.result.webp);
      const oggB64 = state.result.ogg ? await blobToBase64(state.result.ogg) : "";
      await nativeCall("sendNativeAudioSticker", [
        "self",
        webpB64,
        oggB64,
        JSON.stringify(state.result.info),
      ]);
      $("resultBox").classList.add("hidden");
      showSentPopup("YOU", 1);
    } catch (e) {
      showToast("Send error: " + e.message);
    } finally {
      $("sendAudioWaBtn").disabled = false;
      $("sendAudioWaBtn").textContent = origTxt;
    }
  });

  $("forwardWaBtn").addEventListener("click", async () => {
    if (!state.result) return;
    if (!state.waConnected) {
      openWaModal();
      return;
    }
    $("forwardWaBtn").disabled = true;
    try {
      const webpB64 = await blobToBase64(state.result.webp);
      const oggB64 = state.result.ogg ? await blobToBase64(state.result.ogg) : "";
      await nativeCall("sendNativeAudioSticker", [
        "self",
        webpB64,
        oggB64,
        JSON.stringify(state.result.info),
      ]);
      $("resultBox").classList.add("hidden");
      window.AndroidStudio?.openWhatsAppApp();
      showSentPopup("Self Chat — tap forward in WhatsApp", 1);
    } catch (e) {
      showToast("Error: " + e.message);
    } finally {
      $("forwardWaBtn").disabled = false;
    }
  });

  $("saveOnlyBtn").addEventListener("click", () => {
    $("resultBox").classList.add("hidden");
    exitEditor();
    window.AndroidStudio?.selectNavTab("library");
    $("sectionCreate").classList.add("hidden");
    $("sectionLibrary").classList.remove("hidden");
    loadLibrary();
    showToast("Saved to My Stickers — send anytime or use Send all to you!");
  });

  $("addToWaBtn").addEventListener("click", async () => {
    $("addToWaBtn").disabled = true;
    try {
      const res = await nativeCall("addPackToWhatsApp", [$("packIn").value.trim(), $("authorIn").value.trim()]);
      showToast(res.message || "Added to WhatsApp Sticker Tray!");
    } catch (e) {
      if (e.name !== "AbortError") showToast(e.message);
    } finally {
      $("addToWaBtn").disabled = false;
    }
  });

  $("libAddWaBtn").addEventListener("click", async () => {
    $("libAddWaBtn").disabled = true;
    try {
      const res = await nativeCall("addPackToWhatsApp", [$("packIn").value.trim(), $("authorIn").value.trim()]);
      $("libStatus").textContent = "✓ " + (res.message || "Added to WhatsApp Sticker Tray!");
      $("libStatus").className = "status ok";
    } catch (e) {
      if (e.name !== "AbortError") {
        $("libStatus").textContent = e.message;
        $("libStatus").className = "status err";
      }
    } finally {
      $("libAddWaBtn").disabled = false;
    }
  });

  $("shareWebpBtn").addEventListener("click", async () => {
    if (!state.result) return;
    $("shareWebpBtn").disabled = true;
    try {
      const webpB64 = await blobToBase64(state.result.webp);
      await nativeCall("shareStickerWebp", [webpB64, state.loadedTitle || "soundsticker"]);
    } catch (e) {
      showToast("Share error: " + e.message);
    } finally {
      $("shareWebpBtn").disabled = false;
    }
  });

  $("shareClipBtn").addEventListener("click", async () => {
    if (!state.sourceCacheFileName) return;
    $("shareClipBtn").disabled = true;
    try {
      await nativeCall("shareTrimmedClip", [
        state.sourceCacheFileName,
        state.vOffset + state.vStart,
        state.vOffset + state.vEnd,
        state.loadedTitle || "soundsticker-clip",
      ]);
      showToast("Share sheet opened!");
    } catch (e) {
      showToast("Share clip error: " + e.message);
    } finally {
      $("shareClipBtn").disabled = false;
    }
  });

  $("saveGalleryBtn").addEventListener("click", async () => {
    if (!state.sourceCacheFileName) return;
    $("saveGalleryBtn").disabled = true;
    try {
      const res = await nativeCall("saveClipToGallery", [
        state.sourceCacheFileName,
        state.vOffset + state.vStart,
        state.vOffset + state.vEnd,
        state.loadedTitle || "SoundSticker",
      ]);
      showToast(`Saved to Gallery (${res.folder}/${res.savedName})`);
    } catch (e) {
      showToast("Save error: " + e.message);
    } finally {
      $("saveGalleryBtn").disabled = false;
    }
  });

  // ============================================================ Saved Stickers Library + Bulk Send All
  let libraryItems = [];

  async function loadLibrary() {
    $("libStatus").textContent = "Loading saved stickers…";
    $("libStatus").className = "status";
    $("libGrid").textContent = "";
    try {
      const res = await nativeCall("listStickers");
      const items = res.stickers || [];
      libraryItems = items;
      $("libCountLabel").textContent = `${items.length} sticker${items.length === 1 ? "" : "s"} saved`;
      $("sendAllToYouBtn").disabled = items.length === 0;
      if (!items.length) {
        $("libStatus").textContent = "No stickers yet. Create one & save it here — then tap Send all to you!";
        return;
      }
      $("libStatus").textContent = "Tap a sticker to replay audio, or Send all to you in bulk.";

      for (const item of items) {
        const card = document.createElement("div");
        card.className = "lib-card";

        const imgWrap = document.createElement("div");
        imgWrap.className = "lib-img-wrap";
        const img = document.createElement("img");
        img.className = "lib-img";
        img.src = item.webpUrl;
        img.alt = item.name;
        imgWrap.append(img);
        if (item.oggUrl) {
          const badge = document.createElement("span");
          badge.className = "play-badge";
          badge.textContent = "🔊";
          imgWrap.append(badge);
        }
        imgWrap.addEventListener("click", () => {
          const u = img.src;
          img.src = "";
          img.src = u;
          if (item.oggUrl) {
            const aud = $("auxAudio");
            aud.src = item.oggUrl;
            aud.currentTime = 0;
            aud.play().catch(() => {});
          }
        });

        const nm = document.createElement("div");
        nm.className = "lib-name";
        nm.textContent = item.name;

        const btns = document.createElement("div");
        btns.className = "lib-btns";

        const sendWaBtn = document.createElement("button");
        sendWaBtn.type = "button";
        sendWaBtn.className = "act grow";
        sendWaBtn.textContent = "🔊 Send";
        sendWaBtn.addEventListener("click", async () => {
          if (!state.waConnected) { openWaModal(); return; }
          sendWaBtn.disabled = true;
          sendWaBtn.textContent = "Sending…";
          try {
            await nativeCall("sendSavedNativeAudioSticker", [item.id, "self"]);
            showSentPopup("YOU", 1);
          } catch (e) {
            $("libStatus").textContent = "Send error: " + e.message;
            $("libStatus").className = "status err";
          } finally {
            sendWaBtn.disabled = false;
            sendWaBtn.textContent = "🔊 Send";
          }
        });

        const shareBtn = document.createElement("button");
        shareBtn.type = "button";
        shareBtn.className = "sec";
        shareBtn.textContent = "📤";
        shareBtn.title = "Share .webp";
        shareBtn.addEventListener("click", async () => {
          await nativeCall("shareSavedSticker", [item.id, "webp"]).catch((e) => {
            $("libStatus").textContent = "Share error: " + e.message;
            $("libStatus").className = "status err";
          });
        });

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "sec";
        delBtn.textContent = "🗑";
        delBtn.addEventListener("click", async () => {
          await nativeCall("deleteSticker", [item.id]).catch(() => {});
          loadLibrary();
        });

        btns.append(sendWaBtn, shareBtn, delBtn);
        card.append(imgWrap, nm, btns);
        $("libGrid").append(card);
      }
    } catch (e) {
      $("libStatus").textContent = "Error loading library: " + e.message;
      $("libStatus").className = "status err";
    }
  }

  $("sendAllToYouBtn").addEventListener("click", async () => {
    if (!libraryItems.length) {
      showToast("No saved stickers yet!");
      return;
    }
    if (!state.waConnected) {
      openWaModal();
      return;
    }
    const btn = $("sendAllToYouBtn");
    btn.disabled = true;
    let sentCount = 0;
    try {
      for (let i = 0; i < libraryItems.length; i++) {
        btn.textContent = `Sending ${i + 1}/${libraryItems.length}…`;
        await nativeCall("sendSavedNativeAudioSticker", [libraryItems[i].id, "self"]);
        sentCount++;
      }
      showSentPopup("YOU", sentCount);
    } catch (e) {
      if (sentCount > 0) {
        showSentPopup("YOU", sentCount);
        showToast(`Sent ${sentCount}, stopped on error: ${e.message}`);
      } else {
        $("libStatus").textContent = "Bulk send error: " + e.message;
        $("libStatus").className = "status err";
      }
    } finally {
      btn.disabled = libraryItems.length === 0;
      btn.textContent = "Send all to you";
    }
  });

  // ============================================================ Native Navigation & Android Share Events
  onNativeEvent("switchSection", (d) => {
    stopPlayback();
    const sec = d.section || "create";
    $("sectionCreate").classList.toggle("hidden", sec !== "create");
    $("sectionLibrary").classList.toggle("hidden", sec !== "library");
    if (sec === "library") loadLibrary();
  });

  onNativeEvent("exitEditor", () => {
    if (state.inEditor) exitEditor();
  });

  onNativeEvent("sharedYouTubeUrl", (d) => {
    if (state.inEditor) exitEditor();
    setHomeMode("default");
    $("ytInput").value = d.url || "";
    updateSearchBtnLabel();
    downloadYouTubeItem(d.videoId || d.url, "", d.startSec || 0);
  });

  onNativeEvent("sharedInstagramUrl", (d) => {
    if (state.inEditor) exitEditor();
    setHomeMode("default");
    $("ytInput").value = d.url || "";
    updateSearchBtnLabel();
    downloadInstagramUrl(d.url || "");
  });

  onNativeEvent("sharedLocalMedia", async (d) => {
    try {
      const file = await fetchLocalFile(d.localUrl, d.filename, d.mimeType);
      state.loadedTitle = file.name.replace(/\.[^.]+$/, "");
      state.sourceCacheFileName = d.cacheFileName || null;
      if ((d.mimeType || "").startsWith("video/")) {
        await loadVisualVideo(file, 0, false);
        enterEditor("trim");
      } else {
        await loadVisualImageOrGif(file);
        enterEditor("crop");
      }
    } catch (e) {
      showToast("Could not load shared file: " + e.message);
    }
  });

  // Boot
  syncWaUi();
  refreshNativeWaStatus();
  showWhatsNewIfNeeded();
  setInterval(refreshNativeWaStatus, 6000);
  setTimeout(() => checkForUpdates(false), 1400);
  window.AndroidStudio?.notifyStudioReady();
})();
