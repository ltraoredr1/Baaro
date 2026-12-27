/**
 * /api/social — notifications d'interactions sur les publications et vidéos
 * (like, commentaire, partage, repost). Appelé avec action = "notify_interaction".
 * + demandes d'ami (friend_request) et acceptations (friend_accepted).
 * + action "comment" : insertion serveur du commentaire + notification.
 * + actions "get_preferences" / "save_preferences" : préférences de notification
 *   de l'utilisateur connecté (table notification_preferences). Le client ne
 *   touche plus à cette table directement ; l'identité vient toujours du JWT.
 * + actions "save_push_token" / "delete_push_token" : jetons push de l'appareil
 *   (RPC upsert_push_token / table push_tokens), toujours pour l'utilisateur du JWT.
 * + action "story_published" : notifie (liste + push) les abonnés et amis de l'auteur
 *   qu'il vient de publier une story. Identité = JWT.
 * + action "message_sent" : vérifie un message persistant et notifie son destinataire
 *   (liste + push), sans jamais transmettre son contenu chiffré.
 * + balayage des Stories programmées par le worker cron de confiance.
 * Les simples abonnements sont notifiés par le trigger SQL on_follow_created : pas géré ici.
 *
 * Le destinataire est TOUJOURS déterminé côté serveur (auteur du contenu), jamais
 * pris tel quel depuis le client. Chaque interaction est vérifiée quand c'est possible,
 * puis : 1) ligne dans `notifications` (liste dans l'appli), 2) push (FCM / Web Push).
 */
import { createClient } from "@supabase/supabase-js";
import crypto from "node:crypto";
import {
  applyCors,
  getAdminClient,
  requireUser,
  rateLimitAsync,
} from "./_shared.js";
import { sendPushToUsers } from "./_lib/push.js";
import { normalizeSoundId } from "./_lib/push-sounds.js";
import {
  buildInteractionNotificationKey,
  insertNotificationOnce,
  insertNotificationsOnce,
} from "./_lib/notification-idempotency.js";
import { interactionHappened } from "./_lib/notification-interactions.js";
import spaceFilesHandler from "./_lib/space-files-handler.js";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const MAX_COMMENT_LEN = 2000;

// type en base (compris par NotificationDrawer) + verbe pour le push
const CONTENT_TYPES = {
  post: {
    like: { type: "like", verb: "a aimé votre publication" },
    comment: { type: "comment", verb: "a commenté votre publication" },
    share: { type: "share", verb: "a partagé votre publication" },
    repost: { type: "repost", verb: "a républié votre publication" },
  },
  video: {
    like: { type: "video_like", verb: "a aimé votre vidéo" },
    comment: { type: "video_comment", verb: "a commenté votre vidéo" },
    share: { type: "video_share", verb: "a partagé votre vidéo" },
    repost: { type: "video_repost", verb: "a reposté votre vidéo" },
  },
  user: {
    friend_request: {
      type: "friend_request",
      verb: "vous a envoyé une demande d'ami",
    },
    friend_accepted: {
      type: "friend_accepted",
      verb: "a accepté votre demande d'ami",
    },
  },
};

const REPLY_RULES = {
  post: { type: "comment_reply", verb: "a répondu à votre commentaire" },
  video: { type: "video_comment_reply", verb: "a répondu à votre commentaire" },
};

/** Prévient l'auteur du commentaire visé, puis celui du contenu (jamais deux fois). */
async function notifyComment(admin, { actorId, ownerId, parentAuthorId, contentType, contentId, commentId, text }) {
  const targets = [];
  if (parentAuthorId && parentAuthorId !== actorId) {
    targets.push([parentAuthorId, REPLY_RULES[contentType], `comment-reply:${contentType}:${commentId}`]);
  }
  if (ownerId && ownerId !== actorId && ownerId !== parentAuthorId) {
    targets.push([ownerId, CONTENT_TYPES[contentType].comment, `comment:${contentType}:${commentId}`]);
  }
  await Promise.all(targets.map(([recipientId, rule, idempotencyKey]) =>
    insertNotificationAndPush(admin, {
      recipientId,
      actorId,
      rule,
      sourceId: contentId,
      idempotencyKey,
      preview: clip(text.replace(/^\[vocal\]\s+\S+\s*/, "") || "🎤 Message vocal", 120),
      contentType,
      targetId: contentId,
    }).catch((err) => console.warn("[social] comment notify", err?.message || err))
  ));
}

function clip(value, max) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function isUuid(value) {
  return typeof value === "string" && UUID_RE.test(value);
}

const VOICE_PLACEHOLDER = "🎤 Message vocal";

/** Retire les caractères de contrôle et invisibles, limite les sauts de ligne. */
function sanitizeComment(value) {
  if (typeof value !== "string") return "";
  return value
    .normalize("NFC")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B\u200E\u200F\u202A-\u202E\u2060\uFEFF]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_COMMENT_LEN);
}

/** Anti-spam par membre. Renvoie une réponse d'erreur, ou null si tout va bien. */
async function limitComments(req, userId, key, max = 12) {
  const limiter = await rateLimitAsync(req, { key: `${key}-${userId}`, max, windowMs: 60_000 });
  if (limiter.ok) return null;
  if (limiter.status === 429) {
    return { status: 429, body: { ok: false, error: "Tu commentes trop vite. Réessaie dans un instant." } };
  }
  return { status: limiter.status, body: limiter.body };
}

async function loadContent(admin, contentType, id) {
  const table = contentType === "post" ? "posts" : "videos";
  const columns =
    contentType === "post" ? "author_id, text, audience" : "author_id, title, description, visibility";
  const { data, error } = await admin
    .from(table)
    .select(columns)
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("[social] loadContent", table, error.message || error);
    return null;
  }
  if (!data) return null;
  const text =
    contentType === "post" ? data.text : data.title || data.description;
  return {
    authorId: data.author_id,
    audience: data.audience || "public",
    visibility: data.visibility || "public",
    preview: clip(text, 120),
  };
}

/** Blocage dans un sens ou l'autre : aucune notification. */
async function isBlocked(admin, a, b) {
  const { data, error } = await admin
    .from("user_blocks")
    .select("blocker_id")
    .or(`and(blocker_id.eq.${a},blocked_id.eq.${b}),and(blocker_id.eq.${b},blocked_id.eq.${a})`)
    .limit(1);
  if (error) {
    console.warn("[social] user_blocks", error.message || error);
    throw error;
  }
  return Boolean(data?.length);
}

async function excludeBlockedRecipients(admin, actorId, candidates) {
  const userIds = [...new Set(candidates)].filter((id) => id && id !== actorId);
  if (!userIds.length) return [];

  const blocked = new Set();
  const batches = [];
  for (let i = 0; i < userIds.length; i += 200) batches.push(userIds.slice(i, i + 200));
  // Limiter la concurrence tout en évitant une requête par destinataire.
  for (let i = 0; i < batches.length; i += 5) {
    await Promise.all(batches.slice(i, i + 5).map(async (batch) => {
      const [outgoing, incoming] = await Promise.all([
        admin.from("user_blocks").select("blocked_id")
          .eq("blocker_id", actorId).in("blocked_id", batch),
        admin.from("user_blocks").select("blocker_id")
          .eq("blocked_id", actorId).in("blocker_id", batch),
      ]);
      if (outgoing.error) throw outgoing.error;
      if (incoming.error) throw incoming.error;
      for (const row of outgoing.data || []) blocked.add(row.blocked_id);
      for (const row of incoming.data || []) blocked.add(row.blocker_id);
    }));
  }
  return userIds.filter((id) => !blocked.has(id));
}

