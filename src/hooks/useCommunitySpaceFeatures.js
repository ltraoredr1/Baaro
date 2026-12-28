import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../supabaseClient.js";
import {
  enqueueOutbox,
  getOutbox,
  initOutbox,
  isNetworkError,
  removeFromOutbox,
} from "../lib/messageOutbox.js";
import { isPermanentRefusal } from "../lib/outboxPolicy.js";

const MESSAGE_COLUMNS = "id,channel_id,sender_id,text,created_at,client_message_id,message_type,file_id";

function makeId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  throw new Error("Identifiant sécurisé indisponible. Mets à jour le navigateur pour envoyer.");
}

function toPendingMessage(item, channelId, userId) {
  return {
    id: `space-outbox:${item.clientMessageId}`,
    channel_id: channelId,
    sender_id: userId,
    text: item.text,
    created_at: new Date(item.queuedAt || Date.now()).toISOString(),
    client_message_id: item.clientMessageId,
    message_type: item.messageType || "text",
    file_id: item.fileId || null,
    _pending: true,
  };
}

export default function useCommunitySpaceFeatures({ channelId, userId, serverMessages = [] }) {
  const [pendingMessages, setPendingMessages] = useState([]);
  const [pinnedMessages, setPinnedMessages] = useState([]);
  const flushLock = useRef(false);

  const reloadPins = useCallback(async () => {
    if (!channelId) {
      setPinnedMessages([]);
      return;
    }
    const { data: pins, error } = await supabase
      .from("community_message_pins")
      .select("id,message_id,pinned_at,pinned_by")
      .eq("channel_id", channelId)
      .order("pinned_at", { ascending: false });
    if (error || !pins?.length) {
      setPinnedMessages([]);
      return;
    }
    const { data: messages, error: messagesError } = await supabase
      .from("channel_messages")
      .select(MESSAGE_COLUMNS)
      .in("id", pins.map((pin) => pin.message_id));
    if (messagesError) {
      setPinnedMessages([]);
      return;
    }
    const byId = new Map((messages || []).map((message) => [message.id, message]));
    setPinnedMessages(pins.map((pin) => ({ ...pin, message: byId.get(pin.message_id) })).filter((pin) => pin.message));
  }, [channelId]);

  const persist = useCallback(async (item, targetChannelId = channelId) => {
    const { data: inserted, error: insertError } = await supabase
      .from("channel_messages")
      .upsert({
        channel_id: targetChannelId,
        sender_id: userId,
        text: item.text,
        client_message_id: item.clientMessageId,
        message_type: item.messageType || "text",
        file_id: item.fileId || null,
      }, {
        onConflict: "channel_id,sender_id,client_message_id",
        ignoreDuplicates: true,
      })
      .select(MESSAGE_COLUMNS)
      .maybeSingle();
    if (insertError) throw insertError;

    let row = inserted;
    if (!row) {
      const { data: existing, error: existingError } = await supabase
        .from("channel_messages")
        .select(MESSAGE_COLUMNS)
        .eq("channel_id", targetChannelId)
        .eq("sender_id", userId)
        .eq("client_message_id", item.clientMessageId)
        .single();
      if (existingError) throw existingError;
      row = existing;
    }
    removeFromOutbox(userId, item.clientMessageId);
    setPendingMessages((previous) => previous.filter((message) => message.client_message_id !== item.clientMessageId));
    return row;
  }, [channelId, userId]);

  const flushOutbox = useCallback(async () => {
    if (!channelId || !userId || !navigator.onLine || flushLock.current) return;
    flushLock.current = true;
    try {
      await initOutbox(userId);
      const pending = getOutbox(userId, channelId).filter((item) => item.spaceMessage);
      for (const item of pending) {
        try {
          await persist(item, channelId);
        } catch (error) {
          if (isNetworkError(error)) break;
          // Une erreur serveur (ex. accès retiré) ne supprime pas le brouillon :
          // il restera visible jusqu’à correction ou suppression par l’utilisateur.
          setPendingMessages((previous) => previous.map((message) =>
            message.client_message_id === item.clientMessageId
              ? { ...message, _sendError: error?.message || "Envoi refusé" }
              : message
          ));
          if (isPermanentRefusal(error)) continue;
          break;
        }
      }
    } finally {
      flushLock.current = false;
    }
  }, [channelId, userId, persist]);

  useEffect(() => {
    setPendingMessages([]);
    if (!channelId || !userId) return undefined;
    let active = true;
    const restore = async () => {
      await initOutbox(userId);
      if (!active) return;
      const queued = getOutbox(userId, channelId).filter((item) => item.spaceMessage);
      setPendingMessages(queued.map((item) => toPendingMessage(item, channelId, userId)));
      if (navigator.onLine) void flushOutbox();
    };
    const online = () => { void flushOutbox(); };
    window.addEventListener("online", online);
    void restore();
    return () => {
      active = false;
      window.removeEventListener("online", online);
    };
  }, [channelId, userId, flushOutbox]);

  useEffect(() => {
    if (!channelId || !userId || !serverMessages.length) return;
    const ids = new Set(serverMessages.map((message) => message.client_message_id).filter(Boolean));
    if (!ids.size) return;
    const queued = getOutbox(userId, channelId).filter((item) => item.spaceMessage && ids.has(item.clientMessageId));
    queued.forEach((item) => removeFromOutbox(userId, item.clientMessageId));
    // La file a pu être vidée par l'envoi global : on retire aussi les bulles « en attente ».
    setPendingMessages((previous) => previous.some((message) => ids.has(message.client_message_id))
      ? previous.filter((message) => !ids.has(message.client_message_id))
      : previous);
  }, [channelId, userId, serverMessages]);

  useEffect(() => {
    if (!channelId) {
      setPinnedMessages([]);
      return undefined;
    }
    void reloadPins();
    const realtime = supabase
      .channel(`space-pins-${channelId}`)
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "community_message_pins",
        filter: `channel_id=eq.${channelId}`,
      }, () => { void reloadPins(); })
      .subscribe();
    return () => { supabase.removeChannel(realtime); };
  }, [channelId, reloadPins]);

  const sendSpaceMessage = useCallback(async (text, { fileId = null, messageType = "text", targetChannelId = channelId } = {}) => {
    const body = String(text || "").trim().slice(0, 2000);
    if (!userId || !targetChannelId || !body) return null;
    const item = {
      spaceMessage: true,
      conversationId: targetChannelId,
      clientMessageId: makeId(),
      text: body,
      messageType,
      fileId,
    };
    try {
      return await persist(item, targetChannelId);
    } catch (error) {
      if (!isNetworkError(error)) throw error;
      await initOutbox(userId);
      enqueueOutbox(userId, item);
      setPendingMessages((previous) => [
        ...previous.filter((message) => message.client_message_id !== item.clientMessageId),
        toPendingMessage(item, targetChannelId, userId),
      ]);
      return { queued: true };
    }
  }, [channelId, userId, persist]);

  const togglePin = useCallback(async (messageId, currentlyPinned) => {
    const { error } = await supabase.rpc("set_community_message_pin", {
      p_message_id: messageId,
      p_pinned: !currentlyPinned,
    });
    if (error) throw error;
    await reloadPins();
  }, [reloadPins]);

  return { pendingMessages, pinnedMessages, sendSpaceMessage, togglePin, flushOutbox };
}
