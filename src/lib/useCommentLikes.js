import { useEffect, useRef, useState } from "react";
import { supabase } from "../supabaseClient.js";
import { API_BASE } from "../config.js";

const TABLES = { post: "comment_likes", video: "video_comment_likes" };

/** Prévient l'auteur du commentaire. Silencieux : un échec ne gêne pas le « j'aime ». */
async function notifyLike(kind, commentId) {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) return;
    await fetch(`${API_BASE}/api/social`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ action: "comment_liked", kind, comment_id: commentId }),
    });
  } catch (error) {
    console.warn("[comment-likes] notification", error);
  }
}

/** « J'aime » des commentaires affichés : état personnel, total et bascule immédiate. */
export function useCommentLikes(kind, comments, userId, onError) {
  const [mine, setMine] = useState({});
  const [pendingCounts, setPendingCounts] = useState({});
  const busy = useRef(new Set());
  const table = TABLES[kind];
  const key = comments.map((comment) => comment.id).join(",");

  useEffect(() => {
    setMine({});
    setPendingCounts({});
  }, [userId]);

  useEffect(() => {
    if (!userId || !key) return undefined;
    let alive = true;
    const ids = key.split(",");
    (async () => {
      const found = {};
      for (let i = 0; i < ids.length; i += 150) {
        const batch = ids.slice(i, i + 150);
        const { data, error } = await supabase.from(table).select("comment_id").eq("user_id", userId).in("comment_id", batch);
        if (error) throw error;
        batch.forEach((id) => { found[id] = false; });
        (data || []).forEach((row) => { found[row.comment_id] = true; });
      }
      if (!alive) return;
      setMine((prev) => {
        const next = { ...prev, ...found };
        busy.current.forEach((id) => { next[id] = prev[id]; });
        return next;
      });
    })().catch((error) => console.warn("[comment-likes]", error));
    return () => { alive = false; };
  }, [table, key, userId]);

  const isLiked = (comment) => !!mine[comment.id];

  // Le total local ne vaut que tant que le serveur n'a pas renvoyé un nouveau total.
  const countOf = (comment) => {
    const local = pendingCounts[comment.id];
    const server = comment.likes_count || 0;
    return local && local.base === server ? local.count : server;
  };

  const toggle = async (comment) => {
    if (!userId) return onError?.("Connecte-toi pour aimer un commentaire.");
    if (busy.current.has(comment.id)) return undefined;
    busy.current.add(comment.id);

    const liked = !mine[comment.id];
    const before = countOf(comment);
    const apply = (value, count) => {
      setMine((prev) => ({ ...prev, [comment.id]: value }));
      setPendingCounts((prev) => ({ ...prev, [comment.id]: { base: comment.likes_count || 0, count } }));
    };
    apply(liked, Math.max(0, before + (liked ? 1 : -1)));

    try {
      const { error } = liked
        ? await supabase.from(table).insert({ comment_id: comment.id, user_id: userId })
        : await supabase.from(table).delete().eq("comment_id", comment.id).eq("user_id", userId);
      if (error?.code === "23505") apply(true, before); // déjà aimé ailleurs
      else if (error) throw error;
      else if (liked && comment.author_id && comment.author_id !== userId) void notifyLike(kind, comment.id);
    } catch (error) {
      console.warn("[comment-likes]", error);
      apply(!liked, before);
      onError?.("Action impossible. Réessaie.");
    } finally {
      busy.current.delete(comment.id);
    }
    return undefined;
  };

  return { isLiked, countOf, toggle };
}
