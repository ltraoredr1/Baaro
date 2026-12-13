import { useRef, useState } from "react";
import { supabase } from "../../../supabaseClient.js";
import { useToast } from "../../../components/ToastContext.jsx";
import { API_BASE } from "../../../config.js";

const PAGE = 50;
const SELECT =
  "id, content, created_at, has_video_reply, parent_comment_id, author_id, profiles:author_id(display_name, handle, flag, avatar_url)";

/**
 * Commentaires vidéo + réponse en vidéo.
 * onReplyWithVideo(payload) → ouvre le composeur en mode reply.
 */
export function useVideoComments({ user, setVideos, onRewardPoints, onReplyWithVideo }) {
  const { showToast, showPointsReward } = useToast();

  const [showComments, setShowComments] = useState(null);
  const [comments, setComments] = useState({});
  const [meta, setMeta] = useState({}); // par vidéo : { loading, error, total }
  const [newComment, setNewComment] = useState("");
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const deletingRef = useRef(new Set());
  const limitRef = useRef({});
  const requestRef = useRef({});

  const loadComments = async (videoId) => {
    const request = (requestRef.current[videoId] || 0) + 1;
    requestRef.current[videoId] = request;
    setMeta((prev) => ({ ...prev, [videoId]: { ...prev[videoId], loading: true, error: false } }));

    // Les plus récents d'abord : au-delà de la limite, ce sont les anciens qu'on cache.
    const { data, error, count } = await supabase
      .from("video_comments")
      .select(SELECT, { count: "exact" })
      .eq("video_id", videoId)
      .order("created_at", { ascending: false })
      .limit(limitRef.current[videoId] || PAGE);

    if (requestRef.current[videoId] !== request) return;

    if (error) {
      console.error("[video-comments]", error);
      setMeta((prev) => ({ ...prev, [videoId]: { ...prev[videoId], loading: false, error: true } }));
      return;
    }

    const list = [...(data || [])].reverse();
    const total = count ?? list.length;
    setComments((prev) => ({ ...prev, [videoId]: list }));
    setMeta((prev) => ({ ...prev, [videoId]: { loading: false, error: false, total } }));
    setVideos((prev) =>
      prev.map((video) =>
        String(video.id) === String(videoId) ? { ...video, comments_count: total } : video,
      ),
    );
  };

  const openComments = async (videoId) => {
    // Le brouillon ne doit pas partir sur une autre vidéo.
    if (showComments !== videoId) setNewComment("");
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

  const sendComment = async () => {
    if (!showComments || !newComment.trim() || sendingRef.current) return;
    if (!user) {
      showToast("Connecte-toi pour commenter.", "error");
      return;
    }
    sendingRef.current = true;
    setSending(true);

    const videoId = showComments;
    const text = newComment.trim();

    try {
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();

      if (sessionError || !session?.access_token) {
        showToast("Session expirée. Reconnecte-toi pour commenter.", "error");
        return;
      }

      const response = await fetch(`${API_BASE}/api/social`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ action: "comment", video_id: videoId, text }),
      });

      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok || !result.comment_id) {
        // Les refus (règles, blocage, limite) sont expliqués par le serveur.
        showToast(
          (response.status < 500 && result.error) || "Impossible d'envoyer le commentaire.",
          "error",
        );
        return;
      }

      setNewComment((current) => (current.trim() === text ? "" : current));
      onRewardPoints?.("comment_video", "Commentaire", result.comment_id);
      showPointsReward?.(2, "Commentaire");
      await loadComments(videoId);
    } catch (error) {
      console.error("[video-comment]", error);
      showToast("Impossible d'envoyer le commentaire. Vérifie ta connexion.", "error");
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
      // .select : sans droit, la base ne supprime rien et ne signale pas d'erreur.
      const { data, error } = await supabase
        .from("video_comments")
        .delete()
        .eq("id", comment.id)
        .select("id");
      if (error || !data?.length) throw error || new Error("Suppression refusée");
      await loadComments(videoId);
    } catch (error) {
      console.error("[video-comment-delete]", error);
      showToast("Impossible de supprimer ce commentaire.", "error");
    } finally {
      deletingRef.current.delete(comment.id);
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
    openComments,
    closeComments,
    reload,
    loadOlder,
    sendComment,
    deleteComment,
    findVideoReply,
    replyWithVideo,
  };
}