async function insertNotificationAndPush(admin, {
  recipientId,
  actorId,
  rule,
  sourceId,
  idempotencyKey,
  preview,
  contentType,
  targetId,
}) {
  if (await isBlocked(admin, actorId, recipientId)) return false;

  const { data: actor } = await admin
    .from("profiles")
    .select("display_name, handle")
    .eq("id", actorId)
    .maybeSingle();
  const actorName =
    clip(actor?.display_name, 40) ||
    (actor?.handle ? `@${String(actor.handle).replace(/^@/, "")}` : "Quelqu'un");

  const row = {
    user_id: recipientId,
    actor_id: actorId,
    type: rule.type,
    source_id: sourceId,
    idempotency_key: idempotencyKey,
    message: `${actorName} ${rule.verb}`,
  };

  const inserted = await insertNotificationOnce(admin, {
    ...row,
    preview: preview || null,
  });
  // Déjà notifié (like retiré puis remis, double appel) : pas de second push.
  if (!inserted.inserted) return false;

  const openComments = rule.type.includes("comment") ? "&comments=1" : "";
  const url =
    contentType === "video"
      ? `/?video=${encodeURIComponent(targetId)}${openComments}`
      : contentType === "post"
        ? `/?post=${encodeURIComponent(targetId)}${openComments}`
        : `/?open_profile=${encodeURIComponent(actorId)}`;

  // Envoi du Push avec instruction explicite du son BAARO
  await sendPushToUsers(admin, {
    userIds: [recipientId],
    title: actorName,
    body: preview ? `${rule.verb} : « ${preview} »` : rule.verb,
    url,
    category: "social",
    tag: `social-${rule.type}-${sourceId}`,
    sound: "baaro_pulse.mp3",
    idempotencyKey: `notification:${idempotencyKey}`,
    data: { 
      type: rule.type, 
      source_id: sourceId, 
      actor_id: actorId, 
      sound: "baaro_pulse.mp3" 
    },
  }).catch((err) => console.warn("[social] push", err?.message || err));
  return inserted.inserted;
}

/** Alerte d'essai envoyée aux appareils du membre lui-même. */
async function handlePushTest(admin, user, req) {
  const limiter = await rateLimitAsync(req, { key: `push-test-${user.id}`, max: 3, windowMs: 60_000 });
  if (!limiter.ok) {
    return limiter.status === 429
      ? { status: 429, body: { ok: false, error: "Trop d'essais. Réessayez dans une minute." } }
      : { status: limiter.status, body: limiter.body };
  }

  const result = await sendPushToUsers(admin, {
    userIds: [user.id],
    title: "BAARO",
    body: "Alerte d'essai : les notifications fonctionnent.",
    url: "/",
    category: "message",
    tag: "push-test",
    sound: "baaro_pulse.mp3",
    idempotencyKey: `push-test:${user.id}:${Date.now()}`,
    data: { type: "push_test" },
  });

  if (!result?.ok) {
    return { status: 503, body: { ok: false, error: result?.error || "Envoi impossible." } };
  }
  if (result.deliveryStatus === "skipped") {
    return {
      status: 409,
      body: { ok: false, error: "Aucun appareil enregistré, ou alertes de messages coupées pour votre compte." },
    };
  }
  return { status: 200, body: { ok: true } };
}

async function handleNotifyInteraction(admin, user, body) {
  const contentType = String(body.content_type || "").toLowerCase();
  const interactionType = String(body.interaction_type || "").toLowerCase();
  const rule = CONTENT_TYPES[contentType]?.[interactionType];
  if (!rule) {
    return { status: 400, body: { ok: false, error: "Type d'interaction invalide" } };
  }

  const targetId = String(
    body.target_id || body.content_id || body.recipient_id || ""
  );
  if (!targetId || !isUuid(targetId)) {
    return { status: 400, body: { ok: false, error: "Cible invalide" } };
  }

  let recipientId;
  let preview = "";
  let sourceId = targetId;

  if (contentType === "user") {
    recipientId = targetId;
    sourceId = user.id;
  } else {
    const content = await loadContent(admin, contentType, targetId);
    if (!content?.authorId) {
      return { status: 404, body: { ok: false, error: "Contenu introuvable" } };
    }
    recipientId = content.authorId;
    preview = content.preview;
  }

  if (recipientId === user.id) {
    return {
      status: 200,
      body: { ok: true, notified: false, reason: "self" },
    };
  }

  const eventId = String(body.comment_id || body.event_id || "");
  const happened = await interactionHappened(admin, {
    contentType,
    interactionType,
    actorId: user.id,
    targetId,
    recipientId,
    eventId,
  });
  if (!happened) {
    return {
      status: 409,
      body: { ok: false, error: "Interaction non constatée" },
    };
  }

  const idempotencyKey =
    interactionType === "comment" && isUuid(eventId)
      ? `comment:${contentType}:${eventId}`
      : buildInteractionNotificationKey({
            type: rule.type,
            recipientId,
            actorId: user.id,
            sourceId,
            eventKey: contentType === "user" ? new Date().toISOString().slice(0, 10) : "",
          });

  const inserted = await insertNotificationAndPush(admin, {
    recipientId,
    actorId: user.id,
    rule,
    sourceId,
    idempotencyKey,
    preview,
    contentType,
    targetId,
  });

  return {
    status: 200,
    body: {
      ok: true,
      notified: inserted,
      ...(inserted ? {} : { reason: "duplicate" }),
    },
  };
}

