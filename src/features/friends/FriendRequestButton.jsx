import React, { useState, useEffect, useCallback } from "react";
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

  const validTarget = isValidAuthUserId(targetId);
  const isSelf = !!(id && validTarget && id === targetId);

  const check = useCallback(async () => {
    if (!id || !validTarget || isSelf) {
      setState("none");
      setReceivedFollowId(null);
      return;
    }

    try {
      const [{ data: sent }, { data: received }] = await Promise.all([
        supabase
          .from("follows")
          .select("id, status, is_friend")
          .eq("follower_id", id)
          .eq("followed_id", targetId)
          .maybeSingle(),
        supabase
          .from("follows")
          .select("id, status, is_friend")
          .eq("follower_id", targetId)
          .eq("followed_id", id)
          .maybeSingle(),
      ]);

      if (
        (sent?.status === "accepted" && sent?.is_friend === true) ||
        (received?.status === "accepted" && received?.is_friend === true)
      ) {
        setState("friends");
        setReceivedFollowId(null);
        return;
      }

      if (sent?.status === "pending" && sent?.is_friend === true) {
        setState("pending_sent");
        setReceivedFollowId(null);
        return;
      }

      if (received?.status === "pending" && received?.is_friend === true) {
        setState("pending_received");
        setReceivedFollowId(received.id);
        return;
      }

      setState("none");
      setReceivedFollowId(null);
    } catch (e) {
      console.error("[FriendRequestButton] check", e);
      setState("none");
      setReceivedFollowId(null);
    }
  }, [id, targetId, validTarget, isSelf, showToast]);

  useEffect(() => {
    check();
  }, [check]);

  const sendRequest = async (e) => {
    e?.stopPropagation?.();
    if (!id || !validTarget || isSelf || busy) return;

    setBusy(true);
    setState("pending_sent");

    try {
      const { error } = await sendFriendRequest(targetId);
      if (error) throw error;
      setState("pending_sent");
    } catch (err) {
      console.error("[FriendRequestButton] send", err);
      showToast(`Demande impossible : ${err?.message || "erreur"}`, "error");
      await check();
    } finally {
      setBusy(false);
    }
  };

  const acceptRequest = async (e) => {
    e?.stopPropagation?.();
    if (!id || busy || !receivedFollowId) return;
    setBusy(true);
    try {
      const { error } = await acceptFriendRequest(receivedFollowId);
      if (error) throw error;
      setState("friends");
      setReceivedFollowId(null);
      showToast("Ami ajouté !", "success");
    } catch (err) {
      console.error("[FriendRequestButton] accept", err);
      showToast(`Acceptation impossible : ${err?.message || "erreur"}`, "error");
      await check();
    } finally {
      setBusy(false);
    }
  };

  if (!validTarget || isSelf || state === "loading") return null;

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
