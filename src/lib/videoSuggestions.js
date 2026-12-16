/** Choix des vidéos à suggérer dans le fil de publications (fonctions pures). */

/** Score : popularité récente. Les commentaires et « j'aime » comptent plus que les vues. */
export function suggestionScore(video, now = Date.now()) {
  const created = new Date(video?.created_at).getTime();
  const ageHours = Number.isFinite(created) ? Math.max(0, (now - created) / 3_600_000) : 24 * 30;
  const engagement =
    (Number(video?.views) || 0) + (Number(video?.likes) || 0) * 4 + (Number(video?.comments_count) || 0) * 6 + 5;
  return engagement / Math.pow(ageHours + 2, 1.1);
}

/** Les `limit` meilleures vidéos, avec des créateurs différents si possible. */
export function pickSuggestions(rows = [], { limit = 3, excludeIds = [], now = Date.now() } = {}) {
  const excluded = new Set(excludeIds.map(String));
  const ranked = rows
    .filter((video) => video?.id && (video.video_url || video.thumbnail_url) && !excluded.has(String(video.id)))
    .map((video) => ({ video, score: suggestionScore(video, now) }))
    .sort((a, b) => b.score - a.score)
    .map(({ video }) => video);

  const picked = [];
  const authors = new Set();
  for (const video of ranked) {
    if (picked.length >= limit) break;
    if (video.author_id && authors.has(video.author_id)) continue;
    authors.add(video.author_id);
    picked.push(video);
  }
  for (const video of ranked) {
    if (picked.length >= limit) break;
    if (!picked.includes(video)) picked.push(video);
  }
  return picked;
}
