import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient.js";
import { activeMention, applyMention } from "../lib/mentionText.js";
import { avatarUrl } from "../lib/mediaUrl.js";

/** Propose des membres quand on tape @ dans un champ de commentaire. */
export default function MentionSuggestions({ value, onChange }) {
  const query = activeMention(value);
  const [found, setFound] = useState({ query: null, rows: [] });

  useEffect(() => {
    if (!query) return undefined;
    let alive = true;
    const timer = setTimeout(async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, handle, display_name, avatar_url")
        .ilike("handle", `@${query}%`)
        .limit(5);
      if (alive && !error) setFound({ query, rows: data || [] });
    }, 200);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query]);

  const rows = query && found.query === query ? found.rows.filter((row) => row.handle) : [];
  if (!rows.length) return null;

  return (
    <ul role="listbox" aria-label="Membres à mentionner" className="mb-1 overflow-hidden rounded-xl border border-white/10 bg-zinc-900 text-white shadow-lg">
      {rows.map((row) => (
        <li key={row.id}>
          <button
            type="button"
            role="option"
            aria-selected="false"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onChange(applyMention(value, row.handle))}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-white/10"
          >
            {row.avatar_url ? (
              <img src={avatarUrl(row.avatar_url)} alt="" loading="lazy" className="h-6 w-6 rounded-full object-cover" />
            ) : (
              <span className="h-6 w-6 rounded-full bg-white/10" />
            )}
            <span className="font-bold">{row.handle}</span>
            {row.display_name && <span className="truncate text-xs text-white/50">{row.display_name}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}
