// Navigation dans une série (parties). Fonctions pures, sans dépendance.
// parts : lignes de get_playlist_videos { video_id, position, title, … } triées par position.

export function getSeriesPosition(parts, videoId) {
  if (!Array.isArray(parts) || parts.length === 0 || videoId == null) {
    return null;
  }

  const index = parts.findIndex(
    (part) => String(part.video_id) === String(videoId),
  );

  if (index === -1) return null;

  return {
    index,
    number: index + 1,
    total: parts.length,
    prevId: index > 0 ? parts[index - 1].video_id : null,
    nextId: index < parts.length - 1 ? parts[index + 1].video_id : null,
  };
}
