import React, { useCallback, useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { useTranslation } from "react-i18next";
import { Megaphone, X } from "lucide-react";

/**
 * Emplacement publicitaire du fil (Adsterra).
 * - Web : la pub est chargée dans un iframe isolé (sandbox, sans accès à la session BAARO),
 *   uniquement quand elle approche de l'écran.
 * - Économie de données, pub vide ou bloquée : carte "Développez votre activité avec BAARO".
 * Pages publicitaires : public/ad-banner.html et public/ad-native.html.
 */
const FRAMES = {
  banner: { src: "/ad-banner.html", height: 250 },
  native: { src: "/ad-native.html", height: 280 },
};
// En app Android, la page publicitaire est chargée depuis le vrai site (adresse reconnue par Adsterra).
const AD_ORIGIN = (() => {
  try {
    return Capacitor.isNativePlatform() ? new URL(String(import.meta.env.VITE_API_BASE_URL || "https://baaro-xi.vercel.app")).origin : "";
  } catch { return ""; }
})();
const HOUSE_DISMISS_KEY = "baaro:house-ad-dismissed";

const saveData = () => {
  try { return navigator.connection?.saveData === true; } catch { return false; }
};
const readDismissed = () => {
  try { return sessionStorage.getItem(HOUSE_DISMISS_KEY) === "1"; } catch { return false; }
};

function HouseAd() {
  const { t } = useTranslation();
  const [hidden, setHidden] = useState(readDismissed);
  if (hidden) return null;
  const dismiss = () => {
    try { sessionStorage.setItem(HOUSE_DISMISS_KEY, "1"); } catch {}
    setHidden(true);
  };
  const openEconomy = () => window.dispatchEvent(new CustomEvent("baaro:open-tab", { detail: { tab: "economy" } }));
  return (
    <aside className="rounded-2xl border p-3 flex items-start gap-3 !border-baaro-border-gold !bg-baaro-surface2 !text-baaro-ivory" aria-label={t("ads.label", "Publicité")}>
      <Megaphone size={20} className="mt-0.5 shrink-0 !text-baaro-gold" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-[11px] font-bold !text-baaro-gold">{t("ads.label", "Publicité")}</p>
        <p className="text-sm font-bold">{t("ads.houseTitle", "Développez votre activité avec BAARO")}</p>
        <p className="text-xs !text-baaro-muted">{t("ads.houseText", "Présentez votre commerce ou votre service à toute la communauté BAARO.")}</p>
        <button type="button" onClick={openEconomy} className="mt-1 rounded-xl px-3 py-1.5 text-xs font-bold !bg-baaro-gold !text-black">
          {t("ads.houseCta", "Lancer ma publicité")}
        </button>
      </div>
      <button type="button" onClick={dismiss} className="p-1 rounded-lg hover:bg-white/10 !text-baaro-muted" aria-label={t("ads.close", "Fermer")}>
        <X size={14} />
      </button>
    </aside>
  );
}

function AdFrame({ variant, onEmpty }) {
  const { t } = useTranslation();
  const frame = FRAMES[variant] || FRAMES.banner;
  const holderRef = useRef(null);
  const frameRef = useRef(null);
  const [load, setLoad] = useState(false);
  const [height, setHeight] = useState(frame.height);

  // On ne charge la pub que quand elle approche de l'écran (économie de données).
  useEffect(() => {
    const holder = holderRef.current;
    if (!holder) return undefined;
    if (typeof IntersectionObserver === "undefined") {
      setLoad(true);
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        setLoad(true);
      }
    }, { rootMargin: "300px" });
    observer.observe(holder);
    return () => observer.disconnect();
  }, []);

  // La page publicitaire envoie sa hauteur. Sans pub visible après 8 s, on affiche la carte BAARO.
  useEffect(() => {
    if (!load) return undefined;
    let shown = false;
    const onMessage = (event) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      const data = event.data;
      if (!data || data.baaroAd !== true) return;
      const h = Number(data.h);
      if (!Number.isFinite(h) || h < 40) return;
      shown = true;
      setHeight(Math.min(Math.ceil(h), 700));
    };
    window.addEventListener("message", onMessage);
    const timer = window.setTimeout(() => { if (!shown) onEmpty(); }, 8000);
    return () => {
      window.removeEventListener("message", onMessage);
      window.clearTimeout(timer);
    };
  }, [load, onEmpty]);

  return (
    <aside ref={holderRef} className="rounded-2xl border p-3 space-y-1 overflow-hidden !border-baaro-border !bg-baaro-surface2" aria-label={t("ads.label", "Publicité")}>
      <p className="text-[11px] font-bold !text-baaro-muted">{t("ads.label", "Publicité")}</p>
      {load ? (
        <iframe
          ref={frameRef}
          src={AD_ORIGIN + frame.src}
          title={t("ads.label", "Publicité")}
          sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
          scrolling="no"
          style={{ width: "100%", height, border: 0, display: "block" }}
        />
      ) : (
        <div style={{ height }} />
      )}
    </aside>
  );
}

export default function AdSlot({ variant = "banner" }) {
  const [empty, setEmpty] = useState(false);
  const markEmpty = useCallback(() => setEmpty(true), []);
  if (saveData()) return null;
  if (!empty) return <AdFrame variant={variant} onEmpty={markEmpty} />;
  return <HouseAd />;
}
