/**
 * BAARO — Distribution des notifications créées en base.
 * Pagination stable, anti-doublon et reprise des erreurs.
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

const PAGE_SIZE = 50;
// Au-delà, une notification n'est plus poussée : évite de renvoyer d'anciennes
// alertes quand les jobs sont purgés ou qu'un nouvel appareil est ajouté.
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

function urlFor(row) {
  if (row.type === "missed_call") {
    return `/?open_message=1&conversation=${encodeURIComponent(row.source_id || "")}`;
  }
  if (row.type.startsWith("shop_")) return "/?open_shop=orders";
  if (row.type === "poll_vote" && row.source_id) {
    return `/?post=${encodeURIComponent(row.source_id)}`;
  }
  return row.actor_id
    ? `/?open_profile=${encodeURIComponent(row.actor_id)}`
    : "/";
}

export async function dispatchDatabaseNotifications(admin) {
  if (!admin) throw new Error("Client Supabase requis.");

  let offset = 0;
  let dispatched = 0;
  let queuedAny = false;
  let dispatchError = null;
  const since = new Date(Date.now() - MAX_AGE_MS).toISOString();

  while (true) {
    const { data, error } = await admin
      .from("notifications")
      .select("notification_id, user_id, actor_id, type, message, source_id")
      .in("type", Object.keys(TYPES))
      .eq("read", false)
      .gte("created_at", since)
      .order("created_at", { ascending: true })
      .order("notification_id", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);

    if (error) throw error;
    if (!data?.length) break;

    const keys = data.map((row) => `db:${row.notification_id}`);

    const { data: jobs, error: jobsError } = await admin
      .from("push_notification_jobs")
      .select("batch_id")
      .in("batch_id", keys);

    if (jobsError) throw jobsError;

    const existing = new Set((jobs || []).map((job) => job.batch_id));
    const pending = data.filter(
      (row) => !existing.has(`db:${row.notification_id}`)
    );

    if (pending.length) {
      const actorIds = [
        ...new Set(pending.map((row) => row.actor_id).filter(Boolean)),
      ];

      let names = new Map();

      if (actorIds.length) {
        const { data: actors, error: actorError } = await admin
          .from("profiles")
          .select("id, display_name")
          .in("id", actorIds);

        if (actorError) {
          console.warn("[notification-dispatch] Profils :", actorError.message);
        } else {
          names = new Map(
            (actors || []).map((actor) => [actor.id, actor.display_name])
          );
        }
      }

      for (const row of pending) {
        const [category, title] = TYPES[row.type];
        const name = names.get(row.actor_id) || "Quelqu'un";

        const result = await sendPushToUsers(admin, {
          userIds: [row.user_id],
          title,
          body:
            row.type === "follow"
              ? `${name} a commencé à vous suivre`
              : row.type === "missed_call"
                ? `${name} vous a appelé`
                : row.message || "Vous avez une nouvelle notification",
          url: urlFor(row),
          category,
          tag: `${row.type}-${row.source_id || row.notification_id}`,
          idempotencyKey: `db:${row.notification_id}`,
          data: {
            type: row.type,
            source_id: row.source_id,
            actor_id: row.actor_id,
            actor_name: name,
          },
          flush: false,
        });

        if (!result?.ok) {
          console.warn(
            "[notification-dispatch] Envoi non accepté :",
            row.notification_id,
            result?.error || "Erreur inconnue"
          );
          dispatchError ||= result?.error || "Échec de mise en file.";
          continue;
        }

        if (result.deliveryStatus === "skipped") continue;
        queuedAny = true;
        dispatched += 1;
      }
    }

    offset += data.length;

    if (data.length < PAGE_SIZE) break;
  }

  if (queuedAny) await flushPushQueue(admin, 3);
  if (dispatchError) throw new Error(String(dispatchError));

  return dispatched;
}
