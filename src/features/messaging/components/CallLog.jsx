/**
 * Journal d'appels : manqués, reçus, émis, avec rappel en un geste.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDownLeft, ArrowLeft, ArrowUpRight, Loader2, Phone, Video } from "lucide-react";
import { supabase } from "../../../supabaseClient.js";
import { messageService } from "../lib/messageService.js";

const PAGE = 50;

export function describeCall(call, myId) {
  const outgoing = call.caller_id === myId;
  // Raccroché avant réponse = manqué pour la personne appelée
  const missed = !outgoing && (call.status === "missed" || call.status === "cancelled");
  const label =
    call.status === "ringing" ? "Sonnerie…"
    : call.status === "ongoing" ? "En cours"
    : call.status === "rejected" ? "Refusé"
    : missed ? "Manqué"
    : call.status === "missed" ? "Sans réponse"
    : call.status === "cancelled" ? "Annulé"
    : outgoing ? "Émis" : "Reçu";
  return { outgoing, missed, label, otherId: outgoing ? call.callee_id : call.caller_id };
}

export const formatCallDuration = (seconds) => {
  const s = Math.floor(Number(seconds) || 0);
  if (s <= 0) return "";
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")}`;
};

export function CallLog({ userId, onClose, onOpenChat, onCall, formatTime, C }) {
  const [calls, setCalls] = useState([]);
  const [people, setPeople] = useState(() => new Map());
  const [limit, setLimit] = useState(PAGE);
  const [hasMore, setHasMore] = useState(false);
  const [onlyMissed, setOnlyMissed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    setLoading(true);
    try {
      const { data, error: callsError } = await supabase
        .from("calls")
        .select("id, caller_id, callee_id, type, status, duration_seconds, created_at")
        .or(`caller_id.eq.${userId},callee_id.eq.${userId}`)
        .order("created_at", { ascending: false })
        .limit(limit);
      if (callsError) throw callsError;
      const ids = [...new Set((data || []).map((c) => describeCall(c, userId).otherId))];
      const [profiles, blocked] = await Promise.all([
        messageService.getProfiles(ids),
        messageService.getBlockedIds(),
      ]);
      if (request !== requestRef.current) return;
      setPeople(profiles);
      setCalls((data || []).filter((c) => !blocked.has(describeCall(c, userId).otherId)));
      setHasMore((data || []).length === limit);
      setError(false);
    } catch (e) {
      console.warn("[CallLog]", e?.message || e);
      if (request === requestRef.current) setError(true);
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [userId, limit]);

  useEffect(() => {
    load();
    const onVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      requestRef.current += 1;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  const shown = onlyMissed ? calls.filter((c) => describeCall(c, userId).missed) : calls;

  return (
    <div className="max-w-2xl mx-auto w-full px-4 pt-4 pb-28">
      <div className="flex items-center gap-2 mb-4">
        <button type="button" onClick={onClose} className="p-2 rounded-full hover:bg-white/10" aria-label="Retour">
          <ArrowLeft size={20} style={{ color: C.ivory }} />
        </button>
        <h2 className="text-xl font-bold" style={{ color: C.ivory }}>Appels</h2>
      </div>

      <div className="flex gap-2 mb-3">
        {[[false, "Tous"], [true, "Manqués"]].map(([value, label]) => (
          <button
            key={label}
            type="button"
            aria-pressed={onlyMissed === value}
            onClick={() => setOnlyMissed(value)}
            className="px-3 py-1.5 rounded-full text-xs font-semibold border"
            style={{
              borderColor: onlyMissed === value ? C.borderGold : C.border,
              color: onlyMissed === value ? C.gold : C.muted,
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {error && (
        <p role="alert" className="text-center text-sm mb-3" style={{ color: C.muted }}>
          Impossible de charger les appels.{" "}
          <button type="button" onClick={load} className="underline" style={{ color: C.gold }}>Réessayer</button>
        </p>
      )}
      {!loading && !error && !shown.length && (
        <p className="text-center text-sm py-16" style={{ color: C.muted }}>
          {onlyMissed ? "Aucun appel manqué" : "Aucun appel"}
        </p>
      )}

      <ul className="space-y-1">
        {shown.map((call) => {
          const { outgoing, missed, label, otherId } = describeCall(call, userId);
          const person = people.get(otherId) || {};
          const Direction = outgoing ? ArrowUpRight : ArrowDownLeft;
          const color = missed ? "var(--baaro-danger)" : C.muted;
          const duration = formatCallDuration(call.duration_seconds);
          return (
            <li
              key={call.id}
              className="flex items-center gap-2 p-3 rounded-2xl border"
              style={{ background: C.surface, borderColor: C.border }}
            >
              <button type="button" onClick={() => onOpenChat(otherId, person)} className="flex flex-1 min-w-0 items-center gap-3 text-left">
                <span className="w-11 h-11 rounded-full overflow-hidden flex items-center justify-center flex-shrink-0" style={{ background: C.surface2 }}>
                  {person.avatar_url
                    ? <img src={person.avatar_url} alt="" loading="lazy" className="w-full h-full object-cover" />
                    : person.flag || "🌍"}
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold truncate" style={{ color: missed ? color : C.ivory }}>
                    {person.display_name || "Membre"}
                  </span>
                  <span className="flex items-center gap-1 text-xs truncate" style={{ color }}>
                    <Direction size={13} className="flex-shrink-0" />
                    {[label, duration, formatTime(call.created_at)].filter(Boolean).join(" · ")}
                  </span>
                </span>
              </button>
              {[["voice", Phone, "Rappeler en vocal"], ["video", Video, "Rappeler en vidéo"]].map(([type, Icon, title]) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => onCall(otherId, person, type)}
                  aria-label={title}
                  className="p-2.5 rounded-full flex-shrink-0 hover:bg-white/10"
                  style={{ color: call.type === type ? C.gold : C.muted }}
                >
                  <Icon size={17} />
                </button>
              ))}
            </li>
          );
        })}
      </ul>

      {loading && (
        <div className="flex justify-center py-6">
          <Loader2 size={22} className="animate-spin" style={{ color: C.gold }} />
        </div>
      )}
      {!loading && hasMore && (
        <button type="button" onClick={() => setLimit((n) => n + PAGE)} className="w-full py-3 text-xs font-semibold" style={{ color: C.gold }}>
          Afficher plus
        </button>
      )}
    </div>
  );
}
