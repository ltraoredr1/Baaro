import {
  isNativeApp,
  getNativePlatform,
} from "./nativeCapabilities.js";

import { enablePushNotifications } from "./pushNotifications.js";

export async function registerNativePush() {
  try {
    const { PushNotifications } = await import("@capacitor/push-notifications");
    const permission = await PushNotifications.checkPermissions();
    if (permission?.receive !== "granted") {
      return { ok: true, skipped: true, reason: "permission-not-granted" };
    }
  } catch (error) {
    return {
      ok: false,
      error: error?.message || "Vérification des notifications indisponible.",
    };
  }
  return enablePushNotifications();
}

export async function bootstrapNative() {
  if (!isNativeApp()) {
    return {
      ok: true,
      platform: "web",
    };
  }

  const platform = getNativePlatform();

  try {
    const result = await registerNativePush();

    if (!result?.ok) {
      console.warn(
        "[BAARO] nativePush:",
        result?.error || "Activation impossible"
      );
    }
  } catch (error) {
    console.warn(
      "[BAARO] nativePush:",
      error?.message || error
    );
  }

  return {
    ok: true,
    platform,
  };
}

export {
  isNativeApp,
  getNativePlatform,
  isAndroid,
  isIOS,
  isWeb,
} from "./nativeCapabilities.js";

export {
  enableSecureScreen,
  disableSecureScreen,
} from "./secureScreen.js";
