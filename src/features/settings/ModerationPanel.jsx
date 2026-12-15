import { useCallback, useEffect, useState } from "react";
import { ChevronDown, ShieldAlert } from "lucide-react";
import { supabase } from "../../supabaseClient.js";
import { API_BASE } from "../../config.js";
import { useToast } from "../../components/ToastContext.jsx";
import { openNotificationUrl } from "../../lib/openNotificationTarget.js";

function parseContent(row) {
  const match = /^\[vocal\]\s+(https:\/\/\S+)\n?/.exec(row.content || "");
  return match
    ? { audio: match[1], text: row.content.slice(match[0].length) }
    : { audio: row.audio_url, text: row.content };
}

/** Commentaires signalés. N'apparaît que pour les administrateurs. */
export default function ModerationPanel() {
  const { showToast } = useToast();
  const [allowed, setAllowed] = useState(false);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState({ loading: true, error: false, rows: [] });
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    setState((prev) => ({ ...prev, loading: true, error: false }));
    const { data, error } = await supabase.rpc("admin_list_comment_reports", { p_limit: 100 });
    if (error) console.error("[moderation]", error);
    setState({ loading: false, error: !!error, rows: data || [] });
  }, []);

  useEffect(() => {
    let alive = true;
    supabase.rpc("is_baaro_admin").then(({ data }) => {
      if (!alive || data !== true) return;
      setAllowed(true);
      void load();
    });
    return () => { alive = false; };
  }, [load]);

  const decide = async (row, decision) => {
    if (busyId) return;
    if (decision === "delete" && !window.confirm("Supprimer définitivement ce commentaire ?")) return;
    setBusyId(row.comment_id);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Session expirée. Reconnecte-toi.");
      const response = await fetch(`${API_BASE}/api/media`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ action: "moderate_comment", kind: row.kind, comment_id: row.comment_id, decision }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) throw new Error(result.error || "Action refusée");
      setState((prev) => ({ ...prev, rows: prev.rows.filter((item) => item.comment_id !== row.comment_id) }));
      showToast(decision === "delete" ? "Commentaire supprimé." : "Signalement ignoré.", "success");
    } catch (error) {
      showToast(error.message || "Action impossible.", "error");
    } finally {
      setBusyId(null);
    }
  };

  if (!allowed) return null;

  return (
    <section className="rounded-2xl border border-white/10 bg-white/5 p-3">
      <button
        type="button"
        onClick={() => { setOpen((value) => !value); if (!open) void load(); }}
        aria-expanded={open}
        className="flex w-full items-center gap-2 text-left font-bold"
      >
        <ShieldAlert size={18} className="text-amber-300" />
        <span className="flex-1">Modération des commentaires ({state.rows.length})</span>
        <ChevronDown size={16} className={open ? "rotate-180" : ""} />
      </button>

      {open && (
        <div className="mt-3 space-y-3">
          {state.loading && <p className="text-xs opacity-60">Chargement…</p>}
          {state.error && (
            <button type="button" onClick={load} className="text-xs underline">Chargement impossible. Réessayer</button>
          )}
          {!state.loading && !state.error && state.rows.length === 0 && (
            <p className="text-xs opacity-60">Aucun signalement en attente.</p>
          )}
          {state.rows.map((row) => {
            const { audio, text } = parseContent(row);
            const busy = busyId === row.comment_id;
            return (
              <article key={row.comment_id} className="space-y-2 rounded-xl border border-white/10 p-3 text-sm">
                <p className="text-xs opacity-70">
                  <strong>{row.author_handle ? `@${row.author_handle.replace(/^@/, "")}` : row.author_name || "Membre"}</strong>
                  {" · "}{row.kind === "video" ? "Vidéo" : "Publication"}
                  {" · "}{row.report_count} signalement(s)
                </p>
                {text && <p className="whitespace-pre-wrap break-words">{text}</p>}
                {audio && <audio src={audio} controls preload="none" className="h-9 w-full" />}
                <p className="text-xs text-amber-300">{(row.reasons || []).join(", ")}</p>
                <div className="flex flex-wrap gap-2 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => openNotificationUrl(`/?${row.kind === "video" ? "video" : "post"}=${row.content_id}&comments=1`)}
                    className="rounded-lg border border-white/20 px-3 py-1.5"
                  >
                    Voir
                  </button>
                  <button type="button" disabled={busy} onClick={() => decide(row, "dismiss")} className="rounded-lg border border-white/20 px-3 py-1.5 disabled:opacity-50">
                    Ignorer
                  </button>
                  <button type="button" disabled={busy} onClick={() => decide(row, "delete")} className="rounded-lg bg-red-600 px-3 py-1.5 text-white disabled:opacity-50">
                    Supprimer
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
