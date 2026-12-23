import { useCallback, useEffect, useMemo, useState } from "react";
import { Bookmark, FolderPlus, Loader2 } from "lucide-react";
import { supabase } from "../../supabaseClient.js";
import { COLORS } from "../../theme.js";

export function SavedCollectionsTab({ id, onOpenProfile }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [collection, setCollection] = useState("Toutes");
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    if (!id) { setLoading(false); return; }
    setLoading(true);
    setError("");
    try {
      const { data: marks, error: marksError } = await supabase.from("post_bookmarks").select("post_id,collection,created_at").eq("user_id", id).order("created_at", { ascending: false });
      if (marksError) throw marksError;
      const ids = (marks || []).map((row) => row.post_id);
      const byId = new Map();
      for (let i = 0; i < ids.length; i += 100) {
        const { data: posts, error: postsError } = await supabase.from("posts").select("id,text,media_url,media_type,created_at,author_id,profiles:author_id(display_name,handle,avatar_url)").in("id", ids.slice(i, i + 100));
        if (postsError) throw postsError;
        for (const post of posts || []) byId.set(post.id, post);
      }
      setRows((marks || []).map((mark) => ({ ...mark, post: byId.get(mark.post_id) })).filter((row) => row.post));
    } catch {
      setError("Impossible de charger vos favoris.");
    } finally {
      setLoading(false);
    }
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  const collections = useMemo(() => ["Toutes", ...new Set(rows.map((row) => row.collection).filter(Boolean))], [rows]);
  const visible = rows.filter((row) => collection === "Toutes" || (row.collection || "Sans thème") === collection);
  const move = async (postId) => {
    const name = window.prompt("Nom du thème (ex. Inspiration, Travail, À lire)", "Inspiration");
    if (name == null) return;
    const value = name.trim().slice(0, 60) || null;
    const { error: moveError } = await supabase.from("post_bookmarks").update({ collection: value }).eq("user_id", id).eq("post_id", postId);
    if (moveError) { setError("Le thème n'a pas pu être modifié."); return; }
    await load();
  };
  return <section className="mx-auto w-full max-w-3xl p-4 sm:p-6">
    <div className="mb-5 flex items-center justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-widest" style={{ color: COLORS.gold }}>Favoris</p><h1 className="mt-1 text-2xl font-black" style={{ color: COLORS.ivory }}>Mes collections</h1></div><Bookmark style={{ color: COLORS.gold }} /></div>
    <div className="mb-5 flex gap-2 overflow-x-auto pb-1">{collections.map((name) => <button key={name} type="button" onClick={() => setCollection(name)} className="whitespace-nowrap rounded-full border px-3 py-2 text-xs font-bold" style={{ background: collection === name ? COLORS.gold : COLORS.surface, borderColor: collection === name ? COLORS.gold : COLORS.border, color: collection === name ? COLORS.background : COLORS.ivory }}>{name}</button>)}</div>
    {error && <div role="alert" className="mb-4 flex items-center justify-between gap-3 text-sm" style={{ color: COLORS.muted }}>{error}<button type="button" onClick={() => void load()} className="font-bold underline" style={{ color: COLORS.gold }}>Réessayer</button></div>}
    {loading ? <div className="flex justify-center py-16"><Loader2 className="animate-spin" style={{ color: COLORS.gold }} /></div> : !visible.length ? <div className="rounded-2xl border p-8 text-center" style={{ borderColor: COLORS.border, color: COLORS.muted }}>Aucune publication dans cette collection.</div> : <div className="space-y-3">{visible.map((row) => <article key={row.post_id} className="rounded-2xl border p-4" style={{ background: COLORS.surface, borderColor: COLORS.border }}><div className="flex items-start justify-between gap-3"><button type="button" onClick={() => onOpenProfile?.(row.post.author_id)} className="text-left"><strong className="text-sm" style={{ color: COLORS.ivory }}>{row.post.profiles?.display_name || "Membre"}</strong><span className="ml-2 text-xs" style={{ color: COLORS.muted }}>{row.post.profiles?.handle || ""}</span></button><button type="button" onClick={() => void move(row.post_id)} className="flex items-center gap-1 rounded-lg border px-2 py-1 text-[12px]" style={{ borderColor: COLORS.border, color: COLORS.gold }}><FolderPlus size={13} /> {row.collection || "Sans thème"}</button></div><p className="mt-3 line-clamp-3 text-sm" style={{ color: COLORS.ivory }}>{row.post.text || "Publication multimédia"}</p>{row.post.media_url && (/^video/.test(row.post.media_type || "") ? <video src={row.post.media_url} controls playsInline preload="metadata" className="mt-3 max-h-56 w-full rounded-xl" /> : /^audio/.test(row.post.media_type || "") ? <audio src={row.post.media_url} controls preload="none" className="mt-3 w-full" /> : <img src={row.post.media_url} alt="" loading="lazy" decoding="async" className="mt-3 max-h-56 w-full rounded-xl object-cover" />)}</article>)}</div>}
  </section>;
}
export default SavedCollectionsTab;
