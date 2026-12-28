import { useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { supabase } from "../../../supabaseClient.js";
import { useToast } from "../../../components/ToastContext.jsx";
import { insertVideo } from "../utils/videosApi.js";
import { API_BASE } from "../../../config.js";
import { callSocial } from "../../../lib/notifyInteraction.js";
import { copyTextToClipboard, videoShareUrl } from "../../../lib/shareLinks.js";
import { recordInteraction } from "../lib/feedScore.js";

// Actions vidéo : likes, partages, reposts et suppression.
// Les notifications utilisent l'API existante /api/social.

async function notifyVideoInteraction({
  contentId,
  interactionType,
  recipientId = null,
}) {
  if (!contentId || !interactionType) return;

  try {
    const {
      data: { session },
      error: sessionError,
    } = await supabase.auth.getSession();

    if (sessionError || !session?.access_token) {
      console.warn(
        "[video-notification] Session indisponible.",
      );
      return;
    }

    const apiOrigin = String(API_BASE || "").replace(/\/$/, "");
    const response = await fetch(`${apiOrigin}/api/social`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({
        action: "notify_interaction",
        content_type: "video",
        interaction_type: interactionType,
        target_id: contentId, // Fix principal : aligné sur le contrat API /api/social
        content_id: contentId,
        recipient_id: recipientId,
      }),
    });

    if (!response.ok) {
      const result = await response.json().catch(() => ({}));

      console.warn(
        "[video-notification] Notification non envoyée :",
        result.error || response.status,
      );
    }
  } catch (error) {
    // Une erreur de notification ne doit pas annuler
    // un like, un partage ou un repost déjà réussi.
    console.warn(
      "[video-notification]",
      error?.message || error,
    );
  }
}