async function handleMessageSent(admin, user, body) {
  const messageId = String(body.message_id || "");
  if (!isUuid(messageId)) {
    return { status: 400, body: { ok: false, error: "Message invalide" } };
  }

  // Le destinataire et la conversation sont toujours relus en base : aucune
  // identité fournie par le client n'est utilisée pour cibler une notification.
  const { data: message, error: messageError } = await admin
    .from("messages")
    .select("id, sender_id, recipient_id, conversation_id")
    .eq("id", messageId)
    .maybeSingle();
  if (messageError) throw messageError;
  if (!message || message.sender_id !== user.id || !message.recipient_id) {
    return { status: 404, body: { ok: false, error: "Message introuvable" } };
  }
  if (message.recipient_id === user.id) {
    return { status: 200, body: { ok: true, notified: false, reason: "self" } };
  }

  const { data: conversation, error: conversationError } = await admin
    .from("conversations")
    .select("user1_id, user2_id")
    .eq("id", message.conversation_id)
    .maybeSingle();
  if (conversationError) throw conversationError;
  const participants = [conversation?.user1_id, conversation?.user2_id];
  if (
    !conversation ||
    !participants.includes(user.id) ||
    !participants.includes(message.recipient_id)
  ) {
    return { status: 403, body: { ok: false, error: "Conversation invalide" } };
  }

  const { data: actor } = await admin
    .from("profiles")
    .select("display_name, handle")
    .eq("id", user.id)
    .maybeSingle();
  const actorName =
    clip(actor?.display_name, 40) ||
    (actor?.handle ? `@${String(actor.handle).replace(/^@/, "")}` : "Quelqu'un");

  if (await isBlocked(admin, user.id, message.recipient_id)) {
    return { status: 200, body: { ok: true, notified: false, reason: "blocked" } };
  }

  // Sourdine du destinataire : ni notification ni push (le message reste non lu).
  const { data: pref, error: prefError } = await admin
    .from("conversation_prefs")
    .select("muted")
    .eq("user_id", message.recipient_id)
    .eq("conversation_id", message.conversation_id)
    .maybeSingle();
  if (prefError) console.warn("[social] sourdine :", prefError.message);
  if (pref?.muted) {
    return { status: 200, body: { ok: true, notified: false, reason: "muted" } };
  }

  const idempotencyKey = `message:${message.id}`;
  const insertion = await insertNotificationOnce(admin, {
    user_id: message.recipient_id,
    actor_id: user.id,
    type: "message",
    source_id: message.conversation_id,
    idempotency_key: idempotencyKey,
    message: `${actorName} vous a envoyé un message`,
  });

  const { count: unread } = await admin
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", message.conversation_id)
    .eq("recipient_id", message.recipient_id)
    .is("read_at", null)
    .is("deleted_at", null);

  const pushResult = await sendPushToUsers(admin, {
    userIds: [message.recipient_id],
    title: actorName,
    body: unread > 1 ? `${unread} nouveaux messages` : "Vous avez reçu un nouveau message",
    url: `/?open_message=1&conversation=${encodeURIComponent(message.conversation_id)}`,
    category: "message",
    idempotencyKey: `notification:${idempotencyKey}`,
    tag: `message-${message.conversation_id}`,
    sound: "baaro_pulse.mp3",
    data: {
      type: "message",
      badge_count: unread || 1,
      message_id: message.id,
      conversation_id: message.conversation_id,
      actor_id: user.id,
    },
  });

  if (!pushResult?.ok) {
    console.warn("[social] Push message à réessayer :", pushResult?.error);
    return {
      status: 503,
      body: {
        ok: false,
        notification_saved: true,
        retryable: true,
        error: "Message enregistré, notification push à réessayer.",
      },
    };
  }

  return {
    status: 200,
    body: {
      ok: true,
      notified: insertion.inserted,
      ...(insertion.inserted ? {} : { reason: "duplicate" }),
    },
  };
}

const MENTION_RE = /(^|[^\w@.])@([a-z0-9_.]{3,30})/gi;
const MENTION_RULES = {
  post: { type: "comment_mention", verb: "vous a mentionné dans un commentaire" },
  video: { type: "video_comment_mention", verb: "vous a mentionné dans un commentaire" },
};

function extractMentions(text) {
  const found = new Set();
  const clean = String(text || "").replace(/^\[vocal\]\s+\S+/, "").replace(/https?:\/\/\S+/gi, " ");
  for (const match of clean.matchAll(MENTION_RE)) {
    found.add(match[2].toLowerCase().replace(/\.+$/, ""));
    if (found.size >= 5) break;
  }
  return [...found].filter((handle) => handle.length >= 3);
}

async function notifyMentions(admin, { actorId, contentType, contentId, commentId, text, skip = [] }) {
  const handles = extractMentions(text);
  if (!handles.length) return;
  const { data, error } = await admin
    .from("profiles")
    .select("id, handle")
    .or(handles.map((handle) => `handle.ilike.@${handle}`).join(","));
  if (error) throw error;
  const excluded = new Set([actorId, ...skip].filter(Boolean));
  const ids = [...new Set((data || []).map((row) => row.id))].filter((id) => !excluded.has(id));
  const recipients = await excludeBlockedRecipients(admin, actorId, ids);
  await Promise.all(recipients.map((recipientId) =>
    insertNotificationAndPush(admin, {
      recipientId,
      actorId,
      rule: MENTION_RULES[contentType],
      sourceId: contentId,
      idempotencyKey: `comment-mention:${contentType}:${commentId}:${recipientId}`,
      preview: clip(text, 120),
      contentType,
      targetId: contentId,
    }).catch((err) => console.warn("[social] mention notify", err?.message || err))
  ));
}

async function moderateComment(text, contentType) {
  const baseUrl = process.env.BAARO_PYTHON_URL;
  const secret = process.env.BAARO_PYTHON_SECRET;
  if (!baseUrl || !secret) return { action: "review", unavailable: true };

  const payload = JSON.stringify({
    task: "text.moderate",
    // Le moteur Python n'accepte que text/language.
    input: { text },
  });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = crypto
    .createHmac("sha256", secret)
    .update(timestamp + "." + payload)
    .digest("hex");

  const response = await fetch(
    baseUrl.replace(/\/+$/, "") + "/v1/process",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-BAARO-Timestamp": timestamp,
        "X-BAARO-Signature": signature,
      },
      body: payload,
      signal: AbortSignal.timeout(18000),
    }
  );

  if (!response.ok) throw new Error("Python moderation HTTP " + response.status);
  const data = await response.json();
  const decision = data?.result;
  if (!data?.success || !["allow", "review", "block"].includes(decision?.action)) {
    throw new Error("Invalid Python moderation response");
  }
  return decision;
}

