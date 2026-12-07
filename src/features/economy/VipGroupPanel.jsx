import React, { useEffect, useState } from "react";
import { supabase } from "../../supabaseClient.js";
import { payCheckout } from "../../lib/payCheckout.js";
import { userError } from "../../lib/userError.js";

/** Accès payant d'un groupe : prix (propriétaire), achat et prolongation (membres). */
export default function VipGroupPanel({ group, userId, role, onPrice, C }) {
  const [price, setPrice] = useState(null);
  const [draft, setDraft] = useState("");
  const [until, setUntil] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let cancelled = false;
    setPrice(null);
    setUntil(null);
    setDraft("");
    setMessage("");
    onPrice?.(null);
    (async () => {
      await supabase.rpc("expire_billing");
      const { data } = await supabase.from("groups").select("vip_price_minor").eq("id", group.id).maybeSingle();
      const { data: sub } = await supabase.from("vip_group_subscriptions").select("period_end")
        .eq("group_id", group.id).eq("subscriber_id", userId).eq("status", "active").maybeSingle();
      if (cancelled) return;
      const value = data?.vip_price_minor ? data.vip_price_minor / 100 : null;
      setPrice(value);
      setDraft(value ? String(value) : "");
      setUntil(sub?.period_end || null);
      onPrice?.(value);
    })();
    return () => { cancelled = true; };
  }, [group.id, userId, onPrice]);

  const save = async () => {
    const value = draft ? Number(draft) : null;
    if (value !== null && (!Number.isInteger(value) || value < 500 || value > 50000)) {
      return setMessage("Entre 500 et 50 000 FCFA, ou vide pour gratuit.");
    }
    setBusy(true);
    const { error } = await supabase.from("groups").update({ vip_price_minor: value ? value * 100 : null }).eq("id", group.id);
    setBusy(false);
    if (error) return setMessage(userError(error, "Enregistrement impossible."));
    setPrice(value);
    onPrice?.(value);
    setMessage(value ? "Groupe payant activé." : "Groupe gratuit.");
  };

  const pay = async () => {
    setBusy(true);
    setMessage("");
    try {
      await payCheckout("start_vip_group_checkout", { p_group_id: group.id });
    } catch (e) {
      setMessage(userError(e, "Paiement impossible pour le moment."));
      setBusy(false);
    }
  };

  const isOwner = role === "owner";
  if (isOwner && !group.is_public && !price) return null;
  if (!isOwner && (!price || (role && !until))) return null;

  return (
    <div className="mt-2 space-y-1 text-[12px]">
      {isOwner ? (
        <div className="flex gap-1">
          <input type="number" inputMode="numeric" min={500} max={50000} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Prix FCFA / 30 j (vide = gratuit)" className="min-w-0 flex-1 rounded-lg border px-2 py-1.5" style={{ background: C.surface, borderColor: C.border, color: C.ivory }} />
          <button type="button" onClick={save} disabled={busy} className="rounded-lg px-3 font-bold disabled:opacity-50" style={{ background: C.gold, color: "var(--baaro-text-on-accent, #0B1220)" }}>OK</button>
        </div>
      ) : (
        <>
          {until && <p style={{ color: C.muted }}>Accès jusqu’au {new Date(until).toLocaleDateString()}</p>}
          <button type="button" onClick={pay} disabled={busy} className="w-full rounded-lg py-1.5 font-bold disabled:opacity-50" style={{ background: C.gold, color: "var(--baaro-text-on-accent, #0B1220)" }}>
            {busy ? "…" : `${until ? "Prolonger" : "Rejoindre"} · ${price} FCFA / 30 jours`}
          </button>
        </>
      )}
      {message && <p style={{ color: C.muted }}>{message}</p>}
    </div>
  );
}
