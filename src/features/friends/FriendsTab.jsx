import React, { useCallback, useEffect, useRef, useState } from "react";
import { Ban, MessageCircle, UserMinus } from "lucide-react";
import { openChatWithUser } from "../../lib/openChat.js";
import { matches } from "../../lib/listUtils.js";
import { useSocial } from "../../hooks/useSocial.js";
import FriendSuggestions from "./FriendSuggestions.jsx";
import FriendRequests from "./FriendRequests.jsx";
import { useCurrentUser } from "../../hooks/useCommunity.js";
import { useToast } from "../../components/ToastContext.jsx";
import { supabase, removeFriend, cancelFriendRequest } from "../../supabaseClient.js";
import { blockUser } from "../../lib/blocks.js";
import { COLORS } from "../../theme.js";
import { emitRelationChange, useRelationChange } from "./relationEvents.js";
import { friendError } from "./errors.js";

const avatar = (p) =>
  p.avatar_url ||
  `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(p.display_name || "A")}`;

const handleOf = (p) => `@${String(p.handle || "membre").replace(/^@/, "")}`;

function Row({ person, onOpen, children }) {
  return (
    <li
      className="flex items-center gap-3 p-3 rounded-[14px] border-2 !bg-baaro-surface2 !border-baaro-border"
    >
      <button type="button" onClick={onOpen} className="flex flex-1 min-w-0 items-center gap-3 text-left">
        <img
          src={avatar(person)}
          alt=""
          loading="lazy"
          className="w-12 h-12 rounded-full object-cover border-2 !border-baaro-gold"
        />
        <span className="min-w-0">
          <span className="block font-black text-[14px] truncate !text-baaro-ivory" >
            {person.display_name || "Membre BAARO"} {person.flag || ""}
          </span>
          <span className="block text-xs truncate !text-baaro-muted" >
            {handleOf(person)}
          </span>
        </span>
      </button>
      {children}
    </li>
  );
}