async function handleComment(admin, user, body, req) {
  const limited = await limitComments(req, user.id, "comment");
  if (limited) return limited;

  const audioUrl = body.video_id && typeof body.audio_url === "string" ? body.audio_url : "";
  const typed = sanitizeComment(body.text);
  const text = typed || (audioUrl ? VOICE_PLACEHOLDER : "");
  if (!text) {
    return { status: 400, body: { ok: false, error: "Commentaire vide" } };
  }

  const postId = body.post_id;
  const videoId = body.video_id;

  if (postId && videoId) {
    return {
      status: 400,
      body: { ok: false, error: "Fournir post_id ou video_id, pas les deux" },
    };
  }

  if (!isUuid(postId) && !isUuid(videoId)) {
    return { status: 400, body: { ok: false, error: "post_id ou video_id UUID requis" } };
  }

  const contentType = isUuid(postId) ? "post" : "video";
  const contentId = isUuid(postId) ? postId : videoId;
  const content = await loadContent(admin, contentType, contentId);
  if (!content?.authorId) {
    return { status: 404, body: { ok: false, error: "Publication introuvable" } };
  }
  if (content.authorId !== user.id && await isBlocked(admin, user.id, content.authorId)) {
    return { status: 403, body: { ok: false, error: "Cette interaction n'est pas autorisée" } };
  }

  // La clé serveur ignore les règles de la base : on revérifie la visibilité.
  if (contentType === "video" && content.authorId !== user.id &&
      !["public", "unlisted"].includes(content.visibility)) {
    let allowed = false;
    if (content.visibility === "followers") {
      const { data: follow } = await admin
        .from("follows")
        .select("follower_id")
        .eq("follower_id", user.id)
        .eq("followed_id", content.authorId)
        .eq("status", "accepted")
        .limit(1);
      allowed = Boolean(follow?.length);
    }
    if (!allowed) {
      return { status: 404, body: { ok: false, error: "Publication introuvable" } };
    }
  }

  // Le client service-role contourne la RLS : vérifier les publications payantes côté serveur.
  if (contentType === "post" && content.authorId !== user.id && content.audience !== "public") {
    const { data: subscription, error: subscriptionError } = await admin
      .from("creator_subscriptions")
      .select("id")
      .eq("creator_id", content.authorId)
      .eq("subscriber_id", user.id)
      .eq("status", "active")
      .gt("current_period_end", new Date().toISOString())
      .limit(1);
    if (subscriptionError) {
      console.error("[social] comment.post_visibility", subscriptionError.message || subscriptionError);
      return { status: 503, body: { ok: false, error: "Impossible de vérifier l'accès à cette publication." } };
    }
    if (!subscription?.length) {
      return { status: 404, body: { ok: false, error: "Publication introuvable" } };
    }
  }

  // Refuser uniquement les cas graves avec un niveau de confiance élevé.
  // Les cas ambigus restent publiables.
  try {
    const decision = await moderateComment(text, isUuid(postId) ? "post" : "video");
    if (decision.action === "block" && Number(decision.confidence) >= 0.9) {
      return {
        status: 422,
        body: {
          ok: false,
          error: "Ce commentaire ne respecte pas les règles de sécurité de BAARO.",
          moderation: {
            action: "block",
            categories: Array.isArray(decision.categories) ? decision.categories : [],
          },
        },
      };
    }
  } catch (error) {
    // Une panne IA ne bloque pas tous les commentaires.
    console.warn("[social] moderation unavailable", error?.message || error);
  }

  // Réponse à un commentaire : le parent doit appartenir au même contenu.
  const table = contentType === "post" ? "comments" : "video_comments";
  const foreignKey = contentType === "post" ? "post_id" : "video_id";
  // Ne jamais transformer silencieusement une réponse invalide en commentaire racine.
  const rawParentId = body.parent_comment_id;
  if (rawParentId !== undefined && rawParentId !== null && rawParentId !== "" && !isUuid(rawParentId)) {
    return { status: 400, body: { ok: false, error: "Identifiant du commentaire parent invalide." } };
  }
  const parentId = rawParentId || null;
  let parentAuthorId = null;
  if (parentId) {
    const { data: parent, error: parentError } = await admin
      .from(table)
      .select("id, author_id")
      .eq("id", parentId)
      .eq(foreignKey, contentId)
      .maybeSingle();
    if (parentError) {
      console.error("[social] comment.parent", parentError.message || parentError);
      return { status: 503, body: { ok: false, error: "Impossible de vérifier la réponse." } };
    }
    if (!parent) {
      return { status: 400, body: { ok: false, error: "Le commentaire auquel tu réponds n'existe plus." } };
    }
    parentAuthorId = parent.author_id;
    if (parentAuthorId && parentAuthorId !== user.id && parentAuthorId !== content.authorId &&
        await isBlocked(admin, user.id, parentAuthorId)) {
      return { status: 403, body: { ok: false, error: "Cette interaction n'est pas autorisée" } };
    }
  }

  // Double envoi (réseau lent, double appui) : le même texte dans la minute est refusé.
  if (typed) {
    const { data: duplicate, error: duplicateError } = await admin
      .from(table)
      .select("id")
      .eq(foreignKey, contentId)
      .eq("author_id", user.id)
      .eq(contentType === "post" ? "text" : "content", text)
      .gte("created_at", new Date(Date.now() - 60_000).toISOString())
      .limit(1);
    if (duplicateError) {
      console.warn("[social] comment.duplicate", duplicateError.message || duplicateError);
    } else if (duplicate?.length) {
      return { status: 409, body: { ok: false, error: "Commentaire déjà envoyé." } };
    }
  }

  // Un vocal doit avoir été envoyé par ce membre dans le dossier "comments".
  const voiceUrl = contentType === "video" ? audioUrl : /^\[vocal\]\s+(\S+)/.exec(text)?.[1] || "";
  if (voiceUrl) {
    const { data: asset, error: assetError } = await admin
      .from("media_assets")
      .select("id")
      .eq("owner_id", user.id)
      .eq("folder", "comments")
      .eq("public_url", voiceUrl)
      .limit(1);
    if (assetError || !asset?.length) {
      return { status: 400, body: { ok: false, error: "Vocal introuvable. Réenregistre-le." } };
    }
  }

  const row = {
    [foreignKey]: contentId,
    author_id: user.id,
    ...(contentType === "post" ? { text } : { content: text }),
    ...(parentId ? { parent_comment_id: parentId } : {}),
  };
  if (contentType === "video" && voiceUrl) {
    row.audio_url = voiceUrl;
    row.audio_seconds = Math.min(120, Math.max(1, Math.round(Number(body.audio_seconds)) || 1));
  }

  const { data, error } = await admin.from(table).insert(row).select("id").single();
  if (error) {
    console.error(`[social] comment.${contentType}`, error.message || error);
    return { status: 500, body: { ok: false, error: "Impossible d'enregistrer le commentaire" } };
  }

  await notifyComment(admin, {
    actorId: user.id,
    ownerId: content.authorId,
    parentAuthorId,
    contentType,
    contentId,
    commentId: data.id,
    text,
  });

  // Mentions : seulement sur du contenu public, jamais deux fois la même personne.
  const publicContent = contentType === "post"
    ? (content.audience || "public") === "public"
    : ["public", "unlisted"].includes(content.visibility);
  if (publicContent && typed) {
    await notifyMentions(admin, {
      actorId: user.id,
      contentType,
      contentId,
      commentId: data.id,
      text: typed,
      skip: [content.authorId, parentAuthorId],
    }).catch((err) => console.warn("[social] mentions", err?.message || err));
  }

  return { status: 200, body: { ok: true, comment_id: data.id } };
}

