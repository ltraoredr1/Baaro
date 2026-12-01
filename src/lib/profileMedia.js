/**
 * Upload avatar / couverture.
 * Les nouveaux médias sont stockés sur Cloudflare R2 via l'API BAARO
 * (jamais dans Supabase : la base ne garde que l'URL).
 */
import { uploadExternalMedia } from "./externalMedia.js";
import { compressImage } from "./imageCompress.js";
import { isProfileUserId } from "./profileValidation.js";

const MAX_SIZE = 5 * 1024 * 1024;
const ALLOWED = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
];

export async function uploadProfileMedia(
  file,
  { user_id, kind = "avatar" } = {}
) {
  if (!file) throw new Error("Fichier manquant");

  if (!isProfileUserId(user_id)) {
    throw new Error(
      "Identité invalide : utiliser auth.users.id uniquement"
    );
  }

  if (!ALLOWED.includes(file.type)) {
    throw new Error("Formats acceptés : JPEG, PNG, WebP, GIF");
  }

  if (!["avatar", "cover"].includes(kind)) {
    throw new Error("Type de photo invalide");
  }

  if (file.size > MAX_SIZE * 3) {
    throw new Error("Image trop lourde");
  }

  const maxWidth = kind === "cover" ? 1800 : 800;

  const compressed = await compressImage(file, {
    maxWidth,
    quality: kind === "cover" ? 0.8 : 0.85,
    preferName: "current",
  });

  if (compressed.size > MAX_SIZE) {
    throw new Error(
      "Image trop lourde après compression (max 5 Mo)"
    );
  }

  const result = await uploadExternalMedia(compressed, {
    folder: "profiles",
    user_id,
    maxBytes: MAX_SIZE,
    // déjà compressé ici
    compress: false,
  });

  return result.url;
}
