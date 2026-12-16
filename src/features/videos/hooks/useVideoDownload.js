import { useEffect, useRef, useState } from "react";
import { useToast } from "../../../components/ToastContext.jsx";
import { userError } from "../../../lib/userError.js";
import { createNativeVideoWriter, saveFile } from "../utils/saveFile.js";
import {
  renderWatermarkedImage,
  renderWatermarkedVideo,
} from "../utils/watermarkRender.js";

// Téléchargement autorisé par le créateur, avec la signature BAARO.
export function useVideoDownload({ user }) {
  const { showToast } = useToast();
  const [download, setDownload] = useState(null); // { progress } ou null
  const controllerRef = useRef(null);

  useEffect(() => () => controllerRef.current?.abort(), []);

  const startDownload = async (video, { isImage = false, sound = null } = {}) => {
    if (controllerRef.current) return;
    const authorId = video?.author_id || video?.user_id;
    const isOwner = !!user?.id && String(authorId) === String(user.id);
    if (!isOwner && video?.allow_download !== true) {
      showToast("Le créateur n'autorise pas le téléchargement.", "error");
      return;
    }
    const url = isImage
      ? video.media_url || video.video_url || video.image_url
      : video.video_url || video.media_url;
    if (!url) {
      showToast("Fichier introuvable.", "error");
      return;
    }

    const controller = new AbortController();
    controllerRef.current = controller;
    setDownload({ progress: 0 });

    const fileBaseName = `BAARO-${String(video.id).slice(0, 8)}-${Date.now()}`;
    let writerPromise = null;
    let writer = null;
    try {
      if (!isImage) {
        // Démarre la préparation sans bloquer la création immédiate de l'AudioContext.
        writerPromise = createNativeVideoWriter(fileBaseName);
        writerPromise.catch(() => {});
      }
      const handle = video.profiles?.handle?.replace(/^@/, "");
      const signature = handle ? `@${handle}` : "";
      const result = isImage
        ? await renderWatermarkedImage({ url, handle: signature })
        : await renderWatermarkedVideo({
            url,
            handle: signature,
            originalVolume: video.mute_original ? 0 : (video.original_volume ?? 1),
            soundUrl: sound?.url || null,
            soundVolume: video.sound_volume ?? 1,
            signal: controller.signal,
            streamWriter: writerPromise,
            onProgress: (progress) => setDownload({ progress }),
          });
      writer = writerPromise ? await writerPromise : null;
      if (controller.signal.aborted) {
        await writer?.abort();
        return;
      }
      const message = writer
        ? await writer.finish(result.ext)
        : await saveFile(result.blob, `${fileBaseName}.${result.ext}`);
      showToast(message, "success");
    } catch (error) {
      if (!writer && writerPromise) {
        try { writer = await writerPromise; } catch {}
      }
      await writer?.abort().catch(() => {});
      if (error?.name !== "AbortError") {
        console.error("[video-download]", error);
        showToast(userError(error, "Impossible de télécharger."), "error");
      }
    } finally {
      controllerRef.current = null;
      setDownload(null);
    }
  };

  const cancelDownload = () => controllerRef.current?.abort();

  return { download, startDownload, cancelDownload };
}
