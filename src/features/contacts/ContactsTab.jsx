import React, { useRef, useState } from "react";
import { friendError } from "../friends/errors.js";
import {
  Search,
  RefreshCw,
  Loader2,
  UserPlus,
  Share2,
} from "lucide-react";
import { COLORS } from "../../theme.js";
import { useContacts } from "../../hooks/useContacts.js";
import DiscoverabilityCard from "./DiscoverabilityCard.jsx";
import FriendRequestButton from "../friends/FriendRequestButton.jsx";

const UserRow = ({ u, onOpenProfile }) => (
  <div
    className="flex items-center gap-3 p-3 rounded-[14px] border-2"
    style={{ background: COLORS.surface2, borderColor: COLORS.border }}
  >
    <img
      src={
        u.avatar_url ||
        `https://api.dicebear.com/7.x/initials/svg?seed=${u.display_name || "A"}`
      }
      alt=""
      className="w-11 h-11 rounded-full object-cover cursor-pointer"
      onClick={() => onOpenProfile?.(u.id)}
    />
    <div
      className="flex-1 min-w-0 cursor-pointer"
      onClick={() => onOpenProfile?.(u.id)}
    >
      <div
        className="font-black text-[14px] truncate flex items-center gap-1"
        style={{ color: COLORS.ivory }}
      >
        {u.display_name || "Membre"} {u.flag && <span>{u.flag}</span>}
      </div>
      <div
        className="text-[11px] truncate flex items-center gap-1"
        style={{ color: COLORS.muted }}
      >
        @{u.handle || "membre"}
        {u.matched_via && (
          <span>
            • trouvé via {u.matched_via === "phone" ? "téléphone" : "e-mail"}
          </span>
        )}
      </div>
    </div>
    <div className="flex gap-2 shrink-0">
      <FriendRequestButton targetId={u.id} />
    </div>
  </div>
);

const UnmatchedRow = ({ c, inviteContact }) => {
  const label = c.name?.[0] || c.tel?.[0] || c.email?.[0] || "Contact";
  return (
    <div
      className="flex items-center gap-3 p-3 rounded-[14px] border-2"
      style={{ background: COLORS.surface2, borderColor: COLORS.border }}
    >
      <div
        className="w-11 h-11 rounded-full flex items-center justify-center shrink-0 font-black text-[14px]"
        style={{ background: COLORS.surface, color: COLORS.muted }}
      >
        {(label[0] || "?").toUpperCase()}
      </div>
      <div className="flex-1 min-w-0">
        <div
          className="font-black text-[14px] truncate"
          style={{ color: COLORS.ivory }}
        >
          {label}
        </div>
        <div className="text-[11px] truncate" style={{ color: COLORS.muted }}>
          {[c.tel?.[0], c.email?.[0]].filter(Boolean).join(" · ")}
        </div>
      </div>
      <button
        type="button"
        onClick={() => inviteContact(c)}
        className="shrink-0 flex items-center gap-1 px-3 py-2 rounded-[12px] font-black text-[12px]"
        style={{
          background: COLORS.surface,
          color: COLORS.gold,
          border: `1px solid ${COLORS.borderGold || COLORS.border}`,
        }}
      >
        <Share2 size={14} /> Inviter
      </button>
    </div>
  );
};

