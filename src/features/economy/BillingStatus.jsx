import React, { useCallback, useEffect, useState } from "react";
import { supabase } from "../../supabaseClient.js";
import { createPayment, getAvailableProviders } from "../../lib/paymentProvider.js";
import { userError } from "../../lib/userError.js";
import { COLORS } from "../../theme.js";

const CONFIG = {
  shop: { table: "shops", subs: "shop_subscriptions", key: "shop_id", end: "subscription_expires_at" },
  company: { table: "companies", subs: "company_subscriptions", key: "company_id", end: "subscription_ends_at" },
};
const XAF = ["CM", "GA", "CG", "TD", "CF", "GQ"];
const OTHER = { GN: "GNF", MA: "MAD", DZ: "DZD", TN: "TND", NG: "NGN", GH: "GHS", EG: "EGP", KE: "KES", ZA: "ZAR", CD: "CDF", MR: "MRU", RW: "RWF", FR: "EUR", BE: "EUR", DE: "EUR", ES: "EUR", IT: "EUR", CH: "CHF", GB: "GBP", US: "USD", CA: "CAD" };
const XOF = ["ML", "CI", "SN", "BF", "BJ", "TG", "NE", "GW"];
const currencyOf = (cc) => (XOF.includes(cc) ? "XOF" : XAF.includes(cc) ? "XAF" : OTHER[cc] || "USD");

/** État de l'abonnement annuel et renouvellement (boutique ou entreprise). */
export default function BillingStatus({ kind, entityId }) {
  const config = CONFIG[kind];
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    await supabase.rpc("expire_billing");
    const { data: entity } = await supabase.from(config.table)
      .select(`country,subscription_status,trial_ends_at,${config.end}`).eq("id", entityId).maybeSingle();
    if (!entity) return setInfo(null);
    const read = (currency) => supabase.from("shop_pricing")
      .select("currency,amount_normal,amount_premium").eq("currency", currency).maybeSingle();
    let { data: pricing } = await read(currencyOf(entity.country));
    if (!pricing) ({ data: pricing } = await read("USD"));
    let premium = false;
    if (kind === "shop") {
      const { data: { user } } = await supabase.auth.getUser();
      const { data: profile } = await supabase.from("profiles").select("is_premium").eq("id", user?.id).maybeSingle();
      premium = Boolean(profile?.is_premium);
    }
    setInfo({ entity, pricing, premium });
  }, [config, entityId, kind]);

  useEffect(() => { load(); }, [load]);

  if (!info) return null;
  const { entity, pricing, premium } = info;
  const status = entity.subscription_status;
  const end = status === "trial" ? entity.trial_ends_at : entity[config.end];
  const days = end ? Math.ceil((new Date(end) - Date.now()) / 86400000) : null;
  const active = ["trial", "active"].includes(status) && (days === null || days > 0);
  const canRenew = !active || status === "trial" || (days !== null && days <= 30);
  const price = pricing ? (premium ? pricing.amount_premium : pricing.amount_normal) : null;

  const renew = async () => {
    setBusy(true);
    setError("");
    try {
      const provider = getAvailableProviders(entity.country)[0];
      if (!provider) throw new Error("Aucun moyen de paiement disponible.");
      const paymentRef = `${kind}_${entityId}_${Date.now()}`;
      const { error: insertError } = await supabase.from(config.subs).insert({
        [config.key]: entityId, amount: price, currency: pricing.currency, was_premium_rate: premium,
        provider: provider.id, payment_ref: paymentRef, status: "pending",
      });
      if (insertError) throw insertError;
      const payment = await createPayment({
        provider: provider.id, shopId: entityId, paymentRef, amount: price,
        currency: pricing.currency, channel: provider.channels?.[0],
      });
      if (!payment?.payment_url) throw new Error("PAYMENT_URL_MISSING");
      window.location.href = payment.payment_url;
    } catch (e) {
      setError(userError(e, "Renouvellement impossible pour le moment."));
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border p-3 text-sm space-y-2" style={{ borderColor: active ? COLORS.border : "var(--baaro-danger)", background: COLORS.surface2, color: COLORS.ivory }}>
      <p>
        {!active
          ? "Abonnement expiré : votre fiche n’est plus mise en avant."
          : `${status === "trial" ? "Essai gratuit" : "Abonnement actif"}${end ? ` jusqu’au ${new Date(end).toLocaleDateString()}` : ""}`}
      </p>
      {canRenew && price != null && (
        <button type="button" onClick={renew} disabled={busy} className="w-full rounded-xl px-3 py-2 text-xs font-bold disabled:opacity-50" style={{ background: COLORS.gold, color: "#000" }}>
          {busy ? "…" : `Payer ${price} ${pricing.currency} pour 1 an`}
        </button>
      )}
      {error && <p className="text-xs" style={{ color: "var(--baaro-danger-softer)" }}>{error}</p>}
    </div>
  );
}
