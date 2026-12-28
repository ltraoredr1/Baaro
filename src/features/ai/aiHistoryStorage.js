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
