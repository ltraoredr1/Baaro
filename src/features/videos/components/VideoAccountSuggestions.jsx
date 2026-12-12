import { useEffect, useState } from "react";
import { X, Users, RefreshCw } from "lucide-react";
import { supabase } from "../../../supabaseClient.js";
import FollowButton from "../../friends/FollowButton.jsx";

export default function VideoAccountSuggestions({ open, onClose, userId, onOpenProfile }) {
  const [items, setItems] = useState([]);
  const [state, setState] = useState("loading");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!open) return undefined;

    let cancelled = false;

    const load = async () => {
      setState("loading");
      try {
        const { data, error } = await supabase.rpc("get_social_suggestions", {
          p_limit: 12,
        });

        if (error) throw error;
        if (cancelled) return;

        const profiles = Array.isArray(data) ? data : [];
        setItems(profiles.filter((profile) =>
          profile?.id && profile.id !== userId
        ));
        setState("ready");
      } catch (error) {
        if (cancelled) return;
        console.warn("[VideoAccountSuggestions]", error?.message || error);
        setState("error");
      }
    };

    load();

    return () => {
      cancelled = true;
    };
  }, [open, userId, retry]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[120] flex items-end bg-black/60" onClick={onClose} role="presentation">
      <div
        role="dialog"
        aria-label="Comptes à découvrir"
        aria-modal="true"
        className="max-h-[75dvh] w-full overflow-y-auto rounded-t-3xl border-t border-white/10 p-4 pb-8"
        style={{ background: "#0B1220", color: "#F4EFE3" }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-base font-black">
            <Users size={18} /> Comptes à découvrir
          </h2>
          <button type="button" onClick={onClose} aria-label="Fermer" className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10">
            <X size={18} />
          </button>
        </div>

        {state === "loading" && (
          <p className="py-6 text-center text-sm opacity-70">Chargement…</p>
        )}

        {state === "error" && (
          <div className="py-6 text-center">
            <p className="text-sm opacity-70">Impossible de charger les comptes.</p>
            <button
              type="button"
              onClick={() => setRetry((value) => value + 1)}
              className="mt-3 inline-flex items-center gap-2 rounded-xl bg-white/10 px-4 py-2 text-xs font-bold"
            >
              <RefreshCw size={14} /> Réessayer
            </button>
          </div>
        )}

        {state === "ready" && items.length === 0 && (
          <p className="py-6 text-center text-sm opacity-70">
            Aucun compte à proposer pour le moment.
          </p>
        )}

        {state === "ready" && items.length > 0 && (
          <ul className="space-y-2">
            {items.map((item) => (
              <li key={item.id} className="flex items-center gap-3 rounded-2xl bg-white/5 p-3">
                <button
                  type="button"
                  onClick={() => { onClose(); onOpenProfile?.(item.id); }}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  {item.avatar_url ? (
                    <img src={item.avatar_url} alt="" loading="lazy" className="h-11 w-11 shrink-0 rounded-full object-cover" />
                  ) : (
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 font-black">
                      {(item.full_name || item.display_name || "?").charAt(0)}
                    </span>
                  )}
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-bold">
                      {item.full_name || item.display_name || "Membre"}
                    </span>
                    <span className="block truncate text-xs opacity-60">
                      {item.mutual_count > 0
                        ? `\( {item.mutual_count} ami \){item.mutual_count > 1 ? "s" : ""} en commun`
                        : (item.handle || "")}
                    </span>
                  </span>
                </button>
                <FollowButton targetId={item.id} compact />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
