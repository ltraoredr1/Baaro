import { useCallback, useEffect, useState } from "react";
import { App } from "@capacitor/app";
import { COLORS } from "../../theme.js";
import {
  getAndroidSystemStatus,
  isAndroidSystemAvailable,
  openAndroidSettings,
} from "../../lib/androidSystem.js";

const ROWS = [
  { key: "notifications", label: "Notifications", ok: "Autorisées", bad: "Désactivées dans Android", target: "notifications" },
  { key: "callsChannel", label: "Sonnerie des appels", ok: "Active", bad: "Coupée dans Android", target: "calls" },
  { key: "fullScreenIntent", label: "Appel sur écran verrouillé", ok: "Autorisé", bad: "Non autorisé", target: "fullscreen" },
  { key: "camera", label: "Caméra", ok: "Autorisée", bad: "Pas encore autorisée", target: "app" },
  { key: "microphone", label: "Micro", ok: "Autorisé", bad: "Pas encore autorisé", target: "app" },
  { key: "installPackages", label: "Installer les mises à jour", ok: "Autorisé", bad: "À autoriser", target: "install" },
];

/**
 * Autorisations Android de BAARO : état réel + accès direct au bon écran de
 * réglages (Android ne redemande pas une autorisation refusée).
 * Rien ne s'affiche sur le web ni dans un ancien APK.
 */
export default function AndroidSystemPanel() {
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

  return (
    <div
      className="flex flex-col gap-2 rounded-xl border p-3"
      style={{ background: COLORS.surface2, borderColor: COLORS.border }}
      aria-label="Autorisations Android"
    >
      <p className="text-sm font-bold">Autorisations Android</p>

      {ROWS.map((row) => {
        const good = status[row.key] !== false;
        return (
          <div key={row.key} className="flex items-center justify-between gap-3 text-xs">
            <div className="min-w-0">
              <p className="font-semibold">{row.label}</p>
              <p style={{ color: good ? COLORS.teal : COLORS.muted }}>
                {good ? "✓ " : "! "}
                {good ? row.ok : row.bad}
              </p>
            </div>
            {!good && (
              <button
                type="button"
                onClick={() => openAndroidSettings(row.target)}
                className="shrink-0 rounded-lg border px-3 py-1.5 font-bold"
                style={{ borderColor: COLORS.borderGold, color: COLORS.gold }}
              >
                Réglages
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
        Ouvrir les réglages de BAARO
      </button>
    </div>
  );
}
