/**
 * Hook de messagerie avec chiffrement E2E
 * - Charge les 150 plus RÉCENTS (desc + reverse) + pagination "messages précédents"
 * - Chiffre avant insert, déchiffre à la réception / au chargement (rétrocompatible texte clair)
 * - Envoi OPTIMISTE : le message apparaît tout de suite (pending), passe en "failed" si l'envoi échoue,
 *   et peut être renvoyé avec le même client_message_id (pas de doublon grâce à la contrainte unique)
 * - Réponse à un message (reply_to_id), suppression (deleted_at), indicateur "écrit…" (broadcast, sans table)
 * - Filtrage expires_at côté client
 * - Médias : pas de gros fichiers dans Supabase, media_url pointe vers R2
 * - Récupération des clés E2E : keysMode / setupKeys / unlockKeys / resetKeys (voir useCryptoKeys)
 */
import { userError } from "../../../lib/userError.js";
import { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "../../../supabaseClient.js";
import {
  encryptMessage,
  decryptMessage,
  serializePayload,
  deserializePayload,
} from "../lib/crypto.js";
import { useCryptoKeys } from "./useCryptoKeys.js";
import { messageService } from "../lib/messageService.js";
import { isPermanentRefusal } from "../../../lib/outboxPolicy.js";
import { sendSmsFallback, cacheSmsNumberFromProfile } from "../../../lib/smsFallback.js";
import {
  enqueueOutbox,
  initOutbox,
  removeFromOutbox,
  updateOutbox,
  getOutbox,
  isOffline,
  isNetworkError,
} from "../../../lib/messageOutbox.js";

const PAGE_FIRST = 150;
const PAGE_OLDER = 50;
const TYPING_TTL_MS = 4000;
const TYPING_THROTTLE_MS = 2000;
const NO_RECIPIENT_KEY =
  "Ce contact n’a pas encore de clé publique. Il doit ouvrir BAARO une fois pour activer la messagerie sécurisée.";

const byDate = (a, b) =>
  new Date(a.created_at) - new Date(b.created_at) ||
  String(a.id || "").localeCompare(String(b.id || ""));
const isTmp = (id) => String(id || "").startsWith("tmp-");

function sameMessage(a, b) {
  return (
    (a.id && a.id === b.id) ||
    (a.client_message_id && a.client_message_id === b.client_message_id)
  );
}

// Fusionne des messages dans la liste (par id OU client_message_id) puis trie par date
function mergeMessages(list, incoming) {
  const next = list.slice();
  for (const msg of incoming) {
    const i = next.findIndex((m) => sameMessage(m, msg));
    if (i === -1) {
      next.push(msg);
    } else {
      const merged = { ...next[i], ...msg };
      // Ne jamais remplacer un texte déjà affiché par un échec de déchiffrement
      // (ex. l'écho temps réel de MON propre message) : cause de bulles vides/blanches
      const prevOk = next[i].plaintext && !next[i].decryptFailed;
      if (prevOk && (msg.decryptFailed || !msg.plaintext) && !msg.deleted_at) {
        merged.plaintext = next[i].plaintext;
        merged.decryptFailed = false;
      }
      // Un message venant du serveur n'est ni en attente ni en échec
      if (!("pending" in msg)) merged.pending = false;
      if (!("failed" in msg)) merged.failed = false;
      next[i] = merged;
    }
  }
  return next.sort(byDate);
}

export function useMessaging(conversation_id, current_user_id, recipient_id) {
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [sendError, setSendError] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderLoadError, setOlderLoadError] = useState(null);
  const [otherTyping, setOtherTyping] = useState(false);

  const {
    privateKey,
    publicKeyJwk: myPublicKeyJwk,
    ready: keysReady,
    error: keysError,
    mode: keysMode,
    backupKind: keysBackupKind,
    recoveryCode,
    acknowledgeRecoveryCode,
    pinReminderDue,
    verifyPin,
    changePin,
    canResetPin,
    sendPinResetCode,
    resetPinWithCode,
    setupKeys,
    unlockKeys,
    resetKeys,
    fetchRecipientPublicKey,
  } = useCryptoKeys(current_user_id);

  const recipientKeyCache = useRef(null);
  const messagesRef = useRef([]);
  const conversationRef = useRef(conversation_id);
  const channelRef = useRef(null);
  const channelReadyRef = useRef(false);
  const typingChannelRef = useRef(null);
  const typingReadyRef = useRef(false);
  const typingTimerRef = useRef(null);
  const lastTypingSentRef = useRef(0);
  const loadingOlderRef = useRef(false);

  messagesRef.current = messages;
  conversationRef.current = conversation_id;

  // Reset si on change de conversation
  // (recipient_id NE doit PAS être ici : s'il change après le chargement, la liste serait vidée
  //  sans que le chargement ne soit relancé → il fallait sortir puis rentrer)
  useEffect(() => {
    clearTimeout(typingTimerRef.current);
    setMessages([]);
    setLoading(true);
    setLoadError(null);
    setOlderLoadError(null);
    setHasMore(false);
    setOtherTyping(false);
  }, [conversation_id]);

  useEffect(() => {
    recipientKeyCache.current = null;
  }, [recipient_id]);

  useEffect(() => () => clearTimeout(typingTimerRef.current), []);

  const decryptOne = useCallback(
    async (rawMsg) => {
      try {
        // Messages expirés: masquer
        if (rawMsg.expires_at && new Date(rawMsg.expires_at) < new Date()) {
          return { ...rawMsg, plaintext: "[Message expiré]", encrypted: false, expired: true };
        }
        // Messages supprimés: pas de contenu
        if (rawMsg.deleted_at) {
          return { ...rawMsg, plaintext: "", encrypted: false };
        }
        // Messages média (image/video/voice/file) : pas de chiffrement texte, media_url est R2
        if (rawMsg.type && rawMsg.type !== "text" && rawMsg.media_url) {
          return {
            ...rawMsg,
            plaintext: rawMsg.text || rawMsg.file_name || "",
            encrypted: false,
          };
        }

        const payload = deserializePayload(rawMsg.text);
        if (!payload) {
          return { ...rawMsg, plaintext: rawMsg.text, encrypted: false };
        }
        if (!privateKey) {
          return {
            ...rawMsg,
            plaintext: "[Message chiffré — clés non prêtes]",
            encrypted: true,
            decryptFailed: true,
          };
        }
        try {
          const plain = await decryptMessage(payload, privateKey, current_user_id);
          return {
            ...rawMsg,
            plaintext: plain ?? "[Impossible de déchiffrer]",
            encrypted: true,
            decryptFailed: !plain,
          };
        } catch {
          return {
            ...rawMsg,
            plaintext: "[Impossible de déchiffrer]",
            encrypted: true,
            decryptFailed: true,
          };
        }
      } catch {
        return { ...rawMsg, plaintext: rawMsg.text, encrypted: false };
      }
    },
    [privateKey, current_user_id]
  );

  useEffect(() => {
    if (!conversation_id || !current_user_id || !keysReady) return;
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      setLoadError(null);
      let { data, error } = await supabase
        .from("messages")
        .select("*, sender:sender_id(display_name, flag, avatar_url)")
        .eq("conversation_id", conversation_id)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(PAGE_FIRST);

      if (error) {
        // Fallback sans jointure (si RLS bloque la relation)
        const plain = await supabase
          .from("messages")
          .select("*")
          .eq("conversation_id", conversation_id)
          .order("created_at", { ascending: false })
          .limit(PAGE_FIRST);
        data = plain.data;
        error = plain.error;
      }

      if (cancelled) return;
      if (error) {
        setLoadError(userError(error, "Chargement impossible"));
        setLoading(false);
        return;
      }

      const ordered = (data || []).slice().reverse();
      const decrypted = await Promise.all(ordered.map(decryptOne));
      if (cancelled) return;
      setHasMore((data || []).length >= PAGE_FIRST);
      // Fusion (et non remplacement) : on garde ce qui est arrivé en temps réel pendant le chargement
      setMessages((prev) => mergeMessages(prev, decrypted.filter((m) => !m.expired)));
      setLoading(false);
    };

    // Rattrapage : récupère tout message plus récent que le dernier connu (temps réel manqué).
    // Lecture par pages ascendantes pour ne laisser aucun trou après une longue coupure.
    const sync = async () => {
      if (cancelled || (typeof document !== "undefined" && document.hidden)) return;
      const real = messagesRef.current.filter((m) => !isTmp(m.id) && m.created_at);
      let cursor = real.length
        ? { created_at: real[real.length - 1].created_at, id: real[real.length - 1].id }
        : null;

      for (let page = 0; page < 5; page++) {
        let q = supabase.from("messages").select("*").eq("conversation_id", conversation_id);
        q = cursor
          ? q.or(`created_at.gt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.gt.${cursor.id})`)
            .order("created_at", { ascending: true }).order("id", { ascending: true }).limit(50)
          : q.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(50);
        const { data, error } = await q;
        if (error || cancelled || !data?.length) return;
        const rows = cursor ? data : data.slice().reverse();
        const dec = await Promise.all(rows.map(decryptOne));
        if (cancelled) return;
        setMessages((prev) => mergeMessages(prev, dec.filter((m) => !m.expired)));
        if (!cursor || data.length < 50) return;
        const last = rows[rows.length - 1];
        cursor = { created_at: last.created_at, id: last.id };
      }
    };

    // Nom de canal unique : évite de réutiliser un canal encore en cours de fermeture
    const channelName = `e2e-room:${conversation_id}:${Date.now()}`;

    // On s'abonne AVANT de charger : un message reçu pendant le chargement n'est plus perdu
    const channel = supabase
      .channel(channelName)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${conversation_id}`,
        },
        async (payload) => {
          const decrypted = await decryptOne(payload.new);
          if (cancelled || decrypted.expired) return;
          if (decrypted.sender_id !== current_user_id) setOtherTyping(false);
          setMessages((prev) => mergeMessages(prev, [decrypted]));
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${conversation_id}`,
        },
        async (payload) => {
          const decrypted = await decryptOne(payload.new);
          if (cancelled) return;
          if (decrypted.expired) {
            setMessages((prev) => prev.filter((m) => m.id !== decrypted.id));
          } else {
            setMessages((prev) =>
              prev.some((m) => sameMessage(m, decrypted)) ? mergeMessages(prev, [decrypted]) : prev
            );
          }
        }
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          channelReadyRef.current = true;
          sync(); // récupère ce qui a pu arriver avant/pendant l'abonnement
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          channelReadyRef.current = false;
        }
      });

    channelRef.current = channel;

    // « En train d'écrire » : un canal au nom STABLE, partagé par les deux participants
    // (avec un nom unique par abonnement, la diffusion n'atteignait jamais l'autre).
    const typingTopic = `typing:${conversation_id}`;
    const typingChannel = supabase
      .channel(typingTopic)
      .on("broadcast", { event: "typing" }, ({ payload }) => {
        if (cancelled || !payload || payload.user_id === current_user_id) return;
        setOtherTyping(true);
        clearTimeout(typingTimerRef.current);
        typingTimerRef.current = setTimeout(() => setOtherTyping(false), TYPING_TTL_MS);
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") typingReadyRef.current = true;
        else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          typingReadyRef.current = false;
        }
      });
    typingChannelRef.current = typingChannel;
    load();

    // Filet de sécurité si le temps réel ne livre pas (table hors publication, RLS, coupure réseau…)
    let pollTick = 0;
    const poll = setInterval(() => {
      pollTick += 1;
      // Temps réel actif : rattrapage toutes les ~32 s ; sinon toutes les 4 s.
      if (!channelReadyRef.current || pollTick % 8 === 0) sync();
    }, 4000);
    const onWake = () => sync();
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", onWake);
    window.addEventListener("online", onWake);

    return () => {
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", onWake);
      window.removeEventListener("online", onWake);
      cancelled = true;
      channelReadyRef.current = false;
      typingReadyRef.current = false;
      channelRef.current = null;
      typingChannelRef.current = null;
      supabase.removeChannel(channel);
      supabase.removeChannel(typingChannel);
    };
  }, [conversation_id, current_user_id, keysReady, decryptOne]);

  // Signale "en train d'écrire" (limité à 1 envoi / 2 s)
  const notifyTyping = useCallback(() => {
    const ch = typingChannelRef.current;
    if (!ch || !typingReadyRef.current) return;
    const now = Date.now();
    if (now - lastTypingSentRef.current < TYPING_THROTTLE_MS) return;
    lastTypingSentRef.current = now;
    Promise.resolve(
      ch.send({ type: "broadcast", event: "typing", payload: { user_id: current_user_id } })
    ).catch(() => {});
  }, [current_user_id]);

  // Charge les messages plus anciens ; renvoie le nombre de messages ajoutés
  const loadOlder = useCallback(async () => {
    if (loadingOlderRef.current || !hasMore || !conversation_id) return 0;
    const oldest = messagesRef.current.find((m) => !isTmp(m.id) && m.created_at);
    if (!oldest) return 0;
    const convAtStart = conversation_id;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      const { data, error } = await supabase
        .from("messages")
        .select("*")
        .eq("conversation_id", conversation_id)
        .or(`created_at.lt.${oldest.created_at},and(created_at.eq.${oldest.created_at},id.lt.${oldest.id})`)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(PAGE_OLDER);
      if (error) throw error;
      const decrypted = await Promise.all((data || []).slice().reverse().map(decryptOne));
      if (conversationRef.current !== convAtStart) return 0; // on a changé de conversation entre-temps
      setMessages((prev) => mergeMessages(prev, decrypted.filter((m) => !m.expired)));
      setHasMore((data || []).length >= PAGE_OLDER);
      setOlderLoadError(null);
      return decrypted.length;
    } catch (e) {
      console.warn("[useMessaging] loadOlder:", e);
      if (conversationRef.current === convAtStart) {
        setOlderLoadError(userError(e, "Chargement des messages précédents impossible."));
      }
      return 0;
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }, [loadingOlder, hasMore, conversation_id, decryptOne]);

  const markFailed = (clientId) =>
    setMessages((prev) =>
      prev.map((m) =>
        m.client_message_id === clientId && isTmp(m.id) ? { ...m, pending: false, failed: true } : m
      )
    );

  /**
   * Envoie un message texte chiffré.
   * options: { clientMessageId, replyToId, expiresAt }
   * Pour RÉESSAYER un message en échec : repasser son client_message_id.
   */
  const sendMessage = useCallback(
    async (text, options = {}) => {
      const clean = text?.trim();
      if (!clean || !conversation_id || !current_user_id || !recipient_id) {
        return { ok: false, error: "Paramètres manquants" };
      }
      const conversationAtStart = conversation_id;
      const clientId =
        options.clientMessageId ||
        (crypto?.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

      // Mode Zéro Data : hors ligne, le message est mis en boîte d'envoi (affiché « en attente »)
      // et partira tout seul au retour du réseau.
      const queueOffline = () => {
        enqueueOutbox(current_user_id, {
          clientMessageId: clientId,
          conversationId: conversation_id,
          recipientId: recipient_id,
          text: clean,
          replyToId: options.replyToId || null,
          expiresAt: options.expiresAt || null,
          queuedAt: options.queuedAt || Date.now(),
        });
      };

      if (!keysReady && !isOffline()) {
        return {
          ok: false,
          error: keysError || "Clés de chiffrement pas encore prêtes. Réessayez dans un instant.",
        };
      }
      setSendError(null);

      // Affichage immédiat (sauf si le vrai message est déjà présent, cas d'un renvoi après succès silencieux)
      const optimistic = {
        id: `tmp-${clientId}`,
        client_message_id: clientId,
        conversation_id,
        sender_id: current_user_id,
        recipient_id,
        type: "text",
        text: "",
        plaintext: clean,
        encrypted: true,
        decryptFailed: false,
        reply_to_id: options.replyToId || null,
        expires_at: options.expiresAt || null,
        created_at: new Date().toISOString(),
        pending: true,
        failed: false,
      };
      setMessages((prev) => {
        if (conversationRef.current !== conversationAtStart) return prev;
        const existing = prev.find((m) => m.client_message_id === clientId);
        if (existing && !isTmp(existing.id)) return prev;
        return mergeMessages(prev, [optimistic]);
      });

      if (isOffline() || !keysReady) {
        queueOffline();
        // Repli SMS (si activé) : une seule fois par message, pas lors d'un renvoi automatique
        if (isOffline() && !options.queuedAt) {
          sendSmsFallback(recipient_id, clean).then((r) => {
            if (!r.ok) return;
            updateOutbox(current_user_id, clientId, { sms: { sentAt: Date.now() } });
            setMessages((prev) =>
              conversationRef.current !== conversationAtStart
                ? prev
                : prev.map((m) => (m.client_message_id === clientId ? { ...m, viaSms: true } : m))
            );
          });
        }
        return { ok: true, queued: true, data: { id: clientId, queued: true } };
      }

      try {
        let recipientPub = recipientKeyCache.current;
        if (!recipientPub) {
          recipientPub = await fetchRecipientPublicKey(recipient_id);
          if (!recipientPub) throw new Error(NO_RECIPIENT_KEY);
          recipientKeyCache.current = recipientPub;
        }
        if (!myPublicKeyJwk) throw new Error("Clé locale manquante");

        const payload = await encryptMessage(clean, [
          { user_id: recipient_id, publicKeyJwk: recipientPub },
          { user_id: current_user_id, publicKeyJwk: myPublicKeyJwk },
        ]);

        const { data, error } = await supabase
          .from("messages")
          .insert({
            conversation_id,
            sender_id: current_user_id,
            recipient_id,
            client_message_id: clientId,
            reply_to_id: options.replyToId || null,
            expires_at: options.expiresAt || null,
            text: serializePayload(payload),
            type: "text",
          })
          .select()
          .single();

        if (error) {
          // Doublon unique (conversation_id, client_message_id) : le message est déjà en base
          if (
            error.code === "23505" ||
            error.message?.includes("duplicate") ||
            error.message?.includes("unique")
          ) {
            const existing = await supabase
              .from("messages")
              .select("*")
              .eq("conversation_id", conversation_id)
              .eq("client_message_id", clientId)
              .maybeSingle();

            if (existing.error) throw existing.error;
            if (!existing.data) throw new Error("Message déjà envoyé, récupération impossible.");

            const restored = await decryptOne(existing.data);
            const confirmed = {
              ...restored,
              plaintext: restored.decryptFailed ? clean : restored.plaintext,
              decryptFailed: false,
              pending: false,
              failed: false,
            };

            setMessages((prev) =>
              conversationRef.current !== conversationAtStart
                ? prev
                : mergeMessages(prev, [confirmed])
            );
            removeFromOutbox(current_user_id, clientId);
            return { ok: true, data: { ...existing.data, duplicate: true } };
          }
          throw error;
        }

        setMessages((prev) =>
          conversationRef.current !== conversationAtStart
            ? prev
            : mergeMessages(prev, [
                {
                  ...data,
                  plaintext: clean,
                  encrypted: true,
                  decryptFailed: false,
                  pending: false,
                  failed: false,
                },
              ])
        );
        removeFromOutbox(current_user_id, clientId);
        return { ok: true, data };
      } catch (err) {
        // Coupure réseau en plein envoi : on garde le message en attente au lieu de l'afficher en échec
        if (isNetworkError(err)) {
          queueOffline();
          return { ok: true, queued: true, data: { id: clientId, queued: true } };
        }
        const msg = err?.code === "42501"
          ? "Message impossible : vous ne pouvez pas écrire à ce contact."
          : err?.message || "Échec envoi";
        if (conversationRef.current === conversationAtStart) {
          setSendError(msg);
          markFailed(clientId);
        }
        return { ok: false, error: msg, permanent: isPermanentRefusal(err) };
      }
    },
    [
      conversation_id,
      current_user_id,
      recipient_id,
      keysReady,
      keysError,
      myPublicKeyJwk,
      fetchRecipientPublicKey,
    ]
  );

  /**
   * Insère un message média / vocal / fichier (déjà uploadé sur R2) et l'AFFICHE IMMÉDIATEMENT,
   * sans attendre l'événement temps réel (le message est fusionné par client_message_id : pas de doublon).
   * fields : { text, type, media_url, media_mime, media_size, file_name, media_duration }
   * options : { clientMessageId, replyToId }
   */
  const sendMediaMessage = useCallback(
    async (fields, options = {}) => {
      if (!conversation_id || !current_user_id || !recipient_id) {
        return { ok: false, error: "Paramètres manquants" };
      }
      const clientId =
        options.clientMessageId ||
        (crypto?.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
      try {
        const { text, type, media_url, media_mime, media_size, file_name, media_duration } = fields || {};
        const { data, error } = await supabase
          .from("messages")
          .insert({
            conversation_id,
            sender_id: current_user_id,
            recipient_id,
            client_message_id: clientId,
            reply_to_id: options.replyToId || null,
            text: text || "",
            type: type || "file",
            media_url: media_url || null,
            media_mime: media_mime || null,
            media_size: media_size ?? null,
            file_name: file_name || null,
            media_duration: media_duration ?? null,
          })
          .select()
          .single();
        if (error) {
          if (
            error.code === "23505" ||
            error.message?.includes("duplicate") ||
            error.message?.includes("unique")
          ) {
            const existing = await supabase
              .from("messages")
              .select("*")
              .eq("conversation_id", conversation_id)
              .eq("client_message_id", clientId)
              .maybeSingle();

            if (existing.error) throw existing.error;
            if (!existing.data) throw new Error("Média déjà envoyé, récupération impossible.");

            const restored = await decryptOne(existing.data);
            if (conversationRef.current === conversation_id) {
              setMessages((prev) =>
                mergeMessages(prev, [{ ...restored, pending: false, failed: false }])
              );
            }
            return { ok: true, data: { ...existing.data, duplicate: true } };
          }
          throw error;
        }
        const full = await decryptOne(data);
        if (conversationRef.current === conversation_id) {
          setMessages((prev) => mergeMessages(prev, [{ ...full, pending: false, failed: false }]));
        }
        return { ok: true, data };
      } catch (err) {
        return { ok: false, error: err?.message || "Échec envoi" };
      }
    },
    [conversation_id, current_user_id, recipient_id, decryptOne]
  );

  // Suppression "pour tous" de MES messages (marque deleted_at ; le contenu n'est plus affiché)
  const deleteMessage = useCallback(
    async (messageId) => {
      if (!messageId || isTmp(messageId)) return { ok: false, error: "Message pas encore envoyé" };
      const deleted_at = new Date().toISOString();
      const { data, error } = await supabase
        .from("messages")
        .update({ deleted_at, text: "", media_url: null, media_mime: null, media_size: null, file_name: null, media_duration: null })
        .eq("id", messageId)
        .eq("sender_id", current_user_id)
        .select("id");
      if (error) return { ok: false, error: error.message || "Suppression impossible" };
      if (!data || data.length === 0) return { ok: false, error: "Suppression refusée" };
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, deleted_at, plaintext: "", text: "", media_url: null } : m))
      );
      return { ok: true };
    },
    [current_user_id]
  );

  // Quand on a du réseau, on mémorise le numéro du contact pour un éventuel repli SMS futur
  useEffect(() => {
    if (recipient_id && !isOffline()) void cacheSmsNumberFromProfile(supabase, recipient_id);
  }, [recipient_id]);

  // --- Mode Zéro Data : boîte d'envoi -------------------------------------------------
  const sendMessageRef = useRef(sendMessage);
  sendMessageRef.current = sendMessage;
  const flushingRef = useRef(false);

  // Réaffiche (en « attente ») les messages mis en boîte d'envoi, même après fermeture de l'app
  useEffect(() => {
    if (!conversation_id || !current_user_id) return undefined;
    let cancelled = false;
    initOutbox(current_user_id).then(() => {
    if (cancelled) return;
    const queued = getOutbox(current_user_id, conversation_id);
    if (!queued.length) return;
    setMessages((prev) =>
      mergeMessages(
        prev,
        queued
          .filter((q) => !prev.some((m) => m.client_message_id === q.clientMessageId && !isTmp(m.id)))
          .map((q) => ({
            id: `tmp-${q.clientMessageId}`,
            client_message_id: q.clientMessageId,
            conversation_id,
            sender_id: current_user_id,
            recipient_id: q.recipientId,
            type: "text",
            text: "",
            plaintext: q.text,
            encrypted: true,
            decryptFailed: false,
            reply_to_id: q.replyToId || null,
            expires_at: q.expiresAt || null,
            created_at: new Date(q.queuedAt).toISOString(),
            pending: true,
            failed: false,
          }))
      )
    );
    });
    return () => { cancelled = true; };
  }, [conversation_id, current_user_id]);

  // Renvoie la boîte d'envoi (dans l'ordre) dès que le réseau est là et que les clés sont prêtes
  const flushOutbox = useCallback(async () => {
    if (flushingRef.current || isOffline() || !keysReady) return;
    if (!conversation_id || !current_user_id) return;
    await initOutbox(current_user_id);
    if (flushingRef.current) return;
    const queued = getOutbox(current_user_id, conversation_id).sort(
      (a, b) => a.queuedAt - b.queuedAt
    );
    if (!queued.length) return;
    flushingRef.current = true;
    try {
      for (const q of queued) {
        const res = await sendMessageRef.current(q.text, {
          clientMessageId: q.clientMessageId,
          replyToId: q.replyToId,
          expiresAt: q.expiresAt,
          queuedAt: q.queuedAt,
        });
        if (res?.permanent) continue; // refus définitif : ne bloque pas les suivants
        if (!res?.ok) break; // erreur passagère : on réessaiera
        if (res.queued) break; // le réseau a de nouveau coupé
        if (res.data?.id && !res.data?.duplicate) {
          messageService.notifyNewMessage(res.data.id).catch(() => {});
        }
      }
    } finally {
      flushingRef.current = false;
    }
  }, [conversation_id, current_user_id, keysReady]);

  useEffect(() => {
    void flushOutbox();
    const onOnline = () => void flushOutbox();
    const onResume = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        void flushOutbox();
      }
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("pageshow", onResume);
    document.addEventListener("visibilitychange", onResume);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pageshow", onResume);
      document.removeEventListener("visibilitychange", onResume);
    };
  }, [flushOutbox]);

  return {
    messages,
    flushOutbox,
    // Plus de spinner infini si les clés échouent : l'erreur est exposée via keysError
    // (et le mode de récupération via keysMode)
    loading: loading || (!keysReady && !keysError && !keysMode),
    sendMessage,
    sendMediaMessage,
    deleteMessage,
    loadOlder,
    hasMore,
    loadingOlder,
    notifyTyping,
    otherTyping,
    sendError,
    loadError,
    olderLoadError,
    keysReady,
    keysError,
    keysMode,
    keysBackupKind,
    pinReminderDue,
    verifyPin,
    changePin,
    canResetPin,
    sendPinResetCode,
    resetPinWithCode,
    recoveryCode,
    acknowledgeRecoveryCode,
    setupKeys,
    unlockKeys,
    resetKeys,
    privateKey,
  };
}