/** Modification d'un commentaire (publication ou vidéo) : modérée, le vocal est conservé. */
async function handleEditComment(admin, user, body, req) {
  const commentId = body.comment_id;
  if (!isUuid(commentId)) {
    return { status: 400, body: { ok: false, error: "Commentaire invalide" } };
  }
  const limited = await limitComments(req, user.id, "comment-edit");
  if (limited) return limited;

  const isVideo = body.kind === "video";
  const column = isVideo ? "content" : "text";
  const commentsTable = () => (isVideo ? admin.from("video_comments") : admin.from("comments"));
  const { data: comment, error: readError } = await commentsTable()
    .select(isVideo ? "id, author_id, content, audio_url" : "id, author_id, text")
    .eq("id", commentId)
    .maybeSingle();
  if (readError) {
    console.error("[social] comment.edit.read", readError.message || readError);
    return { status: 503, body: { ok: false, error: "Modification impossible pour le moment." } };
  }
  if (!comment || comment.author_id !== user.id) {
    return { status: 404, body: { ok: false, error: "Commentaire introuvable" } };
  }

  const voiceLine = isVideo ? "" : /^\[vocal\]\s+\S+/.exec(comment.text || "")?.[0] || "";
  const hasVoice = isVideo ? Boolean(comment.audio_url) : Boolean(voiceLine);
  const caption = sanitizeComment(body.text);
  if (!caption && !hasVoice) {
    return { status: 400, body: { ok: false, error: "Commentaire vide" } };
  }
  if (caption) {
    try {
      const decision = await moderateComment(caption, isVideo ? "video" : "post");
      if (decision.action === "block" && Number(decision.confidence) >= 0.9) {
        return { status: 422, body: { ok: false, error: "Ce commentaire ne respecte pas les règles de sécurité de BAARO." } };
      }
    } catch (error) {
      console.warn("[social] moderation unavailable", error?.message || error);
    }
  }

  const text = isVideo
    ? caption || VOICE_PLACEHOLDER
    : [voiceLine, caption].filter(Boolean).join("\n").slice(0, MAX_COMMENT_LEN);
  const { error } = await commentsTable()
    .update({ [column]: text, updated_at: new Date().toISOString() })
    .eq("id", commentId)
    .eq("author_id", user.id);
  if (error) {
    console.error("[social] comment.edit", error.message || error);
    return { status: 500, body: { ok: false, error: "Modification impossible" } };
  }
  return { status: 200, body: { ok: true } };
}

/** Épingle ou désépingle un commentaire : réservé à l'auteur de la publication ou de la vidéo. */
async function handlePinComment(admin, user, body, req) {
  const kind = body.kind === "video" ? "video" : body.kind === "post" ? "post" : "";
  if (!kind || !isUuid(body.comment_id)) {
    return { status: 400, body: { ok: false, error: "Commentaire invalide" } };
  }
  const limited = await limitComments(req, user.id, "comment-pin", 20);
  if (limited) return limited;

  const table = kind === "post" ? "comments" : "video_comments";
  const foreignKey = kind === "post" ? "post_id" : "video_id";
  const { data: comment, error } = await admin
    .from(table)
    .select(`id, ${foreignKey}, parent_comment_id`)
    .eq("id", body.comment_id)
    .maybeSingle();
  if (error) {
    console.error("[social] comment.pin.read", error.message || error);
    return { status: 503, body: { ok: false, error: "Action impossible pour le moment." } };
  }
  if (!comment) return { status: 404, body: { ok: false, error: "Commentaire introuvable" } };

  const content = await loadContent(admin, kind, comment[foreignKey]);
  if (!content?.authorId || content.authorId !== user.id) {
    return { status: 403, body: { ok: false, error: "Seul l'auteur peut épingler un commentaire." } };
  }

  const pinned = body.pinned !== false;
  if (pinned && comment.parent_comment_id) {
    return { status: 400, body: { ok: false, error: "Seul un commentaire principal peut être épinglé." } };
  }
  if (pinned) {
    const { error: clearError } = await admin
      .from(table)
      .update({ is_pinned: false })
      .eq(foreignKey, comment[foreignKey])
      .eq("is_pinned", true);
    if (clearError) {
      console.error("[social] comment.pin.clear", clearError.message || clearError);
      return { status: 500, body: { ok: false, error: "Épinglage impossible" } };
    }
  }
  const { error: updateError } = await admin.from(table).update({ is_pinned: pinned }).eq("id", comment.id);
  if (updateError) {
    // Les index uniques empêchent plusieurs commentaires épinglés.
    if (updateError.code === "23505") {
      return {
        status: 409,
        body: {
          ok: false,
          error: "Un autre commentaire vient d'être épinglé. Actualise le fil puis réessaie.",
          conflict: "comment_already_pinned",
        },
      };
    }
    console.error("[social] comment.pin", updateError.message || updateError);
    return { status: 500, body: { ok: false, error: "Épinglage impossible" } };
  }
  return { status: 200, body: { ok: true, pinned } };
}

/** Prévient l'auteur d'un commentaire qu'il a été aimé (une seule fois par membre). */
async function handleCommentLiked(admin, user, body, req) {
  const kind = body.kind === "video" ? "video" : body.kind === "post" ? "post" : "";
  if (!kind || !isUuid(body.comment_id)) {
    return { status: 400, body: { ok: false, error: "Commentaire invalide" } };
  }
  const limited = await limitComments(req, user.id, "comment-like-notify", 40);
  if (limited) return limited;

  const table = kind === "post" ? "comments" : "video_comments";
  const foreignKey = kind === "post" ? "post_id" : "video_id";
  const textColumn = kind === "post" ? "text" : "content";
  const { data: comment, error } = await admin
    .from(table)
    .select(`id, author_id, ${foreignKey}, ${textColumn}`)
    .eq("id", body.comment_id)
    .maybeSingle();
  if (error) {
    console.error("[social] comment.like.read", error.message || error);
    return { status: 503, body: { ok: false, error: "Action impossible pour le moment." } };
  }
  if (!comment) return { status: 404, body: { ok: false, error: "Commentaire introuvable" } };
  if (comment.author_id === user.id) return { status: 200, body: { ok: true, notified: false, reason: "self" } };

  // Le « j'aime » doit réellement exister.
  const { data: like, error: likeError } = await admin
    .from(kind === "post" ? "comment_likes" : "video_comment_likes")
    .select("comment_id")
    .eq("comment_id", comment.id)
    .eq("user_id", user.id)
    .limit(1);
  if (likeError) {
    console.error("[social] comment.like.check", likeError.message || likeError);
    return { status: 503, body: { ok: false, error: "Action impossible pour le moment." } };
  }
  if (!like?.length) return { status: 409, body: { ok: false, error: "Interaction non constatée" } };

  const notified = await insertNotificationAndPush(admin, {
    recipientId: comment.author_id,
    actorId: user.id,
    rule: {
      type: kind === "post" ? "comment_like" : "video_comment_like",
      verb: "a aimé votre commentaire",
    },
    sourceId: comment[foreignKey],
    idempotencyKey: `comment-like:${kind}:${comment.id}:${user.id}`,
    preview: clip(String(comment[textColumn] || "").replace(/^\[vocal\]\s+\S+\s*/, "") || VOICE_PLACEHOLDER, 120),
    contentType: kind,
    targetId: comment[foreignKey],
  });
  return { status: 200, body: { ok: true, notified } };
}

