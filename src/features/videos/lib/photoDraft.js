import { supabase } from "../../../supabaseClient.js";

// Montage photos gardé sur l'appareil : il survit à une fermeture de l'application.
// Un seul brouillon, lié à son auteur, effacé après 48 h ou à la déconnexion.
const DB_NAME = "baaro-photo-draft";
const STORE = "draft";
const KEY = "current";
const TTL_MS = 48 * 60 * 60 * 1000;

const run = (mode, action) =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(STORE, mode);
      const request = action(tx.objectStore(STORE));
      tx.oncomplete = () => {
        db.close();
        resolve(request?.result);
      };
      tx.onabort = tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    };
  });

// Stockage plein ou indisponible : le brouillon est un confort, jamais bloquant.
export const savePhotoDraft = (userId, draft) =>
  run("readwrite", (store) => store.put({ ...draft, userId, savedAt: Date.now() }, KEY)).catch(() => {});

export const clearPhotoDraft = () =>
  run("readwrite", (store) => store.delete(KEY)).catch(() => {});

export const loadPhotoDraft = async (userId) => {
  const draft = await run("readonly", (store) => store.get(KEY)).catch(() => null);
  if (!draft || draft.userId !== userId || Date.now() - draft.savedAt > TTL_MS) return null;
  return draft;
};

supabase.auth.onAuthStateChange((event) => {
  if (event === "SIGNED_OUT") clearPhotoDraft();
});
