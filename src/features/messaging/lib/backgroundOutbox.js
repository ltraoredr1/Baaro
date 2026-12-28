// Envoi global des messages en attente : au retour du réseau, sans avoir à rouvrir
// chaque conversation. Les doublons sont bloqués par client_message_id en base.
import { supabase } from "../../../supabaseClient.js";
import { getOutbox, initOutbox, isOffline, removeFromOutbox } from "../../../lib/messageOutbox.js";
import { drainOutbox } from "../../../lib/outboxPolicy.js";
import { encryptMessage, getLocalPublicKeyJwk, serializePayload } from "./crypto.js";
import { messageService } from "./messageService.js";

let running = false;

async function fetchPublicKey(userId) {
  const { data, error } = await supabase.from("profiles").select("public_key").eq("id", userId).maybeSingle();
  if (error) throw error;
  const value = data?.public_key;
  return typeof value === "string" ? JSON.parse(value) : value || null;
}

async function sendSpaceItem(userId, item) {
  const { error } = await supabase.from("channel_messages").upsert({
    channel_id: item.conversationId,
    sender_id: userId,
    text: item.text,
    client_message_id: item.clientMessageId,
    message_type: item.messageType || "text",
    file_id: item.fileId || null,
  }, { onConflict: "channel_id,sender_id,client_message_id", ignoreDuplicates: true });
  if (error) throw error;
  removeFromOutbox(userId, item.clientMessageId);
}

async function sendDirectItem(userId, myKey, item) {
  const recipientKey = await fetchPublicKey(item.recipientId);
  if (!recipientKey) throw new Error("Clé du destinataire indisponible");
  const payload = await encryptMessage(item.text, [
    { user_id: item.recipientId, publicKeyJwk: recipientKey },
    { user_id: userId, publicKeyJwk: myKey },
  ]);
  const { data, error } = await supabase.from("messages").insert({
    conversation_id: item.conversationId,
    sender_id: userId,
    recipient_id: item.recipientId,
    client_message_id: item.clientMessageId,
    reply_to_id: item.replyToId || null,
    expires_at: item.expiresAt || null,
    text: serializePayload(payload),
    type: "text",
  }).select("id").single();
  // 23505 : déjà en base (envoyé par la conversation ouverte).
  if (error && error.code !== "23505") throw error;
  removeFromOutbox(userId, item.clientMessageId);
  if (data?.id) messageService.notifyNewMessage(data.id).catch(() => {});
}

// La clé de cet appareil doit être celle du compte, sinon l'expéditeur ne pourrait
// plus relire ses messages : on attend alors la restauration dans la messagerie.
async function usableLocalKey(userId) {
  const local = await getLocalPublicKeyJwk(userId);
  if (!local) return null;
  const server = await fetchPublicKey(userId);
  return server && server.n === local.n ? local : null;
}

export async function flushAllOutbox(userId) {
  if (!userId || running || isOffline()) return;
  running = true;
  try {
    await initOutbox(userId);
    const queues = new Map();
    for (const item of getOutbox(userId).sort((a, b) => a.queuedAt - b.queuedAt)) {
      if (!queues.has(item.conversationId)) queues.set(item.conversationId, []);
      queues.get(item.conversationId).push(item);
    }
    if (!queues.size) return;
    let myKey;
    for (const items of queues.values()) {
      if (items[0].spaceMessage) {
        await drainOutbox(items, (item) => sendSpaceItem(userId, item));
        continue;
      }
      if (myKey === undefined) myKey = await usableLocalKey(userId).catch(() => null);
      if (myKey) await drainOutbox(items, (item) => sendDirectItem(userId, myKey, item));
    }
  } finally {
    running = false;
  }
}