export function useVideoActions({
  user,
  setVideos,
  likedMap,
  setLikedMap,
  videoRefs,
  onRewardPoints,
}) {
  const { showToast, showPointsReward } = useToast();
  const [shareId, setShareId] = useState(null);
  const [storyBusyId, setStoryBusyId] = useState(null);
  const shareInFlightRef = useRef(new Set());
  const likeInFlightRef = useRef(new Set());
  const repostInFlightRef = useRef(new Set());

  // Publie une de ses propres vidéos (ou photos) en story pour 24 h.
  // Le fichier est déjà hébergé : on réutilise son URL, aucun nouvel envoi.
  const handleStory = async (video, { isImage = false } = {}) => {
    if (!user) {
      showToast("Connecte-toi pour publier en story.", "error");
      return;
    }

    if (!video?.id || storyBusyId) return;

    const authorId = video.author_id || video.user_id;

    if (authorId !== user.id) {
      showToast("Tu peux publier en story uniquement tes vidéos.", "error");
      return;
    }

    const mediaUrl = isImage
      ? video.media_url || video.image_url || video.video_url
      : video.video_url || video.media_url;

    if (!mediaUrl) {
      showToast("Cette vidéo ne peut pas être publiée en story.", "error");
      return;
    }

    if (!window.confirm("Publier cette vidéo en story pendant 24 h ?")) return;

    setStoryBusyId(video.id);

    try {
      const caption = String(video.title || "").trim().slice(0, 200);

      // visibility et expires_at : valeurs par défaut de la base (abonnés, 24 h).
      const { error } = await supabase.from("stories").insert({
        author_id: user.id,
        media_url: mediaUrl,
        media_type: isImage ? "image" : "video",
        caption: caption || null,
        publish_at: new Date().toISOString(),
      });

      if (error) throw error;

      callSocial("story_published").catch(() => {});
      showToast("Publié en story !", "success");
    } catch (error) {
      console.error("[video-to-story]", error);
      showToast("Impossible de publier en story.", "error");
    } finally {
      setStoryBusyId(null);
    }
  };

  const handleLike = async (videoId) => {
    if (!user) {
      showToast("Connecte-toi pour aimer une vidéo.", "error");
      return;
    }

    if (likeInFlightRef.current.has(videoId)) return;
    likeInFlightRef.current.add(videoId);

    const wasLiked = !!likedMap[videoId];

    // Mise à jour optimiste de l'interface.
    setLikedMap((prev) => ({
      ...prev,
      [videoId]: !wasLiked,
    }));

    setVideos((prev) =>
      prev.map((video) =>
        video.id === videoId
          ? {
              ...video,
              likes: Math.max(
                0,
                Number(video.likes || 0) + (wasLiked ? -1 : 1),
              ),
            }
          : video,
      ),
    );

    try {
      if (wasLiked) {
        const { error } = await supabase
          .from("video_likes")
          .delete()
          .eq("video_id", videoId)
          .eq("user_id", user.id);

        if (error) throw error;
        recordInteraction(videoId, "unlike", user.id);
      } else {
        const { error } = await supabase
          .from("video_likes")
          .insert({
            video_id: videoId,
            user_id: user.id,
          });

        // Déjà aimée (autre appareil) : le cœur reste, le compteur ne bouge pas.
        if (error?.code === "23505") {
          setVideos((prev) =>
            prev.map((video) =>
              video.id === videoId
                ? { ...video, likes: Math.max(0, Number(video.likes || 0) - 1) }
                : video,
            ),
          );
          return;
        }
        if (error) throw error;
        recordInteraction(videoId, "like", user.id);

        // Notifier l'auteur après l'enregistrement du like.
        await notifyVideoInteraction({
          contentId: videoId,
          interactionType: "like",
        });

        onRewardPoints?.(
          "like_video",
          "Vidéo aimée",
          videoId,
        );

        showPointsReward?.(2, "Vidéo aimée");
      }
    } catch (error) {
      console.error("[video-like]", error);

      setLikedMap((prev) => ({
        ...prev,
        [videoId]: wasLiked,
      }));

      setVideos((prev) =>
        prev.map((video) =>
          video.id === videoId
            ? {
                ...video,
                likes: Math.max(
                  0,
                  Number(video.likes || 0) + (wasLiked ? 1 : -1),
                ),
              }
            : video,
        ),
      );

      showToast("Impossible de modifier le like.", "error");
    } finally {
      likeInFlightRef.current.delete(videoId);
    }
  };

  const handleShare = async (video) => {
    const videoId = String(video?.id ?? "");
    if (!videoId || typeof window === "undefined" || shareInFlightRef.current.has(videoId)) return;
    shareInFlightRef.current.add(videoId);

    try {
      const shareOrigin = Capacitor.isNativePlatform()
        ? import.meta.env.VITE_PUBLIC_APP_URL || "https://baaro-xi.vercel.app"
        : window.location.origin;
      const shareUrl = videoShareUrl(shareOrigin, videoId);
      const shareData = {
        title: video.title || "Vidéo BAARO",
        text: "Regarde cette vidéo sur BAARO",
        url: shareUrl,
      };
      let shared = false;
      let canUseNativeShare =
        typeof navigator !== "undefined" &&
        typeof navigator.share === "function";
      if (canUseNativeShare && typeof navigator.canShare === "function") {
        try {
          canUseNativeShare = navigator.canShare(shareData);
        } catch {
          canUseNativeShare = false;
        }
      }
      if (canUseNativeShare) {
        try {
          await navigator.share(shareData);
          shared = true;
        } catch (shareErr) {
          if (shareErr?.name === "AbortError") throw shareErr;
          console.debug("[video-share] Feuille de partage indisponible :", shareErr);
        }
      }

      if (!shared) {
        if (!(await copyTextToClipboard(shareUrl))) {
          showToast("Impossible de copier le lien sur cet appareil.", "error");
          return;
        }
        setShareId(videoId);
        showToast("Lien copié !", "success");
        window.setTimeout(() => {
          setShareId((current) => (current === videoId ? null : current));
        }, 1800);
      } else {
        showToast("Vidéo partagée !", "success");
      }

      // Ces écritures sont idempotentes et restent hors du chemin utilisateur.
      if (user?.id) {
        // Compteur de partages (score du fil). Silencieux : ne bloque jamais le partage.
        // ignoreDuplicates : un 2e partage de la même vidéo ne fait rien (clé user_id + video_id).
        void (async () => {
          const { error } = await supabase
            .from("video_shares")
            .upsert(
              { user_id: user.id, video_id: videoId },
              { onConflict: "user_id,video_id", ignoreDuplicates: true },
            );
          if (error) {
            console.debug("[video-share-count]", error);
            return;
          }

          recordInteraction(videoId, "share", user.id);

          await notifyVideoInteraction({
            contentId: videoId,
            interactionType: "share",
            recipientId: video.author_id || video.user_id,
          });
        })().catch((shareError) => console.debug("[video-share-count]", shareError));
      }
    } catch (error) {
      // Annulation du menu de partage : aucune notification.
      if (error?.name !== "AbortError") {
        console.warn("[video-share]", error);
        showToast("Impossible de partager cette vidéo.", "error");
      }
    } finally {
      shareInFlightRef.current.delete(videoId);
    }
  };

  const handleShareToUser = (video, recipient) => {
    const videoId = String(video?.id ?? "");
    const recipientId = String(recipient?.id ?? "");
    if (!user?.id) {
      showToast("Connecte-toi pour envoyer une vidéo à un membre.", "error");
      return false;
    }
    if (!videoId || !recipientId || recipientId === String(user.id)) return false;

    try {
      const shareOrigin = Capacitor.isNativePlatform()
        ? import.meta.env.VITE_PUBLIC_APP_URL || "https://baaro-xi.vercel.app"
        : window.location.origin;
      const requestId = window.crypto?.randomUUID?.() ||
        `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      window.dispatchEvent(new CustomEvent("baaro:share-video-to-user", {
        detail: {
          requestId,
          videoId,
          videoTitle: String(video.title || "").trim().slice(0, 120),
          shareUrl: videoShareUrl(shareOrigin, videoId),
          recipient: {
            id: recipientId,
            displayName: String(recipient.display_name || "Membre Baarö").slice(0, 100),
            avatarUrl: recipient.avatar_url || null,
            flag: recipient.flag || null,
          },
        },
      }));
      return true;
    } catch (error) {
      console.warn("[video-share-to-user]", error);
      showToast("Impossible d’ouvrir la conversation.", "error");
      return false;
    }
  };

  const handleRepost = async (video) => {
    if (!user) {
      showToast("Connecte-toi pour reposter.", "error");
      return;
    }

    if (!video?.id || !video?.video_url) {
      showToast("Cette vidéo ne peut pas être repostée.", "error");
      return;
    }

    if (repostInFlightRef.current.has(video.id)) return;
    repostInFlightRef.current.add(video.id);

    const cleanHandle =
      video.profiles?.handle?.replace(/^@/, "") || "membre";

    try {
      const { data, error } = await insertVideo(
        {
          author_id: user.id,
          video_url: video.video_url,
          title: `🔁 ${video.title || "Vidéo BAARO"}`,
          description: `Repost de @${cleanHandle}`,
          duration: video.duration || "00:00",
          views: 0,
          likes: 0,
          is_repost: true,
          original_author_id: video.author_id || video.user_id,
          sound_id: video.sound_id || null,
        },
        video.sound_url
          ? {
              sound_url: video.sound_url,
              sound_title: video.sound_title || null,
              mute_original: !!video.mute_original,
            }
          : {},
      );

      if (error) throw error;

      // Notifier l'auteur de la vidéo originale.
      await notifyVideoInteraction({
        contentId: video.id,
        interactionType: "repost",
        recipientId: video.author_id || video.user_id,
      });

      onRewardPoints?.(
        "repost_video",
        "Repost",
        data?.id,
      );

      showPointsReward?.(5, "Repost");
      showToast("Vidéo repostée !", "success");
    } catch (error) {
      console.error("[video-repost]", error);
      showToast("Impossible de reposter cette vidéo.", "error");
    } finally {
      repostInFlightRef.current.delete(video.id);
    }
  };

  const handleDelete = async (videoId) => {
    if (!user) return;

    if (!window.confirm("Supprimer cette vidéo ?")) return;

    try {
      const { error } = await supabase
        .from("videos")
        .delete()
        .eq("id", videoId)
        .eq("author_id", user.id);

      if (error) throw error;

      setVideos((prev) =>
        prev.filter((video) => video.id !== videoId),
      );

      delete videoRefs.current[videoId];

      showToast("Vidéo supprimée.", "success");
    } catch (error) {
      console.error("[video-delete]", error);
      showToast("Impossible de supprimer la vidéo.", "error");
    }
  };

  return {
    handleLike,
    handleShare,
    handleShareToUser,
    handleRepost,
    handleDelete,
    handleStory,
    storyBusyId,
    shareId,
  };
}
