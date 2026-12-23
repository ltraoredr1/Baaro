import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../supabaseClient.js";

const TARGETS = {
  post: { table: "post_hidden", column: "post_id" },
  author: { table: "feed_muted_authors", column: "author_id" },
  alert: { table: "author_post_alerts", column: "author_id" },
};
const empty = () => ({ post: new Set(), author: new Set(), alert: new Set() });

/** Préférences du fil : publications masquées, auteurs masqués, alertes. */
export function useFeedHidden(userId) {
  const [hidden, setHidden] = useState(empty);
  const userRef = useRef(userId);
  userRef.current = userId;

  const change = useCallback((type, ids, add) => {
    setHidden((current) => {
      const next = new Set(current[type]);
      for (const id of ids) {
        if (add) next.add(id);
        else next.delete(id);
      }
      return { ...current, [type]: next };
    });
  }, []);

  useEffect(() => {
    let active = true;
    setHidden(empty());
    if (!userId) return undefined;
    for (const [type, { table, column }] of Object.entries(TARGETS)) {
      supabase.from(table).select(column).eq("user_id", userId)
        .order("created_at", { ascending: false }).limit(1000)
        .then(({ data, error }) => {
          if (active && !error) change(type, (data || []).map((row) => row[column]), true);
        }, () => {});
    }
    return () => { active = false; };
  }, [userId, change]);

  /** Masque (ou réaffiche) avec retour arrière si l'enregistrement échoue. */
  const setHiddenState = useCallback(async (type, ids, add) => {
    const owner = userRef.current;
    if (!owner || !ids.length) return false;
    const { table, column } = TARGETS[type];
    change(type, ids, add);
    const { error } = add
      ? await supabase.from(table).upsert(
          ids.map((id) => ({ user_id: owner, [column]: id })),
          { onConflict: `user_id,${column}`, ignoreDuplicates: true }
        )
      : await supabase.from(table).delete().eq("user_id", owner).in(column, ids);
    if (error && userRef.current === owner) change(type, ids, !add);
    return !error;
  }, [change]);

  return [hidden, setHiddenState];
}
