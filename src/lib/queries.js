/**
 * BAARO — Couche de requêtes Supabase centralisée
 * Toutes les lectures / écritures passent par ici.
 * Utilise handleDbError pour les messages FR.
 */

import { supabase } from "../supabaseClient";
import { handleDbError, getDbErrorMessage } from "./dbErrors";

// ============================================================
// HELPERS INTERNES
// ============================================================

async function run(queryPromise, { showToast, fallback } = {}) {
  const { data, error, count } = await queryPromise;
  if (error) {
    if (showToast) handleDbError(error, showToast, fallback);
    return { data: null, error, count: count ?? null };
  }
  return { data, error: null, count: count ?? null };
}

// ============================================================
// PROFILS
// ============================================================

export async function getProfile(user_id, opts = {}) {
  return run(
    supabase
      .from("profiles")
      .select("id, display_name, handle, flag, bio, created_at")
      .eq("id", user_id)
      .maybeSingle(),
    { ...opts, fallback: "Erreur chargement profil" }
  );
}

export async function getProfilesByIds(ids, opts = {}) {
  if (!ids?.length) return { data: [], error: null };
  return run(
    supabase
      .from("profiles")
      .select("id, display_name, handle, flag, bio")
      .in("id", ids),
    { ...opts, fallback: "Erreur chargement profils" }
  );
}

export async function upsertProfile(user_id, fields, opts = {}) {
  return run(
    supabase
      .from("profiles")
      .upsert({ id: user_id, ...fields })
      .select("id, display_name, handle, flag, bio, avatar_url, cover_url, location, country")
      .single(),
    { ...opts, fallback: "Erreur mise à jour profil" }
  );
}

export async function searchProfiles(query, limit = 20, opts = {}) {
  if (!query?.trim()) return { data: [], error: null };
  const q = query.trim();
  return run(
    supabase
      .from("profiles")
      .select("id, display_name, handle, flag, bio")
      .or(`display_name.ilike.%${q}%,handle.ilike.%${q}%`)
      .limit(limit),
    { ...opts, fallback: "Erreur recherche" }
  );
}

// ============================================================
// FOLLOWS / AMIS
// ============================================================

export async function followUser(current_user_id, targetUserId, opts = {}) {
  if (current_user_id === targetUserId) {
    const err = { message: "Impossible de se suivre soi-même" };
    if (opts.showToast) handleDbError(err, opts.showToast);
    return { data: null, error: err };
  }
  // toggle_follow BASCULE : on ne l'appelle que si on ne suit pas déjà
  const { data: existing } = await supabase
    .from("follows")
    .select("status,is_friend")
    .eq("follower_id", current_user_id)
    .eq("followed_id", targetUserId)
    .maybeSingle();
  if (existing && existing.status === "accepted" && !existing.is_friend) {
    return { data: true, error: null };
  }
  return run(
    supabase.rpc("toggle_follow", { p_target: targetUserId }),
    { ...opts, fallback: "Erreur de suivi" }
  );
}

export async function unfollowUser(current_user_id, targetUserId, opts = {}) {
  if (!current_user_id || !targetUserId || current_user_id === targetUserId) {
    return { data: null, error: { message: "Cible invalide" } };
  }

  const { data, error } = await supabase
    .from("follows")
    .delete()
    .eq("follower_id", current_user_id)
    .eq("followed_id", targetUserId)
    .eq("status", "accepted")
    .eq("is_friend", false)
    .select("id");

  if (error) {
    return run(Promise.resolve({ data: null, error }), {
      ...opts, fallback: "Erreur lors de l’arrêt du suivi"
    });
  }

  if (!data?.length) {
    return { data: null, error: { message: "Vous ne suivez pas ce compte." } };
  }

  return { data, error: null };
}

export async function isFollowing(current_user_id, targetUserId) {
  const { count, error } = await supabase
    .from("follows")
    .select("*", { count: "exact", head: true })
    .eq("follower_id", current_user_id)
    .eq("followed_id", targetUserId)
    .eq("status", "accepted");
  return { following: !error && (count || 0) > 0, error };
}