function useSentRequests(id) {
  const [sent, setSent] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const requestRef = useRef(0);
  const loadedIdRef = useRef(null);

  const load = useCallback(async () => {
    const requestId = ++requestRef.current;
    if (!id) {
      loadedIdRef.current = null;
      setSent([]);
      setError(null);
      setLoading(false);
      return;
    }
    if (loadedIdRef.current !== id) {
      loadedIdRef.current = null;
      setSent([]);
      setLoading(true);
    }
    setError(null);
    try {
      const { data, error: requestError } = await supabase
        .from("follows")
        .select("followed_id")
        .eq("follower_id", id)
        .eq("is_friend", true)
        .eq("status", "pending")
        .limit(100);
      if (requestError) throw requestError;
      if (requestId !== requestRef.current) return;
      const ids = (data || []).map((r) => r.followed_id);
      if (!ids.length) {
        setSent([]);
        loadedIdRef.current = id;
        return;
      }
      const { data: profiles, error: profileError } = await supabase
        .from("profiles")
        .select("id, display_name, handle, avatar_url, flag")
        .in("id", ids);
      if (profileError) throw profileError;
      if (requestId !== requestRef.current) return;
      setSent(profiles || []);
      loadedIdRef.current = id;
    } catch (loadError) {
      if (requestId !== requestRef.current) return;
      console.error("[FriendsTab] sent", loadError);
      setError(friendError(loadError));
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
    return () => {
      requestRef.current += 1;
    };
  }, [load]);
  useRelationChange(load);

  return { sent, loading, error, reload: load };
}

export const FriendsTab = ({ onOpenProfile }) => {
  const { id } = useCurrentUser();
  const { showToast } = useToast();
  const { friends, loading, error, reload } = useSocial(id);
  const sentRequests = useSentRequests(id);
  const { sent, loading: sentLoading, error: sentError, reload: reloadSent } = sentRequests;
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState(null);
  const busyRef = useRef(false);
  const actionRef = useRef(0);
  const userIdRef = useRef(id);
  userIdRef.current = id;

  useEffect(() => {
    actionRef.current += 1;
    busyRef.current = false;
    setBusyId(null);
    setQuery("");
  }, [id]);

  const run = async (personId, action, confirmText, success) => {
    if (busyRef.current || !id) return;
    if (confirmText && !window.confirm(confirmText)) return;

    busyRef.current = true;
    const actionId = ++actionRef.current;
    const actionUserId = id;
    setBusyId(personId);

    try {
      const result = await action();
      if (actionId !== actionRef.current || userIdRef.current !== actionUserId) return;
      if (result?.error) throw new Error(result.error.message || result.error);
      showToast(success, "success");
      emitRelationChange();
    } catch (e) {
      if (actionId !== actionRef.current || userIdRef.current !== actionUserId) return;
      showToast(friendError(e), "error");
    } finally {
      if (actionId === actionRef.current && userIdRef.current === actionUserId) {
        busyRef.current = false;
        setBusyId(null);
      }
    }
  };

  if (!id)
    return (
      <div className="p-4 text-center !text-baaro-muted" >
        Veuillez vous connecter pour voir vos amis.
      </div>
    );

  const q = query.trim();
  const visible = friends.filter((f) => matches(q, f.display_name, f.handle));

  return (
    <div className="p-4 space-y-5">
      <FriendRequests onOpenProfile={onOpenProfile} />

      <section>
        <h3 className="text-xl font-bold mb-3 !text-baaro-ivory" >
          Mes Amis{loading && !friends.length ? "" : ` (${friends.length})`}
        </h3>
        {(friends.length > 5 || query) && (
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Rechercher un ami"
            className="w-full mb-3 px-3 py-2.5 rounded-[12px] text-[13px] outline-none border !bg-baaro-surface2 !border-baaro-border !text-baaro-ivory"
          />
        )}
        {error && !friends.length ? (
          <button type="button" onClick={reload} style={{ color: "#ff4444" }}>
            {friendError(error)} Toucher pour réessayer.
          </button>
        ) : loading && !friends.length ? (
          <p className="!text-baaro-muted">Chargement...</p>
        ) : !visible.length ? (
          <p className="!text-baaro-muted">
            {q ? "Aucun ami trouvé." : "Pas encore d'amis. Ajoutez-en depuis Contacts ou un profil."}
          </p>
        ) : (
          <ul className="space-y-2">
            {visible.map((f) => (
              <Row key={f.id} person={f} onOpen={() => onOpenProfile?.(f.id)}>
                <button
                  type="button"
                  aria-label="Envoyer un message"
                  title="Envoyer un message"
                  onClick={() => openChatWithUser(f.id)}
                  className="h-9 w-9 shrink-0 rounded-full flex items-center justify-center"
                  style={{ color: COLORS.gold, border: `1px solid ${COLORS.border}` }}
                >
                  <MessageCircle size={16} />
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyId)}
                  aria-label="Retirer des amis"
                  title="Retirer des amis"
                  onClick={() => run(f.id, () => removeFriend(f.id), "Retirer cet ami ?", "Ami retiré.")}
                  className="h-9 w-9 shrink-0 rounded-full flex items-center justify-center disabled:opacity-50"
                  style={{ color: COLORS.muted, border: `1px solid ${COLORS.border}` }}
                >
                  <UserMinus size={16} />
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyId)}
                  aria-label="Bloquer"
                  title="Bloquer"
                  onClick={() => run(f.id, async () => {
                    const r = await blockUser(f.id);
                    return r.ok ? {} : { error: r.error };
                  }, "Bloquer cette personne ?", "Personne bloquée.")}
                  className="h-9 w-9 shrink-0 rounded-full flex items-center justify-center disabled:opacity-50"
                  style={{ color: "var(--baaro-danger)", border: `1px solid ${COLORS.border}` }}
                >
                  <Ban size={16} />
                </button>
              </Row>
            ))}
          </ul>
        )}
      </section>

      <FriendSuggestions onOpenProfile={onOpenProfile} />

      {(sent.length > 0 || sentLoading || sentError) && (
        <section>
          <h3 className="text-sm font-black mb-2 !text-baaro-gold" >
            Demandes envoyées ({sent.length})
          </h3>
          {sentError && (
            <p className="mb-2 text-sm" style={{ color: "var(--baaro-danger)" }}>
              {sentError} {" "}
              <button type="button" onClick={reloadSent} className="underline">
                Réessayer
              </button>
            </p>
          )}
          {sentLoading && !sent.length && (
            <p className="mb-2 text-sm !text-baaro-muted" >Chargement…</p>
          )}
          <ul className="space-y-2">
            {sent.map((p) => (
              <Row key={p.id} person={p} onOpen={() => onOpenProfile?.(p.id)}>
                <button
                  type="button"
                  disabled={Boolean(busyId)}
                  onClick={() => run(p.id, () => cancelFriendRequest(p.id), null, "Demande annulée.")}
                  className="shrink-0 rounded-full px-3 py-1.5 text-xs font-bold disabled:opacity-50"
                  style={{ color: COLORS.muted, border: `1px solid ${COLORS.border}` }}
                >
                  Annuler
                </button>
              </Row>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
};
