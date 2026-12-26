import { supabase } from "../../../supabaseClient.js";

// Montage photos gardé sur l'appareil : il survit à une fermeture de l'application.
// Un seul brouillon, lié à son auteur, effacé après 48 h ou à la déconnexion.
// Les photos, la voix et la musique importée sont rangées à part : chacune n'est écrite qu'une fois,
// même quand les textes ou les réglages changent.
const DB_NAME = "baaro-photo-draft";
const META = "draft";
const FILES = "photos";
const KEY = "current";
const TTL_MS = 48 * 60 * 60 * 1000;

const openDb = () =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 2);
    open.onupgradeneeded = () => {
      const db = open.result;
      Array.from(db.objectStoreNames).forEach((name) => db.deleteObjectStore(name));
      db.createObjectStore(META);
      db.createObjectStore(FILES);
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });

const run = async (mode, action) => {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction([META, FILES], mode);
      const result = action(tx.objectStore(META), tx.objectStore(FILES));
      tx.oncomplete = () => resolve(result);
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
};

// Stockage plein ou indisponible : le brouillon est un confort, jamais bloquant.
export const savePhotoDraft = (userId, draft) =>
  run("readwrite", (meta, files) => {
    const wanted = new Map(draft.photos.map((item) => [item.id, item.file]));
    const voice = draft.voice ? { id: draft.voice.id, seconds: draft.voice.seconds } : null;
    if (voice) wanted.set(voice.id, draft.voice.file);
    // Musique importée : on garde le fichier. Musique de la bibliothèque : son adresse suffit.
    let sound = null;
    if (draft.sound) {
      const { file, ...info } = draft.sound;
      if (file) {
        const fileId = `sound-${info.audio_url}`;
        wanted.set(fileId, file);
        sound = { ...info, audio_url: null, fileId };
      } else sound = info;
    }
    const stored = files.getAllKeys();
    stored.onsuccess = () => {
      const present = new Set(stored.result);
      present.forEach((id) => { if (!wanted.has(id)) files.delete(id); });
      wanted.forEach((file, id) => { if (!present.has(id)) files.put(file, id); });
    };
    const photos = draft.photos.map(({ id, caption, rotation, seconds, flip, focus }) => ({
      id, caption, rotation, seconds, flip, focus,
    }));
    meta.put({ ...draft, photos, voice, sound, userId, savedAt: Date.now() }, KEY);
  }).catch(() => {});

export const clearPhotoDraft = () =>
  run("readwrite", (meta, files) => {
    meta.clear();
    files.clear();
  }).catch(() => {});

export const loadPhotoDraft = async (userId) => {
  const found = await run("readonly", (meta, files) => {
    const out = { draft: null, files: new Map() };
    const request = meta.get(KEY);
    request.onsuccess = () => {
      out.draft = request.result || null;
      const ids = [
        ...(out.draft?.photos || []).map((item) => item.id),
        out.draft?.voice?.id,
        out.draft?.sound?.fileId,
      ].filter(Boolean);
      ids.forEach((id) => {
        const file = files.get(id);
        file.onsuccess = () => out.files.set(id, file.result);
      });
    };
    return out;
  }).catch(() => null);
  const draft = found?.draft;
  if (!draft) return null;
  // Périmé ou d'un autre compte (téléphone partagé) : on le supprime.
  if (draft.userId !== userId || Date.now() - draft.savedAt > TTL_MS) {
    await clearPhotoDraft();
    return null;
  }
  const photos = draft.photos
    .map((item) => ({ ...item, file: found.files.get(item.id) }))
    .filter((item) => item.file);
  const speech = draft.voice && found.files.get(draft.voice.id);
  let sound = draft.sound || null;
  if (sound?.fileId) {
    const { fileId, ...info } = sound;
    const file = found.files.get(fileId);
    sound = file ? { ...info, file } : null;
  }
  return { ...draft, photos, sound, voice: speech ? { ...draft.voice, file: speech } : null };
};

supabase.auth.onAuthStateChange((event) => {
  if (event === "SIGNED_OUT") clearPhotoDraft();
});
