/* Shared PWA service-worker registration & "Install App" button helper. */
(function (global) {
  "use strict";

  let earlyDeferredPrompt = null;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    earlyDeferredPrompt = e;
  });

  global.initPwaInstall = function initPwaInstall(opts) {
    const swPath = (opts && opts.swPath) || "./sw.js";
    const getText = (opts && opts.getText) || function (k) { return k; };

    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
      navigator.serviceWorker.register(swPath).catch(() => {});
    }

    const installBtn = document.getElementById("installAppBtn");
    const installHint = document.getElementById("installHint");
    const installHintText = document.getElementById("installHintText");
    const dismissHint = document.getElementById("dismissInstallHint");
    if (!installBtn) return;

    const isStandalone =
      (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
      window.navigator.standalone === true;
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    let deferredPrompt = earlyDeferredPrompt;
    earlyDeferredPrompt = null;

    if (isStandalone) {
      installBtn.classList.add("hidden");
    } else {
      installBtn.classList.remove("hidden");
    }

    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredPrompt = e;
      if (!isStandalone) installBtn.classList.remove("hidden");
    });

    window.addEventListener("appinstalled", () => {
      deferredPrompt = null;
      installBtn.classList.add("hidden");
      if (installHint) installHint.classList.remove("visible");
    });

    installBtn.addEventListener("click", async () => {
      if (deferredPrompt) {
        deferredPrompt.prompt();
        let outcome = null;
        try {
          const choice = await deferredPrompt.userChoice;
          outcome = choice && choice.outcome;
        } catch (_e) {}
        deferredPrompt = null;
        if (outcome === "accepted") {
          installBtn.classList.add("hidden");
        }
        return;
      }
      if (installHint && installHintText) {
        installHintText.textContent = isIos ? getText("installHintIos") : getText("installHintGeneric");
        installHint.classList.add("visible");
      }
    });

    if (dismissHint && installHint) {
      dismissHint.addEventListener("click", () => installHint.classList.remove("visible"));
    }
  };
})(window);
