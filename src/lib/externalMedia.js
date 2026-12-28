import { Capacitor } from "@capacitor/core";
import { supabase } from "../supabaseClient.js";
import {
  compressImage,
  DEFAULT_MAX_SIDE,
  DEFAULT_QUALITY,
} from "./imageCompress.js";

/**
 * Upload média vers R2 via /api/media (prepare -> PUT R2 -> finalize)
 * Compatible avec les 2 signatures :
 *  uploadExternalMedia(file, "posts")
 *  uploadExternalMedia(file, {
 *    folder: "theme", onProgress: (pct) => {},
 *    compress: true,        // images : réduites avant l'envoi (défaut true)
 *    maxImageSide: 1280,    // côté max en pixels (ex. 512 pour un avatar)
 *    imageQuality: 0.8,
 *  })
 */

const PUT_RETRIES = 3;

// Dans l'APK (https://localhost), "/api/..." ne pointe pas vers Vercel :
// on utilise donc une URL absolue en natif. Sur le web, rien ne change.
function mediaApiUrl() {
  const base = Capacitor.isNativePlatform()
    ? import.meta.env.VITE_API_BASE_URL || "https://baaro-xi.vercel.app"
    : "";
  return `${base}/api/media`;
}

async function callMediaApi(payload, token) {
  const res = await fetch(mediaApiUrl(), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
  });

  const raw = await res.text();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(
      `Réponse serveur invalide (${res.status}) : ${raw.slice(0, 80)}`
    );
  }
  return data;
}

// PUT avec XHR : fournit la progression réelle (fetch ne la donne pas).
function abortedError() {
  const error = new Error("Envoi annulé");
  error.fatal = true;
  return error;
}

function putFile(url, file, onProgress, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortedError());
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    const onAbort = () => xhr.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    xhr.onloadend = () => signal?.removeEventListener("abort", onAbort);
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress?.(Math.floor((event.loaded / event.total) * 100));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
        return;
      }
      const error = new Error(`PUT R2 failed ${xhr.status}`);
      error.status = xhr.status;
      // 403 : lien signé expiré ou refusé, inutile de réessayer avec le même lien.
      error.fatal = xhr.status >= 400 && xhr.status < 500;
      reject(error);
    };
    xhr.onerror = () => reject(new Error("Erreur réseau pendant l'envoi"));
    xhr.ontimeout = () => reject(new Error("Délai dépassé pendant l'envoi"));
    xhr.onabort = () => reject(abortedError());

    xhr.send(file);
  });
}

async function putFileWithRetry(url, file, onProgress, signal) {
  let lastError;
  for (let attempt = 1; attempt <= PUT_RETRIES; attempt += 1) {
    try {
      onProgress?.(0);
      return await putFile(url, file, onProgress, signal);
    } catch (error) {
      lastError = error;
      if (error.fatal) break;
      if (attempt < PUT_RETRIES) {
        await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
      }
    }
  }
  throw lastError;
}

