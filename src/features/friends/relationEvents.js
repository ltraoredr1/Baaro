import { useEffect } from "react";
import { supabase } from "../../supabaseClient.js";

const EVENT = "baaro:relation";

export const emitRelationChange = () => window.dispatchEvent(new Event(EVENT));

export function useRelationChange(callback) {
  useEffect(() => {
    let timer;
    // Regroupe les rafales (une acceptation modifie deux lignes)
    const run = () => {
      clearTimeout(timer);
      timer = setTimeout(callback, 150);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") run();
    };
    window.addEventListener(EVENT, run);
    window.addEventListener("online", run);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(EVENT, run);
      window.removeEventListener("online", run);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [callback]);
}

// Temps réel : Supabase ne filtre pas les DELETE, on vérifie donc la clé côté client
export function useRelationRealtime(userId) {
  useEffect(() => {
    if (!userId) return undefined;
    const table = { schema: "public", table: "follows" };
    const channel = supabase
      .channel(`relations-${userId}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { ...table, event: "*", filter: `follower_id=eq.${userId}` }, emitRelationChange)
      .on("postgres_changes", { ...table, event: "*", filter: `followed_id=eq.${userId}` }, emitRelationChange)
      .on("postgres_changes", { ...table, event: "DELETE" }, ({ old }) => {
        if (old?.follower_id === userId || old?.followed_id === userId) emitRelationChange();
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId]);
}
