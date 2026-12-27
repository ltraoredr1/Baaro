const STORY_TYPES = new Set([
  "new_story",
  "story_reaction",
  "story_reply",
  "story_mention",
  "story_question_answer",
  "story_poll_vote",
  "story_share",
]);

const VIDEO_TYPES = new Set([
  "video_like",
  "video_comment",
  "video_comment_reply",
  "video_comment_like",
  "video_comment_mention",
  "video_share",
  "video_repost",
]);

const POST_TYPES = new Set([
  "like",
  "reaction",
  "comment",
  "comment_reply",
  "comment_like",
  "comment_mention",
  "share",
  "post_share",
  "repost",
  "post_repost",
  "poll_vote",
  "mention",
]);

export function notificationDispatchUrl(row = {}) {
  const type = String(row.type || "");
  const source = row.source_id;

  if (type === "missed_call" || type === "message") {
    return `/?open_message=1&conversation=${encodeURIComponent(source || "")}`;
  }
  if (type.startsWith("shop_")) return "/?open_shop=orders";
  if (type === "new_live") {
    return source
      ? `/?live=${encodeURIComponent(source)}`
      : "/?open_live=1";
  }
  if (type === "new_debate") {
    return source
      ? `/?debate=${encodeURIComponent(source)}`
      : "/?open_debates=1";
  }
  if (type === "event_reminder" || type === "space_task_assigned" || type === "space_task_due" || type === "space_task_comment") {
    return source ? `/?open_community_event=${encodeURIComponent(source)}` : "/";
  }
  if (STORY_TYPES.has(type) && source) {
    return `/?story=${encodeURIComponent(source)}`;
  }
  const openComments = type.includes("comment") ? "&comments=1" : "";
  if (VIDEO_TYPES.has(type) && source) {
    return `/?video=${encodeURIComponent(source)}${openComments}`;
  }
  if (POST_TYPES.has(type) && source) {
    return `/?post=${encodeURIComponent(source)}${openComments}`;
  }
  if (
    type === "follow" ||
    type === "friend_request" ||
    type === "friend_accepted"
  ) {
    return row.actor_id
      ? `/?open_profile=${encodeURIComponent(row.actor_id)}`
      : "/";
  }
  return row.actor_id
    ? `/?open_profile=${encodeURIComponent(row.actor_id)}`
    : "/";
}

/**
 * Lots sous lesquels cette notification a pu déjà partir : la clé de la base,
 * ou l'envoi immédiat « notification:<clé> » (avec ou sans le destinataire).
 */
export function pushBatchIds(row) {
  const ids = [`db:${row.notification_id}`];
  const key = row.idempotency_key;
  if (key) {
    ids.push(key, `notification:${key}`);
    const suffix = `:${row.user_id}`;
    if (key.endsWith(suffix)) ids.push(`notification:${key.slice(0, -suffix.length)}`);
  }
  return ids;
}

// Peu de lignes à la fois : la liste des lots part dans l'adresse de la requête,
// et des clés longues multipliées par 50 la faisaient refuser.
const JOBS_CHUNK = 10;

/** Couples « lot|destinataire » déjà présents dans la file, pour ces notifications. */
export async function loadQueuedPairs(admin, rows) {
  const pairs = new Set();
  for (let i = 0; i < rows.length; i += JOBS_CHUNK) {
    const chunk = rows.slice(i, i + JOBS_CHUNK);
    const { data, error } = await admin
      .from("push_notification_jobs")
      .select("batch_id, user_id")
      .in("batch_id", [...new Set(chunk.flatMap(pushBatchIds))])
      .in("user_id", [...new Set(chunk.map((row) => row.user_id))]);
    if (error) throw error;
    for (const job of data || []) pairs.add(`${job.batch_id}|${job.user_id}`);
  }
  return pairs;
}
