import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../supabaseClient.js";
import { API_BASE } from "../../config.js";

export default function DeviceSessionsPanel({ userId }) {
  const [sessions, setSessions] = useState([]);
  const [currentId, setCurrentId] = useState(null);
  const [busyId, setBusyId] = useState("");
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    setMessage("");

    try {
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      const token = data?.session?.access_token;
      if (!token) throw new Error("Session non disponible");

      const response = await fetch(`${API_BASE}/api/device-sessions`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const result = await response.json().catch(() => ({}));

      if (response.status === 401 && result.code === "SESSION_REVOKED") {
        await supabase.auth.signOut({ scope: "local" });
        window.location.href = "/";
        return;
      }
      if (!response.ok) throw new Error(result.error || "Chargement impossible");

      setSessions(result.sessions || []);
      setCurrentId(result.currentSessionId || null);
    } catch (error) {
      setMessage(error?.message || "Impossible de charger les appareils.");
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => { void load(); }, [load]);

  const revoke = async (session) => {
    const isCurrent = session.session_id === currentId;
    if (!window.confirm(
      isCurrent
        ? "Déconnecter cet appareil ?"
        : "Révoquer l'accès de cet appareil à BAARO ?"
    )) return;

    setBusyId(session.session_id);
    setMessage("");

    try {
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      const token = data?.session?.access_token;
      if (!token) throw new Error("Session non disponible");

      const response = await fetch(`${API_BASE}/api/device-sessions`, {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ sessionId: session.session_id }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Révocation impossible");

      if (isCurrent) {
        const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
        if (signOutError) throw signOutError;
        window.location.href = "/";
        return;
      }

      setMessage("Accès de l'appareil révoqué.");
      await load();
    } catch (error) {
      setMessage(error?.message || "Révocation impossible.");
    } finally {
      setBusyId("");
    }
  };

  return (
    <div className="mt-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="font-bold text-sm">Appareils connectés</p>
        <button type="button" onClick={() => void load()}
          disabled={loading}
          className="text-xs underline disabled:opacity-50">
          Actualiser
        </button>
      </div>

      {loading && <p className="text-sm opacity-70">Chargement des appareils…</p>}
      {!loading && sessions.length === 0 && (
        <p className="text-sm opacity-70">Aucun appareil enregistré pour le moment.</p>
      )}

      {sessions.map((item) => {
        const isCurrent = item.session_id === currentId;
        const revoked = Boolean(item.revoked_at);
        return (
          <div key={item.session_id}
            className="rounded-xl border p-3 space-y-2"
            style={{ borderColor: "rgba(148,163,184,.25)" }}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold text-sm">
                  {item.device_label || item.platform || "Appareil"}
                  {isCurrent ? " · Cet appareil" : ""}
                </p>
                <p className="text-xs opacity-70">
                  {revoked ? "Accès révoqué" : "Accès actif"}
                </p>
              </div>
              {!revoked && (
                <button type="button"
                  disabled={Boolean(busyId)}
                  onClick={() => void revoke(item)}
                  className="shrink-0 rounded-lg border px-3 py-2 text-xs font-bold disabled:opacity-50">
                  {busyId === item.session_id ? "…" : "Révoquer"}
                </button>
              )}
            </div>
            <p className="text-xs opacity-70">
              Première connexion : {item.first_seen ? new Date(item.first_seen).toLocaleString() : "—"}
            </p>
            <p className="text-xs opacity-70">
              Dernière activité : {item.last_seen ? new Date(item.last_seen).toLocaleString() : "—"}
            </p>
            {item.user_agent && (
              <p className="text-xs opacity-50 break-all">{item.user_agent}</p>
            )}
          </div>
        );
      })}

      {message && <p role="status" className="text-xs">{message}</p>}
    </div>
  );
}