export async function getFollowers(user_id, opts = {}) {
  const { data, error } = await run(
    supabase
      .from("follows")
      .select("follower_id")
      .eq("followed_id", user_id)
      .eq("status", "accepted"),
    opts
  );
  return {
    data: (data || []).map((r) => r.follower_id),
    error,
  };
}

export async function getFollowing(user_id, opts = {}) {
  const { data, error } = await run(
    supabase
      .from("follows")
      .select("followed_id")
      .eq("follower_id", user_id)
      .eq("status", "accepted"),
    opts
  );
  return {
    data: (data || []).map((r) => r.followed_id),
    error,
  };
}

export async function getFollowersCount(user_id) {
  const { count, error } = await supabase
    .from("follows")
    .select("*", { count: "exact", head: true })
    .eq("followed_id", user_id)
    .eq("status", "accepted");
  return { count: error ? 0 : count || 0, error };
}

export async function getFollowingCount(user_id) {
  const { count, error } = await supabase
    .from("follows")
    .select("*", { count: "exact", head: true })
    .eq("follower_id", user_id)
    .eq("status", "accepted");
  return { count: error ? 0 : count || 0, error };
}

export async function sendFriendRequest(current_user_id, targetUserId, opts = {}) {
  if (!current_user_id || !targetUserId || current_user_id === targetUserId) {
    const error = { message: "Cible invalide ou demande à soi-même impossible" };
    if (opts.showToast) handleDbError(error, opts.showToast);
    return { data: null, error };
  }

  const result = await run(
    supabase.rpc("send_friend_request", { p_target: targetUserId }),
    { ...opts, fallback: "Erreur demande d'ami" }
  );

  if (!result.error && result.data === true) {
    try {
      const { data: row } = await supabase
        .from("follows")
        .select("status")
        .eq("follower_id", current_user_id)
        .eq("followed_id", targetUserId)
        .maybeSingle();
      const interactionType =
        row?.status === "accepted" ? "friend_accepted" : "friend_request";
      const { notifyInteraction } = await import("./notifyInteraction.js");
      void notifyInteraction({
        contentType: "user",
        interactionType,
        targetId: targetUserId,
      });
    } catch {}
  }

  return result;
}

export async function acceptFriendRequest(followId, opts = {}) {
  if (!followId) return { data: null, error: { message: "Demande invalide" } };

  let followerId = null;
  try {
    const { data: row } = await supabase
      .from("follows")
      .select("follower_id")
      .eq("id", followId)
      .eq("is_friend", true)
      .eq("status", "pending")
      .maybeSingle();
    followerId = row?.follower_id || null;
  } catch {}

  const result = await run(
    supabase.rpc("accept_friend_request", { p_follow_id: followId }),
    { ...opts, fallback: "Erreur acceptation" }
  );

  if (!result.error && followerId) {
    try {
      const { notifyInteraction } = await import("./notifyInteraction.js");
      void notifyInteraction({
        contentType: "user",
        interactionType: "friend_accepted",
        targetId: followerId,
      });
    } catch {}
  }

  return result;
}

export async function rejectFriendRequest(followId, opts = {}) {
  if (!followId) return { data: null, error: { message: "Demande invalide" } };

  return run(
    supabase.rpc("reject_friend_request", { p_follow_id: followId }),
    { ...opts, fallback: "Erreur refus" }
  );
}

export async function getFriends(user_id, opts = {}) {
  const { data, error } = await run(
    supabase
      .from("follows")
      .select("followed_id")
      .eq("follower_id", user_id)
      .eq("is_friend", true)
      .eq("status", "accepted"),
    opts
  );
  return {
    data: (data || []).map((r) => r.followed_id),
    error,
  };
}

export async function getPendingFriendRequests(user_id, opts = {}) {
  return run(
    supabase
      .from("follows")
      .select("id, follower_id, created_at")
      .eq("followed_id", user_id)
      .eq("is_friend", true)
      .eq("status", "pending"),
    { ...opts, fallback: "Erreur chargement demandes" }
  );
}

// ============================================================
