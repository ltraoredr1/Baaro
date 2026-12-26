/**
 * Épingles, archives et sourdine : affichées tout de suite depuis l'appareil, puis synchronisées.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../../../supabaseClient.js";

const read = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};
const write = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* stockage indisponible */
  }
};

export function useChatPrefs(userId) {
  const [prefs, setPrefs] = useState({});
  const prefsRef = useRef({});
  const userRef = useRef(userId);
  userRef.current = userId;

  const apply = useCallback((next) => {
    prefsRef.current = next;
    setPrefs(next);
    write(`baaro:chat_prefs:${userRef.current}`, next);
  }, []);

  const save = useCallback(
    async (convId, patch) => {
      const owner = userRef.current;
      if (!owner) return false;
      const before = prefsRef.current[convId] || { pinned: false, archived_at: null, muted: false };
      const row = { ...before, ...patch };
      apply({ ...prefsRef.current, [convId]: row });
      const { error } = await supabase.from("conversation_prefs").upsert(
        {
          user_id: owner,
          conversation_id: convId,
          pinned: row.pinned,
          archived_at: row.archived_at,
          muted: !!row.muted,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,conversation_id" }
      );
      if (!error) return true;
      console.warn("[useChatPrefs]", error.message);
      if (userRef.current === owner) apply({ ...prefsRef.current, [convId]: before });
      return false;
    },
    [apply]
  );

  useEffect(() => {
    const cached = userId ? read(`baaro:chat_prefs:${userId}`, {}) : {};
    prefsRef.current = cached;
    setPrefs(cached);
    if (!userId) return undefined;
    let alive = true;

    const load = async () => {
      const { data, error } = await supabase
        .from("conversation_prefs")
        .select("conversation_id, pinned, archived_at, muted")
        .eq("user_id", userId)
        .limit(2000);
      if (!alive) return;
      if (error) return console.warn("[useChatPrefs]", error.message);
      apply(
        Object.fromEntries(
          (data || []).map((r) => [r.conversation_id, { pinned: r.pinned, archived_at: r.archived_at, muted: r.muted }])
        )
      );
      // Anciennes épingles gardées sur cet appareil : envoyées une seule fois
      const legacyKey = `baaro:pinned_chats:${userId}`;
      const legacy = read(legacyKey, []);
      for (const convId of legacy) {
        if (!alive) return;
        await save(convId, { pinned: true });
      }
      try {
        localStorage.removeItem(legacyKey);
      } catch {}
    };

    const onVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    load();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", load);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", load);
    };
  }, [userId, apply, save]);

  return { prefs, savePref: save };
}
