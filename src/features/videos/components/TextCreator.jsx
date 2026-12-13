import { useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import {
  CANVAS_H,
  CANVAS_W,
  SCROLL_SPEEDS,
  SCROLL_TEXT_MAX,
  TEXT_MAX,
  TEXT_THEMES,
} from "../constants.js";
import { withFilter } from "../filters/index.js";
import { formatTime } from "../utils/format.js";
import {
  makeScrollDrawer,
  makeTextDrawer,
  scrollDuration,
} from "../utils/videoRenderer.js";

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
  } = creator;
  const canvasRef = useRef(null);
  const spec = filter?.spec || null;

  const rolling = textScroll || textContent.length > TEXT_MAX;
  const text = textContent.trim() || "Ton texte apparaîtra ici";
  const totalMs = rolling ? scrollDuration(text, textSpeed) : 0;

  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0); // ms
  const positionRef = useRef(0);
  const audioRef = useRef(null);

  // Même dessin que la vidéo finale : l'aperçu est fidèle.
  const draw = useMemo(() => {
    const base = rolling
      ? makeScrollDrawer(text, textTheme, totalMs)
      : makeTextDrawer(text, textTheme);
    return spec ? withFilter(base, spec) : base;
  }, [rolling, text, textTheme, totalMs, spec]);

  const paint = (ms) => {
    const ctx = canvasRef.current?.getContext("2d");
    if (ctx) draw(ctx, ms);
  };

  useEffect(() => {
    if (!playing) paint(rolling ? positionRef.current : 1000);
  }, [draw, playing]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tout changement de texte, de vitesse ou de son revient au début.
  useEffect(() => {
    setPlaying(false);
    positionRef.current = 0;
    setPosition(0);
  }, [text, textSpeed, rolling, soundUrl]);

  useEffect(() => {
    if (generating) setPlaying(false);
  }, [generating]);

  useEffect(() => {
    if (!playing || !rolling) return undefined;
    let raf = 0;
    const startedAt = performance.now() - positionRef.current;
    const audio = soundUrl ? new Audio(soundUrl) : null;
    audioRef.current = audio;
    if (audio) {
      audio.loop = true;
      const sync = () => {
        if (audio.duration > 0) audio.currentTime = (positionRef.current / 1000) % audio.duration;
      };
      audio.addEventListener("loadedmetadata", sync, { once: true });
      audio.play().catch(() => {});
    }
    const tick = () => {
      const ms = Math.min(totalMs, performance.now() - startedAt);
      positionRef.current = ms;
      paint(ms);
      setPosition(Math.floor(ms / 250) * 250);
      if (ms >= totalMs) {
        positionRef.current = 0;
        setPlaying(false);
      } else raf = requestAnimationFrame(tick);
    };
    const onHidden = () => document.hidden && setPlaying(false);
    document.addEventListener("visibilitychange", onHidden);
    tick();
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onHidden);
      audio?.pause();
      audioRef.current = null;
    };
  }, [playing, rolling, draw, soundUrl, totalMs]); // eslint-disable-line react-hooks/exhaustive-deps

  const togglePreview = () => {
    if (!playing) onPreview?.(); // coupe l'écoute du sélecteur de son
    setPlaying((value) => !value);
  };

  const seek = (ms) => {
    positionRef.current = ms;
    setPosition(ms);
    paint(ms);
    const audio = audioRef.current;
    if (audio?.duration > 0) audio.currentTime = (ms / 1000) % audio.duration;
    // En lecture : on repart de la nouvelle position.
    if (playing) {
      setPlaying(false);
      requestAnimationFrame(() => setPlaying(true));
    }
  };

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

      {rolling && (
        <div className="flex items-center gap-2 rounded-2xl bg-white/5 px-3 py-2">
          <button
            type="button"
            onClick={togglePreview}
            disabled={generating || !textContent.trim()}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-black disabled:opacity-40"
            aria-label={playing ? "Mettre l’aperçu en pause" : "Visionner"}
          >
            {playing ? <Pause size={18} /> : <Play size={18} />}
          </button>
          <input
            type="range"
            min="0"
            max={totalMs}
            step="250"
            value={position}
            disabled={generating}
            onChange={(event) => seek(Number(event.target.value))}
            className="min-w-0 flex-1 accent-yellow-400"
            aria-label="Position dans l’aperçu"
          />
          <span className="text-[11px] tabular-nums text-white/70">
            {formatTime(position / 1000)} / {formatTime(totalMs / 1000)}
          </span>
          <button
            type="button"
            onClick={() => seek(0)}
            disabled={generating}
            aria-label="Revenir au début"
          >
            <RotateCcw size={16} />
          </button>
        </div>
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
