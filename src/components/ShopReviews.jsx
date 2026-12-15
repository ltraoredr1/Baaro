import { userError } from "../lib/userError.js";
import { useEffect, useRef, useState } from "react";
import TranslateButton from "./TranslateButton.jsx";
import { Star } from "lucide-react";
import { COLORS } from "../theme.js";
import { supabase } from "../supabaseClient.js";
import { useToast } from "./ToastContext.jsx";

/**
 * Avis boutique
 * - Liste des avis publics
 * - Formulaire d'avis (uniquement si l'utilisateur a une commande "delivered" sans avis)
 * 100 % Supabase + RLS — aucun nouvel endpoint API.
 */
export default function ShopReviews({ shopId, user_id }) {
  const { showToast } = useToast();
  const [reviews, setReviews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [canReview, setCanReview] = useState(false);
  const [eligibleOrderId, setEligibleOrderId] = useState(null);
  const [translations, setTranslations] = useState({});

  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const requestRef = useRef(0);
  const submittingRef = useRef(false);

  async function loadReviews(requestId) {
    const { data, error } = await supabase
      .from("shop_reviews")
      .select("id, rating, comment, created_at")
      .eq("shop_id", shopId)
      .order("created_at", { ascending: false })
      .limit(50);

    if (requestId !== requestRef.current) return;

    if (error) {
      console.error(error);
      setReviews([]);
    } else {
      setReviews(data || []);
    }
  }

  async function checkCanReview(requestId) {
    if (!user_id || !shopId) {
      setCanReview(false);
      setEligibleOrderId(null);
      return;
    }

    // Commandes livrées de cet acheteur pour cette boutique
    const { data: orders, error: ordersError } = await supabase
      .from("orders")
      .select("id")
      .eq("shop_id", shopId)
      .eq("buyer_id", user_id)
      .eq("status", "delivered");

    if (ordersError) throw ordersError;
    if (requestId !== requestRef.current) return;

    if (!orders || orders.length === 0) {
      setCanReview(false);
      setEligibleOrderId(null);
      return;
    }

    // Déjà un avis pour une de ces commandes ?
    const orderIds = orders.map((o) => o.id);
    const { data: existing, error: reviewsError } = await supabase
      .from("shop_reviews")
      .select("order_id")
      .in("order_id", orderIds);

    if (reviewsError) throw reviewsError;
    if (requestId !== requestRef.current) return;

    const reviewedIds = new Set((existing || []).map((r) => r.order_id));
    const eligible = orders.find((o) => !reviewedIds.has(o.id));

    if (eligible) {
      setCanReview(true);
      setEligibleOrderId(eligible.id);
    } else {
      setCanReview(false);
      setEligibleOrderId(null);
    }
  }

  useEffect(() => {
    const requestId = ++requestRef.current;
    (async () => {
      setLoading(true);
      try {
        await Promise.all([loadReviews(requestId), checkCanReview(requestId)]);
      } catch (error) {
        console.error("[shop-reviews] eligibility", error);
        showToast(userError(error, "Impossible de vérifier ton éligibilité aux avis."), "error");
        setCanReview(false);
        setEligibleOrderId(null);
      } finally {
        if (requestId === requestRef.current) setLoading(false);
      }
    })();
    return () => { requestRef.current += 1; };
  }, [shopId, user_id]);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!eligibleOrderId || !user_id || submittingRef.current) return;

    submittingRef.current = true;
    const requestId = requestRef.current;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const { error } = await supabase.from("shop_reviews").insert({
        shop_id: shopId,
        order_id: eligibleOrderId,
        buyer_id: user_id,
        rating,
        comment: comment.trim() || null,
      });

      if (error) throw error;
      if (requestId !== requestRef.current) return;

      showToast("Merci pour ton avis !", "success");
      setComment("");
      setRating(5);
      await Promise.all([loadReviews(requestId), checkCanReview(requestId)]);
    } catch (err) {
      showToast(userError(err, "Erreur lors de l'envoi"), "error");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  const avg =
    reviews.length > 0
      ? (reviews.reduce((s, r) => s + r.rating, 0) / reviews.length).toFixed(1)
      : null;

  if (loading) {
    return (
      <p className="text-sm !text-baaro-muted" >
        Chargement des avis…
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Résumé */}
      <div className="flex items-center gap-2">
        <h3 className="font-bold text-sm !text-baaro-ivory" >
          Avis
        </h3>
        {avg && (
          <span className="flex items-center gap-1 text-sm font-bold !text-baaro-gold" >
            <Star size={14} fill={COLORS.gold} />
            {avg}
            <span className="font-normal text-xs !text-baaro-muted" >
              ({reviews.length})
            </span>
          </span>
        )}
      </div>

      {/* Formulaire */}
      {canReview && (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl border p-3 flex flex-col gap-2 !bg-baaro-surface2 !border-baaro-border"
        >
          <p className="text-xs font-bold !text-baaro-ivory" >
            Donne ton avis
          </p>
          <div className="flex gap-1">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setRating(n)}
                className="p-0.5"
                aria-label={`${n} étoile${n > 1 ? "s" : ""}`}
                aria-pressed={rating === n}
              >
                <Star
                  size={22}
                  fill={n <= rating ? COLORS.gold : "transparent"}
                  style={{ color: n <= rating ? COLORS.gold : COLORS.muted }}
                />
              </button>
            ))}
          </div>
          <textarea
            placeholder="Commentaire (optionnel)"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            maxLength={2000}
            rows={2}
            className="rounded-xl border px-3 py-2 text-sm"
            style={{
              background: COLORS.surface3 || "rgba(0,0,0,0.2)",
              borderColor: COLORS.border,
              color: COLORS.ivory,
            }}
          />
          <button
            type="submit"
            disabled={submitting}
            className="rounded-xl py-2 text-sm font-bold disabled:opacity-50 !text-baaro-gold"
            style={{ background: COLORS.goldGlow }}
          >
            {submitting ? "Envoi…" : "Publier l'avis"}
          </button>
        </form>
      )}

      {/* Liste */}
      {reviews.length === 0 ? (
        <p className="text-sm !text-baaro-muted" >
          Aucun avis pour le moment.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {reviews.map((r) => (
            <div
              key={r.id}
              className="rounded-xl border p-3 !bg-baaro-surface2 !border-baaro-border"
            >
              <div className="flex items-center gap-1 mb-1">
                {[1, 2, 3, 4, 5].map((n) => (
                  <Star
                    key={n}
                    size={12}
                    fill={n <= r.rating ? COLORS.gold : "transparent"}
                    style={{ color: n <= r.rating ? COLORS.gold : COLORS.muted }}
                  />
                ))}
                <span className="text-[12px] ml-2 !text-baaro-muted" >
                  {new Date(r.created_at).toLocaleDateString("fr-FR")}
                </span>
              </div>
              {r.comment && (
                <div className="space-y-1.5">
                  <p className="text-xs !text-baaro-ivory" >
                    {translations[r.id] || r.comment}
                  </p>
                  <TranslateButton
                    text={r.comment}
                    preferredLang="fr"
                    quickLangs={["bm", "wo", "fuc", "dyu", "snk"]}
                    isTranslated={!!translations[r.id]}
                    onTranslated={(translated) =>
                      setTranslations((prev) => ({
                        ...prev,
                        [r.id]: translated,
                      }))
                    }
                    onClear={() =>
                      setTranslations((prev) => {
                        const next = { ...prev };
                        delete next[r.id];
                        return next;
                      })
                    }
                  />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
