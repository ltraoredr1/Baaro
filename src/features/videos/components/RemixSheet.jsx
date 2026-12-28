import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { supabase } from "../../../supabaseClient.js";
import { userError } from "../../../lib/userError.js";
import { useToast } from "../../../components/ToastContext.jsx";

const SETTINGS = [
  ["allow_remix", "Autoriser le Stitch"],
  ["allow_duet", "Autoriser le Duo"],
];

// Les Stitch et Duo faits à partir d'une vidéo ; son auteur les autorise ici.
export default function RemixSheet({ video, isOwner, onClose }) {
  const { showToast } = useToast();
  const [items, setItems] = useState(null);
  const [rights, setRights] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => {
      const list = await supabase
        .from("videos")
        .select("id, title, collab_mode, thumbnail_url, created_at, profiles:author_id(handle, display_name)")
        .eq("source_video_id", video.id)
        .in("collab_mode", ["stitch", "duo"])
        .order("created_at", { ascending: false })
        .limit(50);
      if (!alive) return;
      if (list.error) setError(userError(list.error, "Liste indisponible."));
      setItems(list.data || []);
      if (!isOwner) return;
      const own = await supabase
        .from("videos")
        .select("allow_remix, allow_duet")
        .eq("id", video.id)
        .maybeSingle();
      if (alive && own.data) setRights(own.data);
    })();
    return () => {
      alive = false;
    };
  }, [video.id, isOwner]);

  const toggle = async (column, value) => {
    const before = rights;
    setRights({ ...rights, [column]: value });
    const { error: failure } = await supabase.from("videos").update({ [column]: value }).eq("id", video.id);
    if (failure) {
      setRights(before);
      showToast(userError(failure, "Réglage non enregistré."), "error");
    }
  };

  // Ouvre la vidéo par le même chemin qu'un lien partagé.
  const open = (id) => {
    onClose();
    const url = new URL(window.location.href);
    url.searchParams.set("video", String(id));
    window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
    window.dispatchEvent(new CustomEvent("baaro:open-shared-link", { detail: { search: url.search } }));
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[75] flex items-end justify-center bg-black/70 text-white backdrop-blur-sm"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        className="flex max-h-[70dvh] w-full max-w-xl flex-col rounded-t-3xl border border-white/10 bg-zinc-950"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-4">
          <h3 className="font-black">Stitch et Duo</h3>
          <button type="button" onClick={onClose} aria-label="Fermer" className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10">
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 space-y-2 overflow-y-auto p-3">
          {rights && SETTINGS.map(([column, label]) => (
            <label key={column} className="flex items-center justify-between gap-3 rounded-2xl bg-white/5 px-4 py-3 text-sm">
              <span>{label}</span>
              <input type="checkbox" checked={rights[column] !== false} onChange={(e) => toggle(column, e.target.checked)} className="h-5 w-5 accent-yellow-400" />
            </label>
          ))}
          {items === null && <p className="py-6 text-center text-sm text-white/50">Chargement…</p>}
          {error && <p className="py-6 text-center text-sm text-red-300">{error}</p>}
          {items?.length === 0 && !error && (
            <p className="py-6 text-center text-sm text-white/50">Aucun Stitch ni Duo pour l’instant.</p>
          )}
          {items?.map((item) => (
            <button key={item.id} type="button" onClick={() => open(item.id)} className="flex w-full items-center gap-3 rounded-2xl bg-white/5 px-3 py-3 text-left">
              {item.thumbnail_url ? (
                <img src={item.thumbnail_url} alt="" loading="lazy" className="h-14 w-10 shrink-0 rounded-lg object-cover" />
              ) : (
                <span className="h-14 w-10 shrink-0 rounded-lg bg-white/10" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold">{item.title || "Vidéo BAARO"}</span>
                <span className="block truncate text-[12px] text-white/50">
                  {item.collab_mode === "duo" ? "Duo" : "Stitch"} · {item.profiles?.display_name || item.profiles?.handle || "Membre"}
                </span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
