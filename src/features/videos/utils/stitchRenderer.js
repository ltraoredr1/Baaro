import { CANVAS_H, CANVAS_W } from "../constants.js";
import { createRecorderWithFallback, getSupportedRecorderTypes } from "./mediaRecorderFallback.js";
import { EXPORT_TYPES } from "./videoRenderer.js";

// Stitch : l'extrait de la vidéo source, puis la suite filmée, dans un seul fichier.
// Montage en temps réel dans le navigateur, avec le son de chaque partie.

export const STITCH_SECONDS = 5;
export const STITCH_LENGTHS = [3, 5, 10, 15];
const MAX_CLIP_SECONDS = 180;
const FADE_SECONDS = 0.4;
const TITLE_SECONDS = 2;

const cancelled = () => new Error("Envoi annulé.");

const loadVideo = (src, message, signal) =>
  new Promise((resolve, reject) => {
    const video = document.createElement("video");
    // Indispensable pour redessiner une vidéo venue du stockage.
    video.crossOrigin = "anonymous";
    video.playsInline = true;
    video.preload = "auto";
    const done = (error) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      video.onloadeddata = null;
      video.onerror = null;
      error ? reject(error) : resolve(video);
    };
    const onAbort = () => done(cancelled());
    const timer = setTimeout(() => done(new Error(message)), 30000);
    signal?.addEventListener("abort", onAbort, { once: true });
    video.onloadeddata = () => done();
    video.onerror = () => done(new Error(message));
    video.src = src;
  });

const seek = (video, seconds) =>
  new Promise((resolve) => {
    if (Math.abs(video.currentTime - seconds) < 0.05) return resolve();
    const timer = setTimeout(resolve, 8000);
    video.onseeked = () => {
      clearTimeout(timer);
      video.onseeked = null;
      resolve();
    };
    video.currentTime = seconds;
  });

// La vidéo entière, sans recadrage, sur fond noir.
const draw = (ctx, video, credit = "") => {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) return;
  const scale = Math.min(CANVAS_W / w, CANVAS_H / h);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  ctx.drawImage(video, (CANVAS_W - w * scale) / 2, (CANVAS_H - h * scale) / 2, w * scale, h * scale);
  if (!credit) return;
  ctx.save();
  ctx.font = "800 34px system-ui, -apple-system, sans-serif";
  ctx.textBaseline = "middle";
  ctx.shadowColor = "rgba(0,0,0,0.85)";
  ctx.shadowBlur = 10;
  ctx.fillStyle = "#fff";
  ctx.fillText(credit, 36, 110, CANVAS_W - 72);
  ctx.restore();
};

// Lit une partie jusqu'à `end` (ou la fin) en la recopiant sur le canvas.
// Fondu au noir d'entrée de la suite, puis son titre pendant deux secondes.
const drawIntro = (ctx, time, title) => {
  ctx.save();
  if (time < FADE_SECONDS) {
    ctx.fillStyle = `rgba(0,0,0,${1 - time / FADE_SECONDS})`;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  }
  if (title && time < TITLE_SECONDS) {
    ctx.globalAlpha = Math.min(1, (TITLE_SECONDS - time) / 0.5);
    ctx.font = "900 52px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.shadowColor = "rgba(0,0,0,0.85)";
    ctx.shadowBlur = 16;
    ctx.fillStyle = "#fff";
    ctx.fillText(title, CANVAS_W / 2, CANVAS_H * 0.22, CANVAS_W - 72);
  }
  ctx.restore();
};