export async function uploadExternalMedia(inputFile, folderOrOptions = "posts") {
  let folder = "posts";
  let onProgress = null;
  let compress = true;
  let maxImageSide = DEFAULT_MAX_SIDE;
  let imageQuality = DEFAULT_QUALITY;
  let maxBytes = null;
  let signal = null;
  let isPrivate = false;

  if (typeof folderOrOptions === "string") {
    folder = folderOrOptions;
  } else if (folderOrOptions && typeof folderOrOptions === "object") {
    folder = folderOrOptions.folder || "posts";
    onProgress =
      typeof folderOrOptions.onProgress === "function"
        ? folderOrOptions.onProgress
        : null;
    signal = folderOrOptions.signal || null;
    isPrivate = folderOrOptions.private === true;
    if (folderOrOptions.compress === false) compress = false;
    if (folderOrOptions.maxImageSide) maxImageSide = folderOrOptions.maxImageSide;
    if (folderOrOptions.imageQuality) imageQuality = folderOrOptions.imageQuality;
    if (Number.isSafeInteger(folderOrOptions.maxBytes) && folderOrOptions.maxBytes > 0) {
      maxBytes = folderOrOptions.maxBytes;
    }
  }

  // Réduit les images AVANT l'envoi : moins de données montantes et descendantes.
  let file = compress
    ? await compressImage(inputFile, { maxSide: maxImageSide, quality: imageQuality })
    : inputFile;
  // Une grande photo peut encore dépasser la limite après la première passe.
  // Réessayer plus petit/plus compressé évite de faire échouer toute la publication.
  if (
    compress && maxBytes !== null && file.size > maxBytes &&
    /^image\//i.test(inputFile?.type || "") && !/gif|svg/i.test(inputFile?.type || "")
  ) {
    const fallbackPasses = [[0.8, 0.9], [0.65, 0.8], [0.5, 0.7], [0.38, 0.6]];
    for (const [sizeFactor, qualityFactor] of fallbackPasses) {
      const candidate = await compressImage(inputFile, {
        maxSide: Math.max(256, Math.floor(maxImageSide * sizeFactor)),
        quality: Math.max(0.35, imageQuality * qualityFactor),
      });
      if (candidate.size < file.size) file = candidate;
      if (file.size <= maxBytes) break;
    }
  }

  if (maxBytes !== null && file.size > maxBytes) {
    throw new Error(`Fichier trop volumineux (maximum ${Math.round(maxBytes / (1024 * 1024))} Mo).`);
  }

  const ext = file.name?.split(".").pop() || "bin";
  const size = file.size;
  const contentType = file.type || "application/octet-stream";
  const fileName = file.name || "upload";

  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;

  // Prépare un nouveau lien signé à chaque tentative : un lien expiré
  // ou un transfert interrompu ne bloque pas définitivement la publication.
  let prepared = null;
  let lastUploadError = null;

  for (let attempt = 1; attempt <= PUT_RETRIES; attempt += 1) {
    let currentPrep = null;
    try {
      currentPrep = await callMediaApi(
        { action: "prepare", folder, extension: ext, size, contentType, fileName, private: isPrivate },
        token
      );
      if (!currentPrep.ok) throw new Error(currentPrep.error || "prepare failed");

      await putFile(currentPrep.uploadUrl, file, onProgress, signal);
      if (signal?.aborted) throw abortedError();

      prepared = currentPrep;
      break;
    } catch (error) {
      lastUploadError = error;
      if (currentPrep?.path) await discardUploadedMedia(currentPrep.path);

      if (signal?.aborted || error.fatal && error.status !== 403) break;

      if (attempt < PUT_RETRIES) {
        onProgress?.(0);
        await new Promise((resolve) => setTimeout(resolve, 1200 * attempt));
      }
    }
  }

  if (!prepared) throw lastUploadError || new Error("Envoi média impossible.");

  const { path, publicUrl } = prepared;
  onProgress?.(100);

  let fin;
  try {
    fin = await callMediaApi(
      { action: "finalize", folder, path, publicUrl, size, contentType, fileName },
      token
    );
    if (!fin.ok) throw new Error(fin.error || "finalize failed");
  } catch (error) {
    await discardUploadedMedia(path);
    throw error;
  }

  const asset = fin.asset || {};
  return {
    ...asset,
    url: asset.public_url || publicUrl,
    public_url: asset.public_url || publicUrl,
    publicUrl: asset.public_url || publicUrl,
    path: asset.object_key || path,
    object_key: asset.object_key || path,
  };
}

/**
 * Media URL helpers for BAARO.
 * Binary media is served from Cloudflare R2. Supabase Storage is not used.
 *
 * Redimensionnement à la volée (optionnel) : mets VITE_IMAGE_RESIZE=1 si ton
 * domaine R2 est un domaine personnalisé Cloudflare avec les « Transformations »
 * d'images activées. Sinon les URL restent inchangées.
 */

const RESIZE_ENABLED = import.meta.env.VITE_IMAGE_RESIZE === "1";

function cleanUrl(url) {
  return typeof url === "string" && url.trim() ? url.trim() : url;
}

function resized(url, width, quality = 75) {
  const clean = cleanUrl(url);
  if (!RESIZE_ENABLED || typeof clean !== "string") return clean;
  if (!/^https?:\/\//i.test(clean)) return clean;
  if (clean.includes("X-Amz-Signature=")) return clean; // lien privé signé : ne pas réécrire
  if (/\.(gif|svg|mp4|webm|mov|m4v)(\?|#|$)/i.test(clean)) return clean;
  try {
    const { origin, pathname, search } = new URL(clean);
    return `${origin}/cdn-cgi/image/width=${width},quality=${quality},format=auto${pathname}${search}`;
  } catch {
    return clean;
  }
}

/**
 * Nettoyage compensatoire : supprime de R2 un fichier envoyé mais jamais publié.
 * Au mieux : ne lève jamais d'erreur et renvoie true si le fichier a été supprimé.
 * (Le serveur refuse de supprimer un fichier déjà référencé par une vidéo.)
 */
export async function discardUploadedMedia(path) {
  if (!path) return false;
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const data = await callMediaApi(
      { action: "discard", path },
      session?.access_token
    );
    return !!(data?.ok && data.discarded);
  } catch (error) {
    console.warn("BAARO nettoyage média:", error);
    return false;
  }
}

export function thumbUrl(url) {
  return resized(url, 400);
}

export function avatarUrl(url) {
  return resized(url, 160);
}

export function feedImageUrl(url) {
  return resized(url, 800);
}

export function fullImageUrl(url) {
  return resized(url, 1600, 80);
}

/** Liens temporaires des médias privés d'un lot de stories : { référence: url }. */
export async function signStoryMedia(storyIds, expectedUserId = null) {
  const { data: { session } } = await supabase.auth.getSession();
  if (
    !session?.access_token ||
    (expectedUserId && session.user?.id !== expectedUserId)
  ) {
    return { urls: {}, expiresIn: 0 };
  }
  const data = await callMediaApi({ action: "sign_story_media", story_ids: storyIds }, session.access_token);
  if (!data?.ok) throw new Error(data?.error || "Média indisponible");
  return { urls: data.urls || {}, expiresIn: Number(data.expiresIn) || 0 };
}
