// Historique local de l'assistant IA : une clé par compte, jamais de clé commune.

export const AI_HISTORY_PREFIX = "baaro_ai_chat_";
export const AI_HISTORY_VERSION_PREFIX = `${AI_HISTORY_PREFIX}v2_`;
// Ancien format : tous les comptes d'un appareil partageaient la clé « anon ».
export const AI_HISTORY_LEGACY_PREFIX = `${AI_HISTORY_PREFIX}v1_`;

// Sans compte identifié : null, la conversation reste uniquement en mémoire.
export function aiHistoryKey(userId, isGriot = false) {
  const id = String(userId || "").trim();
  if (!id) return null;
  return `${AI_HISTORY_VERSION_PREFIX}${id}${isGriot ? "_griot" : ""}`;
}

export function removeAiHistory(prefix = AI_HISTORY_PREFIX, storage) {
  try {
    const target = storage || globalThis.localStorage;
    const keys = [];
    for (let i = 0; i < target.length; i += 1) {
      const key = target.key(i);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    keys.forEach((key) => target.removeItem(key));
  } catch {
    // Stockage indisponible.
  }
}

export const AI_MEMORY_MAX = 500;

// Mémoire écrite par l'utilisateur. Même préfixe que l'historique :
// elle est donc effacée à la déconnexion.
export function aiMemoryKey(userId) {
  const key = aiHistoryKey(userId);
  return key ? `${key}_memory` : null;
}

export function readAiMemory(userId, storage) {
  const key = aiMemoryKey(userId);
  if (!key) return "";
  try {
    return String((storage || globalThis.localStorage).getItem(key) || "").slice(0, AI_MEMORY_MAX);
  } catch {
    return "";
  }
}

// Retourne false si rien n'a pu être enregistré. Un texte vide efface la mémoire.
export function writeAiMemory(userId, text, storage) {
  const key = aiMemoryKey(userId);
  if (!key) return false;
  try {
    const target = storage || globalThis.localStorage;
    const value = String(text || "").trim().slice(0, AI_MEMORY_MAX);
    if (value) target.setItem(key, value);
    else target.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
