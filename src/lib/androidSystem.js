import { Capacitor, registerPlugin } from "@capacitor/core";

const BaaroSystem = registerPlugin("BaaroSystem");

/** Vrai dans l'APK Android qui contient le module des autorisations. */
export function isAndroidSystemAvailable() {
  try {
    return Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("BaaroSystem");
  } catch {
    return false;
  }
}

/** État réel des autorisations Android, ou null (web, ancien APK, erreur). */
export async function getAndroidSystemStatus() {
  if (!isAndroidSystemAvailable()) return null;
  try {
    return await BaaroSystem.getStatus();
  } catch (error) {
    console.warn("[android-system] état indisponible", error);
    return null;
  }
}

/** Ouvre l'écran de réglages Android : app | notifications | calls | fullscreen | install. */
export async function openAndroidSettings(target = "app") {
  if (!isAndroidSystemAvailable()) return false;
  try {
    await BaaroSystem.openSettings({ target });
    return true;
  } catch (error) {
    console.warn("[android-system] ouverture impossible", error);
    return false;
  }
}