export default function ContactsTab({ onOpenProfile }) {
  const {
    syncing,
    progressLabel,
    matches,
    unmatched,
    supported,
    registerMyIdentifiers,
    syncDeviceContacts,
    searchByIdentifier,
    inviteContact,
    unregisterMyIdentifiers,
    loadMyDiscoverability,
    sendPhoneCode,
    confirmPhoneCode,
  } = useContacts();

  const [query, setQuery] = useState("");
  const [searchResult, setSearchResult] = useState(undefined);
  const [searching, setSearching] = useState(false);
  const searchRequestRef = useRef(0);

  const handleSync = async () => {
    try {
      await syncDeviceContacts();
    } catch (e) {
      alert(friendError(e));
    }
  };

  const handleSearch = async () => {
    const value = query.trim();
    if (!value || searching) return;
    const requestId = ++searchRequestRef.current;
    setSearchResult(undefined);
    setSearching(true);
    try {
      const r = await searchByIdentifier(value);
      if (requestId === searchRequestRef.current) setSearchResult(r);
    } catch (e) {
      if (requestId === searchRequestRef.current) alert(friendError(e));
    } finally {
      if (requestId === searchRequestRef.current) setSearching(false);
    }
  };

  return (
    <div className="p-3 space-y-6">
      <div className="space-y-2">
        <p
          className="text-[11px] font-black uppercase tracking-widest"
          style={{ color: COLORS.muted }}
        >
          Ajouter via numéro ou e-mail
        </p>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search
              size={16}
              className="absolute left-3.5 top-1/2 -translate-y-1/2"
              style={{ color: COLORS.muted }}
            />
            <input
              value={query}
              onChange={(e) => {
                searchRequestRef.current += 1;
                setQuery(e.target.value);
                setSearchResult(undefined);
                setSearching(false);
              }}
              onKeyDown={(e) => e.key === "Enter" && handleSearch()}
              placeholder="+223 70 00 00 00 ou nom@exemple.com"
              className="w-full pl-10 pr-3 py-3 rounded-[14px] text-[14px] font-medium outline-none border"
              style={{
                background: COLORS.surface2,
                borderColor: COLORS.border,
                color: COLORS.ivory,
              }}
            />
          </div>
          <button
            type="button"
            onClick={handleSearch}
            disabled={searching || !query.trim()}
            className="px-4 rounded-[14px] font-black text-[13px] disabled:opacity-50"
            style={{ background: COLORS.gold, color: COLORS.bg }}
          >
            {searching ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              "Chercher"
            )}
          </button>
        </div>
        {searchResult === null && (
          <p className="text-[12px]" style={{ color: COLORS.muted }}>
            Personne trouvée avec ce numéro/e-mail sur BAARO.
          </p>
        )}
        {searchResult && <UserRow u={searchResult} onOpenProfile={onOpenProfile} />}
      </div>

      <div className="space-y-2">
        <p
          className="text-[11px] font-black uppercase tracking-widest"
          style={{ color: COLORS.muted }}
        >
          Synchroniser mes contacts
        </p>
        {supported ? (
          <button
            type="button"
            onClick={handleSync}
            disabled={syncing}
            className="w-full flex items-center justify-center gap-2 py-3.5 rounded-[14px] font-black text-[14px] disabled:opacity-60"
            style={{
              background: `linear-gradient(135deg, ${COLORS.gold}, #ff8c42)`,
              color: COLORS.bg,
            }}
          >
            {syncing ? (
              <Loader2 size={18} className="animate-spin" />
            ) : (
              <RefreshCw size={18} />
            )}
            {syncing
              ? progressLabel || "Recherche en cours…"
              : "Importer mes contacts du téléphone"}
          </button>
        ) : (
          <p
            className="text-[12px] p-3 rounded-[14px] border"
            style={{
              color: COLORS.muted,
              borderColor: COLORS.border,
              background: COLORS.surface2,
            }}
          >
            La synchronisation directe du répertoire n&apos;est disponible que
            sur certains navigateurs mobiles (Chrome Android) ou dans la version
            app native. Utilise la recherche par numéro/e-mail ci-dessus.
          </p>
        )}

        {matches.length > 0 && (
          <div className="space-y-2 pt-2">
            <p
              className="text-[11px] font-black"
              style={{ color: COLORS.ivory }}
            >
              {matches.length} contact{matches.length > 1 ? "s" : ""} déjà sur
              BAARO
            </p>
            {matches.map((u) => (
              <UserRow key={u.id} u={u} onOpenProfile={onOpenProfile} />
            ))}
          </div>
        )}

        {unmatched.length > 0 && (
          <div className="space-y-2 pt-2">
            <p
              className="text-[11px] font-black flex items-center gap-1"
              style={{ color: COLORS.ivory }}
            >
              <UserPlus size={14} /> {unmatched.length} contact
              {unmatched.length > 1 ? "s" : ""} pas encore sur BAARO
            </p>
            {unmatched.slice(0, 50).map((c, idx) => (
              <UnmatchedRow key={idx} c={c} inviteContact={inviteContact} />
            ))}
            {unmatched.length > 50 && (
              <p className="text-[11px]" style={{ color: COLORS.muted }}>
                + {unmatched.length - 50} autres non affichés
              </p>
            )}
          </div>
        )}
      </div>

      <div className="space-y-2">
        <p
          className="text-[11px] font-black uppercase tracking-widest"
          style={{ color: COLORS.muted }}
        >
          Être trouvable par mes contacts
        </p>
        <DiscoverabilityCard
          registerMyIdentifiers={registerMyIdentifiers}
          unregisterMyIdentifiers={unregisterMyIdentifiers}
          loadMyDiscoverability={loadMyDiscoverability}
          sendPhoneCode={sendPhoneCode}
          confirmPhoneCode={confirmPhoneCode}
        />
      </div>
    </div>
  );
}
