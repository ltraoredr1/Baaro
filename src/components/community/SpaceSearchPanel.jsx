import { useEffect, useState } from "react";
import { Loader2, Search, X } from "lucide-react";
import { supabase } from "../../supabaseClient.js";

const LABELS = { message: "Message", task: "Tâche", event: "Événement", member: "Membre" };

export default function SpaceSearchPanel({ groupId, C, onSelect, onClose }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const normalized = query.trim();
    if (normalized.length < 2 || !groupId) {
      setResults([]);
      setLoading(false);
      setError("");
      return undefined;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError("");
      const { data, error: searchError } = await supabase.rpc("search_community_space", {
        p_group_id: groupId,
        p_query: normalized.slice(0, 80),
      });
      if (cancelled) return;
      if (searchError) {
        setResults([]);
        setError("Recherche indisponible pour le moment.");
      } else {
        setResults(data || []);
      }
      setLoading(false);
    }, 280);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [groupId, query]);

  return (
    <div className="relative z-20 border-b p-2" style={{ borderColor: C.border, background: C.surface || C.bg }}>
      <div className="flex items-center gap-2">
        <Search size={16} style={{ color: C.muted }} />
        <input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Rechercher dans cet espace…"
          aria-label="Rechercher dans l’espace"
          className="min-w-0 flex-1 rounded-lg border px-3 py-2 text-sm outline-none"
          style={{ background: C.surface2, borderColor: C.border, color: C.ivory }}
        />
        {loading && <Loader2 className="animate-spin" size={16} style={{ color: C.gold }} />}
        <button type="button" onClick={onClose} className="rounded-lg p-2" aria-label="Fermer la recherche">
          <X size={16} />
        </button>
      </div>
      {query.trim().length >= 2 && (
        <div className="mt-2 max-h-56 overflow-y-auto rounded-lg border" style={{ borderColor: C.border, background: C.surface2 }}>
          {error ? <p className="p-3 text-xs" style={{ color: "var(--baaro-danger)" }}>{error}</p>
            : !loading && results.length === 0 ? <p className="p-3 text-xs" style={{ color: C.muted }}>Aucun résultat.</p>
              : results.map((result) => (
                <button
                  key={`${result.kind}-${result.entity_id}`}
                  type="button"
                  onClick={() => onSelect?.(result)}
                  className="block w-full border-b px-3 py-2 text-left last:border-b-0 hover:opacity-80"
                  style={{ borderColor: C.border }}
                >
                  <span className="mr-2 rounded px-1.5 py-0.5 text-[10px] font-bold" style={{ color: C.gold, background: C.surface }}>
                    {LABELS[result.kind] || result.kind}
                  </span>
                  <span className="text-xs font-semibold">{result.title}</span>
                  {result.snippet && <p className="mt-1 truncate text-[11px]" style={{ color: C.muted }}>{result.snippet}</p>}
                </button>
              ))}
        </div>
      )}
    </div>
  );
}
