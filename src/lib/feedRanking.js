/** Score d’une publication à l’instant fourni, sans dépendance au client réseau. */
export function scorePost(post, { userId, following, now = Date.now() }) {
  const ageHours = Math.max(0, (now - new Date(post.created_at).getTime()) / 3_600_000);

  const engagement =
    (post.likes_count || 0) * 1 +
    (post.comments_count || 0) * 3 +
    (post.reposts_count || 0) * 4 +
    Math.log1p(post.views_count || 0) * 0.5;

  let score = (engagement + 1) / Math.pow(ageHours + 2, 1.5);
  if (post.author_id && following.has(post.author_id)) score *= 1.6;
  if (userId && post.author_id === userId) score *= 1.2;
  if (ageHours < 1) score += 0.6;
  return score;
}

/** Trie les publications chargées par score décroissant, de façon déterministe. */
export function rankRows(rows, context) {
  return rows
    .map((row, index) => ({ row, index, score: scorePost(row, context) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ row }) => row);
}
