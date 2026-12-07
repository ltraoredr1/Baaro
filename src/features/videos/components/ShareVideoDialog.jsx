import { useEffect, useState } from "react";
import { Loader2, Search, Send, X } from "lucide-react";
import { supabase } from "../../../supabaseClient.js";
import { avatarUrl } from "../../../lib/mediaUrl.js";
import { COLORS } from "../../../theme.js";

export default function ShareVideoDialog({ video, user, onClose, onSelect }) {
  const [query, setQuery] = useState("");
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [busyId, setBusyId] = useState(null);

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2 || !user?.id) {
      setMembers([]);
      setLoading(false);
      setSearchError(false);
      return undefined;
    }

    let cancelled = false;
    setLoading(true);
    setMembers([]);
    setSearchError(false);
    const timer = window.setTimeout(async () => {
      const safe = term.replace(/[%_,()*\\"]/g, " ");
      try {
        const { data, error } = await supabase
          .from("profiles")
          .select("id, display_name, handle, avatar_url, flag")
          .or(`display_name.ilike.%${safe}%,handle.ilike.%${safe}%`)
          .neq("id", user.id)
          .limit(20);
        if (error) throw error;
        if (!cancelled) setMembers(data || []);
      } catch (error) {
        console.warn("[video-share-members]", error?.message || error);
        if (!cancelled) {
          setMembers([]);
          setSearchError(true);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, user?.id]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === "Escape" && !busyId) onClose?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busyId, onClose]);

  if (!video) return null;

  const chooseMember = (member) => {
    if (busyId) return;
    setBusyId(member.id);
    const result = onSelect?.(member);
    if (result !== false) onClose?.();
    setBusyId(null);
  };

  return (
    <div
      className="fixed inset-0 z-[110] flex items-end justify-center bg-black/75 p-0 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-video-title"
        className="w-full max-w-lg rounded-t-3xl border p-5 shadow-2xl sm:rounded-3xl" style={{ background: COLORS.surface, color: COLORS.ivory, borderColor: COLORS.border }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 id="share-video-title" className="text-lg font-black">Envoyer à un membre</h2>
            <p className="mt-1 text-xs text-[var(--baaro-muted)]">
              Le lien part dans un chat chiffré; les réglages d’accès de la vidéo restent actifs.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-2 text-white/65 hover:bg-white/10"
            aria-label="Fermer"
          >
            <X size={20} />
          </button>
        </div>

        <div className="relative mb-3">
          <Search size={17} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--baaro-muted)]" />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Nom ou pseudo du membre…"
            aria-label="Rechercher un membre Baarö"
            className="w-full rounded-2xl border border-[var(--baaro-border)] bg-[var(--baaro-surface2)] py-3 pl-10 pr-4 text-sm outline-none focus:border-amber-300/60"
          />
        </div>

        <div className="max-h-[45dvh] min-h-20 space-y-1 overflow-y-auto">
          {loading && (
            <div className="flex items-center justify-center gap-2 py-6 text-sm text-[var(--baaro-muted)]">
              <Loader2 size={17} className="animate-spin" /> Recherche…
            </div>
          )}
          {!loading && query.trim().length < 2 && (
            <p className="py-6 text-center text-sm text-[var(--baaro-muted)]">Saisis au moins 2 caractères.</p>
          )}
          {!loading && searchError && (
            <p className="py-6 text-center text-sm text-[var(--baaro-muted)]">Recherche impossible pour le moment.</p>
          )}
          {!loading && !searchError && query.trim().length >= 2 && members.length === 0 && (
            <p className="py-6 text-center text-sm text-[var(--baaro-muted)]">Aucun membre trouvé.</p>
          )}
          {members.map((member) => (
            <button
              key={member.id}
              type="button"
              onClick={() => chooseMember(member)}
              disabled={!!busyId}
              className="flex w-full items-center gap-3 rounded-2xl p-3 text-left hover:bg-white/10 disabled:opacity-60"
            >
              <span className="h-11 w-11 shrink-0 overflow-hidden rounded-full bg-white/10">
                {member.avatar_url ? (
                  <img
                    src={avatarUrl(member.avatar_url, 96)}
                    alt=""
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="flex h-full items-center justify-center text-lg">{member.flag || "🌍"}</span>
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold">{member.display_name || "Membre Baarö"}</span>
                {member.handle && <span className="block truncate text-xs text-[var(--baaro-muted)]">@{member.handle.replace(/^@/, "")}</span>}
              </span>
              {busyId === member.id ? <Loader2 size={18} className="animate-spin" /> : <Send size={17} className="text-[var(--baaro-gold)]" />}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
