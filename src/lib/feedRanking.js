/** Score d’une publication à l’instant fourni, sans dépendance au client réseau. */
function safeCount(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

export function scorePost(post = {}, { userId = null, following = new Set(), now = Date.now() } = {}) {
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
  if (ageHours < 1) score += 0.6;
  return score;
}

/** Trie les publications chargées par score décroissant, de façon déterministe. */
export function rankRows(rows, context) {
  return (Array.isArray(rows) ? rows : [])
    .map((row, index) => ({ row, index, score: scorePost(row, context) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ row }) => row);
}
