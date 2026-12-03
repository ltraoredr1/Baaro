import { Capacitor } from "@capacitor/core";
import { App } from "@capacitor/app";

const LAST_VERSION_KEY = "baaro.last.native.version.v1";
const RELOAD_FLAG_KEY = "baaro.force.reload.after.update.v1";

/**
 * Purge les caches web (Cache API + SW) sans toucher localStorage utile.
 * Retourne true si une purge a été faite.
 */
export async function clearNativeWebCaches() {
  if (!Capacitor.isNativePlatform()) return false;

  let purged = false;

  try {
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
      purged = regs.length > 0 || purged;
    }
  } catch {
    // ignore
  }

  try {
    if (typeof caches !== "undefined" && caches.keys) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
      purged = keys.length > 0 || purged;
    }
  } catch {
    // ignore
  }

  return purged;
}

/**
 * Au démarrage natif : si la version APK a changé, on purge les caches
 * et on force un seul reload pour charger le nouveau bundle.
 */
export async function ensureFreshNativeAssets() {
  if (!Capacitor.isNativePlatform()) return { reloaded: false };

  try {
    const info = await App.getInfo();
    const current = typeof info?.version === "string" ? info.version : "";
    if (!current) return { reloaded: false };

    const last = localStorage.getItem(LAST_VERSION_KEY);
    const forceReload = localStorage.getItem(RELOAD_FLAG_KEY) === "1";

    if (last === current && !forceReload) {
      return { reloaded: false, version: current };
    }

    await clearNativeWebCaches();

    localStorage.setItem(LAST_VERSION_KEY, current);
    localStorage.removeItem(RELOAD_FLAG_KEY);

    // Premier lancement de cette version : un reload garantit que le
    // WebView reprend index.html + chunks depuis le nouvel APK.
    if (last && last !== current) {
      console.info(
        "[BAARO] Nouvelle version native détectée :",
        last,
        "->",
        current,
        "— rechargement des assets"
      );
      window.location.reload();
      return { reloaded: true, version: current };
    }

    if (forceReload) {
      console.info("[BAARO] Rechargement forcé après installation de mise à jour");
      window.location.reload();
      return { reloaded: true, version: current };
    }

    return { reloaded: false, version: current };
  } catch (error) {
    console.warn("[BAARO] ensureFreshNativeAssets:", error);
    return { reloaded: false };
  }
}

/** À appeler quand l'installateur a été lancé / installation confirmée. */
export function markForceReloadAfterUpdate() {
  try {
    localStorage.setItem(RELOAD_FLAG_KEY, "1");
  } catch {
    // ignore
  }
}
