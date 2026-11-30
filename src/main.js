// Entrypoint: mounts the Shadow DOM panel and waits for WhatsApp Web's module loader.
(() => {
  const WAAS = window.WAAS;
  if (!WAAS || WAAS._started) return;
  WAAS._started = true;

  async function waitForWA(maxMs = 180000) {
    const t0 = Date.now();
    while (Date.now() - t0 < maxMs) {
      try {
        if (WAAS.wa.hasLoader()) {
          const CC = WAAS.wa.ns("WAWebChatCollection");
          if (CC && CC.ChatCollection) return Date.now() - t0;
        }
      } catch (e) { /* still loading */ }
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error("WhatsApp Web did not finish loading within 3 minutes (logged out or code changed?)");
  }

  (async () => {
    try {
      WAAS.mountUI();
    } catch (e) {
      WAAS.error("ui:mount-error", e);
    }
    try {
      const ms = await waitForWA();
      WAAS.info("wa:ready", { ms });
    } catch (e) {
      WAAS.error("wa:not-ready", e);
    }
  })();
})();
