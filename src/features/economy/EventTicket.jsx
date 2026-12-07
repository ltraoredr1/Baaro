import React, { useEffect, useState } from "react";
import { supabase } from "../../supabaseClient.js";
import { payCheckout } from "../../lib/payCheckout.js";
import { userError } from "../../lib/userError.js";

/** Billet et lien du direct d'un événement. */
export default function EventTicket({ event, userId, C }) {
  const [access, setAccess] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    supabase.rpc("get_event_access", { p_event_id: event.id }).then(({ data }) => {
      if (!cancelled) setAccess(data || null);
    });
    return () => { cancelled = true; };
  }, [event.id]);

  if (!access) return null;
  const price = Number(event.ticket_price_minor || 0) / 100;

  const buy = async () => {
    setBusy(true);
    setError("");
    try {
      await payCheckout("start_live_ticket_checkout", { p_event_id: event.id });
    } catch (e) {
      setError(/EVENT_NOT_ON_SALE/.test(e.message || "") ? "La vente est terminée." : userError(e, "Achat impossible pour le moment."));
      setBusy(false);
    }
  };

  return (
    <div className="mt-2 space-y-1 text-xs">
      {price > 0 && event.organizer_id === userId && <p style={{ color: C.muted }}>Billet : {price} FCFA</p>}
      {access.ticket_code && <p style={{ color: C.teal }}>Votre billet : {access.ticket_code}</p>}
      {access.url && <a href={access.url} target="_blank" rel="noopener noreferrer" className="inline-block font-bold underline" style={{ color: C.gold }}>Accéder au direct</a>}
      {price > 0 && !access.allowed && (
        <button type="button" onClick={buy} disabled={busy} className="rounded-lg px-3 py-2 font-bold disabled:opacity-50" style={{ background: C.gold, color: "var(--baaro-text-on-accent, #0B1220)" }}>
          {busy ? "…" : `Acheter le billet · ${price} FCFA`}
        </button>
      )}
      {error && <p className="" style={{ color: "var(--baaro-danger)" }}>{error}</p>}
    </div>
  );
}
