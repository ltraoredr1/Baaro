import { getSecureItem, setSecureItem } from "./messageOutbox.js";

const MAX_ROWS = 20;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
// Préfixe « baaro:draft: » : effacé avec les autres données locales à la déconnexion.
const key = (userId) => `baaro:draft:feed-cache:${userId}`;

export async function readFeedCache(userId) {
  if (!userId) return [];
  try {
    const cached = JSON.parse((await getSecureItem(key(userId))) || "null");
    if (!cached || Date.now() - cached.at > MAX_AGE_MS || !Array.isArray(cached.rows)) return [];
    return cached.rows;
  } catch {
    return [];
  }
}

export function writeFeedCache(userId, rows) {
  if (!userId) return;
  // Les contenus réservés aux abonnés ne sont pas conservés : le droit peut expirer.
  const kept = (rows || []).filter((row) => row.audience !== "subscribers").slice(0, MAX_ROWS);
  void Promise.resolve(setSecureItem(key(userId), JSON.stringify({ at: Date.now(), rows: kept }))).catch(() => {});
}
