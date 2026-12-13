import { CANVAS_H, CANVAS_W, TEXT_THEMES } from "../constants.js";
import { formatTime } from "./format.js";

// Rendu photo/texte vers un fichier vidéo, enregistré directement dans le navigateur.

export const pickRecorderMime = () => {
  const candidates = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
    "video/mp4",
  ];
  return (
    candidates.find((type) => window.MediaRecorder?.isTypeSupported?.(type)) ||
    ""
  );
};

export const loadImage = (url) =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Une photo est illisible."));
    img.src = url;
  });

// Coupe un mot plus large que la ligne (lien, mot très long), sans casser les emojis.
const splitWord = (ctx, word, maxWidth) => {
  if (ctx.measureText(word).width <= maxWidth) return [word];
  const parts = [""];
  Array.from(word).forEach((char) => {
    const last = parts[parts.length - 1];
    if (last && ctx.measureText(last + char).width > maxWidth) parts.push(char);
    else parts[parts.length - 1] = last + char;
  });
  return parts;
};

export const wrapText = (ctx, text, maxWidth) => {
  const lines = [];
  text.split("\n").forEach((paragraph) => {
    const words = paragraph
      .split(/\s+/)
      .filter(Boolean)
      .flatMap((word) => splitWord(ctx, word, maxWidth));
    if (!words.length) {
      lines.push("");
      return;
    }
    let line = words[0];
    for (let i = 1; i < words.length; i += 1) {
      const test = `${line} ${words[i]}`;
      if (ctx.measureText(test).width <= maxWidth) line = test;
      else {
        lines.push(line);
        line = words[i];
      }
    }
    lines.push(line);
  });
  return lines;
};

const SCROLL_HOLD_START = 1500;
const SCROLL_HOLD_END = 2000;

/** Durée d'un texte défilant, adaptée à la vitesse de lecture. */
export const scrollDuration = (text, wordsPerMinute) => {
  const clean = String(text || "").trim();
  // Les langues sans espaces sont estimées au nombre de caractères.
  const words = Math.max(clean.split(/\s+/).length, Math.ceil(clean.length / 6));
  const reading = Math.max(8000, (words / wordsPerMinute) * 60000);
  return Math.round(reading) + SCROLL_HOLD_START + SCROLL_HOLD_END;
};

/** Long texte qui monte petit à petit. */
export const makeScrollDrawer = (text, themeIndex, totalMs) => {
  const [c1, c2] = TEXT_THEMES[themeIndex] || TEXT_THEMES[0];
  const size = 44;
  const lh = 64;
  const top = 90;
  const bottom = CANVAS_H - 150;
  const startY = Math.round(CANVAS_H * 0.3);
  const endY = Math.round(CANVAS_H * 0.6);
  const font = `700 ${size}px system-ui, -apple-system, sans-serif`;
  let lines = null;

  return (ctx, ms) => {
    const gradient = ctx.createLinearGradient(0, 0, CANVAS_W, CANVAS_H);
    gradient.addColorStop(0, c1);
    gradient.addColorStop(1, c2);
    ctx.globalAlpha = 1;
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    // Voile sombre : un long texte reste lisible sur les fonds clairs.
    ctx.fillStyle = "rgba(0,0,0,0.25)";
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    ctx.font = font;
    if (!lines) lines = wrapText(ctx, text, CANVAS_W - 100);
    const distance = Math.max(0, startY + (lines.length - 1) * lh - endY);
    const moving = Math.max(1, totalMs - SCROLL_HOLD_START - SCROLL_HOLD_END);
    const progress = Math.min(1, Math.max(0, (ms - SCROLL_HOLD_START) / moving));
    const offset = distance * progress;

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#fff";
    lines.forEach((line, i) => {
      const y = startY + i * lh - offset;
      if (y < top || y > bottom) return;
      // Fondu en haut et en bas.
      ctx.globalAlpha = Math.min(1, (y - top) / 90, (bottom - y) / 90);
      ctx.fillText(line, CANVAS_W / 2, y);
    });

    ctx.globalAlpha = 0.6;
    ctx.font = "700 28px system-ui, -apple-system, sans-serif";
    ctx.fillText("BAARO", CANVAS_W / 2, CANVAS_H - 80);
    ctx.globalAlpha = 1;
  };
};

export const drawCover = (ctx, img, zoom = 1) => {
  const scale = Math.max(CANVAS_W / img.width, CANVAS_H / img.height) * zoom;
  const w = img.width * scale;
  const h = img.height * scale;
  ctx.drawImage(img, (CANVAS_W - w) / 2, (CANVAS_H - h) / 2, w, h);
};

const MAX_PHOTO_SIDE = 1920;

