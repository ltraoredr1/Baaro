import React, { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "../../supabaseClient.js";
import { COLORS } from "../../theme.js";
import { useToast } from "../../components/ToastContext.jsx";
import { isValidAuthUserId } from "../../lib/currentUserId.js";
import { emitRelationChange, useRelationChange } from "./relationEvents.js";
import { friendError } from "./errors.js";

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

const FollowButton = ({ targetId, compact = false }) => {
  const id = useCurrentUser();
  const { showToast } = useToast();
  const [relation, setRelation] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const checkRef = useRef(0);
  const mutationRef = useRef(false);
  const loadedRef = useRef(null);
  const identityRef = useRef("");
  const mutationVersionRef = useRef(0);
  identityRef.current = `${id || ""}:${targetId || ""}`;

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

    if (loadedRef.current !== `${id}:${targetId}`) setLoading(true);
    loadedRef.current = `${id}:${targetId}`;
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
    mutationVersionRef.current += 1;
    mutationRef.current = false;
    check();
    return () => {
      checkRef.current += 1;
      mutationVersionRef.current += 1;
      mutationRef.current = false;
    };
  }, [check]);

  useRelationChange(check);

  const toggle = async (event) => {
    event.stopPropagation();

    if (failed) { check(); return; }
    if (!id || !validTarget || isSelf || loading || mutationRef.current) return;
    if (relation?.is_friend || relation?.status === "pending") return;

    mutationRef.current = true;
    const mutationVersion = ++mutationVersionRef.current;
    const mutationIdentity = identityRef.current;
    setLoading(true);

    try {
      // Un autre écran a pu changer l'état : on ne bascule jamais à l'aveugle
      const { data: fresh, error: freshError } = await supabase
        .from("follows")
        .select("status,is_friend")
        .eq("follower_id", id)
        .eq("followed_id", targetId)
        .maybeSingle();
      if (freshError) throw freshError;
      if (
        mutationVersion !== mutationVersionRef.current ||
        mutationIdentity !== identityRef.current
      ) return;

      const shown = relation?.status === "accepted";
      const actual = fresh?.status === "accepted";
      if (shown === actual && !fresh?.is_friend && fresh?.status !== "pending") {
        const { data: nowFollowing, error } = await supabase.rpc("toggle_follow", {
          p_target: targetId,
        });
        if (error) throw error;
        // Affichage immédiat avec la réponse du serveur (pas de nouvelle lecture)
        if (
          typeof nowFollowing === "boolean" &&
          mutationVersion === mutationVersionRef.current &&
          mutationIdentity === identityRef.current
        ) {
          setRelation(nowFollowing ? { status: "accepted", is_friend: false } : null);
          return;
        }
      }
      if (
        mutationVersion === mutationVersionRef.current &&
        mutationIdentity === identityRef.current
      ) await check();
    } catch (error) {
      if (
        mutationVersion === mutationVersionRef.current &&
        mutationIdentity === identityRef.current
      ) {
        console.error("[FollowButton] toggle:", error);
        showToast(friendError(error), "error");
        await check();
      }
    } finally {
      if (mutationVersion === mutationVersionRef.current) {
        mutationRef.current = false;
        if (mutationIdentity === identityRef.current) {
          setLoading(false);
          emitRelationChange();
        }
      }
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
      disabled={loading || !id || isFriend || isPending}
      aria-pressed={isFollowing}
      aria-busy={loading}
      aria-label={
        failed ? "État du suivi indisponible" :
        isFriend ? "Déjà ami" :
        isPending ? "Demande en attente" :
        isFollowing ? "Ne plus suivre" : "Suivre"
      }
      className={`${compact ? "px-2.5 py-1 text-[11px]" : "px-4 py-1.5 text-xs"} rounded-full font-black transition-all active:scale-95 hover:scale-105 shadow-lg`}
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
        failed ? "Réessayer" :
        isFriend ? "Ami" :
        isPending ? "En attente" :
        isFollowing ? "Suivi" : "Suivre"}
    </button>
  );
};

export default FollowButton;
