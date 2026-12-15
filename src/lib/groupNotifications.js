/** Regroupe « Awa et 12 autres ont aimé votre vidéo » (affichage seulement). */
const GROUPABLE = new Set([
  "like", "video_like", "comment", "video_comment", "comment_reply", "video_comment_reply", "comment_like", "video_comment_like", "share", "video_share",
  "repost", "video_repost", "story_reaction", "follow",
]);

export function groupNotifications(items) {
  const groups = new Map();
  const out = [];
  for (const item of items) {
    const key = GROUPABLE.has(item.type)
      ? `${item.type}|${item.type === "follow" ? "" : item.source_id}`
      : item.notification_id;
    const group = groups.get(key);
    if (group) {
      group.ids.push(item.notification_id);
      group.read = group.read && item.read;
      if (item.actor_id) group.actors.add(item.actor_id);
    } else {
      const next = { ...item, ids: [item.notification_id], actors: new Set(item.actor_id ? [item.actor_id] : []) };
      groups.set(key, next);
      out.push(next);
    }
  }
  return out.map((group) => {
    const others = group.actors.size - 1;
    const name = group.actorName;
    if (others < 1 || !name || !group.message?.startsWith(name)) return group;
    const rest = group.message.slice(name.length).replace(/^ a /, " ont ").replace(/^ vous a /, " vous ont ");
    return {
      ...group,
      preview: null,
      message: `${name} et ${others} autre${others > 1 ? "s" : ""}${rest}`,
    };
  });
}
