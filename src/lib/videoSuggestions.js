/** Sélection des vidéos suggérées dans le fil BAARO. */

function safeCount(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

/** Engagement qualitatif pondéré par la fraîcheur. */
export function suggestionScore(video, now = Date.now()) {
  const created = Date.parse(video?.created_at || "");
  const ageHours = Number.isFinite(created)
    ? Math.max(0, (now - created) / 3600000)
    : 720;

  const engagement =
    Math.log1p(safeCount(video?.likes)) * 2.5 +
    Math.log1p(safeCount(video?.comments_count)) * 3.5 +
    Math.log1p(safeCount(video?.shares_count)) * 3 +
    Math.log1p(safeCount(video?.saves_count)) * 3 +
    Math.log1p(safeCount(video?.views)) * 0.25;

  const score = (1 + engagement) / Math.pow(ageHours + 2, 0.85);
  return Number.isFinite(score) ? score : 0;
}

/** Favorise les créateurs différents, puis complète si nécessaire. */
export function pickSuggestions(
  rows = [],
  { limit = 3, excludeIds = [], now = Date.now() } = {}
) {
  const max = Math.max(0, Math.floor(Number(limit) || 0));
  if (!max || !Array.isArray(rows)) return [];

  const excluded = new Set((excludeIds || []).map(String));

  const ranked = rows
    .filter((video) =>
      video?.id &&
      (video.video_url || video.thumbnail_url) &&
      !excluded.has(String(video.id))
    )
    .map((video, index) => ({
      video,
      index,
      score: suggestionScore(video, now)
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ video }) => video);

  const picked = [];
  const authors = new Set();

  for (const video of ranked) {
    if (picked.length >= max) break;
    if (video.author_id && authors.has(video.author_id)) continue;

    if (video.author_id) authors.add(video.author_id);
    picked.push(video);
  }

  for (const video of ranked) {
    if (picked.length >= max) break;
    if (!picked.includes(video)) picked.push(video);
  }

  return picked;
}
