/** Classement des publications du fil BAARO. */

function safeCount(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

export function scorePost(post = {}, {
  userId = null,
  following = new Set(),
  affinity = null,
  now = Date.now()
} = {}) {
  if (!post || typeof post !== "object") post = {};

  const createdAt = Date.parse(post.created_at || "");
  const ageHours = Number.isFinite(createdAt)
    ? Math.max(0, (now - createdAt) / 3600000)
    : 720;

  // Les interactions fortes pèsent plus que les vues.
  // Le logarithme évite qu'un contenu viral écrase tout le fil.
  const engagement =
    Math.log1p(safeCount(post.likes_count)) * 2.5 +
    Math.log1p(safeCount(post.comments_count)) * 3 +
    Math.log1p(safeCount(post.reposts_count)) * 3.5 +
    Math.log1p(safeCount(post.views_count)) * 0.35;

  let score = (1 + engagement) / Math.pow(ageHours + 2, 0.9);

  if (post.author_id && following?.has?.(post.author_id)) score *= 1.45;
  if (userId && post.author_id === userId) score *= 1.1;

  const weight = Number(affinity?.get?.(post.author_id)) || 0;
  score *= 1 + Math.max(-0.5, Math.min(0.8, weight / 25));

  if (ageHours < 1) score *= 1.08;

  return Number.isFinite(score) ? score : 0;
}

/** Évite les publications consécutives du même auteur. */
export function diversifyRows(rows) {
  const pending = [...rows];
  const result = [];
  let previous = null;

  while (pending.length) {
    let index = pending.findIndex(
      (row) => !row?.author_id || row.author_id !== previous
    );

    if (index < 0) index = 0;

    const [row] = pending.splice(index, 1);
    result.push(row);
    previous = row?.author_id || null;
  }

  return result;
}

/** Reclasse toutes les publications chargées, avec un ordre stable. */
export function rankRows(rows, context) {
  return diversifyRows(
    (Array.isArray(rows) ? rows : [])
      .map((row, index) => ({
        row,
        index,
        score: scorePost(row, context)
      }))
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map(({ row }) => row)
  );
}
