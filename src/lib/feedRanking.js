/** Score d’une publication à l’instant fourni, sans dépendance au client réseau. */
function safeCount(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

export function scorePost(post = {}, { userId = null, following = new Set(), affinity = null, now = Date.now() } = {}) {
  if (!post || typeof post !== "object") post = {};
  const createdAt = Date.parse(post.created_at || "");
  const ageHours = Number.isFinite(createdAt) ? Math.max(0, (now - createdAt) / 3_600_000) : 24 * 30;

  const engagement =
    safeCount(post.likes_count) * 1 +
    safeCount(post.comments_count) * 3 +
    safeCount(post.reposts_count) * 4 +
    Math.log1p(safeCount(post.views_count)) * 0.5;

  let score = (engagement + 1) / Math.pow(ageHours + 2, 1.5);
  if (post.author_id && following?.has?.(post.author_id)) score *= 1.6;
  if (userId && post.author_id === userId) score *= 1.2;
  // Affinité : de -50 % (auteur souvent masqué) à +80 % (auteur très apprécié).
  const weight = Number(affinity?.get?.(post.author_id)) || 0;
  score *= 1 + Math.max(-0.5, Math.min(0.8, weight / 25));
  if (ageHours < 1) score += 0.6;
  return score;
}

/** Évite deux publications consécutives du même auteur quand un autre est disponible. */
export function diversifyRows(rows) {
  const pending = [...rows];
  const result = [];
  let previous = null;
  while (pending.length) {
    let index = pending.findIndex((row) => !row?.author_id || row.author_id !== previous);
    if (index < 0) index = 0;
    const [row] = pending.splice(index, 1);
    result.push(row);
    previous = row?.author_id || null;
  }
  return result;
}

/** Trie les publications chargées par score décroissant, de façon déterministe. */
export function rankRows(rows, context) {
  return diversifyRows((Array.isArray(rows) ? rows : [])
    .map((row, index) => ({ row, index, score: scorePost(row, context) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ row }) => row));
}