async function notifyStoryAudience(admin, authorId, storyId) {
  const { data: story, error: storyError } = await admin
    .from("stories")
    .select("visibility, deleted_at")
    .eq("id", storyId)
    .maybeSingle();
  if (storyError) throw storyError;
  if (!story || story.deleted_at) return { notified: false, reason: "no_story" };

  const { data: rows, error } = await admin
    .from("follows")
    .select("follower_id")
    .eq("followed_id", authorId)
    .eq("status", "accepted")
    .limit(5000);
  if (error) throw error;

  let userIds = [
    ...new Set((rows || []).map((r) => r.follower_id)),
  ].filter((id) => id && id !== authorId);

  // Story « amis proches » : seuls ses membres sont prévenus.
  if (story.visibility === "close_friends") {
    const { data: close, error: closeError } = await admin
      .from("story_close_friends")
      .select("member_id")
      .eq("owner_id", authorId);
    if (closeError) throw closeError;
    userIds = (close || []).map((r) => r.member_id);
  }
  userIds = await excludeBlockedRecipients(admin, authorId, userIds);
  if (!userIds.length) return { notified: false, reason: "no_audience" };

  const { data: actor } = await admin
    .from("profiles")
    .select("display_name, handle")
    .eq("id", authorId)
    .maybeSingle();
  const name =
    clip(actor?.display_name, 40) ||
    (actor?.handle ? `@${String(actor.handle).replace(/^@/, "")}` : "Quelqu'un");

  let insertedCount = 0;
  // 200 × 5 appareils max = sous la limite de 1000 lignes de Supabase.
  for (let i = 0; i < userIds.length; i += 200) {
    const chunk = userIds.slice(i, i + 200);
    const notificationRows = chunk.map((uid) => ({
        user_id: uid,
        actor_id: authorId,
        type: "new_story",
        source_id: storyId,
        idempotency_key: `story:${storyId}:${authorId}:${uid}`,
        message: `${name} a publié une nouvelle story`,
      }));
    const inserted = await insertNotificationsOnce(admin, notificationRows);
    insertedCount += inserted.length;

    // Envoi du Push story avec instruction explicite du son BAARO
    await sendPushToUsers(admin, {
      userIds: chunk,
      title: name,
      body: "a publié une nouvelle story",
      url: `/?story=${encodeURIComponent(storyId)}`,
      category: "social",
      idempotencyKey: `notification:story:${storyId}:${authorId}`,
      tag: `story-${storyId}`,
      sound: "baaro_pulse.mp3",
      data: { 
        type: "new_story", 
        source_id: storyId, 
        actor_id: authorId, 
        sound: "baaro_pulse.mp3" 
      },
    }).catch((err) => console.warn("[social] story push", err?.message || err));
  }

  return {
    notified: insertedCount > 0,
    count: userIds.length,
    ...(insertedCount ? {} : { reason: "duplicate" }),
  };
}

async function handleDebateStarted(admin, user, body) {
  const roomId = String(body.room_id || body.roomId || "").trim();
  if (!isUuid(roomId)) {
    return { status: 400, body: { ok: false, error: "room_id UUID requis" } };
  }

  const { data: room, error: roomError } = await admin
    .from("debate_rooms")
    .select("id, host_id, invite_code, title, topic, mode, status")
    .eq("id", roomId)
    .maybeSingle();

  if (roomError) throw roomError;
  if (!room) {
    return { status: 404, body: { ok: false, error: "Débat introuvable" } };
  }
  if (room.host_id !== user.id) {
    return { status: 403, body: { ok: false, error: "Action réservée à l'hôte" } };
  }
  if (room.status !== "active") {
    return { status: 409, body: { ok: false, error: "Ce débat n'est pas actif" } };
  }

  const type = room.mode === "text" ? "new_debate" : "new_live";
  const [followersResult, friendsOutResult, friendsInResult] = await Promise.all([
    admin
      .from("follows")
      .select("follower_id")
      .eq("followed_id", user.id)
      .eq("status", "accepted")
      .limit(5000),
    admin
      .from("follows")
      .select("followed_id")
      .eq("follower_id", user.id)
      .eq("is_friend", true)
      .eq("status", "accepted")
      .limit(5000),
    admin
      .from("follows")
      .select("follower_id")
      .eq("followed_id", user.id)
      .eq("is_friend", true)
      .eq("status", "accepted")
      .limit(5000),
  ]);

  if (followersResult.error) throw followersResult.error;
  if (friendsOutResult.error) throw friendsOutResult.error;
  if (friendsInResult.error) throw friendsInResult.error;

  const audience = [
    ...(followersResult.data || []).map((row) => row.follower_id),
    ...(friendsOutResult.data || []).map((row) => row.followed_id),
    ...(friendsInResult.data || []).map((row) => row.follower_id),
  ];
  const userIds = await excludeBlockedRecipients(admin, user.id, audience);
  if (!userIds.length) {
    return { status: 200, body: { ok: true, notified: false, reason: "no_audience" } };
  }

  const { data: actor } = await admin
    .from("profiles")
    .select("display_name, handle")
    .eq("id", user.id)
    .maybeSingle();
  const actorName =
    clip(actor?.display_name, 40) ||
    (actor?.handle ? `@${String(actor.handle).replace(/^@/, "")}` : "Quelqu'un");
  const title = clip(room.title, 100) || "Nouveau débat";
  const isLive = room.mode !== "text";
  const message = isLive
    ? `${actorName} a démarré un live : ${title}`
    : `${actorName} a démarré un débat : ${title}`;
  const url = `/?open_debate=${encodeURIComponent(room.id)}`;

  let insertedCount = 0;
  // 200 × 5 appareils max = sous la limite de 1000 lignes de Supabase.
  for (let i = 0; i < userIds.length; i += 200) {
    const chunk = userIds.slice(i, i + 200);
    const notificationRows = chunk.map((recipientId) => ({
        user_id: recipientId,
        actor_id: user.id,
        type,
        source_id: room.id,
        idempotency_key: `debate:${type}:${room.id}:${user.id}:${recipientId}`,
        message,
        preview: clip(room.topic, 120) || null,
      }));
    const inserted = await insertNotificationsOnce(admin, notificationRows);
    insertedCount += inserted.length;

    await sendPushToUsers(admin, {
      userIds: chunk,
      title: isLive ? "Live en cours" : "Nouveau débat",
      body: message,
      url,
      category: "live",
      idempotencyKey: `notification:debate:${type}:${room.id}:${user.id}`,
      tag: `debate-${room.id}`,
      sound: "baaro_pulse.mp3",
      data: {
        type,
        room_id: room.id,
        invite_code: room.invite_code || null,
        actor_name: actorName,
        actor_id: user.id,
        sound: "baaro_pulse.mp3",
      },
    }).catch((err) => console.warn("[social] debate push", err?.message || err));
  }

  return {
    status: 200,
    body: {
      ok: true,
      notified: insertedCount > 0,
      count: userIds.length,
      ...(insertedCount ? {} : { reason: "duplicate" }),
    },
  };
}

async function handleStoryPublished(admin, user, body) {
  const requestedIds = Array.isArray(body.story_ids)
    ? [...new Set(body.story_ids.map((id) => String(id)))].slice(0, 10)
    : body.story_id ? [String(body.story_id)] : null;
  if (requestedIds?.some((id) => !isUuid(id))) {
    return { status: 400, body: { ok: false, error: "story_ids invalides" } };
  }

  let query = admin.from("stories").select("id, author_id")
    .eq("author_id", user.id).is("deleted_at", null);
  if (requestedIds?.length) {
    query = query.in("id", requestedIds);
  } else {
    query = query.gte("created_at", new Date(Date.now() - 2 * 60_000).toISOString());
  }
  const { data: stories, error } = await query.order("created_at", { ascending: false });
  if (error) throw error;
  if (!stories?.length) {
    return { status: 404, body: { ok: false, error: "Story introuvable" } };
  }

  // Les anciens clients n’envoient pas d’identifiant : conserve leur comportement
  // historique (une story récente). Les publications actuelles passent le lot borné.
  const targets = requestedIds ? stories : stories.slice(0, 1);
  const results = await Promise.all(targets.map((story) =>
    notifyStoryAudience(admin, user.id, String(story.id))
  ));
  return {
    status: 200,
    body: {
      ok: true,
      notified: results.some((result) => result.notified),
      story_count: targets.length,
      results,
    },
  };
}

