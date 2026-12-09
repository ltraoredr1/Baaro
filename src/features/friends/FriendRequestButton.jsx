import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  supabase,
  acceptFriendRequest,
  sendFriendRequest,
  cancelFriendRequest,
  rejectFriendRequest,
  removeFriend,
} from "../../supabaseClient.js";
import { emitRelationChange, useRelationChange } from "./relationEvents.js";
import { friendError } from "./errors.js";
import { useToast } from "../../components/ToastContext.jsx";
import { useCurrentUser } from "../../hooks/useCommunity.js";
import { COLORS } from "../../theme.js";
import { UserPlus, Clock, Users, Loader2, X } from "lucide-react";
import { isValidAuthUserId } from "../../lib/currentUserId.js";

const FriendRequestButton = ({ targetId }) => {
  const { id } = useCurrentUser();
  const { showToast } = useToast();
  const [state, setState] = useState("loading");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [receivedFollowId, setReceivedFollowId] = useState(null);
  const [checkError, setCheckError] = useState(false);
  const checkRef = useRef(0);
  const actionRef = useRef(0);
  const loadedRef = useRef(null);

  const validTarget = isValidAuthUserId(targetId);
  const isSelf = !!(id && validTarget && id === targetId);

  const check = useCallback(async () => {
    const requestId = ++checkRef.current;

    if (!id || !validTarget || isSelf) {
      setState("none");
      setReceivedFollowId(null);
      setCheckError(false);
      return;
    }

    // Pas de clignotement quand on revérifie la même personne
    if (loadedRef.current !== `${id}:${targetId}`) {
      setState("loading");
      setReceivedFollowId(null);
    }
    loadedRef.current = `${id}:${targetId}`;
    setCheckError(false);

    try {
      const [sentResult, receivedResult] = await Promise.all([
        supabase
          .from("follows")
          .select("id,status,is_friend")
          .eq("follower_id", id)
          .eq("followed_id", targetId)
          .maybeSingle(),
        supabase
          .from("follows")
          .select("id,status,is_friend")
          .eq("follower_id", targetId)
          .eq("followed_id", id)
          .maybeSingle(),
      ]);

      if (requestId !== checkRef.current) return;
      if (sentResult.error) throw sentResult.error;
      if (receivedResult.error) throw receivedResult.error;

      const sent = sentResult.data;
      const received = receivedResult.data;

      if (
        (sent?.status === "accepted" && sent?.is_friend === true) ||
        (received?.status === "accepted" && received?.is_friend === true)
      ) {
        setState("friends");
        setReceivedFollowId(null);
      } else if (sent?.status === "pending" && sent?.is_friend === true) {
        setState("pending_sent");
        setReceivedFollowId(null);
      } else if (received?.status === "pending" && received?.is_friend === true) {
        setState("pending_received");
        setReceivedFollowId(received.id);
      } else {
        setState("none");
        setReceivedFollowId(null);
      }
    } catch (error) {
      if (requestId !== checkRef.current) return;
      console.error("[FriendRequestButton] check", error);
      setState("unavailable");
      setReceivedFollowId(null);
      setCheckError(true);
    }
  }, [id, targetId, validTarget, isSelf]);

  useEffect(() => {
    check();
  }, [check]);

  useRelationChange(check);

  useEffect(() => {
    busyRef.current = false;
    setBusy(false);
    return () => {
      // Ignore les réponses d'une ancienne cible ou d'un ancien compte.
      actionRef.current += 1;
      checkRef.current += 1;
    };
  }, [id, targetId]);

  const run = async (event, action, confirmText) => {
    event?.stopPropagation?.();
    if (!id || !validTarget || isSelf || busyRef.current) return;
    if (confirmText && !window.confirm(confirmText)) return;

    busyRef.current = true;
    const actionId = ++actionRef.current;
    setBusy(true);
    try {
      const result = await action();
      if (actionId !== actionRef.current) return;
      if (result?.error) throw result.error;
    } catch (err) {
      if (actionId !== actionRef.current) return;
      console.error("[FriendRequestButton]", err);
      showToast(friendError(err), "error");
    } finally {
      if (actionId === actionRef.current) {
        busyRef.current = false;
        setBusy(false);
        emitRelationChange();
      }
    }
  };

  if (!validTarget || isSelf || state === "loading") return null;

  if (checkError || state === "unavailable") {
    return (
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); check(); }}
        className="px-4 py-1.5 rounded-full text-xs font-black !bg-baaro-surface2 !text-baaro-muted"
      >
        Réessayer
      </button>
    );
  }

  if (state === "friends") {
    return (
      <button
        type="button"
        disabled={busy}
        onClick={(e) => run(e, () => removeFriend(targetId), "Retirer cette personne de vos amis ?")}
        aria-label="Amis — retirer"
        className="px-4 py-1.5 rounded-full text-xs font-black flex items-center gap-1.5"
        style={{ background: COLORS.tealGlow, color: COLORS.teal }}
      >
        <Users size={13} /> Amis
      </button>
    );
  }

  if (state === "pending_sent") {
    return (
      <button
        type="button"
        disabled={busy}
        onClick={(e) => run(e, () => cancelFriendRequest(targetId), "Annuler la demande d'ami ?")}
        aria-label="Demande envoyée — annuler"
        className="px-4 py-1.5 rounded-full text-xs font-black flex items-center gap-1.5 !bg-baaro-surface2 !text-baaro-muted"
      >
        {busy ? <Loader2 size={13} className="animate-spin" /> : <Clock size={13} />}
        Demande envoyée
      </button>
    );
  }

  if (state === "pending_received") {
    return (
      <span className="flex items-center gap-1.5">
      <button
        type="button"
        onClick={(e) => receivedFollowId && run(e, () => acceptFriendRequest(receivedFollowId))}
        disabled={busy}
        className="px-4 py-1.5 rounded-full text-xs font-black transition-all active:scale-95 shadow-lg flex items-center gap-1.5 disabled:opacity-50"
        style={{ background: COLORS.tealGlow, color: COLORS.teal }}
      >
        {busy ? <Loader2 size={13} className="animate-spin" /> : <Users size={13} />}
        Accepter
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={(e) => receivedFollowId && run(e, () => rejectFriendRequest(receivedFollowId))}
        aria-label="Refuser la demande"
        className="h-7 w-7 rounded-full flex items-center justify-center disabled:opacity-50"
        style={{ background: COLORS.dangerGlow, color: COLORS.danger }}
      >
        <X size={13} />
      </button>
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => run(e, () => sendFriendRequest(targetId))}
      disabled={busy || !id}
      className="px-4 py-1.5 rounded-full text-xs font-black transition-all active:scale-95 hover:scale-105 shadow-lg flex items-center gap-1.5 disabled:opacity-50"
      style={{
        background: `linear-gradient(135deg, ${COLORS.gold}, ${COLORS.goldLight})`,
        color: COLORS.bg,
      }}
    >
      {busy ? <Loader2 size={13} className="animate-spin" /> : <UserPlus size={13} />}
      Ajouter en ami
    </button>
  );
};

export default FriendRequestButton;
