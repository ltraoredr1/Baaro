import { useState, useCallback } from "react";
import { useToast } from "../../../components/ToastContext.jsx";

/**
 * Duo / Stitch / Reply vidéo.
 * Prépare le contexte collab puis ouvre le composeur via onOpenComposer.
 */
export function useVideoCollab({ onOpenComposer, soundPicker }) {
  const { showToast } = useToast();
  const [collab, setCollab] = useState(null);

  const startStitch = useCallback(
    (video) => {
      if (!video?.id) return;
      const payload = {
        mode: "stitch",
        sourceVideoId: video.id,
        sourceTitle: video.title,
        sourceUrl: video.video_url,
        sourceThumb: video.thumbnail_url,
        sourceCredit: video.profiles?.handle
          ? `@${String(video.profiles.handle).replace(/^@/, "")}`
          : video.profiles?.display_name || "",
        stitchTitle: "",
        stitchStartMs: 0,
        stitchEndMs: 5000,
      };
      setCollab(payload);
      // Le son de l'extrait est intégré au montage : aucun son ajouté par-dessus.
      soundPicker?.chooseSound?.(null);
      showToast("Stitch : choisis l'extrait, puis filme ta suite", "info");
      onOpenComposer?.(payload);
    },
    [onOpenComposer, soundPicker, showToast],
  );

  const startDuo = useCallback(
    (video) => {
      if (!video?.id) return;
      const payload = {
        mode: "duo",
        sourceMuted: !!video.mute_original,
        sourceVideoId: video.id,
        sourceTitle: video.title,
        sourceUrl: video.video_url,
        sourceThumb: video.thumbnail_url,
      };
      setCollab(payload);
      // Le son source est déjà enregistré dans le Duo : ne pas l'ajouter en double.
      soundPicker?.chooseSound?.(null);
      showToast("Duo : filme à côté de cette vidéo", "info");
      onOpenComposer?.(payload);
    },
    [onOpenComposer, soundPicker, showToast],
  );

  const startReply = useCallback(
    (ctx) => {
      if (!ctx?.replyToCommentId) return;
      const payload = {
        mode: "reply",
        replyToCommentId: ctx.replyToCommentId,
        replyToVideoId: ctx.replyToVideoId,
        commentPreview: ctx.commentPreview,
        commentAuthor: ctx.commentAuthor,
      };
      setCollab(payload);
      showToast(
        `Réponse vidéo à @${(ctx.commentAuthor || "membre").replace(/^@/, "")}`,
        "info",
      );
      onOpenComposer?.(payload);
    },
    [onOpenComposer, showToast],
  );

  const setStitchRange = (startMs, endMs) => {
    setCollab((prev) =>
      prev?.mode === "stitch"
        ? { ...prev, stitchStartMs: startMs, stitchEndMs: endMs }
        : prev,
    );
  };

  const setStitchTitle = (stitchTitle) => {
    setCollab((prev) => (prev?.mode === "stitch" ? { ...prev, stitchTitle } : prev));
  };

  const clearCollab = () => setCollab(null);

  return {
    collab,
    setCollab,
    startStitch,
    startDuo,
    startReply,
    setStitchRange,
    setStitchTitle,
    clearCollab,
  };
}
