import React from "react";
import { useSocial } from "../../hooks/useSocial.js";
import FriendRequests from "./FriendRequests.jsx";
import { useCurrentUser } from "../../hooks/useCommunity.js";
import { COLORS } from "../../theme.js";

export const FriendsTab = ({ onOpenProfile }) => {
  const { id } = useCurrentUser();
  const { friends, loading, error, reload } = useSocial(id);

  if (!id)
    return (
      <div className="p-4 text-center" style={{ color: COLORS.muted }}>
        Veuillez vous connecter pour voir vos amis.
      </div>
    );
  if (loading)
    return (
      <div className="friends-tab-container p-4">
        <FriendRequests onChanged={reload} />
        <p className="text-center" style={{ color: COLORS.muted }}>
          Chargement de la liste des amis...
        </p>
      </div>
    );
  if (error)
    return (
      <div className="friends-tab-container p-4">
        <FriendRequests onChanged={reload} />
        <p className="text-center" style={{ color: "#ff4444" }}>
          Impossible de charger la liste des amis : {error}
        </p>
      </div>
    );

  return (
    <div className="friends-tab-container p-4">
      <FriendRequests onChanged={reload} />
      <h3 className="text-xl font-bold mb-4" style={{ color: COLORS.ivory }}>
        Mes Amis ({friends.length})
      </h3>
      {friends.length === 0 ? (
        <p style={{ color: COLORS.muted }}>Pas encore d'amis réciproques.</p>
      ) : (
        <ul className="friends-list space-y-2">
          {friends.map((friend) => (
            <li
              key={friend.id}
              className="friend-card flex items-center gap-3 p-3 rounded-[14px] border-2 cursor-pointer hover:border-amber-400/30"
              style={{ background: COLORS.surface2, borderColor: COLORS.border }}
              onClick={() => onOpenProfile?.(friend.id)}
            >
              <img
                src={
                  friend.avatar_url ||
                  `https://api.dicebear.com/7.x/initials/svg?seed=${friend.display_name || "A"}`
                }
                alt={friend.display_name}
                className="w-12 h-12 rounded-full object-cover border-2"
                style={{ borderColor: COLORS.gold }}
              />
              <div className="flex-1 min-w-0">
                <div
                  className="font-black text-[14px] truncate"
                  style={{ color: COLORS.ivory }}
                >
                  {friend.display_name || friend.id}
                </div>
                <div className="text-xs truncate" style={{ color: COLORS.muted }}>
                  @{friend.handle || "membre"}
                </div>
              </div>
              <div className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse" />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
