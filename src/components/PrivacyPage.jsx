import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Volume2, VolumeX } from "lucide-react";
import { BackBar } from "./BackBar.jsx";
import { LanguagePicker } from "./SimpleModeKit.jsx";
import { canSpeak, speak, stopSpeaking, onSpeakingChange } from "../lib/simpleMode.js";
import { PRIVACY, PRIVACY_AUDIO, PRIVACY_DATE } from "../content/privacyContent.js";
import { COLORS } from "../theme.js";

const SUPPORT_EMAIL = import.meta.env.VITE_SUPPORT_EMAIL;

/**
 * Politique de confidentialité — /privacy et Réglages.
 * Images, phrases courtes, lecture à voix haute, détails complets repliés.
 */
export function PrivacyPage({ onBack }) {
  const { i18n } = useTranslation();
  const lang = String(i18n.language || "fr").split("-")[0];
  const textLang = PRIVACY[lang] ? lang : "fr";
  const c = PRIVACY[textLang];
  const dir = textLang === "ar" ? "rtl" : "ltr";

  const [playing, setPlaying] = useState(null);
  const audioRef = useRef(null);

  const stop = () => {
    audioRef.current?.pause();
    audioRef.current = null;
    stopSpeaking();
    setPlaying(null);
  };

  useEffect(() => onSpeakingChange((on) => !on && !audioRef.current && setPlaying(null)), []);
  useEffect(() => stop, [lang]);

  const read = async (id, text) => {
    if (playing === id) return stop();
    stop();
    const reading = speak(text, textLang);
    setPlaying(id);
    await reading;
  };

  const playRecording = () => {
    if (playing === "audio") return stop();
    stop();
    const audio = new Audio(PRIVACY_AUDIO[lang]);
    audio.onended = stop;
    audioRef.current = audio;
    setPlaying("audio");
    audio.play().catch(stop);
  };

  const card = { background: COLORS.surface, borderColor: COLORS.border };

  return (
    <div className="max-w-2xl mx-auto w-full pb-28 px-3" style={{ color: COLORS.ivory }}>
      {onBack ? (
        <BackBar title={`🔒 ${c.title}`} onBack={onBack} />
      ) : (
        <h1 className="text-2xl font-bold py-4" style={{ color: COLORS.gold }}>🔒 {c.title}</h1>
      )}

      <div className="overflow-x-auto py-3">
        <LanguagePicker row />
      </div>

      {PRIVACY_AUDIO[lang] && (
        <button
          type="button"
          onClick={playRecording}
          className="w-full min-h-14 mb-3 rounded-2xl font-extrabold text-lg"
          style={{ background: COLORS.teal, color: COLORS.bg }}
        >
          {playing === "audio" ? "⏹️" : "▶️ 🔊"}
        </button>
      )}

      {lang !== textLang && (
        <p className="text-base mb-3" style={{ color: COLORS.goldLight }}>⚠️ {c.other}</p>
      )}

      <div dir={dir} className="space-y-3">
        <p className="text-base">{c.intro}</p>

        {c.cards.map(([icon, title, text], i) => (
          <section key={icon} className="rounded-2xl border p-4" style={card}>
            <div className="flex items-center gap-3 mb-2">
              <span className="text-4xl" aria-hidden="true">{icon}</span>
              <h2 className="flex-1 font-bold text-lg">{title}</h2>
              {canSpeak(textLang) && (
                <button
                  type="button"
                  onClick={() => read(i, `${title}. ${text}`)}
                  aria-label={`${playing === i ? c.stop : c.listen} : ${title}`}
                  className="shrink-0 w-12 h-12 flex items-center justify-center rounded-full border"
                  style={{ color: COLORS.teal, borderColor: COLORS.borderTeal }}
                >
                  {playing === i ? <VolumeX size={24} /> : <Volume2 size={24} />}
                </button>
              )}
            </div>
            <p className="text-base leading-relaxed">{text}</p>
          </section>
        ))}

        <section className="rounded-2xl border p-4" style={card}>
          <h2 className="font-bold text-lg mb-2">✉️ {c.contact}</h2>
          {SUPPORT_EMAIL ? (
            <a
              href={`mailto:${SUPPORT_EMAIL}?subject=BAARO%20-%20Confidentialite`}
              className="inline-block min-h-12 py-3 text-base underline break-all"
              style={{ color: COLORS.teal }}
            >
              {SUPPORT_EMAIL}
            </a>
          ) : (
            <p className="text-base">{c.noContact}</p>
          )}
        </section>

        <details className="rounded-2xl border p-4" style={card}>
          <summary className="font-bold text-base cursor-pointer min-h-8">📄 {c.details}</summary>
          <div className="space-y-4 mt-4 text-sm leading-relaxed" style={{ color: COLORS.mutedLight }}>
            {c.full.map(([h, p]) => (
              <section key={h}>
                <h3 className="font-bold mb-1" style={{ color: COLORS.ivory }}>{h}</h3>
                <p>{p}</p>
              </section>
            ))}
          </div>
        </details>

        <p className="text-sm">
          <a href="/terms" style={{ color: COLORS.gold }}>Conditions</a> ·{" "}
          <a href="/community-guidelines" style={{ color: COLORS.gold }}>Règles</a> ·{" "}
          <a href="/cookies" style={{ color: COLORS.gold }}>Cookies</a> ·{" "}
          <a href="/creator-terms" style={{ color: COLORS.gold }}>Créateurs</a> ·{" "}
          <a href="/merchant-terms" style={{ color: COLORS.gold }}>Commerçants</a> ·{" "}
          <a href="/refund-policy" style={{ color: COLORS.gold }}>Remboursements</a>
        </p>

        <p className="text-xs" style={{ color: COLORS.muted }}>
          {c.updated} : {PRIVACY_DATE}
        </p>
      </div>
    </div>
  );
}
