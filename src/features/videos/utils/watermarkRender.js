import { baaroLogo } from "../constants.js";
import {
  createRecorderWithFallback,
  getSupportedRecorderTypes,
} from "./mediaRecorderFallback.js";
import { createVideoChunkSink } from "./videoChunkSink.js";

// Copie téléchargeable d'une publication avec la signature BAARO (logo + pseudo).
// Tout se fait sur l'appareil : la vidéo est relue et réenregistrée sur un canvas.

const MAX_SIDE = 1280;
const STALL_MS = 30000;
const MIME_CANDIDATES = [
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

const clamp01 = (value) => Math.max(0, Math.min(1, Number(value) || 0));
const even = (value) => Math.max(2, Math.round(value / 2) * 2);

const cancelled = () => {
  const error = new Error("Téléchargement annulé.");
  error.name = "AbortError";
  return error;
};

const loadImage = (src, crossOrigin) =>
  new Promise((resolve, reject) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = crossOrigin;
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Fichier illisible."));
    img.src = src;
  });

const makeCanvas = (width, height) => {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = even(width * scale);
  canvas.height = even(height * scale);
  return canvas;
};

function drawSignature(ctx, logo, handle) {
  const { width, height } = ctx.canvas;
  const unit = Math.min(width, height) / 100;
  const pad = unit * 3;
  const size = unit * 10;
  const nameFont = `800 ${Math.round(unit * 5)}px system-ui, sans-serif`;
  const handleFont = `600 ${Math.round(unit * 3.4)}px system-ui, sans-serif`;

  ctx.save();
  ctx.font = nameFont;
  let textWidth = ctx.measureText("BAARO").width;
  ctx.font = handleFont;
  if (handle) textWidth = Math.max(textWidth, ctx.measureText(handle).width);
  textWidth = Math.min(textWidth, width - pad * 3 - size);

  const x = width - pad - size - unit * 2 - textWidth;
  const y = height - pad - size;
  ctx.globalAlpha = 0.9;
  ctx.shadowColor = "rgba(0,0,0,.85)";
  ctx.shadowBlur = unit * 1.5;
  if (logo) {
    // Coins arrondis : le fichier du logo a des angles clairs.
    const r = size * 0.24;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + size, y, x + size, y + size, r);
    ctx.arcTo(x + size, y + size, x, y + size, r);
    ctx.arcTo(x, y + size, x, y, r);
    ctx.arcTo(x, y, x + size, y, r);
    ctx.clip();
    ctx.drawImage(logo, x, y, size, size);
    ctx.restore();
  }
  ctx.fillStyle = "#fff";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const textX = x + size + unit * 2;
  ctx.font = nameFont;
  ctx.fillText("BAARO", textX, y + size * (handle ? 0.33 : 0.5), textWidth);
  if (handle) {
    ctx.font = handleFont;
    ctx.fillText(handle, textX, y + size * 0.78, textWidth);
  }
  ctx.restore();
}

// Ajoute la même signature (même place) dès la création d'une vidéo photos ou texte :
// le fichier enregistré ou partagé est signé sans seconde conversion.
export async function withSignature(drawFrame, handle) {
  const logo = await loadImage(baaroLogo).catch(() => null);
  return (ctx, ms) => {
    drawFrame(ctx, ms);
    drawSignature(ctx, logo, handle);
  };
}

export async function renderWatermarkedImage({ url, handle }) {
  const logo = await loadImage(baaroLogo).catch(() => null);
  const image = await loadImage(url, "anonymous");
  const canvas = makeCanvas(image.naturalWidth, image.naturalHeight);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  drawSignature(ctx, logo, handle);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  if (!blob) throw new Error("Impossible de créer l'image.");
  return { blob, ext: "jpg" };
}

/**
 * À appeler directement depuis le clic : le contexte audio doit naître d'un geste.
 */
