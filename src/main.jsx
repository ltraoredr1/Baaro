import "../i18n.js";
import React from "react";
import ReactDOM from "react-dom/client";
import { SpeedInsights } from "@vercel/speed-insights/react";
import { BrowserRouter } from "react-router-dom";
import { Provider } from "react-redux";
import { Capacitor } from "@capacitor/core";
import App from "./app/App.jsx";
import { AppProvider } from "./contexts/AppContext.jsx";
import { ToastProvider } from "./components/ToastContext.jsx";
import { ErrorBoundary } from "./components/ErrorBoundary.jsx";
import { captureRefFromUrl } from "./lib/referralApi.js";
import { initPerf } from "./lib/initPerf.js";
import { bootstrapNative } from "./lib/nativeBootstrap.js";
import { checkUpdateNative } from "./lib/nativeUpdater.js";
import { ensureFreshNativeAssets } from "./lib/nativeAssetRefresh.js";
import { startNativeOTA } from "./lib/nativeOTA.js";
import { store } from "./store/index.js";
import { initSimpleMode } from "./lib/simpleMode.js";
import { normalizeShareLocation } from "./lib/shareLinks.js";
import "./index.css";

normalizeShareLocation();

// ===================================================================
// FIX NATIF 1 : API - Le plus important
// En APK, on est sur https://localhost -> /api/... renvoie index.html
// On redirige tout vers Vercel. Sur le web, rien ne change.
// ===================================================================
if (Capacitor.isNativePlatform() && !window.__baaroFetchPatched) {
  window.__baaroFetchPatched = true;
  const API_ORIGIN = (import.meta.env.VITE_API_BASE_URL || "https://baaro-xi.vercel.app").replace(/\/$/, "");
  const originalFetch = window.fetch.bind(window);

  window.fetch = (input, init) => {
    try {
      // cas 1: fetch("/api/...")
      if (typeof input === "string" && input.startsWith("/api/")) {
        return originalFetch(`${API_ORIGIN}${input}`, init);
      }
      // cas 2: fetch(new Request("/api/..."))
      if (input instanceof Request) {
        const url = new URL(input.url, window.location.origin);
        if (url.pathname.startsWith("/api/")) {
          const target = `${API_ORIGIN}${url.pathname}${url.search}`;
          return originalFetch(new Request(target, input), init);
        }
      }
    } catch (e) {
      console.warn("[BAARO] fetch patch error", e);
    }
    return originalFetch(input, init);
  };
}

captureRefFromUrl();
initSimpleMode();
initPerf();

// Les tâches natives restent en arrière-plan et ne conditionnent jamais React.
const setupNative = async () => {
  if (!Capacitor.isNativePlatform()) return;

  // Terminer la préparation APK avant de démarrer OTA.
  // Évite les rechargements concurrents et les validations erronées.
  try {
    const refresh = await ensureFreshNativeAssets();
    if (refresh?.reloaded) return;
  } catch (error) {
    console.warn("[BAARO] refresh assets:", error);
    return;
  }

  void startNativeOTA().catch(error =>
    console.warn("[BAARO OTA]", error)
  );

  try {
    const { StatusBar, Style } = await import("@capacitor/status-bar");
    await StatusBar.setOverlaysWebView({ overlay: false });
    await StatusBar.setStyle({ style: Style.Dark });
    await StatusBar.setBackgroundColor({ color: "#0b1220" });
  } catch (error) {
    console.log("StatusBar not available", error);
  }
};

setupNative();
bootstrapNative().catch((e) => console.log("bootstrapNative error", e));

// Vérifier les mises à jour après l’ouverture, sans prompt ni installation
// automatique. Le téléchargement reste disponible depuis les Réglages.
if (Capacitor.isNativePlatform()) {
  window.addEventListener("load", () => {
    window.setTimeout(() => {
      if (!navigator.onLine) return;
      void checkUpdateNative({ prompt: false, checkOnly: true }).then((result) => {
        if (result?.available) {
          console.info("[BAARO] Mise à jour disponible :", result.version);
        }
      }).catch((error) => {
        console.warn("[BAARO] Contrôle de mise à jour indisponible :", error);
      });
    }, 5000);
  }, { once: true });
}

/**
 * Ordre des providers :
 * 1. Redux -> UI
 * 2. AppContext -> auth / session
 * 3. ToastProvider -> notifications
 */
ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ErrorBoundary>
      <Provider store={store}>
        <BrowserRouter>
          <AppProvider>
            <ToastProvider>
              <App />
              <SpeedInsights />
            </ToastProvider>
          </AppProvider>
        </BrowserRouter>
      </Provider>
    </ErrorBoundary>
  </React.StrictMode>
);

// ===================================================================
// FIX NATIF 3 : Service Worker - Jamais en APK
// - Sur le Web : on utilise VitePWA autoUpdate (dans vite.config.js)
// - En APK : les mises à jour passent exclusivement par un APK signé BAARO.
// ===================================================================
if ("serviceWorker" in navigator) {
  if (Capacitor.isNativePlatform()) {
    navigator.serviceWorker.getRegistrations()
      .then((regs) => Promise.all(regs.map((reg) => reg.unregister())))
      .catch((error) => console.warn("[BAARO] Nettoyage SW natif ignoré :", error));
  } else if (!import.meta.env.DEV) {
    window.addEventListener("load", () => {
      const hadController = Boolean(navigator.serviceWorker.controller);
      let reloadedForUpdate = false;

      navigator.serviceWorker.addEventListener("controllerchange", () => {
        // Le premier contrôle après l’installation initiale ne doit pas
        // provoquer un rechargement inutile. Les versions suivantes, oui.
        if (!hadController || reloadedForUpdate) return;
        reloadedForUpdate = true;
        window.location.reload();
      });

      const checkUpdate = (registration) => {
        void registration.update().catch((error) => {
          console.warn("[BAARO] Vérification de mise à jour indisponible :", error);
        });
      };

      navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" })
        .then((registration) => {
          checkUpdate(registration);
          // Nouvel onglet / retour d’arrière-plan : forcer la détection
          // sans attendre le cycle navigateur (souvent 24 h).
          const onVisible = () => {
            if (document.visibilityState === "visible") checkUpdate(registration);
          };
          document.addEventListener("visibilitychange", onVisible);
          window.addEventListener("focus", () => checkUpdate(registration));
        })
        .catch((error) => console.warn("[BAARO] Service worker indisponible :", error));

      // Chunk JS introuvable après déploiement : SW obsolète → reset une fois.
      window.addEventListener("error", (event) => {
        const msg = String(event?.message || event?.error || "");
        const isChunk =
          /Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(msg);
        if (!isChunk) return;
        const key = "baaro:sw-recovery";
        if (sessionStorage.getItem(key)) return;
        sessionStorage.setItem(key, "1");
        navigator.serviceWorker.getRegistrations()
          .then((regs) => Promise.all(regs.map((r) => r.unregister())))
          .then(() => {
            if ("caches" in window) {
              return caches.keys().then((keys) =>
                Promise.all(keys.filter((k) => k.startsWith("baaro") || k.includes("workbox")).map((k) => caches.delete(k))),
              );
            }
          })
          .finally(() => window.location.reload());
      }, { once: true });
    }, { once: true });
  }
}
