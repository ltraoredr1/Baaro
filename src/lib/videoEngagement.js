/**
 * Utilitaires engagement vidéo BAARO :
 * hashtags, collab (stitch/duo/reply), cadeaux, playlists.
 */
import { supabase } from "../supabaseClient.js";

/** Extrait les #hashtags d'un texte (sans #, lower). */
export function extractHashtags(text = "") {
  const normalized = String(text).normalize("NFC");
  const matches = normalized.match(/#[\p{L}\p{N}_]{2,40}/gu) || [];
  return [...new Set(
    matches.map((tag) => tag.slice(1).toLowerCase().normalize("NFC"))
  )].slice(0, 15);
}

/** Enregistre les hashtags d'une vidéo (RPC ou fallback client). */
/** Renvoie true si les hashtags sont enregistrés (ou s'il n'y en a pas), false sinon. */
export async function registerVideoHashtags(videoId, title, description) {
  if (!videoId) return true;
  const text = [title, description].filter(Boolean).join(" ");
  try {
    const { error } = await supabase.rpc("register_video_hashtags", {
      p_video_id: videoId,
      p_text: text,
    });
    if (!error) return true;
  } catch {
    // fallback ci-dessous
  }

  const tags = extractHashtags(text);
  if (!tags.length) return true;

  // Secours non destructif : ne supprime jamais les anciens tags
  // si la RPC transactionnelle est momentanément indisponible.
  try {
    const { error } = await supabase.from("video_hashtags").upsert(
      tags.map((tag) => ({ video_id: videoId, tag })),
      { onConflict: "video_id,tag", ignoreDuplicates: true },
    );
    return !error;
  } catch {
    return false;
  }
}

export async function getHashtagLeaderboard(tag, limit = 30) {
  const clean = String(tag || "").replace(/^#/, "").trim().normalize("NFC").toLowerCase();
  if (!clean) return [];
  const { data, error } = await supabase.rpc("get_hashtag_leaderboard", {
    p_tag: clean,
    p_limit: limit,
  });
  if (error) throw error;
  return data || [];
}

export async function listActiveChallenges() {
  const { data, error } = await supabase
    .from("video_challenges")
    .select("*")
    .eq("status", "active")
    .order("starts_at", { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function listGiftCatalog() {
  const { data, error } = await supabase
    .from("video_gifts_catalog")
    .select("*")
    .eq("active", true)
    .order("sort_order", { ascending: true });
  if (error) throw error;
  return data || [];
}

/** Crée le checkout d'un cadeau (prix et créateur fixés côté serveur). */
export async function startGiftCheckout({ videoId, giftCode, provider = "cinetpay" }) {
  const { data, error } = await supabase.rpc("start_video_gift_checkout", {
    p_video_id: videoId,
    p_gift_code: giftCode,
  });
  if (error) throw error;
  return { intent: data, provider };
}

export async function getCreatorTopGifters(creatorId, days = 30, limit = 20) {
  const { data, error } = await supabase.rpc("get_creator_top_gifters", {
    p_creator_id: creatorId,
    p_days: days,
    p_limit: limit,
  });
  if (error) throw error;
  return data || [];
}

export async function getPlaylistVideos(playlistId) {
  const { data, error } = await supabase.rpc("get_playlist_videos", {
    p_playlist_id: playlistId,
  });
  if (error) throw error;
  return data || [];
}

export async function createPlaylist({ title, description, isSeries = true }) {
  const { data: userData } = await supabase.auth.getUser();
  const userId = userData?.user?.id;
  if (!userId) throw new Error("AUTH_REQUIRED");

  const { data, error } = await supabase
    .from("video_playlists")
    .insert({
      author_id: userId,
      title: title.trim(),
      description: description?.trim() || null,
      is_series: isSeries,
    })
    .select("*")
    .single();
  if (error) throw error;
  return data;
}

export async function addVideoToPlaylist(playlistId, videoId, position = 0) {
  const { error } = await supabase.from("video_playlist_items").upsert({
    playlist_id: playlistId,
    video_id: videoId,
    position,
  });
  if (error) throw error;

  await supabase
    .from("videos")
    .update({ playlist_id: playlistId })
    .eq("id", videoId);
}

export async function listMyPlaylists() {
  const { data: userData } = await supabase.auth.getUser();
  const userId = userData?.user?.id;
  if (!userId) return [];

  const { data, error } = await supabase
    .from("video_playlists")
    .select("*")
    .eq("author_id", userId)
    .order("updated_at", { ascending: false });
  if (error) throw error;
  return data || [];
}

/** Payload collab à fusionner dans insertVideo */
export function buildCollabPayload(collab) {
  if (!collab?.mode) return {};
  return {
    collab_mode: collab.mode,
    source_video_id: collab.sourceVideoId || null,
    reply_to_comment_id: collab.replyToCommentId || null,
    reply_to_video_id: collab.replyToVideoId || null,
    stitch_start_ms: collab.stitchStartMs ?? null,
    stitch_end_ms: collab.stitchEndMs ?? null,
    playlist_id: collab.playlistId || null,
  };
}