// Photo réduite avant le montage : dix photos de 12 Mpx en pleine taille
// suffisent à faire planter un petit téléphone.
export const preparePhoto = async (url) => {
  const img = await loadImage(url);
  const scale = MAX_PHOTO_SIDE / Math.max(img.width, img.height);
  if (scale >= 1) return img;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
  img.src = "";
  return canvas;
};

// Fond flou : la photo en minuscule puis agrandie (ctx.filter manque sur iOS).
const blurredBackground = (img) => {
  const canvas = document.createElement("canvas");
  canvas.width = 36;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  const scale = Math.max(36 / img.width, 64 / img.height);
  const w = img.width * scale;
  const h = img.height * scale;
  ctx.drawImage(img, (36 - w) / 2, (64 - h) / 2, w, h);
  return canvas;
};

export const makePhotoDrawer = (images, secondsEach) => {
  const fade = 0.5;
  const frame = CANVAS_W / CANVAS_H;
  const backgrounds = new Map();

  // Photo proche du 9:16 : plein écran. Sinon elle reste entière sur fond flou.
  const drawPhoto = (ctx, img, progress) => {
    const ratio = img.width / img.height;
    if (Math.min(ratio, frame) / Math.max(ratio, frame) > 0.85) {
      drawCover(ctx, img, 1 + 0.08 * progress);
      return;
    }
    if (!backgrounds.has(img)) backgrounds.set(img, blurredBackground(img));
    ctx.drawImage(backgrounds.get(img), 0, 0, CANVAS_W, CANVAS_H);
    ctx.fillStyle = "rgba(0,0,0,0.4)";
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    const scale = Math.min(CANVAS_W / img.width, CANVAS_H / img.height) * (1 + 0.04 * progress);
    const w = img.width * scale;
    const h = img.height * scale;
    ctx.drawImage(img, (CANVAS_W - w) / 2, (CANVAS_H - h) / 2, w, h);
  };

  return (ctx, ms) => {
    const t = ms / 1000;
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    const idx = Math.min(images.length - 1, Math.floor(t / secondsEach));
    const local = t - idx * secondsEach;
    if (idx > 0 && local < fade) {
      drawPhoto(ctx, images[idx - 1], 1);
      ctx.globalAlpha = local / fade;
    }
    drawPhoto(ctx, images[idx], Math.min(1, local / secondsEach));
    ctx.globalAlpha = 1;
  };
};

export const makeTextDrawer = (text, themeIndex) => {
  const [c1, c2] = TEXT_THEMES[themeIndex] || TEXT_THEMES[0];
  let layout = null;
  return (ctx, ms) => {
    const gradient = ctx.createLinearGradient(0, 0, CANVAS_W, CANVAS_H);
    gradient.addColorStop(0, c1);
    gradient.addColorStop(1, c2);
    ctx.globalAlpha = 1;
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    if (!layout) {
      // La taille diminue jusqu'à ce que tout le texte tienne.
      const maxHeight = CANVAS_H - 300;
      let size = 84;
      let lines = [];
      for (;;) {
        ctx.font = `800 ${size}px system-ui, -apple-system, sans-serif`;
        lines = wrapText(ctx, text, CANVAS_W - 120);
        // Plutôt réduire la taille que couper un mot en deux.
        const cutWord =
          size > 44 &&
          text.split(/\s+/).some((word) => ctx.measureText(word).width > CANVAS_W - 120);
        if (size <= 20 || (!cutWord && lines.length * size * 1.25 <= maxHeight)) break;
        size -= 4;
      }
      const lh = size * 1.25;
      layout = { size, lh, lines: lines.slice(0, Math.floor(maxHeight / lh)) };
    }

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    // Jamais invisible : la première image sert souvent de vignette.
    ctx.globalAlpha = Math.min(1, 0.4 + ms / 700);
    ctx.fillStyle = "#fff";
    ctx.font = `800 ${layout.size}px system-ui, -apple-system, sans-serif`;
    const top = CANVAS_H / 2 - ((layout.lines.length - 1) * layout.lh) / 2;
    layout.lines.forEach((line, i) =>
      ctx.fillText(line, CANVAS_W / 2, top + i * layout.lh),
    );

    ctx.globalAlpha = 0.6;
    ctx.font = "700 28px system-ui, -apple-system, sans-serif";
    ctx.fillText("BAARO", CANVAS_W / 2, CANVAS_H - 80);
    ctx.globalAlpha = 1;
  };
};

const renderCancelled = () => {
  const error = new Error("Création annulée.");
  error.name = "AbortError";
  return error;
};

