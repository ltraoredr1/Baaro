import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Volume2, VolumeX } from "lucide-react";
import { setAppLanguage, SUPPORTED_LANGUAGES } from "../../i18n.js";
import {
  useSimpleMode,
  canSpeak,
  speak,
  stopSpeaking,
  isSpeaking,
  onSpeakingChange,
} from "../lib/simpleMode.js";

/** Noms des langues écrits dans la langue elle-même. */
export const LANGUAGE_NAMES = {
  fr: "Français",
  en: "English",
  bm: "Bamanankan",
  nqo: "ߒߞߏ",
  ar: "العربية",
  ff: "Fulfulde",
  wo: "Wolof",
  ha: "Hausa",
  snk: "Soninkara",
  boz: "Bozo",
  dog: "Dogon",
  sw: "Kiswahili",
  pt: "Português",
  es: "Español",
};

/** Ordre : d'abord les langues du Mali. */
const ORDER = ["fr", "bm", "ff", "snk", "nqo", "boz", "dog", "wo", "ha", "ar", "en", "sw", "pt", "es"];

/** Gros boutons de langue. Un appui = la langue change tout de suite. */
export function LanguagePicker({ onPicked, columns = 2, row = false }) {
  const { i18n } = useTranslation();
  const current = String(i18n.language || "fr").split("-")[0];
  const langs = ORDER.filter((c) => SUPPORTED_LANGUAGES.includes(c));

  return (
    <div
      className={row ? "flex gap-2" : "grid gap-2"}
      style={row ? undefined : { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
      role="radiogroup"
      aria-label="Langue"
    >
      {langs.map((code) => {
        const active = current === code;
        return (
          <button
            key={code}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => {
              setAppLanguage(code).catch(() => {});
              onPicked?.(code);
            }}
            className={`min-h-14 px-3 py-3 rounded-2xl border text-base font-bold transition active:scale-95 ${row ? "shrink-0 whitespace-nowrap px-4" : ""}`}
            style={{
              background: active ? "rgba(217,174,82,0.22)" : "rgba(255,255,255,0.05)",
              borderColor: active ? "rgba(217,174,82,0.7)" : "rgba(255,255,255,0.12)",
              color: active ? "#D9AE52" : "#F5F3EF",
            }}
          >
            {LANGUAGE_NAMES[code] || code}
          </button>
        );
      })}
    </div>
  );
}

/** Petit bouton haut-parleur : lit à voix haute le texte donné. */
export function SpeakButton({ text, className = "", label }) {
  const { i18n, t } = useTranslation();
  const [busy, setBusy] = useState(isSpeaking());

  useEffect(() => onSpeakingChange(setBusy), []);

  if (!canSpeak(i18n.language)) return null;

  const txt = label || t("simple.listen", "Écouter");
  return (
    <button
      type="button"
      onClick={() => (busy ? stopSpeaking() : speak(text, i18n.language))}
      aria-label={busy ? t("simple.stop", "Arrêter") : txt}
      className={`inline-flex items-center gap-2 min-h-12 px-4 rounded-full border font-bold text-sm active:scale-95 transition ${className}`}
      style={{
        background: "rgba(45,191,166,0.15)",
        borderColor: "rgba(45,191,166,0.5)",
        color: "#2DBFA6",
      }}
    >
      {busy ? <VolumeX size={20} /> : <Volume2 size={20} />}
      <span>{busy ? t("simple.stop", "Arrêter") : txt}</span>
    </button>
  );
}

/**
 * Bouton rond « Écouter l'écran » : lit la sélection, sinon le début de la page.
 * Visible seulement en Mode simple, et seulement si le téléphone a une voix
 * pour la langue choisie.
 */
export function ListenScreenButton({ hidden = false }) {
  const { i18n, t } = useTranslation();
  const [simple] = useSimpleMode();
  const [busy, setBusy] = useState(isSpeaking());
  const [, bump] = useState(0);

  useEffect(() => onSpeakingChange(setBusy), []);

  // Les voix du navigateur arrivent après le démarrage.
  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return undefined;
    const fn = () => bump((n) => n + 1);
    window.speechSynthesis.addEventListener?.("voiceschanged", fn);
    return () => window.speechSynthesis.removeEventListener?.("voiceschanged", fn);
  }, []);

  // Changer de langue coupe la lecture en cours.
  useEffect(() => () => stopSpeaking(), [i18n.language]);

  if (!simple || hidden || !canSpeak(i18n.language)) return null;

  const onClick = () => {
    if (busy) {
      stopSpeaking();
      return;
    }
    let text = "";
    try {
      text = String(window.getSelection?.() || "").trim();
      if (!text) {
        const main = document.getElementById("main-content");
        text = main?.innerText || "";
      }
    } catch {
      /* ignore */
    }
    speak(text, i18n.language);
  };

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={busy ? t("simple.stop", "Arrêter") : t("simple.listen_screen", "Écouter l'écran")}
      className="fixed z-[70] start-3 flex items-center gap-2 h-14 px-5 rounded-full shadow-2xl font-extrabold text-base active:scale-95 transition"
      style={{
        bottom: "calc(7rem + env(safe-area-inset-bottom, 0px))",
        background: busy ? "#E5484D" : "#2DBFA6",
        color: "#0B1220",
      }}
    >
      {busy ? <VolumeX size={26} /> : <Volume2 size={26} />}
      <span>{busy ? t("simple.stop", "Arrêter") : t("simple.listen", "Écouter")}</span>
    </button>
  );
}
