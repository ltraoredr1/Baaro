const STORY_TYPES = new Set([
  "new_story",
  "story_reaction",
  "story_reply",
  "story_mention",
  "story_question_answer",
  "story_poll_vote",
  "story_share",
]);

export function notificationDispatchUrl(row = {}) {
  const type = String(row.type || "");
  const source = row.source_id;

  if (type === "missed_call") {
    return `/?open_message=1&conversation=${encodeURIComponent(source || "")}`;
  }
  if (type.startsWith("shop_")) return "/?open_shop=orders";
  if (type === "poll_vote" && source) {
    return `/?post=${encodeURIComponent(source)}`;
  }
  if (STORY_TYPES.has(type) && source) {
    return `/?story=${encodeURIComponent(source)}`;
  }
  return row.actor_id
    ? `/?open_profile=${encodeURIComponent(row.actor_id)}`
    : "/";
}
