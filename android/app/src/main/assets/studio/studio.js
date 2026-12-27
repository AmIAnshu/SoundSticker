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

  // ============================================================ UI helpers (icons, labels, busy state)
  const SVG_NS = "http://www.w3.org/2000/svg";
  function iconEl(name, extraCls = "") {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "ic" + (extraCls ? " " + extraCls : ""));
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS(SVG_NS, "use");
    use.setAttribute("href", "#i-" + name);
    svg.append(use);
    return svg;
  }
  // Sets a button's content to [icon] + label without innerHTML (keeps CSP/XSS-safe).
  function setBtn(btnOrId, label, icon) {
    const btn = typeof btnOrId === "string" ? $(btnOrId) : btnOrId;
    if (!btn) return;
    btn.textContent = "";
    if (icon) btn.append(iconEl(icon));
    if (label) {
      const sp = document.createElement("span");
      sp.textContent = label;
      btn.append(sp);
    }
  }
  function setBusy(btnOrId, busy) {
    const btn = typeof btnOrId === "string" ? $(btnOrId) : btnOrId;
    if (!btn) return;
    if (busy) btn.setAttribute("aria-busy", "true");
    else btn.removeAttribute("aria-busy");
  }

  // ============================================================ Toast & Centered Sent Modal
  let toastTimer = null;
  // opts.action = { label, onClick } adds a button (e.g. Undo); opts.error shows a warning style.
  function showToast(msg, opts = {}) {
    const bar = $("toastBar");
    bar.textContent = "";
    bar.classList.toggle("toast--err", !!opts.error);
    bar.append(iconEl(opts.error ? "close" : "check"));
    const sp = document.createElement("span");
    sp.className = "toast-msg";
    sp.textContent = msg;
    bar.append(sp);
    if (opts.action) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "toast-action";
      b.textContent = opts.action.label;
      b.addEventListener("click", () => {
        clearTimeout(toastTimer);
        bar.classList.add("hidden");
        opts.action.onClick();
      }, { once: true });
      bar.append(b);
    }
    bar.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => bar.classList.add("hidden"), opts.duration || (opts.action ? 5000 : 2600));
  }

  function showSentPopup(recipientName, count = 1) {
    haptic("confirm");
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
    $("themeSeg")?.querySelectorAll("button[data-theme-choice]").forEach((b) => {
      const on = b.dataset.themeChoice === t;
      b.classList.toggle("on", on);
      b.setAttribute("aria-checked", on ? "true" : "false");
    });
  }
  applyTheme(localStorage.getItem("ss_theme") || "dark");
  $("themeSeg").addEventListener("click", (ev) => {
    const btn = ev.target.closest("button[data-theme-choice]");
    if (btn) applyTheme(btn.dataset.themeChoice);
  });

  // ============================================================ Seasonal Holiday Layer (Dec 1 – Jan 6)
  const isFestiveSeason = window.SoundStickerFestive?.isFestiveSeason
    || ((d) => d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 6));
  const festive = isFestiveSeason(new Date());
  document.body.classList.toggle("festive", festive);

  function applySnowfall(on) {
    document.body.classList.toggle("snow-off", !on);
    $("snowToggleBtn")?.setAttribute("aria-checked", on ? "true" : "false");
    localStorage.setItem("ss_snowfall", on ? "1" : "0");
  }
  applySnowfall(localStorage.getItem("ss_snowfall") !== "0");
  $("snowToggleBtn")?.addEventListener("click", () => {
    const on = document.body.classList.contains("snow-off");
    applySnowfall(on);
    showToast(on ? "Falling snow on" : "Falling snow off");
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
    "1.9.1": [
      "Removed the 24 FPS cap on clips over 6.5s — animated and sound stickers now always target 30 FPS (falling back only if a clip exceeds WhatsApp's 500 KB limit)",
    ],
    "1.9.0": [
      "Save to WhatsApp tray directly: add Audio Stickers (.opus Sticker Sounds on WhatsApp 2.26.48.10+) & Regular Stickers with zero logo padding",
      "Silky 24–30 FPS animated & audio stickers at full 512×512 (under 500 KB for WhatsApp)",
      "Cleaner 4-tab layout (Create, Explore, Download, Library) with Settings in the top bar",
      "Explore tab: browse trending meme templates & online sticker packs, plus movable multi-text Caption Editor",
      "Download tab: save YouTube videos (quality picker), Instagram Reels & .m4a audio straight to Gallery",
    ],
    "1.8.4": [
      "Fixed \"This video is not available\" when loading YouTube videos",
    ],
    "1.8.3": [
      "Bug fixes: pack chips and Settings cards no longer cut off",
      "Check for updates works on more networks (fixes HTTP 403)",
    ],
    "1.8.2": [
      "New look: Settings tab, cleaner Home and result screen",
      "Sticker packs: group stickers and send a whole pack to yourself",
      "Trim: play from cursor, 0.1 s steps and a sound wave",
      "Pinch or double-tap the preview to zoom",
      "Undo deletes, Retry remaining, and Back closes sheets",
      "Festive Christmas look through Jan 6",
    ],
    "1.8.2-beta.7": [
      "Smoother trimming when dragging the handles",
      "WhatsApp tray packs no longer mix photo and moving stickers",
      "Lighter on memory with long videos",
    ],
    "1.8.2-beta.6": [
      "Play from cursor: preview from any point while trimming",
      "Pinch or double-tap the preview to zoom in",
      "Step the cursor by 0.1 s and see the sound wave while trimming",
      "Add any pack (3+ stickers) to the WhatsApp tray on its own",
      "Undo deletes, Retry remaining after a failed send, and Back closes sheets",
    ],
    "1.8.2-beta.5": [
      "Sticker packs: group stickers and send a whole pack to yourself",
      "Simpler result screen: Send, pick a pack, Share…",
      "Festive Christmas headings for the holidays",
    ],
    "1.8.2-beta.4": [
      "New Settings tab: theme, WhatsApp, sticker pack, updates",
      "Cleaner top bar with a one-tap WhatsApp status",
      "Make a sticker in one tap: Paste link, Gallery or Search",
      "Fresh ink & coral colours, with your recent clips on Home",
    ],
    "1.8.2-beta.3": [
      "Fresh, consistent buttons with bigger, easier tap targets",
      "Cleaner home, editor tabs and sticker result sheet",
      "New Settings list with a Falling snow switch",
      "Holiday look now appears automatically Dec 1 – Jan 6",
    ],
    "1.8.2-beta.2": [
      "Santa hats & twinkling garland lights on app logo, name, and search bar",
      "Dynamic snow buildup settling smoothly above the search bar",
      "Decorated Christmas tree & flying Santa sleigh scene below How It Works",
      "Snappier reactive touch feedback with automatic background/editor pause",
    ],
    "1.8.2-beta.1": [
      "Christmas Holiday UI in Winter Evergreen Dark & Snow Ivory Light",
      "Holly crimson CTAs with champagne gold hairline accents",
      "Subtle GPU-light winter snowfall effect (pauses inside editor)",
      "Synced native pine/ivory bottom navigation & status bars",
    ],
    "1.8.1-beta.2": [
      "Encrypted on-device Beta access token for private updates",
      "Supports private GitHub release downloads",
      "Added Beta semver & pre-release update checks",
    ],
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
    setBusy("updateNowBtn", true);
    setBusy("updateModalNowBtn", true);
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
      setBusy("updateNowBtn", false);
      setBusy("updateModalNowBtn", false);
    }
  }

  async function checkForUpdates(manual = false) {
    if (manual) {
      $("checkUpdateLabel").textContent = "Checking…";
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
        $("checkUpdateLabel").textContent = "Check for updates";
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

  // ============================================================ Settings extras
  {
    const ver = String(window.AndroidStudio?.getAppVersion?.() || "").trim();
    $("appVersionVal").textContent = ver ? "v" + ver : "";
  }
  $("helpBtn").addEventListener("click", () => $("helpModalBackdrop").classList.remove("hidden"));
  $("helpDoneBtn").addEventListener("click", () => $("helpModalBackdrop").classList.add("hidden"));
  $("helpModalBackdrop").addEventListener("click", (ev) => {
    if (ev.target === $("helpModalBackdrop")) $("helpModalBackdrop").classList.add("hidden");
  });

  // ============================================================ Native Pure-Kotlin WhatsApp Audio Bridge
  let waPollTimer = null;

  function syncWaUi() {
    const conn = state.waConnected;
    const linking = !conn && state.waState === "connecting";
    $("waStatusPill").className = "btn btn--icon wa-status" + (conn ? " ok" : linking ? " linking" : "");
    $("waStatusPill").setAttribute("aria-label", conn ? "WhatsApp linked" : linking ? "Linking WhatsApp" : "Link WhatsApp");
    $("waSettingsVal").textContent = conn
      ? (state.waPhone ? `Linked · +${state.waPhone}` : "Linked")
      : (linking ? "Linking…" : "Not linked");
    $("waNudgeBar").classList.toggle("hidden", conn);

    setBtn("sendAudioWaBtn", "Send to self", conn ? "send" : "wa");

    if (conn) {
      const masked = state.waPhone ? `+${state.waPhone}` : "WhatsApp";
      $("waNudgeText").textContent = `Linked (${masked}) · Ready for Self Chat & forwarding`;
      $("waNudgeBar").querySelector(".wa-nudge-cta").textContent = "Manage";
    } else {
      $("waNudgeText").textContent = "Link WhatsApp once to send tap-to-play audio stickers";
      $("waNudgeBar").querySelector(".wa-nudge-cta").textContent = "Set up";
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
        $("waModalStatus").textContent = "✓ Connected! You can now send tap-to-play audio stickers.";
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
  $("waSettingsRow").addEventListener("click", openWaModal);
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
    setBtn("waCopyCodeBtn", "Copied", "check");
    setTimeout(() => setBtn("waCopyCodeBtn", "Copy code", "copy"), 1400);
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
    $("heroSection").classList.toggle("hidden", mode !== "search");
    if (mode === "default") {
      $("ytStatus").classList.add("hidden");
      renderRecentRow();
    }
  }

  function openSearch() {
    setHomeMode("search");
    $("homeHub").scrollTop = 0;
    setTimeout(() => $("ytInput").focus(), 60);
  }

  function enterEditor(tool = "trim") {
    state.inEditor = true;
    resetZoom();
    if (!localStorage.getItem("ss_zoom_hint")) {
      localStorage.setItem("ss_zoom_hint", "1");
      setTimeout(() => showToast("Tip: pinch or double-tap the preview to zoom"), 600);
    }
    $("snowLayer")?.classList.add("hidden");
    document.body.classList.add("perf-paused");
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
    resetZoom();
    $("resultBox").classList.add("hidden");
    $("shareSheetBackdrop").classList.add("hidden");
    state.inEditor = false;
    $("snowLayer")?.classList.remove("hidden");
    document.body.classList.toggle("perf-paused", document.hidden);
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
    $("zoomViewport").classList.toggle("hidden", showManualCrop);
    if (showManualCrop) resetZoom();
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
    if (tool === "trim") requestAnimationFrame(drawVideoWave);
    if (tool === "sound") {
      if (state.audioSeparate) layoutAudioTrack();
      if (!$("miList").childNodes.length) doMyInstantsSearch(false);
    }
  }

  $("editorToolTabs").addEventListener("click", (ev) => {
    const btn = ev.target.closest("button[data-tool]");
    if (btn) setEditorTool(btn.dataset.tool);
  });


  // ============================================================ Home Paste, Search & Gallery
  function setYtStatus(msg, frac = 0, cls = "") {
    if (!msg) {
      $("ytStatus").classList.add("hidden");
      $("ytBar").classList.add("hidden");
      if (state.homeMode !== "search") $("heroSection").classList.add("hidden");
      return;
    }
    // Loading a pasted/shared link from Home: reveal the panel so progress & Cancel are visible.
    $("heroSection").classList.remove("hidden");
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
        openSearch();
        showToast("Pasted! Tap Go to search YouTube.");
      }
    } catch {
      openSearch();
      showToast("Tap inside the box and paste your link");
    }
  });
  $("searchPasteBtn").addEventListener("click", () => $("pasteLinkBtn").click());
  $("openSearchBtn").addEventListener("click", openSearch);
  $("searchBackBtn").addEventListener("click", () => {
    setYtStatus("");
    setHomeMode("default");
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
    renderRecentRow();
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
      row.addEventListener("click", () => openHistoryItem(item));
      listEl.append(row);
    }
  }

  function openHistoryItem(item) {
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
  }

  // Recent row on Home (last 6). New users (no history) see the 3-step guide instead.
  function renderRecentRow() {
    const items = loadHistoryEntries().slice(0, 6);
    const row = $("recentRow");
    row.textContent = "";
    $("recentSection").classList.toggle("hidden", !items.length);
    $("homeQuickGuide").classList.toggle("hidden", items.length > 0);
    for (const item of items) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "recent-card";
      card.setAttribute("aria-label", "Open " + item.title);
      if (item.thumbnail) {
        const img = document.createElement("img");
        img.className = "recent-thumb";
        img.src = item.thumbnail;
        img.alt = "";
        img.loading = "lazy";
        card.append(img);
      } else {
        const ph = document.createElement("span");
        ph.className = "recent-thumb recent-thumb--empty";
        ph.append(iconEl("play"));
        card.append(ph);
      }
      const ttl = document.createElement("span");
      ttl.className = "recent-title";
      ttl.textContent = item.title;
      card.append(ttl);
      card.addEventListener("click", () => openHistoryItem(item));
      row.append(card);
    }
  }

  $("openHistoryTile").addEventListener("click", () => {
    renderHistoryList();
    setHomeMode("history");
  });

  $("historyClearBtn").addEventListener("click", () => {
    saveHistoryEntries([]);
    renderHistoryList();
    renderRecentRow();
  });
  renderRecentRow();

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
    setBusy("ytSearchBtn", true);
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
      setBusy("ytSearchBtn", false);
    }
  }

  async function downloadInstagramUrl(rawUrl) {
    $("ytGrid").querySelectorAll(".yt-card").forEach((c) => c.classList.remove("sel"));
    $("ytCancelBtn").classList.remove("hidden");
    $("ytSearchBtn").disabled = true;
    setBusy("ytSearchBtn", true);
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
      setBusy("ytSearchBtn", false);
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
        ? (homeMode ? "Tap play to preview, or Use to pick a video/photo for this sound." : `Found ${items.length} meme sounds.`)
        : "No sounds found.";
      for (const item of items) {
        const row = document.createElement("div");
        row.className = "sound-row";
        const nm = document.createElement("span");
        nm.className = "sound-name";
        nm.textContent = item.title;

        const playBtn = document.createElement("button");
        playBtn.type = "button";
        playBtn.className = "btn btn--icon";
        playBtn.setAttribute("aria-label", "Preview " + item.title);
        setBtn(playBtn, "", "play");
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
        useBtn.className = "btn btn--primary btn--sm";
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
    setBtn("createBtn", "Create sticker", "bolt");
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
    loadVideoWave(file);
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

  // Audio waveform behind the video trim track (best effort: skipped for big files or silent videos).
  let vWaveToken = 0;
  async function loadVideoWave(file) {
    const token = ++vWaveToken;
    state.vPeaks = null;
    drawVideoWave();
    // Long or big videos: skip, decoding all their audio up front would stall low-end phones.
    if (!file || file.size > 60 * 1024 * 1024 || !(state.vDur > 0) || state.vDur > 180) return;
    try {
      const a = await WAAS.probeAudio(file, 600);
      if (token !== vWaveToken || state.visualFile !== file) return;
      state.vPeaks = a.peaks;
      state.vPeakMax = a.peakMax;
      state.vPeakDur = a.duration;
    } catch (_) { /* no audio track */ }
    drawVideoWave();
  }
  function drawVideoWave() {
    const cv = $("vWave");
    const tr = $("vTrack");
    const ctx = cv.getContext("2d");
    if (!state.vPeaks || !tr.clientWidth || !state.vDur) { ctx.clearRect(0, 0, cv.width, cv.height); return; }
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(tr.clientWidth * dpr);
    cv.height = Math.round(tr.clientHeight * dpr);
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = "#9baab4";
    const n = state.vPeaks.length, cols = cv.width, mid = cv.height / 2, norm = 1 / (state.vPeakMax || 1);
    const perSec = n / (state.vPeakDur || state.vDur);
    for (let x = 0; x < cols; x++) {
      const t0 = (x / cols) * state.vDur, t1 = ((x + 1) / cols) * state.vDur;
      const a = Math.floor(t0 * perSec), b = Math.max(a + 1, Math.floor(t1 * perSec));
      let p = 0;
      for (let i = a; i < b && i < n; i++) if (state.vPeaks[i] > p) p = state.vPeaks[i];
      const h = Math.max(1, p * norm * (cv.height - 8));
      ctx.fillRect(x, mid - h / 2, 1, h);
    }
  }
  let waveResizeT = 0;
  window.addEventListener("resize", () => {
    clearTimeout(waveResizeT);
    waveResizeT = setTimeout(() => { drawVideoWave(); drawAudioWave(); }, 120);
  });

  function haptic(kind) {
    try { window.AndroidStudio?.haptic?.(kind); } catch (_) {}
  }

  // Frame-step: nudge the cursor by 0.1 s (about 3 frames) and show that frame.
  function stepCursor(delta) {
    if (!state.vDur || state.creating) return;
    stopPlayback();
    const next = Math.max(0, Math.min(state.vDur, Math.round(((state.vPh || 0) + delta) * 100) / 100));
    if (next === state.vPh) { haptic("tick"); return; }
    state.vPh = next;
    $("vidPlayer").currentTime = state.vOffset + state.vPh;
    layoutVideoTrack();
  }
  $("vStepBack").addEventListener("click", () => stepCursor(-0.1));
  $("vStepFwd").addEventListener("click", () => stepCursor(0.1));

  let vRaf = 0, aRaf = 0;
  function stopPlayback() {
    cancelAnimationFrame(vRaf);
    cancelAnimationFrame(aRaf);
    if (!$("vidPlayer").paused) $("vidPlayer").pause();
    if (!$("auxAudio").paused) $("auxAudio").pause();
    state.vStopAt = null;
    state.aStopAt = null;
    setBtn("vPlayClip", "Play clip", "play");
    setBtn("vPlayCursor", "From cursor", "playhead");
  }

  function wireTrack(trackEl, hsEl, heEl, isVideo) {
    let drag = null;
    let atLimit = false;
    let seekRaf = 0;
    // Seek at most once per frame while dragging; seeking on every pointermove makes the decoder stutter.
    const queueSeek = () => {
      if (seekRaf) return;
      seekRaf = requestAnimationFrame(() => {
        seekRaf = 0;
        $("vidPlayer").currentTime = state.vOffset + state.vPh;
      });
    };
    const apply = (ev, first = false) => {
      const r = trackEl.getBoundingClientRect();
      const dur = isVideo ? state.vDur : state.aDur;
      const x = Math.max(0, Math.min(1, (ev.clientX - r.left) / (r.width || 1))) * dur;
      if (drag === "s" || drag === "e") {
        // One haptic tick when a handle hits its limit (the minimum clip length).
        const lim = drag === "s"
          ? x > (isVideo ? state.vEnd : state.aEnd) - MIN_LEN
          : x < (isVideo ? state.vStart : state.aStart) + MIN_LEN;
        if (lim && !atLimit) haptic("tick");
        atLimit = lim;
      }
      if (isVideo) {
        if (drag === "s") { state.vStart = Math.max(0, Math.min(x, state.vEnd - MIN_LEN)); state.vPh = state.vStart; }
        else if (drag === "e") { state.vEnd = Math.min(dur, Math.max(x, state.vStart + MIN_LEN)); state.vPh = Math.max(state.vStart, state.vEnd - 0.03); }
        else { state.vPh = x; }
        queueSeek();
        layoutVideoTrack();
      } else {
        if (drag === "s") { state.aStart = Math.max(0, Math.min(x, state.aEnd - MIN_LEN)); state.aPh = state.aStart; }
        else if (drag === "e") { state.aEnd = Math.min(dur, Math.max(x, state.aStart + MIN_LEN)); state.aPh = state.aEnd; }
        else { state.aPh = x; }
        layoutAudioTrack();
      }
      if (first) clearResult(); // once per drag, not on every move
    };
    trackEl.addEventListener("pointerdown", (ev) => {
      if ((isVideo ? !state.vDur : !state.aDur) || state.creating) return;
      drag = ev.target === hsEl ? "s" : ev.target === heEl ? "e" : "p";
      atLimit = false;
      try { trackEl.setPointerCapture(ev.pointerId); } catch {}
      stopPlayback();
      apply(ev, true);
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

  // Plays the video from `from` (seconds, clip-relative) until `stopAt`; the cursor follows playback.
  function startVideoPlayback(from, stopAt, btnId) {
    const vid = $("vidPlayer");
    stopPlayback();
    state.vStopAt = stopAt;
    vid.currentTime = state.vOffset + from;
    setBtn(btnId, "Pause", "pause");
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

  function toggleVideoClipPlay() {
    if (!state.vDur) return;
    if (!$("vidPlayer").paused) { stopPlayback(); return; }
    startVideoPlayback(state.vStart, state.vEnd, "vPlayClip");
  }

  // Play from the cursor: to the clip end if the cursor is before it, else to the end of the video.
  function playFromCursor() {
    if (!state.vDur) return;
    if (!$("vidPlayer").paused) { stopPlayback(); return; }
    let from = Math.max(0, state.vPh || 0);
    if (from >= state.vDur - 0.05) from = state.vStart;
    const stopAt = from < state.vEnd - 0.05 ? state.vEnd : state.vDur;
    startVideoPlayback(from, stopAt, "vPlayCursor");
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopPlayback();
    document.body.classList.toggle("perf-paused", document.hidden || state.inEditor);
  });

  // Reactive festive micro-interactions (no timer loops)
  $("searchSnowPile")?.addEventListener("click", () => {
    const pile = $("searchSnowPile");
    pile.style.animation = "none";
    void pile.offsetWidth;
    pile.style.animation = "";
  });
  $("festiveScene")?.addEventListener("click", () => {
    const scene = $("festiveScene");
    scene.classList.remove("scene-cheer");
    void scene.offsetWidth;
    scene.classList.add("scene-cheer");
    setTimeout(() => scene.classList.remove("scene-cheer"), 1400);
  });

  $("vPlayClip").addEventListener("click", toggleVideoClipPlay);
  $("vPlayCursor").addEventListener("click", playFromCursor);

  // ============================================================ Preview zoom: pinch, pan, double-tap (view only; never changes the sticker)
  const zoom = { s: 1, x: 0, y: 0 };
  const ZOOM_MAX = 4, ZOOM_DOUBLE_TAP = 2.5;
  function zoomTarget() {
    return state.visualKind === "video" ? $("vidPlayer") : $("imgPreview");
  }
  function applyZoom() {
    const t = zoomTarget();
    const vp = $("zoomViewport");
    zoom.s = Math.max(1, Math.min(ZOOM_MAX, zoom.s));
    const maxX = (vp.clientWidth * (zoom.s - 1)) / 2;
    const maxY = (vp.clientHeight * (zoom.s - 1)) / 2;
    zoom.x = Math.max(-maxX, Math.min(maxX, zoom.x));
    zoom.y = Math.max(-maxY, Math.min(maxY, zoom.y));
    const zoomed = zoom.s > 1.01;
    if (!zoomed) { zoom.s = 1; zoom.x = 0; zoom.y = 0; }
    for (const el of [$("vidPlayer"), $("imgPreview")]) {
      el.style.transform = el === t && zoomed ? `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.s})` : "";
    }
    vp.classList.toggle("zoomed", zoomed);
    $("zoomResetBtn").classList.toggle("hidden", !zoomed);
    $("zoomLabel").textContent = zoom.s.toFixed(1) + "×";
  }
  function resetZoom() {
    zoom.s = 1; zoom.x = 0; zoom.y = 0;
    applyZoom();
  }
  // Zoom to `s`, keeping the screen point (qx, qy) — relative to the viewport centre — still.
  function zoomAround(s, qx, qy, base = zoom) {
    const ns = Math.max(1, Math.min(ZOOM_MAX, s));
    zoom.x = qx - (ns * (qx - base.x)) / base.s;
    zoom.y = qy - (ns * (qy - base.y)) / base.s;
    zoom.s = ns;
    applyZoom();
  }
  $("zoomResetBtn").addEventListener("click", resetZoom);
  {
    const vp = $("zoomViewport");
    const pts = new Map();
    let gesture = null; // { kind: "tap"|"pan"|"pinch", ... }
    let lastTap = null, tapTimer = 0;
    const rel = (x, y) => {
      const r = vp.getBoundingClientRect();
      return [x - (r.left + r.width / 2), y - (r.top + r.height / 2)];
    };
    const two = () => {
      const [a, b] = [...pts.values()];
      return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
    };
    vp.addEventListener("pointerdown", (ev) => {
      if (state.creating) return;
      pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      try { vp.setPointerCapture(ev.pointerId); } catch {}
      if (pts.size === 2) {
        const t = two();
        gesture = { kind: "pinch", d0: t.d, q0: rel(t.mx, t.my), base: { ...zoom } };
      } else if (pts.size === 1) {
        gesture = { kind: "tap", x0: ev.clientX, y0: ev.clientY, t0: performance.now(), base: { ...zoom } };
      }
    });
    vp.addEventListener("pointermove", (ev) => {
      if (!pts.has(ev.pointerId) || !gesture) return;
      pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (gesture.kind === "pinch" && pts.size >= 2) {
        const t = two();
        const [qx, qy] = rel(t.mx, t.my);
        const ns = Math.max(1, Math.min(ZOOM_MAX, gesture.base.s * (t.d / gesture.d0)));
        // anchor the content under the starting midpoint, then follow the fingers' movement
        const px = (gesture.q0[0] - gesture.base.x) / gesture.base.s;
        const py = (gesture.q0[1] - gesture.base.y) / gesture.base.s;
        zoom.s = ns;
        zoom.x = qx - ns * px;
        zoom.y = qy - ns * py;
        applyZoom();
      } else if (pts.size === 1 && gesture.kind !== "pinch") {
        const dx = ev.clientX - gesture.x0, dy = ev.clientY - gesture.y0;
        if (gesture.kind === "tap" && Math.hypot(dx, dy) > 8) gesture.kind = "pan";
        if (gesture.kind === "pan" && zoom.s > 1) {
          zoom.x = gesture.base.x + dx;
          zoom.y = gesture.base.y + dy;
          applyZoom();
        }
      }
    });
    const up = (ev) => {
      if (!pts.has(ev.pointerId)) return;
      pts.delete(ev.pointerId);
      if (gesture?.kind === "pinch") {
        if (pts.size === 0) gesture = null;
        else gesture = { kind: "pan", x0: [...pts.values()][0].x, y0: [...pts.values()][0].y, base: { ...zoom } };
        return;
      }
      if (pts.size > 0 || !gesture) return;
      const g = gesture;
      gesture = null;
      if (ev.type === "pointercancel" || g.kind !== "tap" || performance.now() - g.t0 > 350) return;
      const now = performance.now();
      if (lastTap && now - lastTap.t < 300 && Math.hypot(ev.clientX - lastTap.x, ev.clientY - lastTap.y) < 40) {
        clearTimeout(tapTimer);
        lastTap = null;
        if (zoom.s > 1) resetZoom();
        else { const [qx, qy] = rel(ev.clientX, ev.clientY); zoomAround(ZOOM_DOUBLE_TAP, qx, qy); }
        return;
      }
      lastTap = { t: now, x: ev.clientX, y: ev.clientY };
      clearTimeout(tapTimer);
      tapTimer = setTimeout(() => {
        lastTap = null;
        if (state.visualKind === "video") toggleVideoClipPlay();
      }, 300);
    };
    vp.addEventListener("pointerup", up);
    vp.addEventListener("pointercancel", up);
    vp.addEventListener("dblclick", (ev) => ev.preventDefault());
    window.addEventListener("resize", () => { if (zoom.s > 1) applyZoom(); });
  }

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
    setBusy("createBtn", true);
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
      $("resReplayHint").textContent = u2 ? "Tap the sticker to replay with sound" : "Tap the sticker to replay";
      state.savedSticker = null;
      $("resPackLabel").textContent = "Saving…";
      closeSheet("shareSheetBackdrop");
      const i = res.info;
      $("resInfo").textContent = `${fmtT(i.duracion)} · ${i.lado}×${i.lado}${i.fps ? ` · ${i.fps} fps` : ""} · ${fmtB(i.webpBytes)}${u2 ? " · Audio ON" : ""}`;

      const hasVideoClip = state.visualKind === "video" && !!state.sourceCacheFileName;
      $("shareClipBtn").classList.toggle("hidden", !hasVideoClip);
      $("saveGalleryBtn").classList.toggle("hidden", !hasVideoClip);
      $("resultBox").classList.remove("hidden");
      setBtn("createBtn", "Re-create sticker", "refresh");
      setCreateStatus("", 0);

      // Save to My Stickers immediately so it's preserved for bulk "Send all to you"
      const webpB64 = await blobToBase64(res.webp);
      const oggB64 = res.ogg ? await blobToBase64(res.ogg) : "";
      const lastPack = localStorage.getItem("ss_last_pack") || "";
      let saveRes = null;
      $("resPackRow").disabled = false;
      $("resPackRow").querySelector(".source-title").textContent = "Saved in My Stickers";
      try {
        saveRes = await nativeCall("saveSticker", [
          state.loadedTitle || "Sound Sticker",
          webpB64,
          oggB64,
          JSON.stringify(res.info),
          $("packIn").value.trim(),
          $("authorIn").value.trim(),
          lastPack,
        ]);
      } catch (saveErr) {
        state.savedSticker = null;
        $("resPackRow").disabled = true;
        $("resPackRow").querySelector(".source-title").textContent = "Not saved to My Stickers";
        $("resPackLabel").textContent = saveErr.message || "Saving failed";
        return;
      }
      if (saveRes?.evicted > 0) {
        showToast(saveRes.evicted === 1 ? "Library full: removed your oldest sticker (not in a pack)" : `Library full: removed ${saveRes.evicted} old stickers`);
      }
      await refreshPacks();
      const savedPack = saveRes?.sticker?.packId || "";
      if (lastPack && !savedPack) localStorage.removeItem("ss_last_pack"); // pack was deleted
      state.savedSticker = saveRes?.sticker?.id ? { id: saveRes.sticker.id, packId: savedPack } : null;
      setResPackLabel(savedPack);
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
      setBusy("createBtn", false);
      $("cancelCreateBtn").classList.add("hidden");
    }
  });

  $("cancelCreateBtn").addEventListener("click", () => state.createAbort?.abort());
  $("resultDoneBtn").addEventListener("click", () => $("resultBox").classList.add("hidden"));
  $("resShareBtn").addEventListener("click", () => openSheet("shareSheetBackdrop"));
  $("resPackRow").addEventListener("click", () => {
    const saved = state.savedSticker;
    if (!saved) { showToast("Still saving, try again in a moment"); return; }
    openPackPicker({
      mode: "assign",
      stickerId: saved.id,
      current: saved.packId,
      onDone: (pid) => {
        saved.packId = pid;
        if (pid) localStorage.setItem("ss_last_pack", pid);
        else localStorage.removeItem("ss_last_pack");
        setResPackLabel(pid);
        showToast(pid ? `Saved to ${packName(pid)}. New stickers go there too` : "Not in a pack");
      },
    });
  });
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
  $("resPreviewTap").addEventListener("click", playRenderedPreview);
  $("resPreviewTap").addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); playRenderedPreview(); }
  });

  $("sendAudioWaBtn").addEventListener("click", async () => {
    if (!state.result) return;
    if (!state.waConnected) { openWaModal(); return; }
    $("sendAudioWaBtn").disabled = true;
    setBusy("sendAudioWaBtn", true);
    setBtn("sendAudioWaBtn", "Sending to Self Chat…", "sound");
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
      setBusy("sendAudioWaBtn", false);
      syncWaUi(); // restores the button label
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

  $("resSaveWaBtn")?.addEventListener("click", async () => {
    const btn = $("resSaveWaBtn");
    btn.disabled = true;
    setBusy("resSaveWaBtn", true);
    try {
      const packId = state.savedSticker?.packId || "";
      const res = await nativeCall("saveToWhatsAppTray", [packId, false]);
      showToast(res.message || "Saved to WhatsApp Sticker Tray!");
    } catch (e) {
      if (e.name !== "AbortError") showToast(e.message, { error: true });
    } finally {
      btn.disabled = false;
      setBusy("resSaveWaBtn", false);
    }
  });

  $("libSaveWaBtn")?.addEventListener("click", async () => {
    const btn = $("libSaveWaBtn");
    btn.disabled = true;
    setBusy("libSaveWaBtn", true);
    try {
      const res = await nativeCall("saveToWhatsAppTray", [libFilter || "", false]);
      showToast(res.message || "Saved to WhatsApp Sticker Tray!");
    } catch (e) {
      if (e.name !== "AbortError") showToast(e.message, { error: true });
    } finally {
      btn.disabled = false;
      setBusy("libSaveWaBtn", false);
    }
  });

  $("addToWaBtn").addEventListener("click", async () => {
    $("addToWaBtn").disabled = true;
    try {
      const res = await nativeCall("addPackToWhatsApp", [$("packIn").value.trim(), $("authorIn").value.trim()]);
      showToast(res.message || "Added to WhatsApp Sticker Tray!");
    } catch (e) {
      if (e.name !== "AbortError") showToast(e.message, { error: true });
    } finally {
      $("addToWaBtn").disabled = false;
    }
  });

  $("libAddWaBtn").addEventListener("click", async () => {
    $("libAddWaBtn").disabled = true;
    try {
      const res = await nativeCall("addPackToWhatsApp", [$("packIn").value.trim(), $("authorIn").value.trim()]);
      showToast(res.message || "Added to WhatsApp Sticker Tray!");
    } catch (e) {
      if (e.name !== "AbortError") showToast(e.message, { error: true });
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

  // ============================================================ Sheets + sticker packs
  function openSheet(id) { $(id).classList.remove("hidden"); }
  function closeSheet(id) { $(id).classList.add("hidden"); }
  ["shareSheetBackdrop", "packPickerBackdrop", "packMenuBackdrop", "cardMenuBackdrop"].forEach((id) => {
    $(id).addEventListener("click", (ev) => { if (ev.target === $(id)) closeSheet(id); });
  });
  // Any action row in the share sheet closes it; the row's own handler keeps running.
  $("shareSheetBackdrop").addEventListener("click", (ev) => {
    if (ev.target.closest(".settings-row")) closeSheet("shareSheetBackdrop");
  });

  // Two-tap confirm for destructive rows (no native confirm dialogs in the WebView).
  function resetArm(btn) {
    clearTimeout(btn._armT);
    delete btn.dataset.armed;
    btn.querySelector("span").textContent = btn.dataset.label;
  }
  function confirmTap(btn, armedLabel, action) {
    if (btn.dataset.armed === "1") { resetArm(btn); action(); return; }
    btn.dataset.armed = "1";
    haptic("tick");
    btn.querySelector("span").textContent = armedLabel;
    clearTimeout(btn._armT);
    btn._armT = setTimeout(() => resetArm(btn), 3500);
  }

  let libraryItems = [];
  let libPacks = [];
  let libFilter = localStorage.getItem("ss_lib_pack") || "";
  let resumeQueue = null; // { items, message } after a failed bulk send
  const pendingStickerDeletes = new Map(); // id -> undo timer
  const pendingPackDeletes = new Map(); // id -> undo timer
  let packPickerCtx = null;
  let cardMenuItem = null;

  function packName(id) {
    const pk = libPacks.find((x) => x.id === id);
    return pk ? pk.name : "";
  }
  function setResPackLabel(packId) {
    const nm = packName(packId);
    $("resPackLabel").textContent = nm ? "Pack: " + nm : "No pack · tap to choose one";
  }
  async function refreshPacks() {
    try {
      const res = await nativeCall("listStickers");
      libPacks = (res.packs || []).filter((p) => !pendingPackDeletes.has(p.id));
      return res;
    } catch {
      return null;
    }
  }
  function setLibFilter(id) {
    if ((id || "") !== libFilter) resumeQueue = null;
    libFilter = id || "";
    if (libFilter) localStorage.setItem("ss_lib_pack", libFilter);
    else localStorage.removeItem("ss_lib_pack");
  }
  function filteredItems() {
    return libFilter ? libraryItems.filter((i) => i.packId === libFilter) : libraryItems;
  }

  // ---------- Pack picker sheet
  function renderPackPicker() {
    const ctx = packPickerCtx;
    const list = $("packPickerList");
    list.textContent = "";
    $("packPickerTitle").textContent = ctx.mode === "new" ? "New pack" : "Choose a pack";
    list.classList.toggle("hidden", ctx.mode === "new");
    if (ctx.mode === "new") return;
    for (const pk of [{ id: "", name: "No pack" }, ...libPacks]) {
      const on = (ctx.current || "") === pk.id;
      const row = document.createElement("button");
      row.type = "button";
      row.className = "settings-row";
      row.setAttribute("role", "radio");
      row.setAttribute("aria-checked", on ? "true" : "false");
      row.append(iconEl(pk.id ? "folder" : "close"));
      const label = document.createElement("span");
      label.textContent = pk.name;
      row.append(label);
      if (pk.id) {
        const val = document.createElement("span");
        val.className = "settings-val";
        val.textContent = String(pk.count || 0);
        row.append(val);
      }
      if (on) row.append(iconEl("check", "pack-tick"));
      row.addEventListener("click", () => choosePack(pk.id));
      list.append(row);
    }
  }
  function openPackPicker(ctx) {
    packPickerCtx = ctx;
    $("packNewIn").value = "";
    renderPackPicker();
    openSheet("packPickerBackdrop");
    if (ctx.mode === "new") setTimeout(() => $("packNewIn").focus(), 80);
  }
  async function choosePack(packId) {
    const ctx = packPickerCtx;
    if (!ctx) return;
    try {
      if (ctx.stickerId) await nativeCall("setStickerPack", [ctx.stickerId, packId]);
      await refreshPacks();
      closeSheet("packPickerBackdrop");
      ctx.onDone?.(packId);
    } catch (e) {
      showToast(e.message);
    }
  }
  async function createPackFromPicker() {
    const name = $("packNewIn").value.trim();
    if (!name) { $("packNewIn").focus(); return; }
    const btn = $("packNewBtn");
    btn.disabled = true;
    setBusy(btn, true);
    try {
      const res = await nativeCall("createStickerPack", [name]);
      await refreshPacks();
      await choosePack(res.pack.id);
    } catch (e) {
      showToast(e.message);
    } finally {
      btn.disabled = false;
      setBusy(btn, false);
    }
  }
  $("packNewBtn").addEventListener("click", createPackFromPicker);
  $("packNewIn").addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") { ev.preventDefault(); createPackFromPicker(); }
  });

  // ---------- Pack options (rename / delete)
  $("packMenuBtn").addEventListener("click", () => {
    if (!libFilter) return;
    $("packMenuTitle").textContent = packName(libFilter);
    $("packRenameIn").value = packName(libFilter);
    resetArm($("packDeleteBtn"));
    openSheet("packMenuBackdrop");
  });
  async function renameActivePack() {
    const name = $("packRenameIn").value.trim();
    if (!name || !libFilter) return;
    try {
      await nativeCall("renameStickerPack", [libFilter, name]);
      closeSheet("packMenuBackdrop");
      showToast("Pack renamed");
      loadLibrary();
    } catch (e) {
      showToast(e.message);
    }
  }
  $("packRenameBtn").addEventListener("click", renameActivePack);
  $("packTrayBtn").addEventListener("click", async () => {
    if (!libFilter) return;
    $("packTrayBtn").disabled = true;
    try {
      const res = await nativeCall("addStickerPackToWhatsApp", [libFilter]);
      closeSheet("packMenuBackdrop");
      showToast(res.message || "Pack added to WhatsApp tray");
    } catch (e) {
      if (e.name !== "AbortError") showToast(e.message, { error: true });
    } finally {
      $("packTrayBtn").disabled = false;
    }
  });
  $("packRenameIn").addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") { ev.preventDefault(); renameActivePack(); }
  });
  $("packDeleteBtn").addEventListener("click", () => {
    confirmTap($("packDeleteBtn"), "Tap again to delete this pack", () => {
      const id = libFilter;
      if (!id) return;
      pendingPackDeletes.set(id, setTimeout(() => commitPackDelete(id), UNDO_MS));
      libPacks = libPacks.filter((p) => p.id !== id);
      libraryItems = libraryItems.map((i) => (i.packId === id ? { ...i, packId: "" } : i));
      setLibFilter("");
      closeSheet("packMenuBackdrop");
      renderLibrary();
      showToast("Pack deleted. Its stickers are still in All", {
        action: { label: "Undo", onClick: () => {
          clearTimeout(pendingPackDeletes.get(id));
          pendingPackDeletes.delete(id);
          setLibFilter(id);
          loadLibrary();
        } },
      });
    });
  });

  // ---------- Sticker card menu
  function openCardMenu(item) {
    cardMenuItem = item;
    $("cardMenuTitle").textContent = item.name;
    resetArm($("cardDeleteBtn"));
    openSheet("cardMenuBackdrop");
  }
  $("cardMovePackBtn").addEventListener("click", () => {
    const item = cardMenuItem;
    closeSheet("cardMenuBackdrop");
    if (!item) return;
    openPackPicker({
      mode: "assign",
      stickerId: item.id,
      current: item.packId || "",
      onDone: (pid) => {
        showToast(pid ? `Moved to ${packName(pid)}` : "Removed from pack");
        loadLibrary();
      },
    });
  });
  $("cardShareBtn").addEventListener("click", () => {
    const item = cardMenuItem;
    closeSheet("cardMenuBackdrop");
    if (!item) return;
    nativeCall("shareSavedSticker", [item.id, "webp"]).catch((e) => showToast("Share error: " + e.message));
  });
  // Deletes wait ~5 s so they can be undone; leaving the app commits them at once.
  const UNDO_MS = 5000;
  async function commitStickerDelete(id) {
    clearTimeout(pendingStickerDeletes.get(id));
    try { await nativeCall("deleteSticker", [id]); } catch (e) { showToast(e.message, { error: true }); }
    pendingStickerDeletes.delete(id);
    if (!$("sectionLibrary").classList.contains("hidden")) loadLibrary();
  }
  async function commitPackDelete(id) {
    clearTimeout(pendingPackDeletes.get(id));
    try {
      await nativeCall("deleteStickerPack", [id]);
      if (localStorage.getItem("ss_last_pack") === id) localStorage.removeItem("ss_last_pack");
    } catch (e) { showToast(e.message, { error: true }); }
    pendingPackDeletes.delete(id);
    if (!$("sectionLibrary").classList.contains("hidden")) loadLibrary();
  }
  function flushPendingDeletes() {
    [...pendingStickerDeletes.keys()].forEach(commitStickerDelete);
    [...pendingPackDeletes.keys()].forEach(commitPackDelete);
  }
  document.addEventListener("visibilitychange", () => { if (document.hidden) flushPendingDeletes(); });

  $("cardDeleteBtn").addEventListener("click", () => {
    confirmTap($("cardDeleteBtn"), "Tap again to delete", () => {
      const item = cardMenuItem;
      closeSheet("cardMenuBackdrop");
      if (!item) return;
      pendingStickerDeletes.set(item.id, setTimeout(() => commitStickerDelete(item.id), UNDO_MS));
      libraryItems = libraryItems.filter((i) => i.id !== item.id);
      renderLibrary();
      showToast(`Deleted "${item.name}"`, {
        action: { label: "Undo", onClick: () => {
          clearTimeout(pendingStickerDeletes.get(item.id));
          pendingStickerDeletes.delete(item.id);
          loadLibrary();
        } },
      });
    });
  });

  // ============================================================ Saved Stickers Library + Bulk Send (all or one pack)
  function sendAllLabel(n) {
    return libFilter ? `Send pack (${n})` : `Send all (${n})`;
  }

  function renderPackChips() {
    const row = $("packChips");
    row.textContent = "";
    row.classList.toggle("hidden", !libraryItems.length && !libPacks.length);
    const mk = (id, label) => {
      const b = document.createElement("button");
      b.type = "button";
      const on = libFilter === id;
      b.className = "chip" + (on ? " on" : "");
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", on ? "true" : "false");
      b.textContent = label;
      b.addEventListener("click", () => {
        setLibFilter(id);
        renderLibrary();
      });
      return b;
    };
    row.append(mk("", `All · ${libraryItems.length}`));
    for (const pk of libPacks) row.append(mk(pk.id, `${pk.name} · ${pk.count || 0}`));
    const add = document.createElement("button");
    add.type = "button";
    add.className = "chip chip--add";
    add.append(iconEl("plus", "ic-xs"), document.createTextNode("New pack"));
    add.addEventListener("click", () => openPackPicker({
      mode: "new",
      onDone: (pid) => {
        setLibFilter(pid);
        loadLibrary();
        showToast("Pack created");
      },
    }));
    row.append(add);
    const onChip = row.querySelector(".chip.on");
    if (onChip) row.scrollLeft = Math.max(0, onChip.offsetLeft - 24);
  }

  function buildLibCard(item) {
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
      badge.append(iconEl("sound", "ic-xs"));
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
    card.append(imgWrap, nm);
    if (!libFilter && item.packId && packName(item.packId)) {
      const tag = document.createElement("div");
      tag.className = "lib-pack";
      tag.textContent = packName(item.packId);
      card.append(tag);
    }

    const btns = document.createElement("div");
    btns.className = "lib-btns";
    const sendWaBtn = document.createElement("button");
    sendWaBtn.type = "button";
    sendWaBtn.className = "btn btn--primary btn--sm btn--grow";
    setBtn(sendWaBtn, "Send", "send");
    sendWaBtn.addEventListener("click", async () => {
      if (!state.waConnected) { openWaModal(); return; }
      sendWaBtn.disabled = true;
      setBusy(sendWaBtn, true);
      setBtn(sendWaBtn, "Sending…", "send");
      try {
        await nativeCall("sendSavedNativeAudioSticker", [item.id, "self"]);
        showSentPopup("YOU", 1);
      } catch (e) {
        showToast("Send error: " + e.message);
      } finally {
        sendWaBtn.disabled = false;
        setBusy(sendWaBtn, false);
        setBtn(sendWaBtn, "Send", "send");
      }
    });
    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "btn btn--icon";
    setBtn(moreBtn, "", "more");
    moreBtn.setAttribute("aria-label", "More options for " + item.name);
    moreBtn.addEventListener("click", () => openCardMenu(item));
    btns.append(sendWaBtn, moreBtn);
    card.append(btns);
    return card;
  }

  function renderLibrary() {
    const items = filteredItems();
    const total = libraryItems.length;
    const pName = packName(libFilter);
    renderPackChips();
    $("libGrid").textContent = "";
    $("libCountLabel").textContent = libFilter
      ? `${pName} · ${items.length} sticker${items.length === 1 ? "" : "s"}`
      : `${total} sticker${total === 1 ? "" : "s"} saved`;
    $("libEmpty").classList.toggle("hidden", !(total === 0 && !libFilter));
    $("packEmpty").classList.toggle("hidden", !(libFilter && items.length === 0));
    $("packEmptyName").textContent = pName;
    $("libActions").classList.toggle("hidden", items.length === 0);
    $("packMenuBtn").classList.toggle("hidden", !libFilter);
    const sendBtn = $("sendAllToYouBtn");
    sendBtn.classList.toggle("hidden", items.length === 0);
    sendBtn.disabled = items.length === 0;
    if (resumeQueue) {
      const ids = new Set(items.map((i) => i.id));
      resumeQueue.items = resumeQueue.items.filter((i) => ids.has(i.id));
      if (!resumeQueue.items.length) resumeQueue = null;
    }
    setBtn(sendBtn, resumeQueue ? `Retry remaining (${resumeQueue.items.length})` : sendAllLabel(items.length), resumeQueue ? "refresh" : "send");
    $("libStatus").className = resumeQueue ? "status err" : "status";
    $("libStatus").textContent = resumeQueue ? resumeQueue.message : "Tap a sticker to replay it with sound.";
    $("libStatus").classList.toggle("hidden", items.length === 0);
    for (const item of items) $("libGrid").append(buildLibCard(item));
  }

  async function loadLibrary() {
    $("libStatus").className = "status";
    $("libStatus").textContent = "Loading saved stickers…";
    try {
      const res = await nativeCall("listStickers");
      libraryItems = (res.stickers || [])
        .filter((s) => !pendingStickerDeletes.has(s.id))
        .map((s) => (pendingPackDeletes.has(s.packId) ? { ...s, packId: "" } : s));
      libPacks = (res.packs || []).filter((p) => !pendingPackDeletes.has(p.id));
      if (libFilter && !libPacks.some((pk) => pk.id === libFilter)) setLibFilter("");
      renderLibrary();
    } catch (e) {
      $("libGrid").textContent = "";
      $("libStatus").textContent = "Error loading library: " + e.message;
      $("libStatus").className = "status err";
    }
  }

  $("packMakeBtn").addEventListener("click", () => {
    if (libFilter) localStorage.setItem("ss_last_pack", libFilter);
    showToast(`New stickers will go into ${packName(libFilter)}`);
    $("libMakeFirstBtn").click();
  });

  $("libMakeFirstBtn").addEventListener("click", () => {
    if (window.AndroidStudio?.selectNavTab) window.AndroidStudio.selectNavTab("create");
    else window.__onNativeEvent("switchSection", { section: "create" });
  });

  // After a failed bulk send, the unsent stickers wait here so "Retry remaining" picks up where it stopped.
  $("sendAllToYouBtn").addEventListener("click", async () => {
    const queue = (resumeQueue ? resumeQueue.items : filteredItems()).slice();
    if (!queue.length) {
      showToast("No stickers to send here yet");
      return;
    }
    if (!state.waConnected) {
      openWaModal();
      return;
    }
    const btn = $("sendAllToYouBtn");
    btn.disabled = true;
    setBusy(btn, true);
    let sentCount = 0;
    resumeQueue = null;
    try {
      for (let i = 0; i < queue.length; i++) {
        setBtn(btn, `Sending ${i + 1}/${queue.length}…`, "send");
        try {
          await nativeCall("sendSavedNativeAudioSticker", [queue[i].id, "self"]);
        } catch (e) {
          e.failedItem = queue[i];
          e.remaining = queue.slice(i);
          throw e;
        }
        sentCount++;
      }
      showSentPopup("YOU", sentCount);
    } catch (e) {
      haptic("reject");
      const name = e.failedItem ? `"${e.failedItem.name}"` : "a sticker";
      resumeQueue = e.remaining?.length
        ? { items: e.remaining, message: `${sentCount ? `Sent ${sentCount}. ` : ""}Couldn't send ${name}: ${e.message}` }
        : null;
      if (sentCount > 0) showSentPopup("YOU", sentCount);
    } finally {
      setBusy(btn, false);
      renderLibrary();
    }
  });

  // Expose minimal bridge helper for additive tab modules (normal-stickers.js, downloader.js, caption-editor.js).
  window.SSBridge = { call: nativeCall, on: onNativeEvent, fmtB, fmtT, iconEl, openPackPicker, showToast, haptic };

  // Unified Create tab switcher (Audio Sticker vs Silent Sticker)
  function setCreateMode(mode) {
    const isSilent = mode === "silent";
    document.querySelectorAll("[data-create-mode]").forEach((btn) => {
      const on = btn.dataset.createMode === (isSilent ? "silent" : "audio");
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    $("homeAudioPane")?.classList.toggle("hidden", isSilent);
    $("nsPanelLocal")?.classList.toggle("hidden", !isSilent);
    if (isSilent) window.SSAddons?.refreshPacks?.();
  }
  document.querySelectorAll("[data-create-mode]").forEach((btn) => {
    btn.addEventListener("click", () => setCreateMode(btn.dataset.createMode));
  });

  // ============================================================ Native Navigation & Android Share Events
  let activeSection = "create";
  let lastNonSettingsSection = "create";

  function showSection(sec) {
    stopPlayback();
    if (sec !== "settings") lastNonSettingsSection = sec;
    activeSection = sec;
    $("sectionCreate").classList.toggle("hidden", sec !== "create");
    $("sectionNormal")?.classList.toggle("hidden", sec !== "normal");
    $("sectionDownloader")?.classList.toggle("hidden", sec !== "downloader");
    $("sectionLibrary").classList.toggle("hidden", sec !== "library");
    $("sectionSettings").classList.toggle("hidden", sec !== "settings");
    if (sec === "library") loadLibrary();
    if (sec === "normal") window.SSAddons?.onNormalShown?.();
    if (sec === "create") window.SSAddons?.refreshPacks?.();
    syncOverlayOpen();
  }

  $("openSettingsBtn")?.addEventListener("click", () => {
    if (activeSection === "settings") showSection(lastNonSettingsSection);
    else showSection("settings");
  });
  $("settingsBackBtn")?.addEventListener("click", () => showSection(lastNonSettingsSection));

  onNativeEvent("switchSection", (d) => {
    showSection(d.section || "create");
  });

  onNativeEvent("exitEditor", () => {
    if (state.inEditor) exitEditor();
  });

  // ============================================================ Android Back closes the top overlay first
  const OVERLAY_IDS = ["sectionSettings", "nsCaptionModal", "resultBox", "shareSheetBackdrop", "packPickerBackdrop", "packMenuBackdrop", "cardMenuBackdrop", "waModal",
    "sentModalBackdrop", "updateModalBackdrop", "whatsNewModalBackdrop", "helpModalBackdrop"];
  const openOverlays = () => OVERLAY_IDS.map((id) => $(id)).filter((el) => el && !el.classList.contains("hidden"));
  let lastOverlayOpen = null;
  function syncOverlayOpen() {
    const open = openOverlays().length > 0;
    if (open === lastOverlayOpen) return;
    lastOverlayOpen = open;
    try { window.AndroidStudio?.setOverlayOpen?.(open); } catch (_) {}
  }
  const overlayObserver = new MutationObserver(syncOverlayOpen);
  OVERLAY_IDS.forEach((id) => { const el = $(id); if (el) overlayObserver.observe(el, { attributes: true, attributeFilter: ["class"] }); });
  syncOverlayOpen();
  onNativeEvent("closeTopOverlay", () => {
    const list = openOverlays();
    const top = list[list.length - 1];
    if (!top) return;
    if (top.id === "waModal") closeWaModal();
    else if (top.id === "whatsNewModalBackdrop") dismissWhatsNew();
    else if (top.id === "updateModalBackdrop" && state.updatingApk) return;
    else if (top.id === "nsCaptionModal") window.SSAddons?.captionEditor?.close?.();
    else if (top.id === "sectionSettings") showSection(lastNonSettingsSection);
    else top.classList.add("hidden");
    syncOverlayOpen();
  });

  onNativeEvent("sharedYouTubeUrl", (d) => {
    if (state.inEditor) exitEditor();
    setCreateMode("audio");
    setHomeMode("default");
    $("ytInput").value = d.url || "";
    updateSearchBtnLabel();
    downloadYouTubeItem(d.videoId || d.url, "", d.startSec || 0);
  });

  onNativeEvent("sharedInstagramUrl", (d) => {
    if (state.inEditor) exitEditor();
    setCreateMode("audio");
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
