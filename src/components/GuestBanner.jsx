import { useState } from "react";
import { ShieldCheck, X } from "lucide-react";
import { COLORS } from "../theme.js";
import { useApp } from "../contexts/AppContext.jsx";

const DISMISS_KEY = "baaro_guest_banner_dismissed";

function wasDismissed() {
  try {
    return sessionStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

export function GuestBanner({ onUpgrade, pointsHint = 0 }) {
  const { isAnonymous } = useApp();
  const [hidden, setHidden] = useState(wasDismissed);

  if (!isAnonymous || hidden) return null;

  const dismiss = () => {
    try {
      sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {}
    setHidden(true);
  };

  return (
    <div
      className="rounded-2xl p-4 border flex flex-col sm:flex-row items-start sm:items-center gap-3 mb-4 relative"
      style={{
        background: "rgba(217, 174, 82, 0.08)",
        borderColor: "rgba(217, 174, 82, 0.35)",
      }}
      role="region"
      aria-label="Sauvegarde du compte BAARO"
    >
      <div
        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 !text-baaro-gold"
        style={{ background: "rgba(217, 174, 82, 0.2)" }}
      >
        <ShieldCheck size={20} />
      </div>

      <div className="flex-1 min-w-0 pr-6">
        <p className="text-lg font-extrabold !text-baaro-ivory">
          Ne perds pas ton compte BAARO
        </p>
        <p className="text-sm mt-1 leading-snug !text-baaro-ivory">
          {pointsHint > 0
            ? `Tu as déjà ${pointsHint} points à protéger. `
            : "Ton profil et tes activités méritent d'être conservés. "}
          Ajoute ton email ou ton numéro pour sécuriser ton compte et accéder
          aux fonctionnalités réservées aux membres.
        </p>
      </div>

      {onUpgrade && (
        <button
          type="button"
          onClick={onUpgrade}
          className="flex items-center justify-center gap-2 min-h-12 w-full sm:w-auto px-5 py-3 rounded-2xl text-sm font-extrabold shrink-0 transition hover:opacity-90"
          style={{
            background: "linear-gradient(135deg, #D9AE52 0%, #2DBFA6 100%)",
            color: COLORS.bg,
          }}
        >
          <ShieldCheck size={19} />
          Sécuriser mon compte
        </button>
      )}

      <button
        type="button"
        onClick={dismiss}
        aria-label="Masquer le rappel"
        className="absolute top-1 end-1 w-10 h-10 flex items-center justify-center rounded-lg hover:opacity-70 !text-baaro-muted"
      >
        <X size={20} />
      </button>
    </div>
  );
}
