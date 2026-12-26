import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, FlipHorizontal, Mic, Plus, RotateCw, Shuffle, Square, Trash2, X } from "lucide-react";
import {
  CAPTION_MAX,
  CAPTION_POSITIONS,
  MAX_PHOTOS,
  PHOTO_FITS,
  PHOTO_FOCUS,
  PHOTO_MOTIONS,
  PHOTO_PRESETS,
  PHOTO_SECONDS,
  PHOTO_TRANSITIONS,
  SOUND_STARTS,
  TEXT_COLORS,
  TEXT_SIZES,
} from "../constants.js";
import { withFilter } from "../filters/index.js";
import { makePhotoDrawer, photoSecondsFor, photoTotalSeconds, preparePhoto } from "../utils/videoRenderer.js";
import { MAX_VOICE_SECONDS } from "../hooks/useVoiceRecorder.js";
import { formatTime } from "../utils/format.js";
import CanvasPreview from "./CanvasPreview.jsx";
import ChipRow from "./ChipRow.jsx";

// Onglet « Photos » : diaporama converti en vidéo.
export default function PhotoCreator({ creator, filter, soundUrl = null, onPreview }) {
  const {
    photoInputRef,
    handlePhotosSelected,
    photoFiles,
    removePhoto,
    movePhoto,
    cancelGenerate,
    photoSeconds,
    setPhotoSeconds,
    handleGenerate,
    generating,
    generateProgress,
    setPhotoCaption,
    setPhotoItemSeconds,
    applyPhotoPreset,
    photoCaptionPos,
    setPhotoCaptionPos,
    photoTransition,
    setPhotoTransition,
    photoFit,
    setPhotoFit,
    photoMotion,
    setPhotoMotion,
    rotatePhoto,
    flipPhoto,
    shufflePhotos,
    soundStart,
    setSoundStart,
    soundVolume,
    setSoundVolume,
    soundDuration,
    photoTitle,
    setPhotoTitle,
    fitPhotosTo,
    endText,
    setEndText,
    textColor,
    setTextColor,
    textSize,
    setTextSize,
    coverId,
    setCoverId,
    setPhotoFocus,
    voice,
  } = creator;
  const [selectedId, setSelectedId] = useState(null);
  const selectedIndex = Math.max(0, photoFiles.findIndex((item) => item.id === selectedId));
  const selected = photoFiles[selectedIndex] || null;

  // Images réduites pour l'aperçu, chargées une seule fois chacune.
  const cacheRef = useRef(new Map());
  const [images, setImages] = useState([]);
  const keyOf = (item) => `${item.id}:${item.rotation || 0}:${item.flip ? 1 : 0}`;
  const ids = photoFiles.map(keyOf).join("|");

  useEffect(() => {
    let alive = true;
    (async () => {
      const cache = cacheRef.current;
      const next = [];
      for (const item of photoFiles) {
        const key = keyOf(item);
        if (!cache.has(key)) {
          try {
            cache.set(key, await preparePhoto(item.url, 1280, item.rotation, !!item.flip));
          } catch {
            continue; // photo illisible : signalée à la création
          }
        }
        if (!alive) return;
        next.push({ id: key, image: cache.get(key) });
      }
      const kept = new Set(photoFiles.map(keyOf));
      cache.forEach((_, id) => { if (!kept.has(id)) cache.delete(id); });
      setImages(next);
    })();
    return () => { alive = false; };
  }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps

  const spec = filter?.spec || null;
  const durations = photoSecondsFor(
    photoFiles.length,
    photoSeconds,
    voice.clip?.seconds,
    photoFiles.map((item) => item.seconds ?? photoSeconds),
  );
  const each = durations[0] || photoSeconds;
  const totalSec = photoTotalSeconds(durations);
  const captionKey = photoFiles.map((item) => `${item.caption || ""}:${item.seconds ?? ""}`).join("\u0001");
  const focusKey = photoFiles.map((item) => item.focus).join(",");
  const coverPhotoId = photoFiles.some((item) => item.id === coverId) ? coverId : photoFiles[0]?.id;
  const ready = images.length > 0 && images.map((entry) => entry.id).join("|") === ids;

  const draw = useMemo(() => {
    if (!ready) return null;
    const base = makePhotoDrawer(images.map((entry) => entry.image), each, {
      transition: photoTransition,
      fit: photoFit,
      motion: photoMotion,
      captions: photoFiles.map((item) => item.caption),
      durations,
      captionPos: photoCaptionPos,
      title: photoTitle,
      endText,
      focuses: photoFiles.map((item) => item.focus),
      textStyle: { color: textColor, size: textSize },
    });
    return spec ? withFilter(base, spec) : base;
  }, [ready, images, each, photoTransition, photoFit, photoMotion, photoCaptionPos, photoTitle, endText, textColor, textSize, focusKey, captionKey, spec, durations.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps

  const fitToMusic = () => {
    const apply = (duration) => fitPhotosTo(duration - soundStart);
    if (soundDuration > 0) return apply(soundDuration);
    // Durée absente de la fiche du son : on la lit dans le fichier.
    const probe = new Audio();
    probe.preload = "metadata";
    probe.onloadedmetadata = () => Number.isFinite(probe.duration) && apply(probe.duration);
    probe.src = soundUrl;
  };

  // Une durée calculée sur la musique ne figure pas dans la liste : on l'ajoute.
  const secondsChoices = (value) =>
    PHOTO_SECONDS.includes(value) ? PHOTO_SECONDS : [...PHOTO_SECONDS, value].sort((a, b) => a - b);

  return (
    <div className="space-y-3">
      {draw && (
        <CanvasPreview
          draw={draw}
          totalMs={Math.round(totalSec * 1000)}
          // Arrêté : on montre la photo en cours de réglage.
          stillMs={(() => {
            const before = durations.slice(0, selectedIndex).reduce((a, b) => a + b, 0);
            const cur = durations[selectedIndex] || each;
            return (before + Math.min(1, cur / 2)) * 1000;
          })()}
          resetKey={`${ids}|${durations.join("-")}|${selected?.id}`}
          soundUrl={soundUrl}
          soundStart={soundStart}
          volume={soundVolume / 100}
          voice={voice.clip}
          onPreview={onPreview}
          disabled={generating || voice.recording}
        />
      )}
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(event) => {
          handlePhotosSelected(event.target.files);
          event.target.value = "";
        }}
      />
      <button
        type="button"
        onClick={() => photoInputRef.current?.click()}
        disabled={generating || photoFiles.length >= MAX_PHOTOS}
        className="disabled:opacity-40 w-full rounded-2xl border border-dashed border-white/20 bg-white/[0.04] py-8 flex flex-col items-center gap-2"
      >
        <Plus size={22} />
        <span className="text-sm font-bold">
          Ajouter des photos ({photoFiles.length}/{MAX_PHOTOS})
        </span>
      </button>

      {photoFiles.length > 0 && (
        <div className="grid grid-cols-4 gap-2">
          {photoFiles.map((item, index) => (
            <div
              key={item.id}
              className="relative aspect-square rounded-xl overflow-hidden bg-zinc-800"
            >
              <button
                type="button"
                onClick={() => setSelectedId(item.id)}
                aria-label={`Choisir la photo ${index + 1}`}
                aria-pressed={selected?.id === item.id}
                className={`block h-full w-full border-2 rounded-xl overflow-hidden ${
                  selected?.id === item.id ? "border-yellow-400" : "border-transparent"
                }`}
              >
                <img
                  src={item.url}
                  alt=""
                  className="h-full w-full object-cover"
                  style={{ transform: `rotate(${item.rotation || 0}deg)` }}
                />
              </button>
              <span className="absolute left-1 top-1 rounded-full bg-black/70 px-1.5 text-[11px] font-bold">
                {index + 1}{item.id === coverPhotoId ? " ★" : ""}
              </span>
              <div className="absolute inset-x-0 bottom-0 flex justify-between bg-black/60">
                <button
                  type="button"
                  onClick={() => movePhoto(item.id, -1)}
                  disabled={generating || index === 0}
                  className="flex h-7 w-1/2 items-center justify-center disabled:opacity-25"
                  aria-label="Avancer la photo"
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => movePhoto(item.id, 1)}
                  disabled={generating || index === photoFiles.length - 1}
                  className="flex h-7 w-1/2 items-center justify-center disabled:opacity-25"
                  aria-label="Reculer la photo"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
              <button
                type="button"
                disabled={generating}
                onClick={() => removePhoto(item.id)}
                className="absolute top-1 right-1 h-6 w-6 rounded-full bg-black/70 flex items-center justify-center"
                aria-label="Retirer la photo"
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

            {photoFiles.length > 1 && (
        <button
          type="button"
          onClick={shufflePhotos}
          disabled={generating}
          className="w-full flex items-center justify-center gap-2 rounded-2xl bg-white/10 py-2.5 text-sm font-bold disabled:opacity-40"
        >
          <Shuffle size={16} />
          Mélanger les photos
        </button>
      )}

{selected && (
        <div className="space-y-2">
        <div className="flex gap-2">
          <input
            value={selected.caption || ""}
            onChange={(event) => setPhotoCaption(selected.id, event.target.value)}
            maxLength={CAPTION_MAX}
            disabled={generating}
            placeholder={`Texte sur la photo ${selectedIndex + 1} (facultatif)`}
            className="min-w-0 flex-1 rounded-2xl bg-white/10 px-4 py-3 text-sm outline-none"
          />
          <button
            type="button"
            onClick={() => rotatePhoto(selected.id)}
            disabled={generating}
            className="flex w-12 shrink-0 items-center justify-center rounded-2xl bg-white/10 disabled:opacity-40"
            aria-label={`Pivoter la photo ${selectedIndex + 1}`}
          >
            <RotateCw size={18} />
          </button>
          <button
            type="button"
            onClick={() => flipPhoto(selected.id)}
            disabled={generating}
            className={`flex w-12 shrink-0 items-center justify-center rounded-2xl disabled:opacity-40 ${
              selected.flip ? "bg-yellow-400 text-black" : "bg-white/10"
            }`}
            aria-label={`Miroir photo ${selectedIndex + 1}`}
            aria-pressed={!!selected.flip}
          >
            <FlipHorizontal size={18} />
          </button>
        </div>
        <ChipRow
          label="Recadrer"
          options={PHOTO_FOCUS}
          value={selected.focus ?? null}
          onChange={(focus) => setPhotoFocus(selected.id, focus)}
          disabled={generating}
        />
        <button
          type="button"
          onClick={() => setCoverId(selected.id)}
          disabled={generating || selected.id === coverPhotoId}
          className="w-full rounded-2xl bg-white/10 py-2.5 text-sm font-bold disabled:opacity-60"
        >
          {selected.id === coverPhotoId ? "★ Couverture de la vidéo" : "Utiliser comme couverture"}
        </button>
        <div className="flex items-center justify-between rounded-2xl bg-white/10 px-4 py-3 text-sm">
          <span>Durée photo {selectedIndex + 1}</span>
          <select
            value={selected.seconds ?? photoSeconds}
            disabled={generating}
            onChange={(event) => setPhotoItemSeconds(selected.id, Number(event.target.value))}
            className="bg-transparent outline-none font-bold"
          >
            {secondsChoices(selected.seconds ?? photoSeconds).map((n) => (
              <option key={n} value={n} className="text-black">
                {n} s
              </option>
            ))}
          </select>
        </div>
        </div>
      )}

      <input
        value={photoTitle}
        onChange={(event) => setPhotoTitle(event.target.value)}
        maxLength={CAPTION_MAX}
        disabled={generating}
        placeholder="Titre d’ouverture (facultatif)"
        className="w-full rounded-2xl bg-white/10 px-4 py-3 text-sm outline-none"
      />
      <input
        value={endText}
        onChange={(event) => setEndText(event.target.value)}
        maxLength={CAPTION_MAX}
        disabled={generating}
        placeholder="Message de fin (facultatif)"
        className="w-full rounded-2xl bg-white/10 px-4 py-3 text-sm outline-none"
      />
      <ChipRow label="Couleur du texte" options={TEXT_COLORS} value={textColor} onChange={setTextColor} disabled={generating} />
      <ChipRow label="Taille du texte" options={TEXT_SIZES} value={textSize} onChange={setTextSize} disabled={generating} />

      <div className="space-y-2">
        <p className="text-xs font-bold text-white/50 px-1">Style rapide</p>
        <div className="flex flex-wrap gap-2">
          {PHOTO_PRESETS.map((preset) => {
            const active =
              photoTransition === preset.transition &&
              photoMotion === preset.motion &&
              photoFit === preset.fit &&
              photoSeconds === preset.seconds;
            return (
              <button
                key={preset.key}
                type="button"
                disabled={generating}
                onClick={() => applyPhotoPreset(preset)}
                className={`rounded-xl px-3 py-2 text-xs font-bold transition disabled:opacity-40 ${
                  active ? "bg-yellow-400 text-black" : "bg-white/10 text-white/80"
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>
      <ChipRow label="Transition" options={PHOTO_TRANSITIONS} value={photoTransition} onChange={setPhotoTransition} disabled={generating} />
      <ChipRow label="Mouvement" options={PHOTO_MOTIONS} value={photoMotion} onChange={setPhotoMotion} disabled={generating} />
      <ChipRow label="Cadrage" options={PHOTO_FITS} value={photoFit} onChange={setPhotoFit} disabled={generating} />
      <ChipRow label="Légende" options={CAPTION_POSITIONS} value={photoCaptionPos} onChange={setPhotoCaptionPos} disabled={generating} />

      <div className="flex gap-2">
        <button
          type="button"
          disabled={generating}
          onClick={() => {
            if (voice.recording) return voice.stop();
            onPreview?.();
            voice.start();
          }}
          className={`flex flex-1 items-center justify-center gap-2 rounded-2xl py-3 text-sm font-bold disabled:opacity-40 ${
            voice.recording ? "bg-red-500 text-white" : "bg-white/10"
          }`}
        >
          {voice.recording ? <Square size={16} /> : <Mic size={16} />}
          {voice.recording
            ? `Terminer (${formatTime(voice.seconds)} / ${formatTime(MAX_VOICE_SECONDS)})`
            : voice.clip
              ? `Refaire ma voix (${formatTime(voice.clip.seconds)})`
              : "Raconter avec ma voix"}
        </button>
        {voice.clip && !voice.recording && (
          <button type="button" onClick={voice.discard} disabled={generating} aria-label="Supprimer ma voix"
            className="flex w-12 shrink-0 items-center justify-center rounded-2xl bg-white/10 disabled:opacity-40">
            <Trash2 size={18} />
          </button>
        )}
      </div>

      {soundUrl && (
        <ChipRow label="Musique à partir de" options={SOUND_STARTS} value={soundStart} onChange={setSoundStart} disabled={generating} />
      )}

      {soundUrl && (
        <>
          <label className="flex items-center gap-3 rounded-2xl bg-white/10 px-4 py-3 text-sm">
            <span className="shrink-0">Volume musique</span>
            <input
              type="range"
              min="5"
              max="100"
              step="1"
              value={soundVolume}
              disabled={generating}
              onChange={(event) => setSoundVolume(Number(event.target.value))}
              className="min-w-0 flex-1 accent-yellow-400"
            />
            <span className="tabular-nums text-white/70">{soundVolume}%</span>
          </label>
          {photoFiles.length > 0 && (
            <button type="button" onClick={fitToMusic} disabled={generating} className="w-full rounded-2xl bg-white/10 py-2.5 text-sm font-bold">
              Caler la durée sur la musique
            </button>
          )}
        </>
      )}

      <div className="flex items-center justify-between rounded-2xl bg-white/10 px-4 py-3 text-sm">
        <span>
          Durée par défaut
          {photoFiles.length > 0 && ` · total ${Math.round(totalSec)} s`}
        </span>
        <select
          value={photoSeconds}
          disabled={generating}
          onChange={(event) => setPhotoSeconds(Number(event.target.value))}
          className="bg-transparent outline-none font-bold"
        >
          {secondsChoices(photoSeconds).map((n) => (
            <option key={n} value={n} className="text-black">
              {n} s
            </option>
          ))}
        </select>
      </div>

      <button
        onClick={handleGenerate}
        disabled={generating || voice.recording || !photoFiles.length}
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