let lastDueSweep = 0;
async function handleDueStories(admin) {
  const now = Date.now();
  if (now - lastDueSweep < 20_000) {
    return { status: 200, body: { ok: true, skipped: true } };
  }
  lastDueSweep = now;
  const { data: due, error } = await admin
    .from("stories")
    .select("id, author_id, created_at, publish_at, expires_at")
    .lte("publish_at", new Date(now).toISOString())
    .gte("publish_at", new Date(now - 24 * 3600_000).toISOString())
    .limit(200);
  if (error) throw error;

  let notified = 0;
  for (const story of due || []) {
    const scheduledLater =
      new Date(story.publish_at).getTime() - new Date(story.created_at).getTime() > 60_000;
    if (!scheduledLater) continue;
    if (story.expires_at && new Date(story.expires_at).getTime() <= now) continue;

    try {
      const result = await notifyStoryAudience(admin, story.author_id, String(story.id));
      if (result.notified) notified += 1;
    } catch (err) {
      console.warn("[social] publish_due", story.id, err?.message || err);
    }
  }
  return { status: 200, body: { ok: true, checked: (due || []).length, notified } };
}

export async function processDueStories(admin) {
  return handleDueStories(admin);
}

const DEFAULT_PREFERENCES = {
  push_enabled: true,
  messages: true,
  social: true,
  live: true,
  earnings: true,
  marketing: false,
};
const PREFERENCE_KEYS = Object.keys(DEFAULT_PREFERENCES);

function normalizePreferences(row) {
  const source = row ? { ...row } : {};
  if (source.wallet !== undefined && source.earnings === undefined) {
    source.earnings = source.wallet;
  }
  const out = { ...DEFAULT_PREFERENCES };
  for (const key of PREFERENCE_KEYS) {
    if (typeof source[key] === "boolean") out[key] = source[key];
  }
  // Son des notifications (colonnes sound_id / sound_silent). Absentes tant
  // que la migration SQL n'est pas appliquée : on renvoie alors null.
  out.sound_id = normalizeSoundId(source.sound_id);
  out.sound_silent =
    typeof source.sound_silent === "boolean" ? source.sound_silent : false;
  return out;
}

/** Erreur Postgres/PostgREST « colonne inconnue » (migration non appliquée). */
function isMissingSoundColumnError(error) {
  if (!error) return false;
  const text = `${error.code || ""} ${error.message || ""}`;
  return (
    /42703|PGRST204/.test(text) || /sound_(id|silent)/.test(text)
  );
}

async function handleGetPreferences(admin, user) {
  const { data, error } = await admin
    .from("notification_preferences")
    .select("*")
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) {
    console.error("[social] get_preferences", error.message || error);
    return {
      status: 500,
      body: { ok: false, error: "Préférences indisponibles" },
    };
  }
  return {
    status: 200,
    body: {
      ok: true,
      data: {
        user_id: user.id,
        ...normalizePreferences(data),
        ...(data ? contextPatch(data) : {}),
      },
    },
  };
}

/** Langue, fuseau et heures calmes (migration 20261130000000). */
function contextPatch(patch) {
  const out = {};
  if (/^[a-z]{2,3}$/.test(patch.lang || "")) out.lang = patch.lang;
  if (typeof patch.timezone === "string" && /^[A-Za-z0-9_+\-/]{1,64}$/.test(patch.timezone)) {
    out.timezone = patch.timezone;
  }
  if (typeof patch.quiet_enabled === "boolean") out.quiet_enabled = patch.quiet_enabled;
  for (const key of ["quiet_start", "quiet_end"]) {
    if (Number.isInteger(patch[key]) && patch[key] >= 0 && patch[key] < 1440) out[key] = patch[key];
  }
  return out;
}

async function handleSavePreferences(admin, user, body) {
  const patch =
    body.preferences && typeof body.preferences === "object"
      ? body.preferences
      : body;

  const context = contextPatch(patch);
  const safe = {};
  for (const key of PREFERENCE_KEYS) {
    if (key in patch) {
      if (typeof patch[key] !== "boolean") {
        return { status: 400, body: { ok: false, error: `Préférence invalide : ${key}` } };
      }
      safe[key] = patch[key];
    }
  }
  if ("wallet" in patch && !("earnings" in safe)) {
    if (typeof patch.wallet !== "boolean") {
      return { status: 400, body: { ok: false, error: "Préférence invalide : wallet" } };
    }
    safe.earnings = patch.wallet;
  }

  // Son : seul un identifiant du catalogue est accepté (jamais un chemin).
  const soundPatch = {};
  if ("sound_id" in patch) {
    const soundId = normalizeSoundId(patch.sound_id);
    if (!soundId) {
      return { status: 400, body: { ok: false, error: "Son invalide" } };
    }
    soundPatch.sound_id = soundId;
  }
  if ("sound_silent" in patch) {
    if (typeof patch.sound_silent !== "boolean") {
      return { status: 400, body: { ok: false, error: "Préférence sonore invalide" } };
    }
    soundPatch.sound_silent = patch.sound_silent;
  }

  if (Object.keys(context).length === 0 && Object.keys(safe).length === 0 && Object.keys(soundPatch).length === 0) {
    return { status: 400, body: { ok: false, error: "Aucune préférence valide" } };
  }

  const upsertRow = (fields) =>
    admin
      .from("notification_preferences")
      .upsert(
        { user_id: user.id, ...fields, updated_at: new Date().toISOString() },
        { onConflict: "user_id" }
      )
      .select("*")
      .maybeSingle();

  let { data, error } = await upsertRow({ ...context, ...safe, ...soundPatch });
  let soundSynced = Object.keys(soundPatch).length > 0;

  // Migration SQL pas encore appliquée : on enregistre quand même les
  // préférences classiques, et on signale que le son n'a pas été synchronisé.
  if (error && soundSynced && isMissingSoundColumnError(error)) {
    console.warn(
      "[social] save_preferences : colonnes sound_* absentes, migration SQL à appliquer."
    );
    soundSynced = false;
    if (Object.keys(context).length === 0 && Object.keys(safe).length === 0) {
      return {
        status: 200,
        body: {
          ok: true,
          sound_synced: false,
          data: { user_id: user.id, ...normalizePreferences(null) },
        },
      };
    }
    ({ data, error } = await upsertRow({ ...context, ...safe }));
  }
  if (error) {
    console.error("[social] save_preferences", error.message || error);
    return {
      status: 500,
      body: { ok: false, error: "Impossible d'enregistrer les préférences" },
    };
  }
  return {
    status: 200,
    body: {
      ok: true,
      sound_synced: soundSynced,
      data: {
        user_id: user.id,
        ...normalizePreferences(data || { ...context, ...safe, ...soundPatch }),
      },
    },
  };
}

