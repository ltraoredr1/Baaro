import { useEffect, useMemo, useRef, useState } from "react";
import { ImagePlus, X } from "lucide-react";
import {
  SCROLL_SPEEDS,
  SCROLL_TEXT_MAX,
  TEXT_ANIMATIONS,
  TEXT_DURATIONS,
  TEXT_FONTS,
  TEXT_MAX,
  TEXT_THEMES,
} from "../constants.js";
import { withFilter } from "../filters/index.js";
import {
  makeScrollDrawer,
  makeTextDrawer,
  preparePhoto,
  scrollDuration,
  textDurationMs,
} from "../utils/videoRenderer.js";
import CanvasPreview from "./CanvasPreview.jsx";
import ChipRow from "./ChipRow.jsx";

// Onglet « Texte » : message sur fond dégradé converti en vidéo.
export default function TextCreator({ creator, filter, soundUrl = null, onPreview }) {
  const {
    textTheme,
    textContent,
    setTextContent,
    setTextTheme,
    handleGenerate,
    generating,
    generateProgress,
    cancelGenerate,
    textScroll,
    setTextScroll,
    textSpeed,
    setTextSpeed,
    textFont,
    setTextFont,
    textAnimation,
    setTextAnimation,
    textSeconds,
    setTextSeconds,
    textPhoto,
    chooseTextPhoto,
  } = creator;
  const spec = filter?.spec || null;
  const photoInput = useRef(null);
  const [image, setImage] = useState(null);

  useEffect(() => {
    if (!textPhoto) {
      setImage(null);
      return undefined;
    }
    let alive = true;
    preparePhoto(textPhoto.url, 1280)
      .then((loaded) => { if (alive) setImage(loaded); })
      .catch(() => { if (alive) chooseTextPhoto(null); });
    return () => { alive = false; };
  }, [textPhoto]); // eslint-disable-line react-hooks/exhaustive-deps

  const rolling = textScroll || textContent.length > TEXT_MAX;
  const text = textContent.trim() || "Ton texte apparaîtra ici";
  const totalMs = rolling ? scrollDuration(text, textSpeed) : textDurationMs(text, textSeconds);

  // Même dessin que la vidéo finale : l'aperçu est fidèle.
  const draw = useMemo(() => {
    const base = rolling
      ? makeScrollDrawer(text, textTheme, totalMs, { font: textFont, image })
      : makeTextDrawer(text, textTheme, { font: textFont, image, animation: textAnimation, totalMs });
    return spec ? withFilter(base, spec) : base;
  }, [rolling, text, textTheme, totalMs, spec, textFont, textAnimation, image]);

  return (
    <div className="space-y-3">
      <CanvasPreview
        draw={draw}
        totalMs={totalMs}
        stillMs={rolling ? 0 : totalMs - 1}
        resetKey={`${text}|${totalMs}|${textAnimation}`}
        soundUrl={soundUrl}
        onPreview={onPreview}
        disabled={generating}
      />

      <ChipRow label="Écriture" options={TEXT_FONTS} value={textFont} onChange={setTextFont} disabled={generating} />
      {!rolling && (
        <>
          <ChipRow label="Animation" options={TEXT_ANIMATIONS} value={textAnimation} onChange={setTextAnimation} disabled={generating} />
          <ChipRow
            label="Durée"
            options={TEXT_DURATIONS.map((n) => [n, n ? (n >= 60 ? `${n / 60} min` : `${n} s`) : "Auto"])}
            value={textSeconds}
            onChange={setTextSeconds}
            disabled={generating}
          />
        </>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={generating || textContent.length > TEXT_MAX}
          onClick={() => setTextScroll(!rolling)}
          aria-pressed={rolling}
          className={`rounded-full border px-3 py-2 text-xs font-bold ${
            rolling ? "border-white bg-white text-black" : "border-white/20 text-white/80"
          }`}
        >
          Texte défilant
        </button>
        {rolling &&
          SCROLL_SPEEDS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              disabled={generating}
              onClick={() => setTextSpeed(value)}
              aria-pressed={textSpeed === value}
              className={`rounded-full border px-3 py-2 text-xs font-bold ${
                textSpeed === value ? "border-yellow-400 text-yellow-300" : "border-white/15 text-white/70"
              }`}
            >
              {label}
            </button>
          ))}
      </div>

      <textarea
        value={textContent}
        onChange={(event) => setTextContent(event.target.value)}
        placeholder="Écris ton message…"
        rows={rolling ? 8 : 3}
        maxLength={SCROLL_TEXT_MAX}
        disabled={generating}
        className="w-full rounded-2xl bg-white/10 px-4 py-3 outline-none text-sm resize-none"
      />

      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={photoInput}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) chooseTextPhoto(file);
            event.target.value = "";
          }}
        />
        <button
          type="button"
          disabled={generating}
          onClick={() => (textPhoto ? chooseTextPhoto(null) : photoInput.current?.click())}
          className="flex h-9 items-center gap-1.5 rounded-full border border-white/20 px-3 text-xs font-bold"
        >
          {textPhoto ? <X size={14} /> : <ImagePlus size={14} />}
          {textPhoto ? "Retirer la photo" : "Photo de fond"}
        </button>
        {!textPhoto && TEXT_THEMES.map(([c1, c2], index) => (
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

      <p className="-mt-1 text-right text-[11px] text-white/50">{textContent.length}/{SCROLL_TEXT_MAX}
        {!rolling && textContent.length > TEXT_MAX - 60 && ` · au-delà de ${TEXT_MAX}, le texte défile`}
      </p>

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
