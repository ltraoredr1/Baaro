import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Image as ImageIcon, Pin, X } from "lucide-react";
import { supabase } from "../supabaseClient.js";
import { COLORS } from "../theme.js";
import { useTranslation } from "react-i18next";

function mediaOf(post) {
  const extra = Array.isArray(post.media_urls) ? post.media_urls : [];
  return extra.length ? extra.map((item) => typeof item === "string" ? { url: item, type: "image" } : item) : (post.media_url ? [{ url: post.media_url, type: post.media_type }] : []);
}

export function ProfilePostsGallery({ authorId }) {
  const { t: tr } = useTranslation();
  const [posts, setPosts] = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    supabase.from("posts")
      .select("id,text,media_url,media_type,media_urls,created_at,updated_at,is_pinned")
      .eq("author_id", authorId)
      .eq("is_shadow", false)
      .order("is_pinned", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(60)
      .then(({ data }) => { if (alive) setPosts(data || []); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [authorId]);

  const current = selected == null ? null : posts[selected];
  const go = (delta) => setSelected((value) => Math.max(0, Math.min(posts.length - 1, (value ?? 0) + delta)));
  if (loading) return <div className="mt-5 h-24 animate-pulse rounded-2xl !bg-baaro-surface" />;
  if (!posts.length) return null;

  return <section className="mt-5" aria-label="Publications du profil">
    <div className="mb-3 flex items-center justify-between"><h3 className="text-sm font-bold" style={{ color: COLORS.gold }}>Publications</h3><span className="text-xs" style={{ color: COLORS.muted }}>{posts.length}</span></div>
    <div className="grid grid-cols-3 gap-1.5">
      {posts.map((post, index) => { const media = mediaOf(post)[0]; return <button key={post.id} type="button" onClick={() => setSelected(index)} className="profile-post-tile group relative aspect-square overflow-hidden rounded-xl border text-left !border-baaro-border !bg-baaro-surface" >
        {media?.url ? (media.type === "video" ? <video src={media.url} muted playsInline className="h-full w-full object-cover" /> : <img src={media.url} alt="" loading="lazy" className="h-full w-full object-cover transition group-hover:scale-105" />) : <div className="flex h-full items-center justify-center p-2 text-xs" style={{ color: COLORS.ivory }}>{post.text?.slice(0, 80) || "Publication"}</div>}
        {post.is_pinned && <span className="absolute right-1 top-1 rounded-full bg-black/60 p-1 text-amber-300"><Pin size={12} fill="currentColor" /></span>}
      </button>; })}
    </div>
    {current && <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/85 p-4" role="dialog" aria-modal="true" onClick={() => setSelected(null)}>
      <div role="presentation" className="relative w-full max-w-xl rounded-2xl border p-3 !bg-baaro-background !border-baaro-border"  onClick={(event) => event.stopPropagation()}>
        <button type="button" onClick={() => setSelected(null)} aria-label="Fermer" className="absolute right-3 top-3 z-10 rounded-full bg-black/60 p-2 text-white"><X size={18} /></button>
        <div className="flex min-h-64 items-center justify-center overflow-hidden rounded-xl !bg-baaro-surface" >
          {mediaOf(current)[0]?.url ? (mediaOf(current)[0].type === "video" ? <video src={mediaOf(current)[0].url} controls className="max-h-[65vh] max-w-full" /> : <img src={mediaOf(current)[0].url} alt="Publication" className="max-h-[65vh] max-w-full object-contain" />) : <div className="p-8 text-center text-sm" style={{ color: COLORS.ivory }}>{current.text}</div>}
        </div>
        <div className="flex items-center justify-between gap-3 px-1 pt-3"><button aria-label={tr('ui.precedent')} title={tr('ui.precedent')} type="button" onClick={() => go(-1)} disabled={selected === 0} className="rounded-full border p-2 disabled:opacity-30" style={{ borderColor: COLORS.border, color: COLORS.ivory }}><ChevronLeft size={18} /></button><p className="line-clamp-2 flex-1 text-center text-xs" style={{ color: COLORS.muted }}>{current.text || "Publication"}</p><button aria-label={tr('ui.suivant')} title={tr('ui.suivant')} type="button" onClick={() => go(1)} disabled={selected === posts.length - 1} className="rounded-full border p-2 disabled:opacity-30" style={{ borderColor: COLORS.border, color: COLORS.ivory }}><ChevronRight size={18} /></button></div>
      </div>
    </div>}
  </section>;
}
export default ProfilePostsGallery;
