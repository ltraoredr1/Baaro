import React, { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../../supabaseClient.js";
import { useCurrentUser } from "../../hooks/useCommunity.js";
import FriendRequestButton from "./FriendRequestButton.jsx";
import { useRelationChange } from "./relationEvents.js";

const FriendSuggestions = ({ onOpenProfile }) => {
  const { id } = useCurrentUser();
  const [people, setPeople] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const requestRef = useRef(0);
  const loadedUserRef = useRef(null);

  const load = useCallback(async () => {
    const requestId = ++requestRef.current;
    if (!id) {
      loadedUserRef.current = null;
      setPeople([]);
      setLoadError("");
      setLoading(false);
      return;
    }
    if (loadedUserRef.current !== id) {
      loadedUserRef.current = id;
      setPeople([]);
    }
    setLoading(true);
    setLoadError("");
    try {
      const { data, error } = await supabase.rpc("get_friend_suggestions", { p_limit: 10 });
      if (error) throw error;
      if (requestId !== requestRef.current) return;
      setPeople(Array.isArray(data) ? data : []);
    } catch (error) {
      if (requestId !== requestRef.current) return;
      console.warn("[FriendSuggestions]", error);
      setLoadError("Suggestions indisponibles pour le moment.");
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
    return () => { requestRef.current += 1; };
  }, [load]);
  useRelationChange(load);

  if (!id) return null;
  if (!people.length && !loading && !loadError) return null;

  return (
    <section>
      <h3 className="text-sm font-black mb-2 !text-baaro-gold" >
        Suggestions
      </h3>
      {loadError && (
        <p role="status" className="mb-2 text-sm !text-baaro-muted">
          {loadError}{" "}
          <button type="button" onClick={load} className="underline">Réessayer</button>
        </p>
      )}
      {loading && !people.length && (
        <p className="mb-2 text-sm !text-baaro-muted">Chargement des suggestions…</p>
      )}
      <ul className="space-y-2">
        {people.map((p) => (
          <li
            key={p.id}
            className="flex items-center gap-3 p-3 rounded-[14px] border-2 !bg-baaro-surface2 !border-baaro-border"
          >
            <button type="button" onClick={() => onOpenProfile?.(p.id)} className="flex flex-1 min-w-0 items-center gap-3 text-left">
              <img
                src={p.avatar_url || `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(p.display_name || "A")}`}
                alt=""
                loading="lazy"
                className="w-11 h-11 rounded-full object-cover border-2 !border-baaro-gold"
              />
              <span className="min-w-0">
                <span className="block font-black text-[14px] truncate !text-baaro-ivory" >
                  {p.display_name || "Membre BAARO"} {p.flag || ""}
                </span>
                <span className="block text-xs truncate !text-baaro-muted" >
                  {Number(p.mutual_count)} ami{Number(p.mutual_count) > 1 ? "s" : ""} en commun
                </span>
              </span>
            </button>
            <FriendRequestButton targetId={p.id} />
          </li>
        ))}
      </ul>
    </section>
  );
};

export default FriendSuggestions;
