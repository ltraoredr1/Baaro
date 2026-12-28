import { CANVAS_H, CANVAS_W, TEXT_FONTS, TEXT_THEMES } from "../constants.js";
import { formatTime } from "./format.js";
import { createRecorderWithFallback, getSupportedRecorderTypes } from "./mediaRecorderFallback.js";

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

// Vidéos créées (photos, texte) : MP4 H.264 d'abord, lisible partout, y compris sur iPhone.
export const EXPORT_TYPES = [
  "video/mp4;codecs=avc1.42E01F,mp4a.40.2",
  "video/mp4;codecs=avc1.4D401F,mp4a.40.2",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
  "video/mp4",
];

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

const fontSpec = (key, size) => {
  const [, , weight, family] = TEXT_FONTS.find(([k]) => k === key) || TEXT_FONTS[0];
  return `${weight} ${size}px ${family}`;
};

// Fond : photo assombrie si fournie, sinon dégradé.
const paintBackground = (ctx, themeIndex, image, veil = 0) => {
  ctx.globalAlpha = 1;
  if (image) {
    drawCover(ctx, image);
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    return;
  }
  const [c1, c2] = TEXT_THEMES[themeIndex] || TEXT_THEMES[0];
  const gradient = ctx.createLinearGradient(0, 0, CANVAS_W, CANVAS_H);
  gradient.addColorStop(0, c1);
  gradient.addColorStop(1, c2);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  if (veil) {
    ctx.fillStyle = `rgba(0,0,0,${veil})`;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  }
};