// Dessine en temps réel sur un canvas, enregistre (image + musique) et renvoie un File.
export const renderToFile = async ({
  drawFrame,
  totalMs,
  audioUrl,
  audioCtx,
  onProgress,
  signal,
  videoBitsPerSecond = 2500000,
}) => {
  if (!window.MediaRecorder) {
    throw new Error(
      "L'enregistrement vidéo n'est pas supporté par ce navigateur.",
    );
  }
  if (!Number.isFinite(totalMs) || totalMs < 0) {
    throw new Error("Durée de rendu vidéo invalide.");
  }
  const canvas = document.createElement("canvas");
  canvas.width = CANVAS_W;
  canvas.height = CANVAS_H;
  if (!canvas.captureStream) {
    throw new Error(
      "Ce navigateur ne peut pas créer de vidéo depuis le canvas.",
    );
  }
  const ctx = canvas.getContext("2d");
  if (signal?.aborted) throw renderCancelled();
  drawFrame(ctx, 0);
  const stream = canvas.captureStream(30);
  let recorder = null;
  let stopped = null;
  let source = null;
  let raf = 0;
  let stopListening = () => {};
  let wakeLock = null;
  try {
    // Écran allumé : sa mise en veille interromprait une longue création.
    wakeLock = await navigator.wakeLock?.request("screen").catch(() => null);
    if (audioUrl && audioCtx) {
      let buffer;
      try {
        const response = await fetch(audioUrl);
        if (!response.ok) throw new Error("HTTP audio invalide");
        buffer = await audioCtx.decodeAudioData(await response.arrayBuffer());
      } catch {
        throw new Error("Impossible de charger le son choisi.");
      }
      const dest = audioCtx.createMediaStreamDestination();
      const gain = audioCtx.createGain();
      source = audioCtx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(gain);
      gain.connect(dest);
      const endAt = audioCtx.currentTime + totalMs / 1000;
      gain.gain.setValueAtTime(1, Math.max(audioCtx.currentTime, endAt - 0.6));
      gain.gain.linearRampToValueAtTime(0, endAt);
      source.start();
      dest.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
    }

    const mimeType = pickRecorderMime();
    recorder = new MediaRecorder(
      stream,
      mimeType ? { mimeType, videoBitsPerSecond } : undefined,
    );
    const chunks = [];
    recorder.ondataavailable = (event) => {
      if (event.data?.size) chunks.push(event.data);
    };
    stopped = new Promise((resolve, reject) => {
      recorder.onstop = () => resolve();
      recorder.onerror = (event) =>
        reject(event.error || new Error("Erreur d'enregistrement."));
    });
    stopped.catch(() => {});

    recorder.start(500);
    const startedAt = performance.now();
    await new Promise((resolve, reject) => {
      // En arrière-plan le dessin est gelé : mieux vaut arrêter que publier une image figée.
      const onHidden = () => {
        if (document.hidden) reject(new Error("Garde BAARO ouvert pendant la création, puis réessaie."));
      };
      const onAbort = () => reject(renderCancelled());
      document.addEventListener("visibilitychange", onHidden);
      signal?.addEventListener("abort", onAbort);
      stopListening = () => {
        document.removeEventListener("visibilitychange", onHidden);
        signal?.removeEventListener("abort", onAbort);
      };
      if (signal?.aborted) return onAbort();
      const tick = () => {
        try {
          const elapsed = performance.now() - startedAt;
          drawFrame(ctx, Math.min(elapsed, totalMs));
          onProgress?.(totalMs > 0 ? Math.min(1, elapsed / totalMs) : 1);
          if (elapsed >= totalMs) {
            raf = 0;
            resolve();
          } else raf = requestAnimationFrame(tick);
        } catch (error) {
          raf = 0;
          reject(error);
        }
      };
      tick();
    });
    recorder.stop();
    await stopped;

    const type = (recorder.mimeType || mimeType || "video/webm").split(";")[0];
    const blob = new Blob(chunks, { type });
    if (!blob.size) throw new Error("Aucune vidéo n'a été créée.");
    const ext = type.includes("mp4") ? "mp4" : "webm";
    return new File([blob], `baaro-${Date.now()}.${ext}`, {
      type,
      lastModified: Date.now(),
    });
  } finally {
    stopListening();
    wakeLock?.release().catch(() => {});
    if (raf) cancelAnimationFrame(raf);
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        // L'enregistreur a pu devenir inactif avant l'arrêt.
      }
      await stopped?.catch(() => {});
    }
    try {
      source?.stop();
    } catch {
      // La source peut déjà être arrêtée.
    }
    stream.getTracks().forEach((track) => track.stop());
  }
};

// Les vidéos filmées dans le navigateur annoncent une durée « Infinity » :
// on se place très loin pour forcer le calcul de la vraie durée.
export const readDuration = (file) =>
  new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    let timer = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const value = formatTime(video.duration);
      video.onloadedmetadata = video.ondurationchange = video.onerror = null;
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
      resolve(value);
    };
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      if (Number.isFinite(video.duration)) return finish();
      video.ondurationchange = () => {
        if (Number.isFinite(video.duration)) finish();
      };
      video.currentTime = 1e101;
    };
    video.onerror = finish;
    timer = setTimeout(finish, 5000);
    video.src = url;
  });
