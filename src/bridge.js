// Isolated-world bridge between WhatsApp Web (MAIN world) and the MV3 Service Worker (background.js).
// Supports logs, RPC calls, and chunked Port streaming with zero-copy transferable ArrayBuffers.
(() => {
  const MAX_ENTRIES = 5000;
  let queue = [];
  let timer = null;
  let writing = Promise.resolve();
  const activePorts = new Map(); // reqId -> chrome.runtime.Port

  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    const batch = queue;
    queue = [];
    if (!batch.length) return writing;
    writing = writing.then(() => new Promise((resolve) => {
      chrome.storage.local.get({ log: [] }, (res) => {
        let log = (res.log || []).concat(batch);
        if (log.length > MAX_ENTRIES) log = log.slice(log.length - MAX_ENTRIES);
        chrome.storage.local.set({ log }, resolve);
      });
    }));
    return writing;
  }

  function base64ToArrayBuffer(b64) {
    const bin = atob(b64);
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  function closeStream(reqId, sendCancel = false) {
    const port = activePorts.get(reqId);
    if (!port) return;
    activePorts.delete(reqId);
    if (sendCancel) {
      try { port.postMessage({ action: "cancel" }); } catch { /* ignore */ }
    }
    try { port.disconnect(); } catch { /* ignore */ }
  }

  window.addEventListener("message", (ev) => {
    if (ev.source !== window) return;
    const d = ev.data;
    if (!d || typeof d !== "object") return;

    if (d.__waas === "log" && d.entry) {
      queue.push(d.entry);
      if (!timer) timer = setTimeout(flush, 400);
    } else if (d.__waas === "getLog") {
      flush().then(() => {
        chrome.storage.local.get({ log: [] }, (res) => {
          window.postMessage({ __waas: "logResponse", reqId: d.reqId, log: res.log || [] }, location.origin);
        });
      });
    } else if (d.__waas === "clearLog") {
      queue = [];
      writing = writing.then(() => new Promise((r) => chrome.storage.local.set({ log: [] }, r)));
    } else if (d.__waas === "openLog") {
      chrome.runtime.sendMessage({ waas: "openLog" }).catch(() => {});
    } else if (d.__waas === "uiReady") {
      chrome.runtime.sendMessage({ waas: "pageReady" }).catch(() => {});
    } else if (d.__waas === "rpc" && d.reqId && d.payload) {
      chrome.runtime.sendMessage(d.payload)
        .then((res) => {
          if (res && res.ok && typeof res.base64 === "string") {
            const buffer = base64ToArrayBuffer(res.base64);
            const clean = { ...res, buffer };
            delete clean.base64;
            window.postMessage({ __waas: "rpcResponse", reqId: d.reqId, res: clean }, location.origin, [buffer]);
          } else {
            window.postMessage({ __waas: "rpcResponse", reqId: d.reqId, res: res || { ok: false, error: "Empty response" } }, location.origin);
          }
        })
        .catch((err) => {
          window.postMessage(
            { __waas: "rpcResponse", reqId: d.reqId, res: { ok: false, error: String(err?.message || err) } },
            location.origin
          );
        });
    } else if (d.__waas === "streamStart" && d.reqId && d.payload) {
      closeStream(d.reqId, true);
      try {
        const port = chrome.runtime.connect({ name: "waas-stream" });
        activePorts.set(d.reqId, port);
        port.onMessage.addListener((evMsg) => {
          if (!evMsg || typeof evMsg !== "object") return;
          if (evMsg.type === "chunk" && typeof evMsg.base64 === "string") {
            const buffer = base64ToArrayBuffer(evMsg.base64);
            const clean = { ...evMsg, buffer };
            delete clean.base64;
            window.postMessage({ __waas: "streamEvent", reqId: d.reqId, event: clean }, location.origin, [buffer]);
          } else {
            window.postMessage({ __waas: "streamEvent", reqId: d.reqId, event: evMsg }, location.origin);
            if (evMsg.type === "done" || evMsg.type === "error") {
              closeStream(d.reqId, false);
            }
          }
        });
        port.onDisconnect.addListener(() => {
          if (activePorts.has(d.reqId)) {
            activePorts.delete(d.reqId);
            window.postMessage(
              { __waas: "streamEvent", reqId: d.reqId, event: { type: "error", error: "Download connection closed unexpectedly" } },
              location.origin
            );
          }
        });
        port.postMessage(d.payload);
      } catch (err) {
        window.postMessage(
          { __waas: "streamEvent", reqId: d.reqId, event: { type: "error", error: String(err?.message || err) } },
          location.origin
        );
      }
    } else if (d.__waas === "streamCancel" && d.reqId) {
      closeStream(d.reqId, true);
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.waas === "togglePanel") window.postMessage({ __waas: "togglePanel" }, location.origin);
  });

  window.addEventListener("pagehide", () => {
    for (const id of [...activePorts.keys()]) closeStream(id, true);
    flush();
  });
})();
