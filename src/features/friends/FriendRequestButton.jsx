import React, { useState, useEffect, useCallback, useRef } from "react";
import { supabase, acceptFriendRequest, sendFriendRequest } from "../../supabaseClient.js";
import { useToast } from "../../components/ToastContext.jsx";
import { useCurrentUser } from "../../hooks/useCommunity.js";
import { COLORS } from "../../theme.js";
import { UserPlus, Clock, Users, Loader2 } from "lucide-react";
import { isValidAuthUserId } from "../../lib/currentUserId.js";

const FriendRequestButton = ({ targetId }) => {
  const { id } = useCurrentUser();
  const { showToast } = useToast();
  const [state, setState] = useState("loading");
  const [busy, setBusy] = useState(false);
  const [receivedFollowId, setReceivedFollowId] = useState(null);
  const [checkError, setCheckError] = useState(false);
  const checkRef = useRef(0);
  const actionRef = useRef(0);
  const identityRef = useRef({ id, targetId });
  identityRef.current = { id, targetId };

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

    setState("loading");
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
    actionRef.current += 1;
    setBusy(false);
    check();

    return () => {
      actionRef.current += 1;
    };
  }, [check]);

  const sendRequest = async (e) => {
    e?.stopPropagation?.();
    if (!id || !validTarget || isSelf || busy) return;

    const actionId = ++actionRef.current;
    const actionIdentity = { id, targetId };
    const isCurrent = () =>
      actionRef.current === actionId &&
      identityRef.current.id === actionIdentity.id &&
      identityRef.current.targetId === actionIdentity.targetId;

    setBusy(true);
    setState("pending_sent");

    try {
      const { error } = await sendFriendRequest(targetId);
      if (error) throw error;
      if (isCurrent()) setState("pending_sent");
    } catch (err) {
      if (!isCurrent()) return;
      console.error("[FriendRequestButton] send", err);
      showToast(`Demande impossible : ${err?.message || "erreur"}`, "error");
      await check();
    } finally {
      if (isCurrent()) setBusy(false);
    }
  };

  const acceptRequest = async (e) => {
    e?.stopPropagation?.();
    if (!id || busy || !receivedFollowId) return;

    const actionId = ++actionRef.current;
    const actionIdentity = { id, targetId };
    const isCurrent = () =>
      actionRef.current === actionId &&
      identityRef.current.id === actionIdentity.id &&
      identityRef.current.targetId === actionIdentity.targetId;

    setBusy(true);
    try {
      const { error } = await acceptFriendRequest(receivedFollowId);
      if (error) throw error;
      if (!isCurrent()) return;
      setState("friends");
      setReceivedFollowId(null);
      showToast("Ami ajouté !", "success");
    } catch (err) {
      if (!isCurrent()) return;
      console.error("[FriendRequestButton] accept", err);
      showToast(`Acceptation impossible : ${err?.message || "erreur"}`, "error");
      await check();
    } finally {
      if (isCurrent()) setBusy(false);
    }
  };

  if (!validTarget || isSelf || state === "loading") return null;

  if (checkError || state === "unavailable") {
    return (
      <span
        className="px-4 py-1.5 rounded-full text-xs font-black"
        style={{ background: COLORS.surface2, color: COLORS.muted }}
      >
        Indisponible
      </span>
    );
  }

  if (state === "friends") {
    return (
      <span
        className="px-4 py-1.5 rounded-full text-xs font-black flex items-center gap-1.5"
        style={{ background: "rgba(16,185,129,0.15)", color: "#10b981" }}
      >
        <Users size={13} /> Amis
      </span>
    );
  }

  if (state === "pending_sent") {
    return (
      <span
        className="px-4 py-1.5 rounded-full text-xs font-black flex items-center gap-1.5"
        style={{ background: COLORS.surface2, color: COLORS.muted }}
      >
        {busy ? <Loader2 size={13} className="animate-spin" /> : <Clock size={13} />}
        Demande envoyée
      </span>
    );
  }

  if (state === "pending_received") {
    return (
      <button
        type="button"
        onClick={acceptRequest}
        disabled={busy}
        className="px-4 py-1.5 rounded-full text-xs font-black transition-all active:scale-95 shadow-lg flex items-center gap-1.5 disabled:opacity-50"
        style={{ background: "rgba(16,185,129,0.18)", color: "#10b981" }}
      >
        {busy ? <Loader2 size={13} className="animate-spin" /> : <Users size={13} />}
        Accepter
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={sendRequest}
      disabled={busy || !id}
      className="px-4 py-1.5 rounded-full text-xs font-black transition-all active:scale-95 hover:scale-105 shadow-lg flex items-center gap-1.5 disabled:opacity-50"
      style={{
        background: `linear-gradient(135deg, ${COLORS.gold}, #ff8c42)`,
        color: COLORS.bg,
      }}
    >
      {busy ? <Loader2 size={13} className="animate-spin" /> : <UserPlus size={13} />}
      Ajouter
    </button>
  );
};

export default FriendRequestButton;
