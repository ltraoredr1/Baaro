import React, { useCallback, useEffect, useRef, useState } from "react";
import { Check, X, Loader2 } from "lucide-react";
import {
  supabase,
  acceptFriendRequest,
  rejectFriendRequest,
} from "../../supabaseClient.js";
import { useCurrentUser } from "../../hooks/useCommunity.js";
import { useToast } from "../../components/ToastContext.jsx";
import { emitRelationChange, useRelationChange } from "./relationEvents.js";
import { friendError } from "./errors.js";

const FriendRequests = ({ onChanged, onOpenProfile }) => {
  const { id } = useCurrentUser();
  const { showToast } = useToast();
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busyId, setBusyId] = useState(null);
  const busyRef = useRef(false);
  const actionRef = useRef(0);
  const [mutuals, setMutuals] = useState({});
  const loadRef = useRef(0);
  const loadedRef = useRef(null);
  const userIdRef = useRef(id);
  userIdRef.current = id;

  useEffect(() => {
    actionRef.current += 1;
    busyRef.current = false;
    setBusyId(null);
  }, [id]);

  const load = useCallback(async () => {
    const requestId = ++loadRef.current;

    if (!id) {
      setRequests([]);
      setMutuals({});
      setLoadError("");
      loadedRef.current = null;
      setBusyId(null);
      setLoading(false);
      return;
    }

    if (loadedRef.current !== id) {
      setRequests([]);
      setMutuals({});
      setBusyId(null);
      setLoading(true);
    }
    setLoadError("");

    try {
      const { data: rows, error } = await supabase
        .from("follows")
        .select("id, follower_id, created_at")
        .eq("followed_id", id)
        .eq("is_friend", true)
        .eq("status", "pending")
        .order("created_at", { ascending: false });

      if (error) throw error;
      if (requestId !== loadRef.current) return;

      const ids = [...new Set((rows || []).map((r) => r.follower_id).filter(Boolean))];
      let profiles = {};

      if (ids.length) {
        const { data: profs, error: profileError } = await supabase
          .from("profiles")
          .select("id, display_name, handle, avatar_url, flag")
          .in("id", ids);

        if (profileError) throw profileError;
        if (requestId !== loadRef.current) return;

        profiles = Object.fromEntries((profs || []).map((p) => [p.id, p]));
      }

      if (ids.length) {
        // Le compteur est facultatif : les demandes restent visibles si ce RPC échoue.
        const { data: counts, error: countsError } = await supabase.rpc(
          "get_mutual_friend_counts",
          { p_ids: ids.slice(0, 100) }
        );
        if (requestId !== loadRef.current) return;
        setMutuals(countsError
          ? {}
          : Object.fromEntries((counts || []).map((c) => [c.id, Number(c.mutual_count)]))
        );
      } else {
        setMutuals({});
      }

      setRequests(
        (rows || []).map((r) => ({ ...r, profile: profiles[r.follower_id] }))
      );
    } catch (err) {
      if (requestId !== loadRef.current) return;
      console.error("[FriendRequests] load", err);
      setLoadError(friendError(err));
      if (loadedRef.current !== id) setRequests([]);
    } finally {
      if (requestId === loadRef.current) {
        loadedRef.current = id;
        setLoading(false);
      }
    }
  }, [id, showToast]);

  useEffect(() => {
    load();
    return () => { loadRef.current += 1; };
  }, [load]);

  useRelationChange(load);

  const answer = async (followId, accept) => {
    if (busyRef.current || !id) return;
    busyRef.current = true;
    const actionId = ++actionRef.current;
    const actionUserId = id;
    setBusyId(followId);

    try {
      const { error } = accept
        ? await acceptFriendRequest(followId)
        : await rejectFriendRequest(followId);

      if (actionId !== actionRef.current || userIdRef.current !== actionUserId) return;
      if (error) throw error;

      setRequests((prev) => prev.filter((r) => r.id !== followId));
      showToast(accept ? "Ami ajouté !" : "Demande refusée.", "success");
      onChanged?.();
      emitRelationChange();
    } catch (err) {
      if (actionId !== actionRef.current || userIdRef.current !== actionUserId) return;
      console.error("[FriendRequests] answer", err);
      showToast(friendError(err), "error");
      load();
    } finally {
      if (actionId === actionRef.current && userIdRef.current === actionUserId) {
        busyRef.current = false;
        setBusyId(null);
      }
    }
  };

  if (!id || loading || loadedRef.current !== id) return null;
  if (!requests.length && !loadError) return null;

  return (
    <div className="mb-5">
      {loadError && (
        <p role="alert" className="mb-2 text-sm" style={{ color: "var(--baaro-danger)" }}>
          Impossible de charger les demandes. {loadError} {" "}
          <button type="button" onClick={load} className="underline">Réessayer</button>
        </p>
      )}
      {requests.length > 0 && (
        <>
      <h3 className="text-sm font-black mb-2 !text-baaro-gold" >
        Demandes d'amis ({requests.length})
      </h3>
      <ul className="space-y-2">
        {requests.map((r) => {
          const p = r.profile || {};
          const busy = busyId === r.id;
          return (
            <li
              key={r.id}
              className="flex items-center gap-3 p-3 rounded-[14px] border-2 !bg-baaro-surface2 !border-baaro-border"
            >
              <button
                type="button"
                onClick={() => onOpenProfile?.(r.follower_id)}
                className="flex flex-1 min-w-0 items-center gap-3 text-left"
              >
                <img
                  src={
                    p.avatar_url ||
                    `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(p.display_name || "A")}`
                  }
                  alt=""
                  loading="lazy"
                  className="w-11 h-11 rounded-full object-cover border-2 !border-baaro-gold"
                />
                <span className="flex-1 min-w-0">
                  <span className="block font-black text-[14px] truncate !text-baaro-ivory" >
                    {p.display_name || "Membre BAARO"} {p.flag || ""}
                  </span>
                  <span className="block text-xs truncate !text-baaro-muted" >
                    @{(p.handle || "membre").replace(/^@/, "")}
                    {mutuals[r.follower_id] > 0 && ` · ${mutuals[r.follower_id]} en commun`}
                  </span>
                </span>
              </button>
              {busy ? (
                <Loader2 size={18} className="animate-spin" />
              ) : (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => answer(r.id, true)}
                    disabled={Boolean(busyId)}
                    className="min-h-[44px] px-3 rounded-full flex items-center justify-center gap-1.5 text-xs font-bold active:scale-95"
                    style={{ background: "rgba(16,185,129,0.18)", color: "#10b981" }}
                    aria-label="Accepter"
                  >
                    <Check size={16} />
                    Accepter
                  </button>
                  <button
                    type="button"
                    onClick={() => answer(r.id, false)}
                    disabled={Boolean(busyId)}
                    className="min-h-[44px] px-3 rounded-full flex items-center justify-center gap-1.5 text-xs font-bold active:scale-95"
                    style={{ background: "rgba(239,68,68,0.18)", color: "var(--baaro-danger)" }}
                    aria-label="Refuser"
                  >
                    <X size={16} />
                    Refuser
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
        </>
      )}
    </div>
  );
};

export default FriendRequests;