export async function renderWatermarkedVideo({
  url,
  handle,
  originalVolume = 1,
  soundUrl = null,
  soundVolume = 1,
  signal,
  streamWriter = null,
  onProgress,
}) {
  const AC = window.AudioContext || window.webkitAudioContext;
  const recorderTypes = getSupportedRecorderTypes(window.MediaRecorder, MIME_CANDIDATES);
  if (!AC || !recorderTypes.length || !HTMLCanvasElement.prototype.captureStream) {
    throw new Error("Cet appareil ne permet pas d'ajouter la signature à la vidéo.");
  }

  const audioCtx = new AC();
  audioCtx.resume().catch(() => {});

  const video = document.createElement("video");
  video.crossOrigin = "anonymous";
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;

  let stream = null;
  let recorder = null;
  let music = null;
  let raf = 0;
  let watchdog = 0;
  let stopWaiting = () => {};
  let recorderStopped = null;
  let chunkSink = null;

  try {
    const logo = await loadImage(baaroLogo).catch(() => null);

    // Toute erreur, annulation ou mise en arrière-plan interrompt l'attente en cours.
    let fail;
    const failure = new Promise((_, reject) => {
      fail = reject;
    });
    failure.catch(() => {});
    const onAbort = () => fail(cancelled());
    const onHidden = () => {
      if (document.hidden) {
        fail(new Error("Garde BAARO ouvert pendant la préparation, puis réessaie."));
      }
    };
    signal?.addEventListener("abort", onAbort);
    document.addEventListener("visibilitychange", onHidden);
    let lastMove = Date.now();
    watchdog = setInterval(() => {
      if (Date.now() - lastMove > STALL_MS) {
        fail(new Error("La vidéo ne se charge pas. Vérifie ta connexion."));
      }
    }, 1000);
    stopWaiting = () => {
      signal?.removeEventListener("abort", onAbort);
      document.removeEventListener("visibilitychange", onHidden);
    };
    if (signal?.aborted) throw cancelled();

    video.onerror = () => fail(new Error("Impossible de lire cette vidéo."));
    await Promise.race([
      new Promise((resolve) => {
        video.onloadeddata = resolve;
        video.load();
      }),
      failure,
    ]);

    const canvas = makeCanvas(video.videoWidth || 720, video.videoHeight || 1280);
    const ctx = canvas.getContext("2d");
    const draw = () => {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      drawSignature(ctx, logo, handle);
    };
    draw();

    stream = canvas.captureStream(30);
    const destination = audioCtx.createMediaStreamDestination();
    const connect = (node, volume) => {
      const gain = audioCtx.createGain();
      gain.gain.value = clamp01(volume);
      node.connect(gain);
      gain.connect(destination);
    };
    // Branché sur l'enregistrement uniquement : rien ne sort des haut-parleurs.
    connect(audioCtx.createMediaElementSource(video), originalVolume);

    if (soundUrl) {
      const response = await Promise.race([fetch(soundUrl, { signal }), failure]);
      if (!response.ok) throw new Error("Impossible de charger le son de la vidéo.");
      const data = await Promise.race([response.arrayBuffer(), failure]);
      music = audioCtx.createBufferSource();
      music.buffer = await audioCtx.decodeAudioData(data);
      music.loop = true;
      connect(music, soundVolume);
    }
    destination.stream.getAudioTracks().forEach((track) => stream.addTrack(track));

    const outputWriter = streamWriter
      ? await Promise.race([streamWriter, failure])
      : null;
    chunkSink = createVideoChunkSink({ writer: outputWriter, onFailure: fail });
    const createdRecorder = createRecorderWithFallback(
      stream,
      window.MediaRecorder,
      recorderTypes,
      { videoBitsPerSecond: 3500000 },
    );
    recorder = createdRecorder.recorder;
    const recorderMimeType = createdRecorder.mimeType;
    recorder.ondataavailable = (event) => chunkSink.add(event.data);
    recorder.onerror = () => fail(new Error("Erreur d'enregistrement."));
    recorderStopped = new Promise((resolve) => {
      recorder.onstop = resolve;
    });

    recorder.start(1000);
    lastMove = Date.now();
    await Promise.race([video.play(), failure]);
    music?.start();

    let lastTime = 0;
    let lastPercent = -1;
    await Promise.race([
      new Promise((resolve) => {
        video.onended = resolve;
        const tick = () => {
          draw();
          if (video.currentTime !== lastTime) {
            lastTime = video.currentTime;
            lastMove = Date.now();
          }
          if (Number.isFinite(video.duration) && video.duration > 0) {
            const percent = Math.min(99, Math.floor((video.currentTime / video.duration) * 100));
            if (percent !== lastPercent) {
              lastPercent = percent;
              onProgress?.(percent);
            }
          }
          raf = requestAnimationFrame(tick);
        };
        tick();
      }),
      failure,
    ]);

    recorder.stop();
    await recorderStopped;
    const type = (recorder.mimeType || recorderMimeType).split(";")[0];
    const ext = type.includes("mp4") ? "mp4" : "webm";
    const output = await chunkSink.finish(type);
    return { blob: output.blob, ext, streamed: output.streamed };
  } finally {
    stopWaiting();
    clearInterval(watchdog);
    cancelAnimationFrame(raf);
    if (recorder && recorder.state !== "inactive") {
      recorder.ondataavailable = null;
      try {
        recorder.stop();
        await Promise.race([
          recorderStopped,
          new Promise((resolve) => setTimeout(resolve, 2000)),
        ]);
      } catch {
        // déjà arrêté
      }
    }
    await chunkSink?.flush().catch(() => {});
    try {
      music?.stop();
    } catch {
      // jamais démarré
    }
    video.onerror = video.onended = video.onloadeddata = null;
    video.pause();
    video.removeAttribute("src");
    video.load();
    stream?.getTracks().forEach((track) => track.stop());
    audioCtx.close().catch(() => {});
  }
}