/** Durée d'un texte court : choisie, sinon selon sa longueur (5 à 15 s). */
export const textDurationMs = (text, chosenSeconds = 0) => {
  if (chosenSeconds > 0) return chosenSeconds * 1000;
  const words = String(text || "").trim().split(/\s+/).length;
  return Math.min(15, Math.max(5, Math.ceil(words * 0.5))) * 1000;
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
export const makeScrollDrawer = (text, themeIndex, totalMs, { font: fontKey, image = null } = {}) => {
  const size = 44;
  const lh = 64;
  const top = 90;
  const bottom = CANVAS_H - 150;
  const startY = Math.round(CANVAS_H * 0.3);
  const endY = Math.round(CANVAS_H * 0.6);
  const font = fontSpec(fontKey, size);
  let lines = null;

  return (ctx, ms) => {
    // Voile sombre : un long texte reste lisible sur les fonds clairs.
    paintBackground(ctx, themeIndex, image, 0.25);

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
  };
};

// focus : -1 garde le haut / la gauche, 0 le centre, 1 le bas / la droite.
export const drawCover = (ctx, img, zoom = 1, shift = 0, focus = 0) => {
  const scale = Math.max(CANVAS_W / img.width, CANVAS_H / img.height) * zoom;
  const w = img.width * scale;
  const h = img.height * scale;
  // Bornés : aucun bord noir, même avec le mouvement de caméra.
  const x = Math.min(0, Math.max(CANVAS_W - w, ((CANVAS_W - w) / 2) * (1 + focus) + shift));
  const y = ((CANVAS_H - h) / 2) * (1 + focus);
  ctx.drawImage(img, x, y, w, h);
};

const MAX_PHOTO_SIDE = 1920;
const LOW_MEM_SIDE = 1280;

function maxSideForDevice() {
  try {
    const mem = navigator.deviceMemory;
    if (typeof mem === "number" && mem > 0 && mem <= 2) return LOW_MEM_SIDE;
  } catch {
    // deviceMemory non supporté
  }
  return MAX_PHOTO_SIDE;
}

// Photo réduite avant le montage : dix photos de 12 Mpx en pleine taille
// suffisent à faire planter un petit téléphone.
export const preparePhoto = async (url, maxSide, rotation = 0, flip = false) => {
  const side = maxSide ?? maxSideForDevice();
  let bitmap = null;
  try {
    if (typeof createImageBitmap === "function") {
      const res = await fetch(url);
      const blob = await res.blob();
      // Jamais resizeWidth + resizeHeight ensemble : la photo serait écrasée en carré.
      bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
    }
  } catch {
    bitmap = null;
  }

  const img = bitmap
    ? (() => {
        const ratio = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(bitmap.width * ratio));
        c.height = Math.max(1, Math.round(bitmap.height * ratio));
        c.getContext("2d").drawImage(bitmap, 0, 0, c.width, c.height);
        bitmap.close?.();
        return c;
      })()
    : await loadImage(url);

  const scale = Math.min(1, side / Math.max(img.width, img.height));
  const rot = ((rotation % 360) + 360) % 360;
  if (scale === 1 && !rot && !flip) return img;

  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const sideways = rot === 90 || rot === 270;
  const canvas = document.createElement("canvas");
  canvas.width = sideways ? h : w;
  canvas.height = sideways ? w : h;
  const ctx = canvas.getContext("2d", { alpha: false });
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((rot * Math.PI) / 180);
  if (flip) ctx.scale(-1, 1);
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  if (img.src) img.src = "";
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

// Légende d'une photo, sur un bandeau lisible en bas de l'image.
const drawCaption = (ctx, caption, alpha, position = "bottom", { color = "#fff", size = 1 } = {}) => {
  const text = String(caption || "").trim();
  if (!text) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `800 ${Math.round(40 * size)}px system-ui, -apple-system, sans-serif`;
  const lines = wrapText(ctx, text, CANVAS_W - 140).slice(0, 4);
  const lh = Math.round(52 * size);
  const height = lines.length * lh + 36;
  let top;
  if (position === "top") top = 120;
  else if (position === "center") top = (CANVAS_H - height) / 2;
  else top = CANVAS_H - 160 - height;
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.fillRect(40, top, CANVAS_W - 80, height);
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  lines.forEach((line, i) => ctx.fillText(line, CANVAS_W / 2, top + 18 + lh / 2 + i * lh));
  ctx.restore();
};

export const TITLE_MS = 2800;

// Titre d'ouverture ou message de fin, affiché entre `from` et `to` (ms).
const drawBanner = (ctx, value, ms, from, to, { color = "#fff", size = 1 } = {}, shade = 0) => {
  const text = String(value || "").trim();
  if (!text || ms < from || ms > to) return;
  // Le message de fin reste affiché sur la dernière image.
  const fadeOut = shade ? 1 : (to - ms) / 500;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, (ms - from) / 300, fadeOut));
  if (shade) {
    ctx.fillStyle = `rgba(0,0,0,${shade})`;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  }
  ctx.font = `900 ${Math.round(68 * size)}px system-ui, -apple-system, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = "rgba(0,0,0,0.75)";
  ctx.shadowBlur = 24;
  ctx.fillStyle = color;
  const lines = wrapText(ctx, text, CANVAS_W - 120).slice(0, 4);
  const lh = Math.round(82 * size);
  const top = CANVAS_H * (shade ? 0.5 : 0.3) - (lines.length * lh) / 2;
  lines.forEach((line, i) => ctx.fillText(line, CANVAS_W / 2, top + lh / 2 + i * lh));
  ctx.restore();
};

export const makePhotoDrawer = (
  images,
  secondsEach,
  { transition = "fade", fit = "auto", motion = "cinema", captions = [], durations = null, captionPos = "bottom", title = "", endText = "", focuses = [], textStyle } = {},
) => {
  const fade = transition === "cut" ? 0 : transition === "black" ? 0.7 : 0.5;
  const frame = CANVAS_W / CANVAS_H;
  const backgrounds = new Map();
  const n = images.length;
  const durs = Array.isArray(durations) && durations.length === n
    ? durations.map((s) => Math.max(0.5, Number(s) || secondsEach))
    : Array(n).fill(Math.max(0.5, Number(secondsEach) || 3));
  const ends = [];
  let acc = 0;
  for (const d of durs) {
    acc += d;
    ends.push(acc);
  }

  // Auto : photo proche du 9:16 en plein écran, sinon entière sur fond flou.
  // Ease in-out cubique : mouvement cinéma plus naturel.
  const ease = (t) => {
    const x = Math.min(1, Math.max(0, t));
    return x < 0.5 ? 4 * x * x * x : 1 - ((-2 * x + 2) ** 3) / 2;
  };

  const drawPhoto = (ctx, img, progress, index) => {
    const back = (motion === "cinema" || motion === "pan") && index % 2 === 1;
    const p = ease(progress);
    const step = motion === "none" ? 0 : back ? 1 - p : p;
    const ratio = img.width / img.height;
    const close = Math.min(ratio, frame) / Math.max(ratio, frame) > 0.85;
    const focus = focuses[index];
    // Un recadrage choisi implique le plein écran pour cette photo.
    if (fit === "fill" || (fit === "auto" && close) || focus != null) {
      let zoom = 1;
      let shift = 0;
      if (motion === "cinema") {
        zoom = 1.07 + 0.07 * step;
        shift = (p - 0.5) * CANVAS_W * 0.06 * (back ? -1 : 1);
      } else if (motion === "zoom") {
        zoom = 1 + 0.1 * step;
      } else if (motion === "pan") {
        zoom = 1.12;
        shift = (p - 0.5) * CANVAS_W * 0.14 * (back ? -1 : 1);
      }
      drawCover(ctx, img, zoom, shift, focus ?? 0);
      return;
    }
    if (!backgrounds.has(img)) backgrounds.set(img, blurredBackground(img));
    ctx.drawImage(backgrounds.get(img), 0, 0, CANVAS_W, CANVAS_H);
    ctx.fillStyle = "rgba(0,0,0,0.4)";
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    const scale = Math.min(CANVAS_W / img.width, CANVAS_H / img.height) * (1 + 0.04 * step);
    const w = img.width * scale;
    const h = img.height * scale;
    const panX = motion === "pan" ? (p - 0.5) * CANVAS_W * 0.08 * (back ? -1 : 1) : 0;
    ctx.drawImage(img, (CANVAS_W - w) / 2 + panX, (CANVAS_H - h) / 2, w, h);
  };

  const drawSlide = (ctx, index, progress, x = 0, alpha = 1, zoom = 1, y = 0) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(CANVAS_W / 2 + x, CANVAS_H / 2 + y);
    ctx.scale(zoom, zoom);
    ctx.translate(-CANVAS_W / 2, -CANVAS_H / 2);
    drawPhoto(ctx, images[index], progress, index);
    drawCaption(ctx, captions[index], alpha, captionPos, textStyle);
    ctx.restore();
  };

  const drawScene = (ctx, ms) => {
    const t = ms / 1000;
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    if (!n) return;
    let idx = 0;
    while (idx < n - 1 && t >= ends[idx]) idx += 1;
    const start = idx === 0 ? 0 : ends[idx - 1];
    const dur = durs[idx];
    const local = Math.max(0, t - start);
    const progress = Math.min(1, local / dur);
    if (idx === 0 || local >= fade) {
      drawSlide(ctx, idx, progress);
      return;
    }
    const k = local / fade;
    if (transition === "black") {
      if (k < 0.5) drawSlide(ctx, idx - 1, 1, 0, 1 - 2 * k);
      else drawSlide(ctx, idx, progress, 0, 2 * k - 1);
      return;
    }
    if (transition === "slide") {
      const eased = 1 - (1 - k) ** 3;
      drawSlide(ctx, idx - 1, 1, -CANVAS_W * eased);
      drawSlide(ctx, idx, progress, CANVAS_W * (1 - eased));
      return;
    }
    if (transition === "up") {
      const eased = 1 - (1 - k) ** 3;
      drawSlide(ctx, idx - 1, 1, 0, 1, 1, -CANVAS_H * eased);
      drawSlide(ctx, idx, progress, 0, 1, 1, CANVAS_H * (1 - eased));
      return;
    }
    if (transition === "flash") {
      if (k < 0.5) drawSlide(ctx, idx - 1, 1);
      else drawSlide(ctx, idx, progress);
      ctx.fillStyle = `rgba(255,255,255,${1 - Math.abs(2 * k - 1)})`;
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
      return;
    }
    drawSlide(ctx, idx - 1, 1);
    drawSlide(ctx, idx, progress, 0, k, transition === "zoom" ? 1.25 - 0.25 * k : 1);
  };
  const drawer = (ctx, ms) => {
    drawScene(ctx, ms);
    if (!n) return;
    // Les deux textes ne se chevauchent jamais, même sur une vidéo très courte.
    const total = acc * 1000;
    const hasTitle = !!String(title).trim();
    const endMs = String(endText).trim() ? Math.min(TITLE_MS, hasTitle ? total / 2 : total) : 0;
    drawBanner(ctx, title, ms, 0, Math.min(TITLE_MS, total - endMs) - 1, textStyle);
    // Pas de message de fin sur l'image de couverture.
    if (endMs && !drawer.hideEnd) drawBanner(ctx, endText, ms, total - endMs, total, textStyle, 0.55);
  };
  drawer.release = () => {
    backgrounds.clear();
    images.length = 0;
  };
  return drawer;
};

export const makeTextDrawer = (
  text,
  themeIndex,
  { font: fontKey, image = null, animation = "fade", totalMs = 5000 } = {},
) => {
  let layout = null;
  return (ctx, ms) => {
    paintBackground(ctx, themeIndex, image);

    if (!layout) {
      // La taille diminue jusqu'à ce que tout le texte tienne.
      const maxHeight = CANVAS_H - 300;
      let size = 84;
      let lines = [];
      for (;;) {
        ctx.font = fontSpec(fontKey, size);
        lines = wrapText(ctx, text, CANVAS_W - 120);
        // Plutôt réduire la taille que couper un mot en deux.
        const cutWord =
          size > 44 &&
          text.split(/\s+/).some((word) => ctx.measureText(word).width > CANVAS_W - 120);
        if (size <= 20 || (!cutWord && lines.length * size * 1.25 <= maxHeight)) break;
        size -= 4;
      }
      const lh = size * 1.25;
      const shown = lines.slice(0, Math.floor(maxHeight / lh));
      layout = { size, lh, lines: shown.map((line) => Array.from(line)) };
      layout.length = layout.lines.reduce((sum, line) => sum + line.length, 0);
    }

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#fff";
    ctx.font = fontSpec(fontKey, layout.size);
    let top = CANVAS_H / 2 - ((layout.lines.length - 1) * layout.lh) / 2;
    // Jamais invisible : la première image sert souvent de vignette.
    ctx.globalAlpha = 1;
    if (animation === "fade") ctx.globalAlpha = Math.min(1, 0.4 + ms / 700);
    if (animation === "rise") {
      const k = Math.min(1, ms / 1200);
      top += 160 * (1 - k) ** 3;
      ctx.globalAlpha = 0.4 + 0.6 * k;
    }
    // Machine à écrire : tout est écrit aux deux tiers de la durée.
    let left = animation === "type"
      ? Math.max(1, Math.round(layout.length * Math.min(1, ms / Math.min(totalMs * 0.66, layout.length * 80))))
      : Infinity;
    layout.lines.forEach((chars, i) => {
      if (left <= 0) return;
      ctx.fillText(chars.slice(0, left).join(""), CANVAS_W / 2, top + i * layout.lh);
      left -= chars.length;
    });
  };
};

const renderCancelled = () => {
  const error = new Error("Création annulée.");
  error.name = "AbortError";
  return error;
};

const recorderFailure = (cause) => {
  const error = new Error("L'enregistrement de la vidéo a échoué.", { cause });
  error.name = "RecorderError";
  return error;
};

const MIN_AUDIO_BYTES = 3 * 1024 * 1024;
const AUDIO_BYTES_PER_SECOND = 40000; // 320 kb/s

// Une récitation peut durer des heures : on ne télécharge que le début utile,
// sinon le décodage sature la mémoire du téléphone.
const readAudio = async (url, seconds, duration, signal) => {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error("HTTP audio invalide");
  // Audio importé ou mélodie créée sur place : fichier entier.
  if (url.startsWith("blob:") || !response.body) return response.arrayBuffer();
  // Durée connue : débit réel du fichier, donc juste ce qu'il faut.
  const length = Number(response.headers.get("content-length")) || 0;
  const limit = duration > 0 && length > 0
    ? Math.ceil((seconds + 5) * (length / duration)) + 1024 * 1024
    : Math.max(MIN_AUDIO_BYTES, Math.ceil(seconds) * AUDIO_BYTES_PER_SECOND);
  const reader = response.body.getReader();
  const parts = [];
  let size = 0;
  while (size < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    size += value.byteLength;
  }
  reader.cancel().catch(() => {});
  return new Blob(parts).arrayBuffer();
};

// Image de couverture (vignette du fil et des liens partagés).
export const makeCover = (drawFrame, ms) =>
  new Promise((resolve) => {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = CANVAS_W;
      canvas.height = CANVAS_H;
      drawFrame(canvas.getContext("2d"), ms);
      canvas.toBlob(resolve, "image/jpeg", 0.8);
    } catch {
      resolve(null); // sans couverture, la vidéo reste publiable
    }
  });

// Volume de la musique quand une voix la recouvre.
export const MUSIC_UNDER_VOICE = 0.25;

// Durées par photo (tableau) ou durée unique.
// La voix impose un minimum total réparti si besoin.
export const photoSecondsFor = (count, chosen, voiceSeconds = 0, durations = null) => {
  if (Array.isArray(durations) && durations.length === count && count > 0) {
    const list = durations.map((s) => Math.max(1, Number(s) || chosen));
    const total = list.reduce((a, b) => a + b, 0);
    if (voiceSeconds && total < voiceSeconds + 1) {
      const need = (voiceSeconds + 1) / count;
      return list.map((s) => Math.max(s, need));
    }
    return list;
  }
  const each = voiceSeconds && count ? Math.max(chosen, (voiceSeconds + 1) / count) : chosen;
  return count > 0 ? Array(count).fill(each) : [];
};

export const photoTotalSeconds = (durations) =>
  (durations || []).reduce((a, b) => a + Math.max(0, Number(b) || 0), 0);

// Certains téléphones annoncent le MP4 puis échouent à l'encoder : on refait alors en WebM.
export const renderToFile = async (options) => {
  try {
    return await renderOnce(options, EXPORT_TYPES);
  } catch (error) {
    if (error?.name !== "RecorderError" || options.signal?.aborted) throw error;
    const webm = EXPORT_TYPES.filter((type) => type.startsWith("video/webm"));
    if (!getSupportedRecorderTypes(window.MediaRecorder, webm).length) throw error;
    return renderOnce(options, webm);
  }
};

// Dessine en temps réel sur un canvas, enregistre (image + musique) et renvoie un File.
const renderOnce = async ({
  drawFrame,
  totalMs,
  audioUrl,
  audioStart = 0,
  audioDuration = 0,
  audioVolume = 1,
  voiceUrl = null,
  audioCtx,
  onProgress,
  signal,
  videoBitsPerSecond = 2500000,
}, exportTypes) => {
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
  const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
  if (signal?.aborted) throw renderCancelled();
  drawFrame(ctx, 0);
  // 24 fps suffit pour un diaporama photo, charge encodeur réduite
  const stream = canvas.captureStream(24);
  let recorder = null;
  let stopped = null;
  let source = null;
  let voice = null;
  let raf = 0;
  let stopListening = () => {};
  let wakeLock = null;
  try {
    // Écran allumé : sa mise en veille interromprait une longue création.
    wakeLock = await navigator.wakeLock?.request("screen").catch(() => null);
    if ((audioUrl || voiceUrl) && audioCtx) {
      const decode = async (url, seconds, duration, message) => {
        try {
          return await audioCtx.decodeAudioData(await readAudio(url, seconds, duration, signal));
        } catch {
          if (signal?.aborted) throw renderCancelled();
          throw new Error(message);
        }
      };
      const music = audioUrl
        ? await decode(audioUrl, audioStart + totalMs / 1000, audioDuration, "Impossible de charger le son choisi.")
        : null;
      const speech = voiceUrl
        ? await decode(voiceUrl, totalMs / 1000, 0, "Ta voix est illisible. Réenregistre-la.")
        : null;
      if (signal?.aborted) throw renderCancelled();
      const dest = audioCtx.createMediaStreamDestination();
      if (music) {
        const gain = audioCtx.createGain();
        source = audioCtx.createBufferSource();
        source.buffer = music;
        source.loop = true;
        source.connect(gain);
        gain.connect(dest);
        const level = Math.min(1, Math.max(0, audioVolume)) * (speech ? MUSIC_UNDER_VOICE : 1);
        const now = audioCtx.currentTime;
        const endAt = now + totalMs / 1000;
        // Petit fondu d'entrée : un départ au milieu d'un morceau ne claque pas.
        gain.gain.setValueAtTime(audioStart > 0 ? 0 : level, now);
        if (audioStart > 0) gain.gain.linearRampToValueAtTime(level, now + 0.4);
        gain.gain.setValueAtTime(level, Math.max(now + 0.4, endAt - 0.6));
        gain.gain.linearRampToValueAtTime(0, endAt);
        source.start(0, audioStart % music.duration);
      }
      if (speech) {
        voice = audioCtx.createBufferSource();
        voice.buffer = speech;
        voice.connect(dest);
        voice.start();
      }
      dest.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
    }

    const types = getSupportedRecorderTypes(window.MediaRecorder, exportTypes);
    let mimeType = "";
    if (types.length) {
      ({ recorder, mimeType } = createRecorderWithFallback(stream, window.MediaRecorder, types, {
        videoBitsPerSecond,
      }));
    } else {
      recorder = new MediaRecorder(stream);
    }
    const chunks = [];
    recorder.ondataavailable = (event) => {
      if (event.data?.size) chunks.push(event.data);
    };
    stopped = new Promise((resolve, reject) => {
      recorder.onstop = () => resolve();
      recorder.onerror = (event) =>
        reject(recorderFailure(event.error));
    });
    stopped.catch(() => {});

    try {
      // 1 s : plus stable que 500 ms sur Android WebView
      recorder.start(1000);
    } catch (error) {
      throw recorderFailure(error);
    }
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
      // Application déjà en arrière-plan : aucun événement ne viendrait.
      if (document.hidden) return onHidden();
      // Encodeur en panne : inutile d'attendre la fin du montage.
      stopped.catch(reject);
      const tick = () => {
        try {
          const elapsed = performance.now() - startedAt;
          if (recorder.state === "inactive") return;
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
    if (!blob.size) throw recorderFailure(new Error("Aucune vidéo n'a été créée."));
    try {
      if (typeof drawFrame.release === "function") drawFrame.release();
    } catch {
      // release optionnel
    }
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
      voice?.stop();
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
