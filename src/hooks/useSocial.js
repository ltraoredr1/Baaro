import { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "../supabaseClient.js";
import { isValidAuthUserId } from "../lib/currentUserId.js";

export const useSocial = (user_id) => {
  const [friends, setFriends] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [loadedUserId, setLoadedUserId] = useState(null);
  const requestRef = useRef(0);

  const fetchFriends = useCallback(async () => {
    const requestId = ++requestRef.current;

    if (!isValidAuthUserId(user_id)) {
      setFriends([]);
      setLoadedUserId(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoadedUserId(null);
    setFriends([]);
    setLoading(true);
    setError(null);
    try {
      const { data, error: rpcError } = await supabase.rpc("get_user_friends", {
        p_user_id: user_id,
      });
      if (rpcError) throw rpcError;
      if (requestId !== requestRef.current) return;

      const ids = [
        ...new Set(
          (data || [])
            .map((f) => f.friend_id || f.followed_id || f.following_id)
            .filter((x) => isValidAuthUserId(x))
        ),
      ].slice(0, 100);

      if (!ids.length) {
        setFriends([]);
        setLoadedUserId(user_id);
        return;
      }

      const { data: profiles, error: pErr } = await supabase
        .from("profiles")
        .select("id, display_name, handle, avatar_url, flag")
        .in("id", ids);
      if (pErr) throw pErr;
      if (requestId !== requestRef.current) return;

      const uniqueProfiles = [...new Map(
        (profiles || []).map((profile) => [profile.id, profile])
      ).values()];

      setFriends(uniqueProfiles);
      setLoadedUserId(user_id);
    } catch (e) {
      if (requestId !== requestRef.current) return;
      console.error("[useSocial]", e);
      setLoadedUserId(user_id);
      setError(e.message || "Erreur chargement amis");
      setFriends([]);
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, [user_id]);

  useEffect(() => {
    fetchFriends();

    if (!isValidAuthUserId(user_id)) {
      return () => {
        requestRef.current += 1;
      };
    }

    const refresh = () => fetchFriends();

    const outgoingChannel = supabase
      .channel(`social-friends-out-${user_id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "follows",
          filter: `follower_id=eq.${user_id}`,
        },
        refresh
      )
      .subscribe();

    const incomingChannel = supabase
      .channel(`social-friends-in-${user_id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "follows",
          filter: `followed_id=eq.${user_id}`,
        },
        refresh
      )
      .subscribe();

    return () => {
      requestRef.current += 1;
      supabase.removeChannel(outgoingChannel);
      supabase.removeChannel(incomingChannel);
    };
  }, [fetchFriends, user_id]);

  const currentUserLoaded = loadedUserId === user_id;

  return {
    friends: currentUserLoaded ? friends : [],
    loading: isValidAuthUserId(user_id) && (loading || !currentUserLoaded),
    error: currentUserLoaded ? error : null,
    reload: fetchFriends,
  };
};

export default useSocial;
