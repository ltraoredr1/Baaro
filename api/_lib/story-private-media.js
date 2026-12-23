// Médias des stories réservées (abonnés / amis proches) : stockés dans un bucket privé.
export const PRIVATE_PREFIX = "private:";

export const isPrivateStoryKey = (key) =>
  /^stories\/[^/]+\/private-[a-z0-9-]+\.[a-z0-9]{1,10}$/i.test(String(key || ""));

/**
 * Clé à signer pour une ligne `stories`, ou null.
 * Le fichier doit appartenir à l'auteur de la story : sinon un membre pourrait
 * référencer le fichier d'un autre pour obtenir un lien.
 */
export function signableKey(ref, authorId) {
  if (typeof ref !== "string" || !ref.startsWith(PRIVATE_PREFIX) || !authorId) return null;
  const key = ref.slice(PRIVATE_PREFIX.length);
  return isPrivateStoryKey(key) && key.startsWith(`stories/${authorId}/`) && !key.includes("..") ? key : null;
}
