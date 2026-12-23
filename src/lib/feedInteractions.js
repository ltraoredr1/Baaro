import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { supabase } from "../supabaseClient.js";
import { buildInteractionMap } from "./feedInteractionState.js";

function isUuid(value) {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function isMissingPostSharesCounter(error) {
  const message = String(error?.message || "");
  return ["PGRST202", "PGRST205", "42883", "42P01"].includes(error?.code) ||
    (/(get_post_share_counts|post_shares)/i.test(message) &&
      /(does not exist|not found|schema cache|could not find|undefined function|undefined table)/i.test(message));
}

export async function fetchFeedInteractions(postIds, userId) {
  const ids = [...new Set((postIds || []).filter(Boolean))];
  if (!ids.length) return new Map();

  const chunks = [];
  for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100));
  const empty = Promise.resolve({ data: [], error: null });

  const results = await Promise.all(chunks.map((chunk) => Promise.all([
    // Seulement mes j'aime : le total vient de posts.likes_count
    isUuid(userId) ? supabase.from("post_likes").select("post_id,user_id").eq("user_id", userId).in("post_id", chunk) : empty,
    supabase.rpc("get_post_share_counts", { p_post_ids: chunk }),
    isUuid(userId) ? supabase.from("post_bookmarks").select("post_id").eq("user_id", userId).in("post_id", chunk) : empty,
  ])));

  const likes = [];
  const shares = [];
  const bookmarks = [];
  for (const [likesResult, sharesResult, bookmarksResult] of results) {
    if (likesResult.error) throw likesResult.error;
    if (sharesResult.error && !isMissingPostSharesCounter(sharesResult.error)) throw sharesResult.error;
    if (bookmarksResult.error) throw bookmarksResult.error;
    likes.push(...(likesResult.data || []));
    shares.push(...(sharesResult.error ? [] : sharesResult.data || []));
    bookmarks.push(...(bookmarksResult.data || []));
  }

  const map = buildInteractionMap({
    likes,
    shares,
    bookmarks,
    userId,
  });
  return map;
}

export function useFeedInteractions(postIds, userId) {
  const [interactions, setInteractions] = useState(() => new Map());
  const patchVersionRef = useRef(0);
  const patchesRef = useRef(new Map());
  const key = [...new Set((postIds || []).filter(Boolean))].join(",");
  useLayoutEffect(() => {
    let cancelled = false;
    setInteractions(new Map());
    patchesRef.current = new Map();
    if (!key) {
      return () => { cancelled = true; };
    }
    const requestVersion = patchVersionRef.current;
    fetchFeedInteractions(key.split(","), userId)
      .then((next) => {
        if (cancelled) return;
        for (const [postId, patch] of patchesRef.current) {
          if (patch.version > requestVersion) {
            next.set(postId, { ...next.get(postId), ...patch.changes });
          }
        }
        setInteractions(next);
      })
      .catch((error) => { console.warn("[feed] interactions", error); });
    return () => { cancelled = true; };
  }, [key, userId]);
  // Mise à jour locale pour que l'état survive aux changements d'onglet
  const patch = useCallback((postId, changes) => {
    const version = ++patchVersionRef.current;
    const previousPatch = patchesRef.current.get(postId);
    patchesRef.current.set(postId, {
      version,
      changes: { ...previousPatch?.changes, ...changes },
    });
    setInteractions((previous) => new Map(previous).set(postId, {
      reactionCount: 0, reaction: null, shareCount: 0, saved: false,
      ...previous.get(postId), ...changes,
    }));
  }, []);
  return [interactions, patch];
}
