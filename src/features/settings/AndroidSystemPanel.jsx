import { useCallback, useEffect, useState } from "react";
import { App } from "@capacitor/app";
import { COLORS } from "../../theme.js";
import {
  getAndroidSystemStatus,
  isAndroidSystemAvailable,
  openAndroidSettings,
} from "../../lib/androidSystem.js";
import { androidChannelForPrefs } from "../../lib/notificationSounds.js";
import { getSoundPrefs, hasStoredSoundPrefs } from "../../lib/notificationSoundStore.js";

const ROWS = [
  { key: "notifications", id: "notifications", target: "notifications" },
  { key: "messagesChannel", id: "messages", target: "channel" },
  { key: "backgroundAllowed", id: "background", target: "app" },
  { key: "callsChannel", id: "calls", target: "calls" },
  { key: "fullScreenIntent", id: "fullscreen", target: "fullscreen" },
  { key: "camera", id: "camera", target: "app" },
  { key: "microphone", id: "mic", target: "app" },
  { key: "installPackages", id: "install", target: "install" },
];

/**
 * Autorisations Android de BAARO : état réel + accès direct au bon écran de
 * réglages (Android ne redemande pas une autorisation refusée).
 * Rien ne s'affiche sur le web ni dans un ancien APK.
 */
export default function AndroidSystemPanel({ t = (key) => key }) {
  const [status, setStatus] = useState(null);
  const available = isAndroidSystemAvailable();

  const refresh = useCallback(async () => {
    setStatus(await getAndroidSystemStatus());
  }, []);

  useEffect(() => {
    if (!available) return undefined;
    void refresh();
    // Retour depuis les réglages Android : l'état est relu.
    let handle = null;
    let stopped = false;
    App.addListener("appStateChange", ({ isActive }) => {
      if (isActive) void refresh();
    }).then((listener) => {
      if (stopped) listener.remove();
      else handle = listener;
    }).catch(() => {});
    return () => {
      stopped = true;
      handle?.remove();
    };
  }, [available, refresh]);

  if (!available || !status) return null;

  // Canal réellement utilisé par les alertes (dépend du son choisi).
  const channelId = hasStoredSoundPrefs()
    ? androidChannelForPrefs(getSoundPrefs())
    : "baaro_notifications_v2";
  // Un ancien APK ne fournit pas ces deux informations : lignes masquées.
  const values = {
    ...status,
    messagesChannel: status.blockedChannels && !status.blockedChannels.includes(channelId),
    backgroundAllowed: status.backgroundRestricted === undefined ? undefined : !status.backgroundRestricted,
  };
  const rows = ROWS.filter((row) => values[row.key] !== undefined);

  return (
    <div
      className="flex flex-col gap-2 rounded-xl border p-3"
      style={{ background: COLORS.surface2, borderColor: COLORS.border }}
      aria-label={t("android_perm_title")}
    >
      <p className="text-sm font-bold">{t("android_perm_title")}</p>

      {rows.map((row) => {
        const good = values[row.key] !== false;
        return (
          <div key={row.key} className="flex items-center justify-between gap-3 text-xs">
            <div className="min-w-0">
              <p className="font-semibold">{t(`android_${row.id}`)}</p>
              <p style={{ color: good ? COLORS.teal : COLORS.muted }}>
                {good ? "✓ " : "! "}
                {t(`android_${row.id}_${good ? "ok" : "bad"}`)}
              </p>
            </div>
            {!good && (
              <button
                type="button"
                onClick={() => openAndroidSettings(row.target, row.target === "channel" ? channelId : undefined)}
                className="shrink-0 rounded-lg border px-3 py-1.5 font-bold"
                style={{ borderColor: COLORS.borderGold, color: COLORS.gold }}
              >
                {t("android_open")}
              </button>
            )}
          </div>
        );
      })}

      <button
        type="button"
        onClick={() => openAndroidSettings("app")}
        className="mt-1 rounded-lg border px-3 py-2 text-xs font-bold"
        style={{ borderColor: COLORS.border, color: COLORS.ivory }}
      >
        {t("android_open_app")}
      </button>
    </div>
  );
}
