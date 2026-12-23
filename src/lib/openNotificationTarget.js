/** Ouvre dans l'application la cible d'une notification (URL relative). */
const emit = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));

export function openNotificationUrl(url) {
  let target;
  try {
    target = new URL(url, window.location.origin);
  } catch {
    return false;
  }
  const q = target.searchParams;

  if (q.get("post") || q.get("video") || q.get("story")) {
    window.history.replaceState({}, "", `/${target.search}`);
    emit("baaro:open-shared-link", { search: target.search });
  } else if (q.get("open_message")) {
    emit("baaro:open-message", { conversationId: q.get("conversation") });
  } else if (q.get("open_debate")) {
    const roomId = q.get("open_debate");
    try { sessionStorage.setItem("baaro:open_debate", roomId); } catch {}
    emit("baaro:open-tab", { tab: "debates" });
    emit("baaro:open-debate", { roomId });
  } else if (q.get("open_profile")) {
    emit("baaro:open-profile", { userId: q.get("open_profile") });
  } else if (q.get("open_shop")) {
    try { sessionStorage.setItem("baaro:shop_mode", "orders-seller"); } catch {}
    emit("baaro:open-tab", { tab: "shop" });
    emit("baaro:open-shop");
  } else if (q.get("open_community_event")) {
    const eventId = q.get("open_community_event");
    try { sessionStorage.setItem("baaro:open_community_event", eventId); } catch {}
    emit("baaro:open-tab", { tab: "community" });
    emit("baaro:open-community-event", { eventId });
  } else if (q.get("open") === "call") {
    emit("baaro:open-call", { callId: q.get("call_id") });
  } else if (q.get("open_friends")) {
    emit("baaro:open-tab", { tab: "friends" });
    const actor = q.get("actor");
    if (actor) emit("baaro:open-profile", { userId: actor });
  } else {
    return false;
  }
  return true;
}

export function notificationTargetUrl({ type, source_id: source, actor_id: actor }) {
  const kind = String(type || "");
  const openComments = kind.includes("comment") ? "&comments=1" : "";
  if (kind.startsWith("video_") && source) return `/?video=${source}${openComments}`;
  if (
    [
      "new_story",
      "story_reaction",
      "story_reply",
      "story_mention",
      "story_question_answer",
      "story_poll_vote",
      "story_share",
    ].includes(kind) &&
    source
  ) {
    return `/?story=${encodeURIComponent(source)}`;
  }
  if (["new_post", "like", "reaction", "comment", "comment_reply", "comment_like", "comment_mention", "share", "repost", "post_share", "post_repost", "poll_vote"].includes(kind) && source) {
    return `/?post=${source}${openComments}`;
  }
  if (kind === "message" || kind === "missed_call") return `/?open_message=1&conversation=${source || ""}`;
  if ((kind === "new_live" || kind === "new_debate") && source) return `/?open_debate=${source}`;
  if (kind === "incoming_call" && source) return `/?open=call&call_id=${source}`;
  if ((kind === "event_reminder" || kind === "space_task_assigned" || kind === "space_task_due" || kind === "space_task_comment") && source) return `/?open_community_event=${encodeURIComponent(source)}`;
  if (kind.startsWith("shop_")) return "/?open_shop=orders";
  if (kind === "friend_request" || kind === "friend_accepted") {
    return actor ? `/?open_friends=1&actor=${encodeURIComponent(actor)}` : "/?open_friends=1";
  }
  return actor ? `/?open_profile=${actor}` : null;
}
