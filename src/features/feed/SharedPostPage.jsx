import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { supabase } from "../../supabaseClient.js";

const AUTHOR = "profiles:author_id ( display_name, handle, flag, avatar_url )";
const FULL = `id, text, media_url, media_type, media_urls, audience, is_shadow, shadow_village, created_at, likes_count, comments_count, ${AUTHOR}`;
const BASIC = `id, text, media_url, media_type, created_at, likes_count, comments_count, ${AUTHOR}`;

function mediaList(post) {
  const list = Array.isArray(post.media_urls) && post.media_urls.length
    ? post.media_urls
    : post.media_url ? [{ url: post.media_url, type: post.media_type }] : [];
  return list.filter((m) => /^https?:\/\//i.test(m?.url || ""));
}

function missingSecureFeedRpc(error) {
  return ["PGRST202", "42883"].includes(error?.code) ||
    /get_visible_feed_posts|could not find.*function|schema cache/i.test(error?.message || "");
}

function Media({ item }) {
  const hint = `${item.type || ""} ${item.url}`.toLowerCase();
  if (/video|\.(mp4|webm|mov)/.test(hint)) {
    return <video src={item.url} controls playsInline preload="metadata" className="w-full rounded-2xl" />;
  }
  if (/audio|\.(mp3|m4a|ogg|wav)/.test(hint)) return <audio src={item.url} controls className="w-full" />;
  return <img src={item.url} alt="" loading="lazy" decoding="async" className="w-full rounded-2xl" />;
}

/** Publication partagée, lisible sans compte. */
export default function SharedPostPage({ postId, onContinue }) {
  const [state, setState] = useState({ loading: true, post: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setState({ loading: true, post: null });
    (async () => {
      const rpcResult = await supabase.rpc("get_visible_feed_posts", {
        p_cursor_created_at: null,
        p_cursor_id: null,
        p_page_size: 1,
        p_author_id: null,
        p_post_id: postId,
      });
      let result = { data: rpcResult.data?.[0] || null, error: rpcResult.error };
      if (result.error && missingSecureFeedRpc(result.error)) {
        const query = (columns) => supabase.from("posts").select(columns).eq("id", postId).eq("is_shadow", false).maybeSingle();
        result = await query(FULL);
        if (result.error) result = await query(BASIC);
      }
      if (alive) setState({ loading: false, post: result.data || null });
    })().catch(() => { if (alive) setState({ loading: false, post: null }); });
    return () => { alive = false; };
  }, [postId, attempt]);

  const { loading, post } = state;
  const shadow = post?.is_shadow === true;
  const author = shadow ? {} : post?.profiles || {};
  const name = shadow ? "Ombre" : author.display_name || "Membre BAARO";

  return (
    <div className="min-h-screen min-h-[100dvh] px-4 py-6" style={{ background: "#0B1220", color: "#F5F3EF" }}>
      <main className="max-w-md mx-auto flex flex-col gap-4">
        <h1 className="font-extrabold text-2xl" style={{ color: "#D9AE52" }}>BAARO</h1>
        {loading && <p role="status">Chargement…</p>}
        {!loading && !post && (
          <div className="flex flex-col gap-3">
            <p>Cette publication n’est pas visible. Connecte-toi ou réessaie.</p>
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className="min-h-12 rounded-2xl border font-bold">
              Réessayer
            </button>
          </div>
        )}
        {post && (
          <article className="flex flex-col gap-3 rounded-3xl border p-5" style={{ borderColor: "rgba(217,174,82,0.25)", background: "rgba(255,255,255,0.04)" }}>
            <div className="flex items-center gap-3">
              {author.avatar_url
                ? <img src={author.avatar_url} alt="" className="w-11 h-11 rounded-full object-cover" />
                : <span className="text-3xl">{shadow ? "👤" : author.flag || "🌍"}</span>}
              <div>
                <p className="font-bold">{name}</p>
                <p className="text-xs opacity-60">{new Date(post.created_at).toLocaleDateString("fr-FR")}</p>
              </div>
            </div>
            {post.text && <p className="whitespace-pre-wrap break-words">{post.text}</p>}
            {mediaList(post).map((item) => <Media key={item.url} item={item} />)}
            <p className="text-sm opacity-70">❤️ {post.likes_count || 0} · 💬 {post.comments_count || 0}</p>
          </article>
        )}
        <button type="button" onClick={onContinue} className="min-h-14 rounded-2xl font-extrabold text-lg" style={{ background: "#D9AE52", color: "#000" }}>
          Rejoindre BAARO pour réagir
        </button>
        {/Android/i.test(navigator.userAgent) && !Capacitor.isNativePlatform() && (
          <a href="/api/android-download" className="min-h-14 flex items-center justify-center rounded-2xl border font-extrabold text-lg" style={{ borderColor: "#D9AE52", color: "#D9AE52" }}>
            📲 Télécharger l’application
          </a>
        )}
      </main>
    </div>
  );
}
