import { userError } from "../lib/userError.js";
import { useState } from "react";
import { Languages, Loader2, X } from "lucide-react";
import { COLORS } from "../theme.js";
import { TRANSLATE_LANGS, translateMedia } from "../lib/translateApi.js";
import { useToast } from "./ToastContext.jsx";

export function ImageTranslateControls({ mediaUrl }) {
  const { showToast } = useToast();
  const [language, setLanguage] = useState("fr");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [open, setOpen] = useState(false);

  const run = async () => {
    if (!mediaUrl || loading) return;
    setLoading(true);
    try {
      const data = await translateMedia({
        mediaUrl,
        targetLang: language,
        mode: "subtitles",
      });

      if (data?.mediaType !== "image" || !data.translatedText) {
        throw new Error("La traduction de cette image est indisponible.");
      }

      setResult(data);
    } catch (error) {
      showToast(userError(error, "Traduction de l'image impossible"), "error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="absolute bottom-3 right-3 z-20"
      onClick={(event) => event.stopPropagation()}
    >
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold shadow-lg"
          style={{
            background: "rgba(12, 15, 20, 0.82)",
            color: "#fff",
            border: `1px solid ${COLORS.border}`,
            minHeight: 36,
          }}
          aria-label="Traduire l'image"
        >
          <Languages size={15} className="!text-baaro-teal" />
          Traduire
        </button>
      ) : (
        <div
          className="rounded-xl border p-2.5 space-y-2"
          style={{
            background: "rgba(12, 15, 20, 0.96)",
            borderColor: COLORS.border,
            width: "min(320px, calc(100vw - 2rem))",
          }}
        >
          <div className="flex items-center gap-2">
            <Languages size={17} className="!text-baaro-teal" />
            <span className="text-xs font-semibold text-white">
              Traduire l'image
            </span>
            <div className="flex-1" />
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-white/70 p-1"
              aria-label="Fermer"
            >
              <X size={17} />
            </button>
          </div>

          {!result ? (
            <div className="flex gap-2">
              <select
                value={language}
                onChange={(event) => setLanguage(event.target.value)}
                disabled={loading}
                className="min-w-0 flex-1 rounded-lg bg-white/10 text-white border border-white/20"
                style={{ height: 42, minHeight: 42, padding: "0 10px", fontSize: 13 }}
              >
                {TRANSLATE_LANGS.map((item) => (
                  <option key={item.code} value={item.code} className="text-black">
                    {item.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={run}
                disabled={loading}
                className="!bg-baaro-teal rounded-lg font-bold disabled:opacity-50"
                style={{ color: "#071014", height: 42, minHeight: 42, padding: "0 12px", fontSize: 13 }}
              >
                {loading ? <Loader2 size={16} className="animate-spin" /> : "Traduire"}
              </button>
            </div>
          ) : (
            <div className="max-h-40 overflow-y-auto space-y-2 text-xs">
              {result.extractedText && (
                <div>
                  <p className="text-white/50 mb-1">Texte détecté</p>
                  <p className="text-white/80 whitespace-pre-wrap">
                    {result.extractedText}
                  </p>
                </div>
              )}
              <div>
                <p className="mb-1 !text-baaro-teal">Traduction</p>
                <p className="text-white whitespace-pre-wrap">
                  {result.translatedText}
                </p>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
