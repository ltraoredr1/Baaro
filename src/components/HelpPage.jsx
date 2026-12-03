import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Volume2, VolumeX } from "lucide-react";
import { BackBar } from "./BackBar.jsx";
import { LanguagePicker } from "./SimpleModeKit.jsx";
import { canSpeak, speak, stopSpeaking, onSpeakingChange } from "../lib/simpleMode.js";
import { HELP } from "../content/helpContent.js";
import { COLORS } from "../theme.js";

const SUPPORT_EMAIL = import.meta.env.VITE_SUPPORT_EMAIL;

/** Aide & support — /help et Réglages. */
export function HelpPage({ onBack }) {
  const { i18n } = useTranslation();
  const lang = String(i18n.language || "fr").split("-")[0];
  const textLang = HELP[lang] ? lang : "fr";
  const c = HELP[textLang];
  const [playing, setPlaying] = useState(null);

  useEffect(() => onSpeakingChange((on) => !on && setPlaying(null)), []);
  useEffect(() => () => stopSpeaking(), [lang]);

  const read = async (id, text) => {
    if (playing === id) {
      stopSpeaking();
      return;
    }
    const reading = speak(text, textLang);
    setPlaying(id);
    await reading;
  };

  const card = { background: COLORS.surface, borderColor: COLORS.border };

  return (
    <div className="max-w-2xl mx-auto w-full pb-28 px-3" style={{ color: COLORS.ivory }}>
      {onBack ? (
        <BackBar title={`🛟 ${c.title}`} onBack={onBack} />
      ) : (
        <h1 className="text-2xl font-bold py-4" style={{ color: COLORS.gold }}>🛟 {c.title}</h1>
      )}

      <div className="overflow-x-auto py-3">
        <LanguagePicker row />
      </div>

      {lang !== textLang && (
        <p className="text-base mb-3" style={{ color: COLORS.goldLight }}>⚠️ {c.other}</p>
      )}

      <div dir={textLang === "ar" ? "rtl" : "ltr"} className="space-y-3">
        <p className="text-base">{c.intro}</p>

        {c.cards.map(([icon, title, text], i) => (
          <details key={icon} className="rounded-2xl border p-4" style={card}>
            <summary className="flex items-center gap-3 min-h-12 cursor-pointer">
              <span className="text-4xl" aria-hidden="true">{icon}</span>
              <span className="flex-1 font-bold text-lg">{title}</span>
            </summary>
            <p className="text-base leading-relaxed mt-3">{text}</p>
            {canSpeak(textLang) && (
              <button
                type="button"
                onClick={() => read(i, `${title}. ${text}`)}
                className="mt-3 min-h-12 px-4 inline-flex items-center gap-2 rounded-full border font-bold"
                style={{ color: COLORS.teal, borderColor: COLORS.borderTeal }}
              >
                {playing === i ? <VolumeX size={22} /> : <Volume2 size={22} />}
                {playing === i ? c.stop : c.listen}
              </button>
            )}
          </details>
        ))}

        {SUPPORT_EMAIL && (
          <section className="rounded-2xl border p-4 text-center" style={card}>
            <p className="text-base mb-3">{c.hint}</p>
            <a
              href={`mailto:${SUPPORT_EMAIL}?subject=BAARO%20-%20Aide`}
              className="flex items-center justify-center min-h-14 rounded-2xl font-extrabold text-lg"
              style={{ background: COLORS.teal, color: COLORS.bg }}
            >
              ✉️ {c.write}
            </a>
            <p className="text-sm mt-2 break-all select-all">{SUPPORT_EMAIL}</p>
          </section>
        )}
      </div>
    </div>
  );
}
