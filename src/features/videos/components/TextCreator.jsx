import { useEffect, useRef } from "react";
import { CANVAS_H, CANVAS_W, TEXT_THEMES } from "../constants.js";
import { withFilter } from "../filters/index.js";
import { makeTextDrawer } from "../utils/videoRenderer.js";

// Onglet « Texte » : message sur fond dégradé converti en vidéo.
export default function TextCreator({ creator, filter }) {
  const {
    textTheme,
    textContent,
    setTextContent,
    setTextTheme,
    handleGenerate,
    generating,
    generateProgress,
    cancelGenerate,
  } = creator;
  const canvasRef = useRef(null);
  const spec = filter?.spec || null;

  // Même dessin que la vidéo finale : l'aperçu est fidèle.
  useEffect(() => {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const draw = makeTextDrawer(textContent.trim() || "Ton texte apparaîtra ici", textTheme);
    (spec ? withFilter(draw, spec) : draw)(ctx, 1000);
  }, [textContent, textTheme, spec]);

  return (
    <div className="space-y-3">
      <canvas
        ref={canvasRef}
        width={CANVAS_W}
        height={CANVAS_H}
        role="img"
        aria-label="Aperçu de la vidéo"
        className="mx-auto block aspect-[9/16] h-[40dvh] max-w-full rounded-3xl object-contain"
      />

      <textarea
        value={textContent}
        onChange={(event) => setTextContent(event.target.value)}
        placeholder="Écris ton message…"
        rows={3}
        maxLength={280}
        disabled={generating}
        className="w-full rounded-2xl bg-white/10 px-4 py-3 outline-none text-sm resize-none"
      />

      <div className="flex items-center gap-3">
        {TEXT_THEMES.map(([c1, c2], index) => (
          <button
            key={index}
            type="button"
            disabled={generating}
            onClick={() => setTextTheme(index)}
            className="h-9 w-9 rounded-full border-2"
            style={{
              background: `linear-gradient(135deg, ${c1}, ${c2})`,
              borderColor: textTheme === index ? "#fff" : "transparent",
            }}
            aria-label={`Couleur ${index + 1}`}
          />
        ))}
      </div>

      <p className="-mt-1 text-right text-[11px] text-white/50">{textContent.length}/280</p>

      <button
        type="button"
        onClick={handleGenerate}
        disabled={generating || !textContent.trim()}
        className="w-full py-3.5 rounded-2xl font-black disabled:opacity-40 !bg-baaro-gold" style={{ color: "#000" }}
      >
        {generating
          ? `Création… ${Math.round(generateProgress * 100)}%`
          : "Créer la vidéo"}
      </button>
      {generating && (
        <button type="button" onClick={cancelGenerate} className="w-full rounded-2xl bg-white/10 py-2.5 text-sm font-bold">
          Annuler
        </button>
      )}
      <p className="text-[11px] text-white/60 text-center">
        Choisis ta musique ci-dessous, puis crée. Reste sur cet écran pendant la
        création.
      </p>
    </div>
  );
}
