import React, { useEffect, useState } from "react";
import { supabase } from "../../supabaseClient.js";
import { createPayment } from "../../lib/paymentProvider.js";
import { userError } from "../../lib/userError.js";
import { COLORS } from "../../theme.js";

export default function CreatorSubscribeButton({ creatorId }) {
  const [offer, setOffer] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setOffer(null);
    setError("");
    supabase.rpc("get_creator_offer", { p_creator_id: creatorId }).then(({ data }) => {
      if (!cancelled) setOffer(data || null);
    });
    return () => { cancelled = true; };
  }, [creatorId]);

  if (!offer || (!offer.enabled && !offer.until)) return null;

  const subscribe = async () => {
    setBusy(true);
    setError("");
    try {
      const { data, error: rpcError } = await supabase.rpc("start_creator_subscription_checkout", { p_creator_id: creatorId });
      if (rpcError) throw rpcError;
      const payment = await createPayment({ provider: "cinetpay", checkoutIntentId: data.id });
      if (!payment?.payment_url) throw new Error("PAYMENT_URL_MISSING");
      window.location.href = payment.payment_url;
    } catch (e) {
      setError(userError(e, "Abonnement impossible pour le moment."));
      setBusy(false);
    }
  };

  return (
    <div className="mt-4">
      {offer.until && (
        <p className="mb-2 text-xs" style={{ color: COLORS.muted }}>
          Abonné jusqu’au {new Date(offer.until).toLocaleDateString()}
        </p>
      )}
      {offer.enabled && (
        <button type="button" onClick={subscribe} disabled={busy} className="w-full rounded-xl border px-4 py-2 text-sm font-bold disabled:opacity-50" style={{ borderColor: COLORS.borderGold, color: COLORS.gold }}>
          {busy ? "…" : `${offer.until ? "Prolonger" : "Soutenir"} · ${Number(offer.price_minor) / 100} FCFA / 30 jours`}
        </button>
      )}
      {error && <p className="mt-1 text-xs" style={{ color: "var(--baaro-danger-softer)" }}>{error}</p>}
    </div>
  );
}
