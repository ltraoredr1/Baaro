import { useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { supabase } from "../../supabaseClient.js";

const PAGE = 20;

/** Ouvre une publication dans le fil (même mécanisme que les liens partagés). */
function openPost(postId) {
  const url = new URL(window.location.href);
  url.searchParams.set("post", String(postId));
  window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
  window.dispatchEvent(new CustomEvent("baaro:open-shared-link", { detail: { search: url.search } }));
}

/** Recherche dans toutes les publications visibles, avec les tendances de la semaine. */
export default function FeedSearch({ hiddenAuthors, hiddenPosts }) {
  const [query, setQuery] = useState("");
  const [trends, setTrends] = useState([]);
  const [state, setState] = useState({ rows: [], loading: false, error: false, more: false });
  const requestRef = useRef(0);
  const term = query.trim();

  useEffect(() => {
    let active = true;
    supabase.rpc("get_trending_hashtags", { p_limit: 8 }).then(({ data, error }) => {
      if (active && !error) setTrends(data || []);
    }, () => {});
    return () => { active = false; };
  }, []);

  const search = async (previous = []) => {
    const request = ++requestRef.current;
    const last = previous[previous.length - 1];
    setState({ rows: previous, loading: true, error: false, more: false });
    let result;
    try {
      result = await supabase.rpc("search_feed_posts", {
        p_query: term,
        p_before: last?.created_at || null,
        p_before_id: last?.id || null,
        p_limit: PAGE,
      });
    } catch (error) {
      result = { error };
    }
    if (request !== requestRef.current) return;
    const rows = result.data || [];
    setState({
      rows: [...previous, ...rows],
      loading: false,
      error: Boolean(result.error),
      more: !result.error && rows.length === PAGE,
    });
  };

  useEffect(() => {
    requestRef.current += 1;
    if (term.length < 2) {
      setState({ rows: [], loading: false, error: false, more: false });
      return undefined;
    }
    const timer = window.setTimeout(() => void search(), 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term]);

  const rows = state.rows.filter((row) => !hiddenAuthors?.has(row.author_id) && !hiddenPosts?.has(row.id));

  return (
    <section aria-label="Recherche dans le fil" className="flex flex-col gap-2">
      <div className="flex items-center gap-2 rounded-xl border px-3 !border-baaro-border !bg-baaro-surface">
        <Search size={14} className="shrink-0 opacity-60" />
        <input
          type="search"
          value={query}
          maxLength={80}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Rechercher une publication ou #tag"
          aria-label="Rechercher une publication"
          className="min-w-0 flex-1 bg-transparent py-2 text-xs outline-none !text-baaro-ivory"
        />
        {query && (
          <button type="button" onClick={() => setQuery("")} aria-label="Effacer la recherche" className="p-1 opacity-60">
            <X size={14} />
          </button>
        )}
      </div>

      {!term && trends.length > 0 && (
        <div className="flex gap-2 overflow-x-auto" aria-label="Tendances de la semaine">
          {trends.map(({ tag, posts }) => (
            <button key={tag} type="button" onClick={() => setQuery(`#${tag}`)} className="shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold !border-baaro-border !text-baaro-ivory">
              #{tag} <span className="opacity-60">{posts}</span>
            </button>
          ))}
        </div>
      )}

      {term.length >= 2 && (
        <div className="rounded-xl border p-2 !border-baaro-border !bg-baaro-surface">
          {rows.map((row) => (
            <button key={row.id} type="button" onClick={() => { setQuery(""); openPost(row.id); }} className="block w-full rounded-lg px-2 py-2 text-left hover:bg-white/5">
              <span className="block text-[11px] !text-baaro-muted">
                {row.display_name || row.handle || "Membre"} · {new Date(row.created_at).toLocaleDateString("fr-FR")}
              </span>
              <span className="line-clamp-2 text-xs !text-baaro-ivory">{row.text}</span>
            </button>
          ))}
          {state.loading && <p role="status" className="p-2 text-xs !text-baaro-muted">Recherche…</p>}
          {state.error && (
            <button type="button" onClick={() => void search(state.rows)} className="w-full p-2 text-xs underline !text-baaro-muted">
              Recherche indisponible. Réessayer
            </button>
          )}
          {!state.loading && !state.error && rows.length === 0 && <p className="p-2 text-xs !text-baaro-muted">Aucun résultat.</p>}
          {state.more && (
            <button type="button" onClick={() => void search(state.rows)} className="w-full p-2 text-xs font-bold !text-baaro-gold">
              Plus de résultats
            </button>
          )}
        </div>
      )}
    </section>
  );
}
