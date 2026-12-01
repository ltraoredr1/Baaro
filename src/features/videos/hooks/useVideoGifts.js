import { useCallback, useEffect, useState } from "react";
import { createPayment } from "../../../lib/paymentProvider.js";
import { useToast } from "../../../components/ToastContext.jsx";
import {
  getCreatorTopGifters,
  listGiftCatalog,
  startGiftCheckout,
} from "../../../lib/videoEngagement.js";

/**
 * Cadeaux pendant la lecture.
 * - catalogue
 * - picker par vidéo
 * - animation overlay
 * - top donateurs créateur
 */
export function useVideoGifts({ user }) {
  const { showToast } = useToast();
  const [catalog, setCatalog] = useState([]);
  const [pickerVideo, setPickerVideo] = useState(null);
  const [busyCode, setBusyCode] = useState(null);
  const [topGifters, setTopGifters] = useState([]);
  const [topForCreator, setTopForCreator] = useState(null);

  useEffect(() => {
    listGiftCatalog()
      .then(setCatalog)
      .catch(() => setCatalog([]));
  }, []);

  const openGiftPicker = (video) => {
    if (!user) {
      showToast("Connecte-toi pour offrir un cadeau.", "error");
      return;
    }
    if (!video?.id) return;
    const authorId = video.author_id || video.user_id;
    if (authorId && authorId === user.id) {
      showToast("Tu ne peux pas t'offrir un cadeau.", "info");
      return;
    }
    setPickerVideo(video);
  };

  const closeGiftPicker = () => setPickerVideo(null);

  const sendGift = useCallback(
    async (gift) => {
      if (!pickerVideo || !gift?.code || !user) return;
      setBusyCode(gift.code);

      try {
        const { intent, provider } = await startGiftCheckout({
          videoId: pickerVideo.id,
          giftCode: gift.code,
        });
        const payment = await createPayment({ provider, checkoutIntentId: intent.id });
        if (!payment?.payment_url) throw new Error("PAYMENT_URL_MISSING");
        // Le cadeau n'est enregistré qu'après confirmation du paiement
        window.location.href = payment.payment_url;
      } catch (error) {
        console.error("[video-gift]", error);
        const msg = error?.message || "";
        showToast(
          msg.includes("USER_BLOCKED")
            ? "Cadeau impossible entre comptes bloqués."
            : "Impossible d'envoyer ce cadeau.",
          "error",
        );
      } finally {
        setBusyCode(null);
      }
    },
    [pickerVideo, user, showToast],
  );

  const loadTopGifters = useCallback(async (creatorId, days = 30) => {
    if (!creatorId) return;
    setTopForCreator(creatorId);
    try {
      const rows = await getCreatorTopGifters(creatorId, days, 15);
      setTopGifters(rows);
    } catch {
      setTopGifters([]);
    }
  }, []);

  const clearTopGifters = () => {
    setTopForCreator(null);
    setTopGifters([]);
  };

  return {
    catalog,
    pickerVideo,
    openGiftPicker,
    closeGiftPicker,
    sendGift,
    busyCode,
    flyingGift: null,
    topGifters,
    topForCreator,
    loadTopGifters,
    clearTopGifters,
  };
}