// Fondu au noir sur la dernière image de l'extrait.
const fadeOut = (ctx) =>
  new Promise((resolve) => {
    const frame = document.createElement("canvas");
    frame.width = CANVAS_W;
    frame.height = CANVAS_H;
    frame.getContext("2d").drawImage(ctx.canvas, 0, 0);
    const from = performance.now();
    const tick = (now) => {
      const k = Math.min(1, (now - from) / (FADE_SECONDS * 1000));
      ctx.drawImage(frame, 0, 0);
      ctx.fillStyle = `rgba(0,0,0,${k})`;
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
      if (k >= 1 || document.hidden) return resolve();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

const playPart = (ctx, video, end, signal, onTime, credit, title) =>
  new Promise((resolve, reject) => {
    let raf = 0;
    let last = -1;
    let movedAt = performance.now();
    const finish = (error) => {
      cancelAnimationFrame(raf);
      video.pause();
      signal?.removeEventListener("abort", onAbort);
      document.removeEventListener("visibilitychange", onHidden);
      error ? reject(error) : resolve();
    };
    const onAbort = () => finish(cancelled());
    const onHidden = () => {
      if (document.hidden) finish(new Error("Garde BAARO ouvert pendant la création, puis réessaie."));
    };
    const tick = (now) => {
      if (signal?.aborted) return onAbort();
      draw(ctx, video, credit);
      const time = video.currentTime;
      if (title !== undefined) drawIntro(ctx, time, title);
      onTime?.(time);
      if (video.ended || time >= end) return finish();
      if (time !== last) {
        last = time;
        movedAt = now;
      } else if (now - movedAt > 15000) {
        return finish(new Error("La lecture s’est bloquée pendant le montage. Réessaie."));
      }
      raf = requestAnimationFrame(tick);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    document.addEventListener("visibilitychange", onHidden);
    if (document.hidden) return onHidden();
    raf = requestAnimationFrame(tick);
  });

const renderOnce = async ({ sourceUrl, startMs, endMs, sourceMuted, credit, title, clipUrl, types, onProgress, signal }) => {
  const canvas = document.createElement("canvas");
  canvas.width = CANVAS_W;
  canvas.height = CANVAS_H;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!canvas.captureStream || !AC) {
    throw new Error("Le Stitch n’est pas disponible sur cet appareil.");
  }
  const ctx = canvas.getContext("2d");
  let source = null;
  let clip = null;
  let audioCtx = null;
  let stream = null;
  let recorder = null;
  try {
    source = await loadVideo(sourceUrl, "Impossible de charger la vidéo source.", signal);
    clip = await loadVideo(clipUrl, "Ta vidéo est illisible.", signal);
    // Une vidéo tout juste filmée n'annonce pas toujours sa durée.
    const clipSeconds = Number.isFinite(clip.duration) ? clip.duration : 0;
    if (clipSeconds > MAX_CLIP_SECONDS) {
      throw new Error("Pour un Stitch, ta vidéo ne doit pas dépasser 3 minutes.");
    }

    let start = Math.max(0, (startMs || 0) / 1000);
    const length = Math.max(1, ((endMs || 0) - (startMs || 0)) / 1000 || STITCH_SECONDS);
    if (Number.isFinite(source.duration)) start = Math.min(start, Math.max(0, source.duration - length));
    await seek(source, start);

    audioCtx = new AC();
    await audioCtx.resume?.();
    const dest = audioCtx.createMediaStreamDestination();
    // Le son part dans l'enregistrement, jamais dans les haut-parleurs.
    if (!sourceMuted) audioCtx.createMediaElementSource(source).connect(dest);
    else source.muted = true;
    audioCtx.createMediaElementSource(clip).connect(dest);

    draw(ctx, source, credit);
    stream = canvas.captureStream(30);
    dest.stream.getAudioTracks().forEach((track) => stream.addTrack(track));

    const picked = createRecorderWithFallback(stream, window.MediaRecorder, types, {
      videoBitsPerSecond: 3500000,
    });
    recorder = picked.recorder;
    const chunks = [];
    let failure = null;
    recorder.ondataavailable = (event) => {
      if (event.data?.size) chunks.push(event.data);
    };
    recorder.onerror = (event) => {
      failure = event.error || new Error("recorder");
    };
    const stopped = new Promise((resolve) => {
      recorder.onstop = resolve;
    });

    const total = length + (clipSeconds || length);
    await source.play();
    recorder.start(500);
    await playPart(ctx, source, start + length, signal, (t) =>
      onProgress?.(Math.min(1, (t - start) / total)),
    credit);
    const firstSeconds = Math.max(0, source.currentTime - start);

    await fadeOut(ctx);
    // Pause pendant le démarrage de la suite : aucune image figée au raccord.
    recorder.pause();
    await clip.play();
    draw(ctx, clip);
    drawIntro(ctx, clip.currentTime, title);
    recorder.resume();
    await playPart(ctx, clip, MAX_CLIP_SECONDS, signal, (t) =>
      onProgress?.(Math.min(1, (length + t) / total)),
    "", String(title || "").trim());

    recorder.stop();
    await stopped;
    const type = (recorder.mimeType || picked.mimeType || "video/webm").split(";")[0];
    const blob = new Blob(chunks, { type });
    if (failure || !blob.size) {
      const error = new Error("L’enregistrement du Stitch a échoué.", { cause: failure });
      error.name = "RecorderError";
      throw error;
    }
    const ext = type.includes("mp4") ? "mp4" : "webm";
    const out = new File([blob], `baaro-stitch-${Date.now()}.${ext}`, { type, lastModified: Date.now() });
    // Le fichier enregistré n'annonce pas toujours sa durée : on la garde ici.
    out._seconds = Math.round(firstSeconds + FADE_SECONDS + clip.currentTime);
    return out;
  } finally {
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        // Déjà arrêté.
      }
    }
    for (const video of [source, clip]) {
      if (!video) continue;
      video.pause();
      video.removeAttribute("src");
      video.load();
    }
    stream?.getTracks().forEach((track) => track.stop());
    audioCtx?.close?.().catch(() => {});
  }
};

export async function renderStitch({ file, ...options }) {
  const types = getSupportedRecorderTypes(window.MediaRecorder, EXPORT_TYPES);
  if (!types.length) throw new Error("Le Stitch n’est pas disponible sur cet appareil.");
  const clipUrl = URL.createObjectURL(file);
  try {
    try {
      return await renderOnce({ ...options, clipUrl, types });
    } catch (error) {
      // Certains appareils annoncent un MP4 qui échoue : on refait en WebM.
      const webm = types.filter((type) => type.startsWith("video/webm"));
      if (error?.name !== "RecorderError" || !webm.length || webm.length === types.length) throw error;
      return await renderOnce({ ...options, clipUrl, types: webm });
    }
  } finally {
    URL.revokeObjectURL(clipUrl);
  }
}
