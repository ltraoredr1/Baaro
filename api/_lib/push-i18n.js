/**
 * Langue et heures calmes du destinataire (module pur).
 * Le français est le texte d'origine : rien à traduire.
 * bm, nqo, etc. restent en français tant qu'ils ne sont pas relus.
 */
const T = {
  en: {
    like: "liked your post", comment: "commented on your post", share: "shared your post", repost: "reposted your post",
    video_like: "liked your video", video_comment: "commented on your video", comment_reply: "replied to your comment", video_comment_reply: "replied to your comment", comment_like: "liked your comment", video_comment_like: "liked your comment", comment_mention: "mentioned you in a comment", video_comment_mention: "mentioned you in a comment", video_share: "shared your video", video_repost: "reposted your video",
    friend_request: "sent you a friend request", friend_accepted: "accepted your friend request",
    message: "You have a new message", messages: "{n} new messages", new_story: "posted a new story", follow: "started following you",
    new_live: "started a live", new_debate: "started a debate", call_voice: "Incoming voice call", call_video: "Incoming video call",
    missed_call: "Missed call", story_reaction: "reacted to your story", story_reply: "replied to your story",
    story_mention: "mentioned you in a story", story_question_answer: "answered your question",
    story_poll_vote: "voted in your poll", poll_vote: "voted in your poll",
    shop_order: "New order", shop_order_cancelled: "Order cancelled",
  },
  es: {
    like: "le gustó tu publicación", comment: "comentó tu publicación", share: "compartió tu publicación", repost: "volvió a publicar tu publicación",
    video_like: "le gustó tu video", video_comment: "comentó tu video", comment_reply: "respondió a tu comentario", video_comment_reply: "respondió a tu comentario", video_share: "compartió tu video", video_repost: "volvió a publicar tu video",
    friend_request: "te envió una solicitud de amistad", friend_accepted: "aceptó tu solicitud de amistad",
    message: "Tienes un mensaje nuevo", messages: "{n} mensajes nuevos", new_story: "publicó una historia", follow: "empezó a seguirte",
    new_live: "inició un directo", new_debate: "inició un debate", call_voice: "Llamada de voz entrante", call_video: "Videollamada entrante",
    missed_call: "Llamada perdida", story_reaction: "reaccionó a tu historia", story_reply: "respondió a tu historia",
    story_mention: "te mencionó en una historia", story_question_answer: "respondió a tu pregunta",
    story_poll_vote: "votó en tu encuesta", poll_vote: "votó en tu encuesta",
    shop_order: "Nuevo pedido", shop_order_cancelled: "Pedido cancelado",
  },
  pt: {
    like: "curtiu sua publicação", comment: "comentou sua publicação", share: "compartilhou sua publicação", repost: "republicou sua publicação",
    video_like: "curtiu seu vídeo", video_comment: "comentou seu vídeo", comment_reply: "respondeu ao seu comentário", video_comment_reply: "respondeu ao seu comentário", video_share: "compartilhou seu vídeo", video_repost: "republicou seu vídeo",
    friend_request: "enviou um pedido de amizade", friend_accepted: "aceitou seu pedido de amizade",
    message: "Você tem uma nova mensagem", messages: "{n} novas mensagens", new_story: "publicou um story", follow: "começou a seguir você",
    new_live: "iniciou uma live", new_debate: "iniciou um debate", call_voice: "Chamada de voz recebida", call_video: "Chamada de vídeo recebida",
    missed_call: "Chamada perdida", story_reaction: "reagiu ao seu story", story_reply: "respondeu ao seu story",
    story_mention: "mencionou você em um story", story_question_answer: "respondeu à sua pergunta",
    story_poll_vote: "votou na sua enquete", poll_vote: "votou na sua enquete",
    shop_order: "Novo pedido", shop_order_cancelled: "Pedido cancelado",
  },
  ar: {
    like: "أعجبه منشورك", comment: "علّق على منشورك", share: "شارك منشورك", repost: "أعاد نشر منشورك",
    video_like: "أعجبه الفيديو الخاص بك", video_comment: "علّق على الفيديو الخاص بك", comment_reply: "ردّ على تعليقك", video_comment_reply: "ردّ على تعليقك", video_share: "شارك الفيديو الخاص بك", video_repost: "أعاد نشر الفيديو الخاص بك",
    friend_request: "أرسل لك طلب صداقة", friend_accepted: "قبل طلب صداقتك",
    message: "لديك رسالة جديدة", messages: "رسائل جديدة: {n}", new_story: "نشر قصة جديدة", follow: "بدأ بمتابعتك",
    new_live: "بدأ بثًا مباشرًا", new_debate: "بدأ نقاشًا", call_voice: "مكالمة صوتية واردة", call_video: "مكالمة فيديو واردة",
    missed_call: "مكالمة فائتة", story_reaction: "تفاعل مع قصتك", story_reply: "رد على قصتك",
    story_mention: "أشار إليك في قصة", story_question_answer: "أجاب عن سؤالك",
    story_poll_vote: "صوّت في استطلاعك", poll_vote: "صوّت في استطلاعك",
    shop_order: "طلب جديد", shop_order_cancelled: "أُلغي الطلب",
  },
};

export function localizePayload(payload, row) {
  const lang = String(row?.lang || "").slice(0, 2).toLowerCase();
  const data = payload?.data || {};
  const key = data.kind === "incoming_call"
    ? `call_${data.call_type === "voice" ? "voice" : "video"}`
    : data.type;
  const count = Number(data.badge_count);
  const text = key === "message" && count > 1
    ? T[lang]?.messages?.replace("{n}", count)
    : T[lang]?.[key];
  if (!text) return payload;
  // Titres génériques en français : remplacés par le texte traduit.
  const generic = ["Live en cours", "Nouveau débat", "Nouvel abonné", "Story", "Sondage", "Boutique", "Appel manqué"];
  const quote = String(payload.body || "").match(/ : (« .* »)$/)?.[1];
  return { ...payload, title: generic.includes(payload.title) ? "BAARO" : payload.title,
    body: generic.includes(payload.title) && data.actor_name ? `${data.actor_name} · ${text}` : quote ? `${text} : ${quote}` : text };
}

export function isQuietNow(row, now = new Date()) {
  if (!row?.quiet_enabled) return false;
  const start = Number(row.quiet_start);
  const end = Number(row.quiet_end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start === end) return false;
  let parts;
  try {
    parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: row.timezone || "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(now);
  } catch {
    return false;
  }
  const get = (type) => Number(parts.find((p) => p.type === type)?.value);
  const minutes = get("hour") * 60 + get("minute");
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}
