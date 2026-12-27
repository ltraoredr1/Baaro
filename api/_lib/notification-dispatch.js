/**
 * BAARO — Distribution des notifications créées en base.
 * Pagination stable, anti-doublon et reprise des erreurs.
 */
import { sendPushToUsers, flushPushQueue } from "./push.js";
import { notificationDispatchUrl, pushBatchIds } from "./notification-routing.js";

const TYPES = {
  follow: ["social", "Nouvel abonné"],
  friend_request: ["social", "Demande d'ami"],
  friend_accepted: ["social", "Ami accepté"],
  like: ["social", "J'aime"],
  reaction: ["social", "Réaction"],
  comment: ["social", "Commentaire"],
  share: ["social", "Partage"],
  post_share: ["social", "Partage"],
  repost: ["social", "Republication"],
  post_repost: ["social", "Republication"],
  mention: ["social", "Mention"],
  video_like: ["social", "J'aime vidéo"],
  video_comment: ["social", "Commentaire vidéo"],
  comment_reply: ["social", "Réponse"],
  video_comment_reply: ["social", "Réponse"],
  comment_like: ["social", "J'aime commentaire"],
  video_comment_like: ["social", "J'aime commentaire"],
  comment_mention: ["social", "Mention"],
  video_comment_mention: ["social", "Mention"],
  video_share: ["social", "Partage vidéo"],
  video_repost: ["social", "Republication vidéo"],
  story_reaction: ["social", "Story"],
  story_reply: ["social", "Story"],
  story_mention: ["social", "Story"],
  story_question_answer: ["social", "Story"],
  story_poll_vote: ["social", "Story"],
  story_share: ["social", "Story"],
  new_story: ["social", "Story"],
  poll_vote: ["social", "Sondage"],
  new_live: ["live", "Live"],
  new_debate: ["social", "Débat"],
  message: ["message", "Message"],
  missed_call: ["message", "Appel manqué"],
  event_reminder: ["social", "Rappel d’événement"],
  space_task_assigned: ["social", "Tâche d’espace"],
  space_task_due: ["social", "Échéance de tâche"],
  space_task_comment: ["social", "Commentaire de tâche"],
  shop_order: ["earnings", "Boutique"],
  shop_order_cancelled: ["earnings", "Boutique"],
};

const PAGE_SIZE = 50;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
// Laisse à l'envoi immédiat (api/social.js) le temps d'entrer dans la file.
const GRACE_MS = 20 * 1000;


function bodyFor(row, name) {
  switch (row.type) {
    case "follow":
      return `${name} a commencé à vous suivre`;
    case "friend_request":
      return `${name} vous a envoyé une demande d'ami`;
    case "friend_accepted":
      return `${name} a accepté votre demande d'ami`;
    case "like":
    case "reaction":
      return `${name} a aimé votre publication`;
    case "comment":
      return `${name} a commenté votre publication`;
    case "share":
    case "post_share":
      return `${name} a partagé votre publication`;
    case "repost":
    case "post_repost":
      return `${name} a républié votre publication`;
    case "mention":
      return `${name} vous a mentionné`;
    case "video_like":
      return `${name} a aimé votre vidéo`;
    case "comment_reply":
    case "video_comment_reply":
      return `${name} a répondu à votre commentaire`;
    case "comment_like":
    case "video_comment_like":
      return `${name} a aimé votre commentaire`;
    case "comment_mention":
    case "video_comment_mention":
      return `${name} vous a mentionné dans un commentaire`;
    case "video_comment":
      return `${name} a commenté votre vidéo`;
    case "video_share":
      return `${name} a partagé votre vidéo`;
    case "video_repost":
      return `${name} a reposté votre vidéo`;
    case "story_reaction":
      return `${name} a réagi à votre story`;
    case "story_reply":
      return `${name} a répondu à votre story`;
    case "story_mention":
      return `${name} vous a mentionné dans une story`;
    case "story_question_answer":
      return `${name} a répondu à votre question`;
    case "story_poll_vote":
    case "poll_vote":
      return `${name} a voté dans votre sondage`;
    case "story_share":
      return `${name} a partagé votre story`;
    case "new_story":
      return `${name} a publié une story`;
    case "new_live":
      return `${name} a démarré un live`;
    case "new_debate":
      return `${name} a lancé un débat`;
    case "message":
      return row.message || `${name} vous a envoyé un message`;
    case "missed_call":
      return row.message
        ? `${name} · ${row.message}`
        : `${name} vous a appelé`;
    case "shop_order":
      return row.message || "Nouvelle commande";
    case "shop_order_cancelled":
      return row.message || "Commande annulée";
    default:
      return row.message || "Vous avez une nouvelle notification";
  }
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
      .select("notification_id, user_id, actor_id, type, message, source_id, idempotency_key")
      .in("type", Object.keys(TYPES))
      .eq("read", false)
      .gte("created_at", since)
      .lte("created_at", new Date(Date.now() - GRACE_MS).toISOString())
      .order("created_at", { ascending: true })
      .order("notification_id", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);

    if (error) throw error;
    if (!data?.length) break;

    const { data: jobs, error: jobsError } = await admin
      .from("push_notification_jobs")
      .select("batch_id, user_id")
      .in("batch_id", [...new Set(data.flatMap(pushBatchIds))])
      .in("user_id", [...new Set(data.map((row) => row.user_id))]);

    if (jobsError) throw jobsError;

    // Un même lot sert plusieurs destinataires : on compare aussi la personne.
    const existing = new Set((jobs || []).map((job) => `${job.batch_id}|${job.user_id}`));
    const pending = data.filter(
      (row) => !pushBatchIds(row).some((batch) => existing.has(`${batch}|${row.user_id}`))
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
          body: bodyFor(row, name),
          url: notificationDispatchUrl(row),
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
