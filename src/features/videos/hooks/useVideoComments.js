import { useEffect, useRef, useState } from "react";
import { supabase } from "../../../supabaseClient.js";
import { useToast } from "../../../components/ToastContext.jsx";
import { API_BASE } from "../../../config.js";
import { discardUploadedMedia, uploadExternalMedia } from "../../../lib/externalMedia.js";
import { isMissingColumn } from "../utils/videosApi.js";
import { recordInteraction } from "../lib/feedScore.js";

const PAGE = 50;
const MAX_VOICE_BYTES = 10 * 1024 * 1024;
const SELECT =
  "id, content, created_at, has_video_reply, parent_comment_id, author_id, profiles:author_id(display_name, handle, flag, avatar_url)";

/**
 * Commentaires vidéo + réponse en vidéo.
 * onReplyWithVideo(payload) → ouvre le composeur en mode reply.
 */
export function useVideoComments({ user, setVideos, onRewardPoints, onReplyWithVideo }) {
  const { showToast, showPointsReward } = useToast();

  const [showComments, setShowComments] = useState(null);
  const [previewVideoId, setPreviewVideoId] = useState(null);
  const [comments, setComments] = useState({});
  const [meta, setMeta] = useState({}); // par vidéo : { loading, error, total }
  const [newComment, setNewComment] = useState("");
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState(null);
  const [sort, setSort] = useState("recent");
  const sendingRef = useRef(false);
  const deletingRef = useRef(new Set());
  const limitRef = useRef({});
  const requestRef = useRef({});

  const loadComments = async (videoId) => {
    const request = (requestRef.current[videoId] || 0) + 1;
    requestRef.current[videoId] = request;
    setMeta((prev) => ({ ...prev, [videoId]: { ...prev[videoId], loading: true, error: false } }));

    // Les plus récents d'abord : au-delà de la limite, ce sont les anciens qu'on cache.
    const query = (columns) =>
      supabase
        .from("video_comments")
        .select(columns, { count: "exact" })
        .eq("video_id", videoId)
        .order("created_at", { ascending: false })
        .limit(limitRef.current[videoId] || PAGE);

    const FULL = `${SELECT}, audio_url, audio_seconds, likes_count, updated_at, is_pinned, hidden_at`;
    let { data, error, count } = await query(FULL);
    if (error && isMissingColumn(error)) ({ data, error, count } = await query(`${SELECT}, audio_url, audio_seconds, likes_count, updated_at`));
    if (error && isMissingColumn(error)) ({ data, error, count } = await query(`${SELECT}, audio_url, audio_seconds`));
    // Base pas encore migrée : les commentaires texte restent lisibles.
    if (error && isMissingColumn(error)) ({ data, error, count } = await query(SELECT));

    if (requestRef.current[videoId] !== request) return;

    if (error) {
      console.error("[video-comments]", error);
      setMeta((prev) => ({ ...prev, [videoId]: { ...prev[videoId], loading: false, error: true } }));
      return;
    }

    const list = [...(data || [])].reverse();
    const total = count ?? list.length;
    const hasMore = total > list.length;

    // Le commentaire épinglé reste visible même s'il est plus ancien que la page chargée.
    if (!list.some((item) => item.is_pinned)) {
      const { data: pinned } = await supabase
        .from("video_comments")
        .select(FULL)
        .eq("video_id", videoId)
        .eq("is_pinned", true)
        .limit(1)
        .maybeSingle();
      if (requestRef.current[videoId] !== request) return;
      if (pinned && !list.some((item) => item.id === pinned.id)) list.unshift(pinned);
    }

    setComments((prev) => ({ ...prev, [videoId]: list }));
    setMeta((prev) => ({ ...prev, [videoId]: { loading: false, error: false, total, hasMore } }));
    setVideos((prev) =>
      prev.map((video) =>
        String(video.id) === String(videoId) ? { ...video, comments_count: total } : video,
      ),
    );
  };

  // Temps réel tant que la feuille est ouverte.
  const liveRef = useRef({});
  liveRef.current = { loadComments, comments };
  useEffect(() => {
    const targetVideoId = showComments || previewVideoId;
    if (!targetVideoId) return undefined;
    const reloadLive = () => liveRef.current.loadComments(targetVideoId);
    const channel = supabase
      .channel(`video-comments:${targetVideoId}:${Date.now()}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "video_comments", filter: `video_id=eq.${targetVideoId}` }, reloadLive)
      // Un « j'aime » ou une modification change la ligne : mise à jour sur place, sans recharger.
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "video_comments", filter: `video_id=eq.${targetVideoId}` }, (payload) => {
        const row = payload.new;
        if (!row?.id) return;
        setComments((prev) => {
          const list = prev[targetVideoId];
          if (!list?.some((item) => item.id === row.id)) return prev;
          return {
            ...prev,
            [targetVideoId]: list.map((item) =>
              item.id === row.id
                ? {
                    ...item,
                    content: row.content ?? item.content,
                    updated_at: row.updated_at ?? item.updated_at,
                    likes_count: row.likes_count ?? item.likes_count,
                    is_pinned: row.is_pinned ?? item.is_pinned,
                    hidden_at: row.hidden_at === undefined ? item.hidden_at : row.hidden_at,
                  }
                : item,
            ),
          };
        });
      })
      // Les suppressions ne sont pas filtrables côté serveur.
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "video_comments" }, (payload) => {
        if (liveRef.current.comments[targetVideoId]?.some((item) => item.id === payload.old?.id)) reloadLive();
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [showComments, previewVideoId]);

  const watchVideo = (videoId) => {
    const nextId = videoId == null ? null : String(videoId);
    setPreviewVideoId(nextId);
    if (nextId && !comments[nextId]?.length && !meta[nextId]?.loading) {
      void loadComments(nextId);
    }
  };

  const openComments = async (videoId) => {
    // Le brouillon ne doit pas partir sur une autre vidéo.
    if (showComments !== videoId) {
      setNewComment("");
      setReplyTo(null);
    }
    limitRef.current[videoId] = PAGE;
    setShowComments(videoId);
    await loadComments(videoId);
  };

  const reload = () => showComments && loadComments(showComments);

  const loadOlder = () => {
    if (!showComments) return;
    limitRef.current[showComments] = (limitRef.current[showComments] || PAGE) + PAGE;
    loadComments(showComments);
  };

  /** voice : { blob, seconds } facultatif. Renvoie true si le commentaire est parti. */
  const sendComment = async (voice = null, options = {}) => {
    const videoId = options.videoId || showComments;
    const text = options.text !== undefined ? String(options.text || "").trim() : newComment.trim();
    const parentId = options.parentId || replyTo?.id || null;
    if (!videoId || (!text && !voice) || sendingRef.current) return false;
    if (!user) {
      showToast("Connecte-toi pour commenter.", "error");
      return false;
    }
    sendingRef.current = true;
    setSending(true);

    let uploadedPath = null;

    try {
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();

      if (sessionError || !session?.access_token) {
        showToast("Session expirée. Reconnecte-toi pour commenter.", "error");
        return false;
      }

      let audio = {};
      if (voice) {
        const type = voice.blob.type || "audio/webm";
        const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : type.includes("mpeg") ? "mp3" : "webm";
        const uploaded = await uploadExternalMedia(
          new File([voice.blob], `vocal.${ext}`, { type }),
          { folder: "comments", compress: false, maxBytes: MAX_VOICE_BYTES },
        );
        uploadedPath = uploaded.path;
        audio = { audio_url: uploaded.url, audio_seconds: voice.seconds };
      }

      const response = await fetch(`${API_BASE}/api/social`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          action: "comment",
          video_id: videoId,
          text,
          ...audio,
          ...(parentId ? { parent_comment_id: parentId } : {}),
        }),
      });

      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok || !result.comment_id) {
        // Les refus (règles, blocage, limite) sont expliqués par le serveur.
        showToast(
          (response.status < 500 && result.error) || "Impossible d'envoyer le commentaire.",
          "error",
        );
        if (uploadedPath) await discardUploadedMedia(uploadedPath);
        return false;
      }

      if (options.text === undefined) {
        setNewComment((current) => (current.trim() === text ? "" : current));
      }
      setReplyTo((current) => (current?.id === parentId ? null : current));
      recordInteraction(videoId, "comment", user.id);
      onRewardPoints?.("comment_video", "Commentaire", result.comment_id);
      showPointsReward?.(2, "Commentaire");
      loadComments(videoId);
      return true;
    } catch (error) {
      console.error("[video-comment]", error);
      showToast("Impossible d'envoyer le commentaire. Vérifie ta connexion.", "error");
      // Le serveur refuse de supprimer un fichier déjà publié.
      if (uploadedPath) await discardUploadedMedia(uploadedPath);
      return false;
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const deleteComment = async (comment) => {
    const videoId = showComments;
    if (!user || !videoId || !comment?.id || deletingRef.current.has(comment.id)) return;
    if (!window.confirm("Supprimer ce commentaire ?")) return;
    deletingRef.current.add(comment.id);

    try {
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !session?.access_token) throw new Error("Session expirée. Reconnecte-toi.");
      const response = await fetch(`${API_BASE}/api/media`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ action: "delete_video_comment", comment_id: comment.id }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) throw new Error(result.error || "Suppression refusée");
      setReplyTo((current) => (current?.id === comment.id ? null : current));
      await loadComments(videoId);
    } catch (error) {
      console.error("[video-comment-delete]", error);
      showToast("Impossible de supprimer ce commentaire.", "error");
    } finally {
      deletingRef.current.delete(comment.id);
    }
  };

  /** Modifie son propre commentaire. Renvoie true si la modification est enregistrée. */
  const editComment = async (comment, text) => {
    const videoId = showComments;
    const clean = String(text || "").trim();
    if (!user || !videoId || !comment?.id) return false;
    if (!clean && !comment.audio_url) return false;
    try {
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !session?.access_token) throw new Error("Session expirée. Reconnecte-toi.");
      const response = await fetch(`${API_BASE}/api/social`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ action: "comment_edit", kind: "video", comment_id: comment.id, text: clean }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) {
        throw new Error((response.status < 500 && result.error) || "Modification refusée");
      }
      await loadComments(videoId);
      showToast("Commentaire modifié", "success");
      return true;
    } catch (error) {
      console.error("[video-comment-edit]", error);
      showToast(error.message || "Modification impossible.", "error");
      return false;
    }
  };

  /** Épingle ou désépingle un commentaire (auteur de la vidéo seulement). */
  const pinComment = async (comment, pinned) => {
    const videoId = showComments;
    if (!user || !videoId || !comment?.id) return;
    try {
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !session?.access_token) throw new Error("Session expirée. Reconnecte-toi.");
      const response = await fetch(`${API_BASE}/api/social`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ action: "comment_pin", kind: "video", comment_id: comment.id, pinned }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) {
        throw new Error((response.status < 500 && result.error) || "Épinglage impossible");
      }
      await loadComments(videoId);
      showToast(pinned ? "Commentaire épinglé" : "Commentaire désépinglé", "success");
    } catch (error) {
      console.error("[video-comment-pin]", error);
      showToast(error.message || "Épinglage impossible.", "error");
    }
  };

  /** Identifiant de la dernière vidéo publiée en réponse à un commentaire. */
  const findVideoReply = async (comment) => {
    const { data, error } = await supabase
      .from("videos")
      .select("id")
      .eq("reply_to_comment_id", comment.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data?.id) {
      showToast("Cette réponse vidéo n'est plus disponible.", "info");
      return null;
    }
    return data.id;
  };

  const replyWithVideo = (comment) => {
    if (!showComments || !comment?.id) return;
    if (!user) {
      showToast("Connecte-toi pour répondre en vidéo.", "error");
      return;
    }
    onReplyWithVideo?.({
      mode: "reply",
      replyToCommentId: comment.id,
      replyToVideoId: showComments,
      commentPreview: comment.content,
      commentAuthor: comment.profiles?.handle || comment.profiles?.display_name,
    });
    setShowComments(null);
  };

  const closeComments = () => setShowComments(null);

  return {
    showComments,
    comments,
    meta,
    newComment,
    setNewComment,
    sending,
    replyTo,
    setReplyTo,
    openComments,
    watchVideo,
    closeComments,
    reload,
    loadOlder,
    sendComment,
    deleteComment,
    editComment,
    pinComment,
    sort,
    setSort,
    findVideoReply,
    replyWithVideo,
  };
}
