import { useEffect, useRef, useState } from "react";
import { useToast } from "../../../components/ToastContext.jsx";
import { userError } from "../../../lib/userError.js";
import { saveFile } from "../utils/saveFile.js";
import {
  renderWatermarkedImage,
  renderWatermarkedVideo,
} from "../utils/watermarkRender.js";

// Téléchargement de ses propres publications, avec la signature BAARO.
export function useVideoDownload({ user }) {
  const { showToast } = useToast();
  const [download, setDownload] = useState(null); // { progress } ou null
  const controllerRef = useRef(null);

  useEffect(() => () => controllerRef.current?.abort(), []);

  const startDownload = async (video, { isImage = false, sound = null } = {}) => {
    if (controllerRef.current) return;
    if (!user?.id || (video?.author_id || video?.user_id) !== user.id) {
      showToast("Tu peux télécharger uniquement tes publications.", "error");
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

    try {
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
            onProgress: (progress) => setDownload({ progress }),
          });
      if (controller.signal.aborted) return;
      const message = await saveFile(
        result.blob,
        `BAARO-${String(video.id).slice(0, 8)}-${Date.now()}.${result.ext}`,
      );
      showToast(message, "success");
    } catch (error) {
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
