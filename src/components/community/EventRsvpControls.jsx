import { useCallback, useEffect, useState } from "react";
import { Loader2, Users } from "lucide-react";
import { supabase } from "../../supabaseClient.js";
import { userError } from "../../lib/userError.js";

export default function EventRsvpControls({ event, C }) {
  const [summary, setSummary] = useState({ going_count: 0, interested_count: 0, my_status: null, attendees: [] });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showAttendees, setShowAttendees] = useState(false);
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    if (!event?.id) return;
    const { data, error: loadError } = await supabase.rpc("get_community_event_rsvp", { p_event_id: event.id });
    if (loadError) {
      setError(userError(loadError, "Participation indisponible."));
      return;
    }
    setSummary(data || { going_count: 0, interested_count: 0, my_status: null, attendees: [] });
    setError("");
  }, [event?.id]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void reload().finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [reload]);

  const updateStatus = async (status) => {
    if (busy) return;
    setBusy(true);
    setError("");
    const { data, error: updateError } = await supabase.rpc("set_community_event_rsvp", {
      p_event_id: event.id,
      p_status: status,
    });
    if (updateError) {
      const message = String(updateError.message || "");
      setError(message.includes("TICKET_REQUIRED")
        ? "Un billet payé est nécessaire pour confirmer ta participation."
        : userError(updateError, "Mise à jour impossible."));
    } else {
      setSummary(data || summary);
    }
    setBusy(false);
  };

  const registered = summary.my_status === "going" || summary.my_status === "interested";
  const statusLabel = summary.my_status === "going" ? "Tu participes" : summary.my_status === "interested" ? "Tu es intéressé" : "Pas encore inscrit";
  const attendees = Array.isArray(summary.attendees) ? summary.attendees : [];

  return (
    <div className="mt-3 rounded-xl border p-2.5 space-y-2" style={{ borderColor: C.border, background: C.surface }}>
      <div className="flex flex-wrap items-center gap-2 text-[11px]" style={{ color: C.muted }}>
        <Users size={14} />
        <span>{summary.going_count || 0} participant(s)</span>
        <span>·</span>
        <span>{summary.interested_count || 0} intéressé(s)</span>
        {loading && <Loader2 className="animate-spin" size={13} />}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-auto text-[11px] font-semibold" style={{ color: C.ivory }}>{statusLabel}</span>
        <button type="button" onClick={() => updateStatus("going")} disabled={busy || event.starts_at <= new Date().toISOString()}
          className="rounded-lg px-2.5 py-1.5 text-[11px] font-bold disabled:opacity-50"
          style={{ background: summary.my_status === "going" ? C.teal : C.surface2, color: summary.my_status === "going" ? "#00110e" : C.ivory }}>
          Je participe
        </button>
        <button type="button" onClick={() => updateStatus("interested")} disabled={busy || event.starts_at <= new Date().toISOString()}
          className="rounded-lg px-2.5 py-1.5 text-[11px] font-bold disabled:opacity-50"
          style={{ background: summary.my_status === "interested" ? C.gold : C.surface2, color: summary.my_status === "interested" ? "#171717" : C.ivory }}>
          Intéressé
        </button>
        {registered && <button type="button" onClick={() => updateStatus("cancelled")} disabled={busy}
          className="rounded-lg px-2 py-1.5 text-[11px] underline disabled:opacity-50" style={{ color: C.muted }}>Annuler</button>}
      </div>
      {summary.my_status === "going" && <p className="text-[10px]" style={{ color: C.muted }}>Rappels prévus 24 h et 1 h avant, si les notifications sont autorisées.</p>}
      <button type="button" onClick={() => setShowAttendees((value) => !value)} className="text-[11px] underline" style={{ color: C.teal }}>
        {showAttendees ? "Masquer les participants" : `Voir les participants (${attendees.length})`}
      </button>
      {showAttendees && (
        <ul className="max-h-28 space-y-1 overflow-y-auto rounded-lg px-2 py-1.5 text-[11px]" style={{ background: C.surface2 }}>
          {attendees.length ? attendees.map((person) => (
            <li key={person.user_id} className="flex justify-between gap-2">
              <span className="truncate">{person.display_name || person.handle || "Membre"}</span>
              <span className="shrink-0" style={{ color: C.muted }}>{person.status === "going" ? "Participe" : "Intéressé"}</span>
            </li>
          )) : <li style={{ color: C.muted }}>Personne pour le moment.</li>}
        </ul>
      )}
      {error && <p role="alert" className="text-[11px]" style={{ color: "var(--baaro-danger)" }}>{error}</p>}
    </div>
  );
}
