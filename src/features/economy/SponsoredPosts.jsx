import React, { useEffect, useState } from "react";
import { supabase } from "../../supabaseClient.js";
import { COLORS } from "../../theme.js";

/** Publications boostées, en tête du fil. Les blocages restent appliqués par la base. */
export default function SponsoredPosts({ onOpenProfile }) {
  const [posts, setPosts] = useState([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: ids } = await supabase.rpc("get_boosted_post_ids");
      if (!ids?.length) return;
      const { data: rows } = await supabase.from("posts").select("id,author_id,text,media_url,media_type").in("id", ids);
      if (!rows?.length) return;
      const { data: profiles } = await supabase.from("profiles").select("id,display_name").in("id", rows.map((r) => r.author_id));
      const names = Object.fromEntries((profiles || []).map((p) => [p.id, p.display_name]));
      if (!cancelled) setPosts(rows.map((r) => ({ ...r, name: names[r.author_id] || "Membre" })));
    })();
    return () => { cancelled = true; };
  }, []);

  return posts.map((post) => (
    <article key={post.id} className="rounded-2xl border p-3 space-y-2" style={{ borderColor: COLORS.borderGold, background: COLORS.surface2, color: COLORS.ivory }}>
      <div className="flex items-center justify-between gap-2">
        <button type="button" onClick={() => onOpenProfile?.(post.author_id)} className="text-sm font-bold">{post.name}</button>
        <span className="text-[11px] font-bold" style={{ color: COLORS.gold }}>Sponsorisé</span>
      </div>
      {post.text && <p className="text-sm whitespace-pre-wrap break-words">{post.text}</p>}
      {post.media_url && post.media_type?.startsWith("image") && <img src={post.media_url} alt="" loading="lazy" className="w-full max-h-80 rounded-xl object-cover" />}
      {post.media_url && post.media_type?.startsWith("video") && <video src={post.media_url} controls preload="metadata" className="w-full max-h-80 rounded-xl" />}
    </article>
  ));
}
