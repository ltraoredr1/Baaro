import { callSocial } from "../../../lib/notifyInteraction.js";
/**
 * src/features/messaging/lib/messageService.js
 * Isolation Supabase queries - pas de logique UI
 *
 * Schéma réel de la base (vérifié) :
 *  - conversations : id, user1_id, user2_id, created_at   (PAS de updated_at)
 *  - messages      : id, conversation_id, sender_id, recipient_id, text, type, read_at, ...
 *  - la table conversation_participants n'existe pas : elle n'est plus utilisée ici.
 *
 * Cause de « Impossible de charger les conversations » : l'ancienne requête triait
 * par conversations.updated_at, une colonne absente, ce qui faisait échouer toute la liste.
 */
import { supabase } from "../../../supabaseClient.js";

const PAGE = 200;
const MAX_CONVERSATIONS = 2000;
const one = (v) => (Array.isArray(v) ? v[0] || null : v || null);

export const messageService = {
  async getRecentMessages(conversationId, limit = 150) {
    const { data, error } = await supabase
      .from("messages")
      .select("*, sender:sender_id(display_name, flag, avatar_url)")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) throw error;
    return (data || []).reverse();
  },

  /**
   * Conversations de l'utilisateur, avec :
   *  - participants : [{ user_id, profiles }] contenant l'INTERLOCUTEUR (format attendu par MessagesTab)
   *  - last_message : dernier message (objet ou null)
   *  - unread_count : nombre de messages reçus non lus
   * Toutes les conversations sont chargées (par pages) : une ancienne conversation
   * avec un message récent ne disparaît plus de la liste.
   */
  async getConversations(userId) {
    if (!userId) return [];

    const list = [];
    for (let from = 0; from < MAX_CONVERSATIONS; from += PAGE) {
      const { data, error } = await supabase
        .from("conversations")
        .select("*, messages!messages_conversation_id_fkey(*)")
        .or(`user1_id.eq.${userId},user2_id.eq.${userId}`)
        .order("created_at", { ascending: false })
        .order("created_at", { referencedTable: "messages", ascending: false })
        .limit(1, { referencedTable: "messages" })
        .range(from, from + PAGE - 1);
      if (error) throw error;
      list.push(...(data || []));
      if ((data || []).length < PAGE) break;
    }
    if (!list.length) return [];

    const otherIdOf = (c) =>
      [c.user1_id, c.user2_id].find((u) => u && u !== userId) || null;
    const otherIds = [...new Set(list.map(otherIdOf).filter(Boolean))];

    const [blocked, unreadRes, profiles] = await Promise.all([
      this.getBlockedIds(),
      supabase
        .from("messages")
        .select("conversation_id")
        .eq("recipient_id", userId)
        .is("read_at", null)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(1000),
      this.getProfiles(otherIds),
    ]);
    if (unreadRes.error) console.warn("[messageService] non lus:", unreadRes.error.message);
    const unreadBy = new Map();
    for (const m of unreadRes.data || []) {
      unreadBy.set(m.conversation_id, (unreadBy.get(m.conversation_id) || 0) + 1);
    }

    const stamp = (c) => new Date(c.last_message?.created_at || c.created_at || 0).getTime();
    return list
      .filter((c) => !blocked.has(otherIdOf(c)))
      .map(({ messages, ...c }) => {
        const otherId = otherIdOf(c);
        const unreadCount = unreadBy.get(c.id) || 0;
        return {
          ...c,
          last_message: one(messages),
          participants: otherId ? [{ user_id: otherId, profiles: profiles.get(otherId) || {} }] : [],
          unread: unreadCount > 0,
          unread_count: unreadCount,
        };
      })
      .sort((a, b) => stamp(b) - stamp(a));
  },

  async getProfiles(ids) {
    const map = new Map();
    for (let i = 0; i < ids.length; i += PAGE) {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, display_name, avatar_url, flag, handle")
        .in("id", ids.slice(i, i + PAGE));
      if (error) console.warn("[messageService] profils:", error.message);
      (data || []).forEach((p) => map.set(p.id, p));
    }
    return map;
  },

  /** Personnes que j'ai bloquées : masquées des listes et de la recherche. */
  async getBlockedIds() {
    const { data, error } = await supabase.rpc("list_my_blocked_users");
    if (error) console.warn("[messageService] blocages:", error.message);
    return new Set((data || []).map((b) => b.blocked_id));
  },

  /** Marque comme lus les messages reçus de la conversation (colonne messages.read_at) */
  async markAsRead(conversationId, userId) {
    if (!conversationId || !userId) return;
    const { error } = await supabase
      .from("messages")
      .update({ read_at: new Date().toISOString() })
      .eq("conversation_id", conversationId)
      .eq("recipient_id", userId)
      .is("read_at", null);
    if (error) console.warn("[messageService] markAsRead:", error.message);
  },

  /** Déclenche la notification serveur après insertion réussie du message. */
  async notifyNewMessage(messageId) {
    if (!messageId) return { ok: false };
    // callSocial gère API_BASE : l'ancien repli sur window.origin cassait l'app Android.
    const result = await callSocial("message_sent", { message_id: messageId });
    if (!result) return { ok: false, error: "Session absente" };
    if (!result.ok) throw new Error(result.body?.error || "Notification du message impossible");
    const payload = result.body || {};
    return payload;
  },
};

export const callsService = {
  async getCalls(userId) {
    const { data, error } = await supabase
      .from("calls")
      .select("*")
      .or(`caller_id.eq.${userId},callee_id.eq.${userId}`)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) console.warn("[callsService] getCalls:", error.message);
    return data || [];
  },
};
