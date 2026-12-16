import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../../supabaseClient.js";
import { unblockUser } from "../../lib/blocks.js";
import { COLORS } from "../../theme.js";

export default function BlockedUsersPanel({ user_id, t }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const load = useCallback(async () => {
    if (!user_id) {
      setItems([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");

    try {
      const { data, error: rpcError } =
        await supabase.rpc("list_my_blocked_users");

      if (rpcError) throw rpcError;
      if (!mountedRef.current) return;

      setItems((Array.isArray(data) ? data : []).map(row => ({
        id: row.blocked_id,
        created_at: row.created_at,
        profile: {
          display_name: row.display_name,
          handle: row.handle,
          avatar_url: row.avatar_url,
        },
      })));
    } catch (err) {
      console.error("[blocked] chargement :", err);
      if (mountedRef.current) setError(t("blocked_load_error"));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [user_id, t]);

  useEffect(() => { void load(); }, [load]);

  const handleUnblock = async (blockedId) => {
    if (busyId) return;

    const previous = items;
    setBusyId(blockedId);
    setError("");
    setItems(list => list.filter(item => item.id !== blockedId));

    try {
      const result = await unblockUser(blockedId);
      if (!mountedRef.current) return;
      if (!result.ok) throw new Error(result.error || "UNBLOCK_FAILED");
    } catch (err) {
      console.error("[blocked] déblocage :", err);
      if (!mountedRef.current) return;
      setItems(previous);
      setError(t("action_error"));
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  };

  if (loading) return <p className="text-sm !text-baaro-muted">…</p>;

  if (error && items.length === 0) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm" style={{ color: "var(--baaro-danger-soft)" }}>
          {error}
        </p>
        <button
          type="button"
          onClick={load}
          className="self-start rounded-lg border px-3 py-2 text-xs !text-baaro-ivory !border-baaro-border"
        >
          {t("retry")}
        </button>
      </div>
    );
  }

  if (items.length === 0)
    return <p className="text-sm !text-baaro-muted">{t("blocked_none")}</p>;

  return (
    <div className="flex flex-col">
      {error && (
        <p className="mb-2 text-xs" style={{ color: "var(--baaro-danger-soft)" }}>
          {error}
        </p>
      )}

      {items.map(item => {
        const handle = item.profile?.handle
          ? String(item.profile.handle).replace(/^@/, "")
          : "";
        const name = item.profile?.display_name ||
          (handle ? `@${handle}` : "") || t("guest");

        return (
          <div
            key={item.id}
            className="flex items-center gap-3 py-2.5 border-t first:border-t-0 !border-baaro-border"
          >
            <img
              src={item.profile?.avatar_url ||
                `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(name)}&backgroundColor=1A2740`}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              className="h-10 w-10 shrink-0 rounded-full object-cover"
              style={{ border: `1px solid ${COLORS.border}` }}
            />

            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold !text-baaro-ivory">
                {name}
              </p>
              {handle && (
                <p className="truncate text-xs !text-baaro-muted">@{handle}</p>
              )}
            </div>

            <button
              type="button"
              onClick={() => handleUnblock(item.id)}
              disabled={busyId !== null}
              className="shrink-0 rounded-lg border px-3 py-1.5 text-xs font-bold disabled:opacity-50 !border-baaro-border-gold !text-baaro-gold"
            >
              {busyId === item.id ? "…" : t("unblock")}
            </button>
          </div>
        );
      })}
    </div>
  );
}
