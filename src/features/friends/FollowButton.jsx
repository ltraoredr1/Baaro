import React, { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "../../supabaseClient.js";
import { COLORS } from "../../theme.js";
import { useToast } from "../../components/ToastContext.jsx";
import { isValidAuthUserId } from "../../lib/currentUserId.js";

function useCurrentUser() {
  const [id, setId] = useState(null);

  useEffect(() => {
    let active = true;

    const get = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (active) {
          const uid = session?.user?.id;
          setId(uid && isValidAuthUserId(uid) ? uid : null);
        }
      } catch {
        if (active) setId(null);
      }
    };

    get();

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      const uid = session?.user?.id;
      setId(uid && isValidAuthUserId(uid) ? uid : null);
    });

    return () => {
      active = false;
      sub?.subscription?.unsubscribe();
    };
  }, []);

  return id;
}

const FollowButton = ({ targetId }) => {
  const id = useCurrentUser();
  const { showToast } = useToast();
  const [relation, setRelation] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const checkRef = useRef(0);
  const mutationRef = useRef(false);

  const validTarget = isValidAuthUserId(targetId);
  const isSelf = Boolean(id && validTarget && id === targetId);

  const check = useCallback(async () => {
    const requestId = ++checkRef.current;

    if (!id || !validTarget || isSelf) {
      setRelation(null);
      setFailed(false);
      setLoading(false);
      return;
    }

    setLoading(true);
    setFailed(false);

    try {
      const { data, error } = await supabase
        .from("follows")
        .select("status,is_friend")
        .eq("follower_id", id)
        .eq("followed_id", targetId)
        .maybeSingle();

      if (requestId !== checkRef.current) return;
      if (error) throw error;

      setRelation(data || null);
    } catch (error) {
      if (requestId !== checkRef.current) return;
      console.error("[FollowButton] check:", error);
      setRelation(null);
      setFailed(true);
    } finally {
      if (requestId === checkRef.current) setLoading(false);
    }
  }, [id, targetId, validTarget, isSelf]);

  useEffect(() => {
    check();
    return () => {
      checkRef.current += 1;
    };
  }, [check]);

  const toggle = async (event) => {
    event.stopPropagation();

    if (!id || !validTarget || isSelf || loading || failed || mutationRef.current) return;
    if (relation?.is_friend || relation?.status === "pending") return;

    mutationRef.current = true;
    setLoading(true);

    try {
      if (relation?.status === "accepted") {
        const { data, error } = await supabase
          .from("follows")
          .delete()
          .eq("follower_id", id)
          .eq("followed_id", targetId)
          .eq("status", "accepted")
          .eq("is_friend", false)
          .select("follower_id")
          .maybeSingle();

        if (error) throw error;
        if (!data) throw new Error("Relation modifiée ou protégée. Actualisez.");
        setRelation(null);
      } else {
        const { data, error } = await supabase
          .from("follows")
          .insert({
            follower_id: id,
            followed_id: targetId,
            status: "accepted",
            is_friend: false,
          })
          .select("status,is_friend")
          .single();

        if (error) throw error;
        setRelation(data);
      }
    } catch (error) {
      console.error("[FollowButton] toggle:", error);
      showToast(`Abonnement impossible : ${error?.message || "erreur"}`, "error");
      await check();
    } finally {
      mutationRef.current = false;
      setLoading(false);
    }
  };

  if (!validTarget || isSelf) return null;

  const isFriend = relation?.is_friend === true && relation?.status === "accepted";
  const isPending = relation?.status === "pending";
  const isFollowing = relation?.status === "accepted" && !isFriend;

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={loading || !id || failed || isFriend || isPending}
      aria-label={
        failed ? "État de l'abonnement indisponible" :
        isFriend ? "Déjà ami" :
        isPending ? "Demande en attente" :
        isFollowing ? "Se désabonner" : "S'abonner"
      }
      className="px-4 py-1.5 rounded-full text-xs font-black transition-all active:scale-95 hover:scale-105 shadow-lg"
      style={{
        background: isFollowing || isFriend || isPending
          ? COLORS.surface2
          : `linear-gradient(135deg, ${COLORS.gold}, #ff8c42)`,
        color: isFollowing || isFriend || isPending ? COLORS.muted : COLORS.bg,
        border: isFollowing || isFriend || isPending
          ? `1px solid ${COLORS.border}`
          : "none",
      }}
    >
      {loading ? "…" :
        failed ? "Indisponible" :
        isFriend ? "Ami" :
        isPending ? "En attente" :
        isFollowing ? "Abonné" : "S'abonner"}
    </button>
  );
};

export default FollowButton;
