/**
 * Les notifications créées par la base (triggers SQL, commandes boutique)
 * n'avaient aucun push. On les envoie ici, une seule fois chacune
 * (batch_id = db:<notification_id>).
 */
import { sendPushToUsers, flushPushQueue } from "./push.js";

const TYPES = {
  follow: ["social", "Nouvel abonné"],
  story_reaction: ["social", "Story"],
  story_reply: ["social", "Story"],
  story_mention: ["social", "Story"],
  story_question_answer: ["social", "Story"],
  story_poll_vote: ["social", "Story"],
  poll_vote: ["social", "Sondage"],
  missed_call: ["message", "Appel manqué"],
  shop_order: ["earnings", "Boutique"],
  shop_order_cancelled: ["earnings", "Boutique"],
};

function urlFor(row) {
  if (row.type === "missed_call") return `/?open_message=1&conversation=${row.source_id || ""}`;
  if (row.type.startsWith("shop_")) return "/?open_shop=orders";
  if (row.type === "poll_vote" && row.source_id) return `/?post=${row.source_id}`;
  return row.actor_id ? `/?open_profile=${row.actor_id}` : "/";
}

export async function dispatchDatabaseNotifications(admin) {
  const since = new Date(Date.now() - 15 * 60_000).toISOString();
  const { data, error } = await admin
    .from("notifications")
    .select("notification_id, user_id, actor_id, type, message, source_id")
    .in("type", Object.keys(TYPES))
    .eq("read", false)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw error;
  if (!data?.length) return 0;

  const keys = data.map((row) => `db:${row.notification_id}`);
  const { data: jobs, error: jobsError } = await admin
    .from("push_notification_jobs")
    .select("batch_id")
    .in("batch_id", keys);
  if (jobsError) throw jobsError;
  const done = new Set((jobs || []).map((job) => job.batch_id));
  const pending = data.filter((row) => !done.has(`db:${row.notification_id}`));
  if (!pending.length) return 0;

  const actorIds = [...new Set(pending.map((r) => r.actor_id).filter(Boolean))];
  const { data: actors } = await admin
    .from("profiles")
    .select("id, display_name")
    .in("id", actorIds);
  const names = new Map((actors || []).map((a) => [a.id, a.display_name]));

  for (const row of pending) {
    const [category, title] = TYPES[row.type];
    const name = names.get(row.actor_id) || "Quelqu'un";
    await sendPushToUsers(admin, {
      userIds: [row.user_id],
      title,
      body: row.type === "follow"
        ? `${name} a commencé à vous suivre`
        : row.type === "missed_call" ? `${name} vous a appelé` : row.message,
      url: urlFor(row),
      category,
      tag: `${row.type}-${row.source_id || row.notification_id}`,
      idempotencyKey: `db:${row.notification_id}`,
      data: { type: row.type, source_id: row.source_id, actor_id: row.actor_id, actor_name: name },
      flush: false,
    });
  }
  await flushPushQueue(admin);
  return pending.length;
}
