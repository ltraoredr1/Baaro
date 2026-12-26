import { useEffect, useRef, useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import { CANVAS_H, CANVAS_W } from "../constants.js";
import { formatTime } from "../utils/format.js";
import { MUSIC_UNDER_VOICE } from "../utils/videoRenderer.js";

// Aperçu animé avec le son, dessiné comme la vidéo finale.
// stillMs : image montrée tant qu'on n'a pas lancé la lecture.
export default function CanvasPreview({ draw, totalMs, stillMs = 0, resetKey, soundUrl = null, soundStart = 0, volume = 1, voice = null, onPreview, disabled = false }) {
  const canvasRef = useRef(null);
  const audioRef = useRef(null);
  const voiceRef = useRef(null);
  const positionRef = useRef(null); // null = pas encore lancé
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);

  const paint = (ms) => {
    const ctx = canvasRef.current?.getContext("2d");
    if (ctx) draw(ctx, ms);
  };

  // Changement de contenu ou de son : retour au début.
  useEffect(() => {
    setPlaying(false);
    positionRef.current = null;
    setPosition(0);
  }, [resetKey, soundUrl, soundStart, voice]);

  // Le volume change sans couper la lecture.
  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume * (voice ? MUSIC_UNDER_VOICE : 1);
  }, [volume, voice]);

  useEffect(() => {
    if (!playing) paint(positionRef.current ?? stillMs);
  }, [draw, playing, stillMs, resetKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (disabled) setPlaying(false);
  }, [disabled]);

  useEffect(() => {
    if (!playing) return undefined;
    let raf = 0;
    const startedAt = performance.now() - (positionRef.current || 0);
    const audio = soundUrl ? new Audio(soundUrl) : null;
    audioRef.current = audio;
    if (audio) {
      audio.loop = true;
      audio.volume = volume * (voice ? MUSIC_UNDER_VOICE : 1);
      audio.addEventListener("loadedmetadata", () => {
        if (audio.duration > 0) audio.currentTime = (soundStart + (positionRef.current || 0) / 1000) % audio.duration;
      }, { once: true });
      audio.play().catch(() => {});
    }
    // La voix ne boucle pas : passé sa fin, on ne la relance pas.
    const from = (positionRef.current || 0) / 1000;
    const speech = voice && from < voice.seconds ? new Audio(voice.url) : null;
    voiceRef.current = speech;
    if (speech) {
      speech.currentTime = from;
      speech.play().catch(() => {});
    }
    const tick = () => {
      const ms = Math.min(totalMs, performance.now() - startedAt);
      positionRef.current = ms;
      paint(ms);
      setPosition(Math.floor(ms / 250) * 250);
      if (ms >= totalMs) {
        positionRef.current = null;
        setPosition(0);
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
      speech?.pause();
      voiceRef.current = null;
      audioRef.current = null;
    };
  }, [playing, draw, soundUrl, soundStart, voice, totalMs]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = () => {
    if (!playing) onPreview?.(); // coupe l'écoute du sélecteur de son
    setPlaying((value) => !value);
  };

  const seek = (ms) => {
    positionRef.current = ms;
    setPosition(ms);
    paint(ms);
    const audio = audioRef.current;
    if (audio?.duration > 0) audio.currentTime = (soundStart + ms / 1000) % audio.duration;
    // En lecture : on repart de la nouvelle position.
    if (playing) {
      setPlaying(false);
      requestAnimationFrame(() => setPlaying(true));
    }
  };

  return (
    <div className="space-y-2">
      <canvas
        ref={canvasRef}
        width={CANVAS_W}
        height={CANVAS_H}
        role="img"
        aria-label="Aperçu de la vidéo"
        className="mx-auto block aspect-[9/16] h-[40dvh] max-w-full rounded-3xl object-contain"
      />
      <div className="flex items-center gap-2 rounded-2xl bg-white/5 px-3 py-2">
        <button
          type="button"
          onClick={toggle}
          disabled={disabled}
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
          disabled={disabled}
          onChange={(event) => seek(Number(event.target.value))}
          className="min-w-0 flex-1 accent-yellow-400"
          aria-label="Position dans l’aperçu"
        />
        <span className="text-[11px] tabular-nums text-white/70">
          {formatTime(position / 1000)} / {formatTime(totalMs / 1000)}
        </span>
        <button type="button" onClick={() => seek(0)} disabled={disabled} aria-label="Revenir au début">
          <RotateCcw size={16} />
        </button>
      </div>
    </div>
  );
}
