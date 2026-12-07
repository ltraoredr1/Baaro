import { useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Download, ExternalLink, Smartphone, X } from "lucide-react";
import { COLORS as C } from "../theme.js";

const DISMISS_KEY = "baaro:native-app-prompt-dismissed-at";
const DISMISS_COOLDOWN = 7 * 24 * 60 * 60 * 1000;
const OPEN_APP_INTENT =
  "intent://open/#Intent;scheme=com.baaro.app;package=com.baaro.app;" +
  "S.browser_fallback_url=https%3A%2F%2Fbaaro-xi.vercel.app%2Fapi%2Fandroid-download;end";

function wasDismissedRecently() {
  try {
    const dismissedAt = Number(localStorage.getItem(DISMISS_KEY));
    return dismissedAt > 0 && Date.now() - dismissedAt < DISMISS_COOLDOWN;
  } catch {
    return false;
  }
}

export function NativeAppPrompt() {
  const [dismissed, setDismissed] = useState(wasDismissedRecently);
  const isAndroid =
    typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
  const isHomePage =
    typeof window !== "undefined" && window.location.pathname === "/";

  if (dismissed || !isAndroid || !isHomePage || Capacitor.isNativePlatform()) {
    return null;
  }

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {}
    setDismissed(true);
  };

  return (
    <aside
      role="region"
      aria-label="Application BAARO"
      className="fixed inset-x-3 z-[100] mx-auto max-w-xl"
      style={{ top: "calc(env(safe-area-inset-top, 0px) + 0.75rem)" }}
    >
      <div className="flex items-start gap-3 rounded-2xl border p-3 shadow-xl backdrop-blur" style={{ borderColor: C.borderGold, background: C.panel, color: C.ivory }}>
        <span className="mt-0.5 shrink-0" style={{ color: C.gold }} aria-hidden="true">
          <Smartphone size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold" style={{ color: C.ivory }}>L’application BAARO</p>
          <p className="mt-0.5 text-xs leading-relaxed" style={{ color: C.mutedLight }}>
            Nouveau ? Télécharge l’application Android. Déjà installée ? Ouvre-la.
          </p>
          <a
            href="/api/android-download"
            className="mr-2 mt-2 inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold" style={{ background: C.gold, color: C.bg }}
          >
            Télécharger
            <Download size={14} aria-hidden="true" />
          </a>
          <a
            href={OPEN_APP_INTENT}
            className="mt-2 inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-bold" style={{ borderColor: C.borderGold, color: C.gold }}
          >
            Ouvrir BAARO
            <ExternalLink size={14} aria-hidden="true" />
          </a>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Fermer ce message"
          className="shrink-0 rounded-full p-1 transition hover:bg-white/10" style={{ color: C.mutedLight }}
        >
          <X size={18} />
        </button>
      </div>
    </aside>
  );
}
