import { supabase } from "../supabaseClient.js";

const MAX_BYTES = 25 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 5 * 60 * 1000;

async function apiRequest(payload) {
  const { data, error } = await supabase.auth.getSession();
  if (error || !data?.session?.access_token) throw new Error("Reconnecte-toi pour partager ce fichier.");
  let response;
  try {
    response = await fetch("/api/space-files", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${data.session.access_token}`,
      },
      body: JSON.stringify(payload),
      cache: "no-store",
    });
  } catch {
    throw new Error("Connexion indisponible. Vérifie ton réseau et réessaie.");
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result?.ok) throw new Error(result?.error || "Opération fichier impossible.");
  return result;
}

export async function uploadSpaceFile({ groupId, channelId, file }) {
  if (!groupId || !channelId || !file) throw new Error("Espace, canal ou fichier manquant.");
  if (!file.size) throw new Error("Ce fichier est vide.");
  if (file.size > MAX_BYTES) throw new Error("Fichier trop volumineux (25 Mo maximum).");
  const mimeType = String(file.type || "application/octet-stream").split(";")[0].toLowerCase();
  const prepared = await apiRequest({
    action: "prepare",
    groupId,
    channelId,
    fileName: file.name,
    mimeType,
    byteSize: file.size,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);
  let uploadOk = false;
  try {
    const uploaded = await fetch(prepared.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": mimeType },
      body: file,
      signal: controller.signal,
    });
    uploadOk = uploaded.ok;
  } catch {
    uploadOk = false;
  } finally {
    clearTimeout(timer);
  }
  if (!uploadOk) {
    await apiRequest({ action: "discard", groupId, objectKey: prepared.objectKey }).catch(() => {});
    throw new Error("Le transfert a échoué. Réessaie quand la connexion sera meilleure.");
  }

  try {
    const result = await apiRequest({
      action: "finalize",
      groupId,
      channelId,
      objectKey: prepared.objectKey,
      fileName: file.name,
      mimeType,
      byteSize: file.size,
    });
    return result.file;
  } catch (error) {
    // Le serveur refuse de supprimer un objet déjà enregistré : l'appel est sans danger.
    await apiRequest({ action: "discard", groupId, objectKey: prepared.objectKey }).catch(() => {});
    throw error;
  }
}

export async function getSpaceFileDownloadUrl(fileId) {
  if (!fileId) throw new Error("Fichier manquant.");
  const result = await apiRequest({ action: "download", fileId });
  return result.downloadUrl;
}

export async function discardSpaceFile(fileId) {
  if (!fileId) return;
  await apiRequest({ action: "discard", fileId });
}