const PUSH_PLATFORMS = new Set(["web", "android", "ios"]);
const MAX_PUSH_TOKEN_LEN = 4096;

function cleanPushToken(value) {
  if (typeof value !== "string") return "";
  const token = value.trim();
  return token.length <= MAX_PUSH_TOKEN_LEN ? token : "";
}

function getUserClient(req) {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const anonKey =
    process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  const header = req.headers.authorization || "";
  if (!url || !anonKey || !header.startsWith("Bearer ")) return null;
  return createClient(url, anonKey, {
    global: { headers: { Authorization: header } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

async function handleSavePushToken(req, user, body) {
  const token = cleanPushToken(body.token);
  const platform = String(body.platform || "").toLowerCase();
  if (!token) {
    return { status: 400, body: { ok: false, error: "Jeton invalide" } };
  }
  if (!PUSH_PLATFORMS.has(platform)) {
    return { status: 400, body: { ok: false, error: "Plateforme invalide" } };
  }

  const userClient = getUserClient(req);
  if (!userClient) {
    console.error("[social] save_push_token : SUPABASE_ANON_KEY manquante");
    return {
      status: 500,
      body: { ok: false, error: "Configuration serveur incomplète" },
    };
  }

  const { error } = await userClient.rpc("upsert_push_token", {
    p_user_id: user.id,
    p_token: token,
    p_platform: platform,
    p_user_agent: clip(body.user_agent, 200) || null,
  });
  if (error) {
    console.error("[social] save_push_token", error.message || error);
    return {
      status: 500,
      body: { ok: false, error: "Impossible d'enregistrer le jeton" },
    };
  }
  return { status: 200, body: { ok: true } };
}

async function handleDeletePushToken(admin, user, body) {
  const platform = String(body.platform || "").toLowerCase();
  if (!PUSH_PLATFORMS.has(platform)) {
    return { status: 400, body: { ok: false, error: "Plateforme invalide" } };
  }

  let query = admin
    .from("push_tokens")
    .delete()
    .eq("user_id", user.id)
    .eq("platform", platform);

  if (body.token !== undefined && body.token !== null) {
    const token = cleanPushToken(body.token);
    if (!token) {
      return { status: 400, body: { ok: false, error: "Jeton invalide" } };
    }
    query = query.eq("token", token);
  }
  if (body.except_token !== undefined && body.except_token !== null) {
    const exceptToken = cleanPushToken(body.except_token);
    if (!exceptToken) {
      return { status: 400, body: { ok: false, error: "Jeton invalide" } };
    }
    query = query.neq("token", exceptToken);
  }

  const { error } = await query;
  if (error) {
    console.error("[social] delete_push_token", error.message || error);
    return {
      status: 500,
      body: { ok: false, error: "Impossible de supprimer le jeton" },
    };
  }
  return { status: 200, body: { ok: true } };
}

export default async function handler(req, res) {
  if (req.query?.route === "space-files") {
    return spaceFilesHandler(req, res);
  }

  if (applyCors(req, res)) return;

  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Méthode non autorisée" });
  }

  const limiter = await rateLimitAsync(req, {
    key: "social-notify",
    max: 60,
    windowMs: 60_000,
  });
  if (!limiter.ok) {
    Object.entries(limiter.headers || {}).forEach(([k, v]) =>
      res.setHeader(k, v)
    );
    return res.status(limiter.status).json(limiter.body);
  }

  let admin;
  try {
    admin = getAdminClient();
  } catch (error) {
    console.error("[social] config", error?.message || error);
    return res
      .status(500)
      .json({ ok: false, error: "Configuration serveur indisponible" });
  }

  const body = req.body || {};
  const action = String(body.action || "").toLowerCase();

  // Action publique (avant connexion) : le compte existe-t-il pour ce numéro ?
  // Limitée par IP et sans détail : la fonction SQL n'est plus exposée à `anon`.
  if (action === "phone_account_exists") {
    const phoneLimiter = await rateLimitAsync(req, {
      key: "phone-account-exists",
      max: 12,
      windowMs: 10 * 60_000,
    });
    if (!phoneLimiter.ok) {
      Object.entries(phoneLimiter.headers || {}).forEach(([k, v]) =>
        res.setHeader(k, v)
      );
      return res.status(phoneLimiter.status).json(phoneLimiter.body);
    }

    const digits = String(body.phone || "").replace(/\D/g, "");
    if (digits.length < 6 || digits.length > 15) {
      return res.status(400).json({ ok: false, error: "Numéro invalide." });
    }

    const { data, error } = await admin.rpc("phone_account_exists", {
      p_phone: `+${digits}`,
    });
    if (error) {
      console.error("[social] phone_account_exists", error.message);
      return res.status(500).json({ ok: false, error: "Vérification indisponible." });
    }
    return res.status(200).json({ ok: true, exists: !!data });
  }

  let user;
  try {
    user = await requireUser(req, admin);
  } catch (error) {
    return res
      .status(error.status || 401)
      .json({ ok: false, error: error.message || "Non authentifié" });
  }

  try {
    if (action === "notify_interaction") {
      const result = await handleNotifyInteraction(admin, user, body);
      return res.status(result.status).json(result.body);
    }

    if (action === "push_test") {
      const result = await handlePushTest(admin, user, req);
      return res.status(result.status).json(result.body);
    }

    if (action === "message_sent") {
      const result = await handleMessageSent(admin, user, body);
      return res.status(result.status).json(result.body);
    }

    if (action === "comment") {
      const result = await handleComment(admin, user, body, req);
      return res.status(result.status).json(result.body);
    }

    if (action === "comment_edit") {
      const result = await handleEditComment(admin, user, body, req);
      return res.status(result.status).json(result.body);
    }

    if (action === "comment_pin") {
      const result = await handlePinComment(admin, user, body, req);
      return res.status(result.status).json(result.body);
    }

    if (action === "comment_liked") {
      const result = await handleCommentLiked(admin, user, body, req);
      return res.status(result.status).json(result.body);
    }

    if (action === "story_published") {
      const result = await handleStoryPublished(admin, user, body);
      return res.status(result.status).json(result.body);
    }

    if (action === "debate_started" || action === "live_started") {
      const result = await handleDebateStarted(admin, user, body);
      return res.status(result.status).json(result.body);
    }

    if (action === "get_preferences") {
      const result = await handleGetPreferences(admin, user);
      return res.status(result.status).json(result.body);
    }

    if (action === "save_preferences") {
      const result = await handleSavePreferences(admin, user, body);
      return res.status(result.status).json(result.body);
    }

    if (action === "save_push_token") {
      const result = await handleSavePushToken(req, user, body);
      return res.status(result.status).json(result.body);
    }

    if (action === "delete_push_token") {
      const result = await handleDeletePushToken(admin, user, body);
      return res.status(result.status).json(result.body);
    }

    return res.status(400).json({ ok: false, error: "Action inconnue" });
  } catch (error) {
    console.error("[social] handler", error?.message || error);
    return res
      .status(500)
      .json({ ok: false, error: "Notification impossible" });
  }
}
