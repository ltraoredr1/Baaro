import React, { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../../supabaseClient.js";
import { useCurrentUser } from "../../hooks/useCommunity.js";
import { COLORS } from "../../theme.js";
import FriendRequestButton from "./FriendRequestButton.jsx";
import { useRelationChange } from "./relationEvents.js";

const FriendSuggestions = ({ onOpenProfile }) => {
  const { id } = useCurrentUser();
  const [people, setPeople] = useState([]);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++requestRef.current;
    if (!id) return setPeople([]);
    const { data, error } = await supabase.rpc("get_friend_suggestions", { p_limit: 10 });
    if (requestId !== requestRef.current) return;
    // Section facultative : masquée si la migration n'est pas encore appliquée
    if (error) console.warn("[FriendSuggestions]", error.message);
    setPeople(error ? [] : data || []);
  }, [id]);

  useEffect(() => { load(); }, [load]);
  useRelationChange(load);

  if (!id || !people.length) return null;

  return (
    <section>
      <h3 className="text-sm font-black mb-2" style={{ color: COLORS.gold }}>
        Suggestions
      </h3>
      <ul className="space-y-2">
        {people.map((p) => (
          <li
            key={p.id}
            className="flex items-center gap-3 p-3 rounded-[14px] border-2"
            style={{ background: COLORS.surface2, borderColor: COLORS.border }}
          >
            <button type="button" onClick={() => onOpenProfile?.(p.id)} className="flex flex-1 min-w-0 items-center gap-3 text-left">
              <img
                src={p.avatar_url || `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(p.display_name || "A")}`}
                alt=""
                loading="lazy"
                className="w-11 h-11 rounded-full object-cover border-2"
                style={{ borderColor: COLORS.gold }}
              />
              <span className="min-w-0">
                <span className="block font-black text-[14px] truncate" style={{ color: COLORS.ivory }}>
                  {p.display_name || "Membre BAARO"} {p.flag || ""}
                </span>
                <span className="block text-xs truncate" style={{ color: COLORS.muted }}>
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
