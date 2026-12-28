import { useEffect, useState } from "react";
import { Eye, Play, X } from "lucide-react";
import { supabase } from "../../supabaseClient.js";
import { feedImageUrl, avatarUrl } from "../../lib/mediaUrl.js";
import { pickSuggestions } from "../../lib/videoSuggestions.js";
import { formatCount, formatTime } from "../videos/utils/format.js";

const DISMISS_KEY = "baaro:video-suggestions-dismissed";
const CACHE_MS = 5 * 60 * 1000;
let cache = { at: 0, userId: null, rows: [] };

const readDismissed = (userId) => {
  try {
    return sessionStorage.getItem(`${DISMISS_KEY}:${userId || "guest"}`) === "1";
  } catch {
    return false;
  }
};

/** Ouvre l'onglet Vidéos sur la vidéo choisie. */
function openVideo(videoId) {
  const url = new URL(window.location.href);
  url.searchParams.delete("post");
  url.searchParams.set("video", String(videoId));
  window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
  window.dispatchEvent(new CustomEvent("baaro:open-shared-link", { detail: { search: url.search } }));
}

/** Trois vidéos à découvrir, glissées dans le fil pour amener vers l'onglet Vidéos. */
export default function VideoSuggestions({ userId = null }) {
  const [rows, setRows] = useState(() => (cache.userId === userId && Date.now() - cache.at < CACHE_MS ? cache.rows : []));
  const [dismissed, setDismissed] = useState(() => readDismissed(userId));

  useEffect(() => {
    if (dismissed || (cache.userId === userId && Date.now() - cache.at < CACHE_MS && cache.rows.length)) return undefined;
    let alive = true;
    (async () => {
      let query = supabase
        .from("videos")
        .select("id, title, video_url, thumbnail_url, duration, views, likes, comments_count, shares_count, saves_count, created_at, author_id, profiles:author_id(display_name, handle, avatar_url)")
        .not("video_url", "is", null)
        .order("created_at", { ascending: false })
        .limit(40);
      if (userId) query = query.neq("author_id", userId);
      const { data, error } = await query;
      if (error) {
        console.warn("[video-suggestions]", error.message || error);
        return;
      }
      const picked = pickSuggestions(data || []);
      cache = { at: Date.now(), userId, rows: picked };
      if (alive) setRows(picked);
    })();
    return () => {
      alive = false;
    };
  }, [userId, dismissed]);

  if (dismissed || rows.length === 0) return null;

  const dismiss = () => {
    try {
      sessionStorage.setItem(`${DISMISS_KEY}:${userId || "guest"}`, "1");
    } catch {
      /* stockage indisponible : la carte revient au prochain chargement */
    }
    setDismissed(true);
  };

  return (
    <section aria-label="Vidéos à découvrir" className="glass-card rounded-2xl border p-3 sm:p-4 !border-baaro-border">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-black !text-baaro-ivory">
          <Play size={14} className="text-baaro-gold" fill="currentColor" /> Vidéos pour toi
        </h3>
        <button type="button" onClick={dismiss} aria-label="Masquer les suggestions de vidéos" className="rounded-full p-1 opacity-60 hover:opacity-100">
          <X size={16} />
        </button>
      </div>

      <div className="grid grid-cols-3 gap-2">
        {rows.map((video) => {
          const handle = video.profiles?.handle ? String(video.profiles.handle).replace(/^@/, "") : "";
          return (
            <button
              key={video.id}
              type="button"
              onClick={() => openVideo(video.id)}
              aria-label={`Regarder la vidéo ${video.title || "de " + (handle || "un membre")}`}
              className="group relative aspect-[9/16] overflow-hidden rounded-xl bg-zinc-900 text-left active:scale-95 transition"
            >
              {video.thumbnail_url ? (
                <img src={feedImageUrl(video.thumbnail_url)} alt="" loading="lazy" className="h-full w-full object-cover" />
              ) : (
                <video src={feedImageUrl(video.video_url)} muted playsInline preload="metadata" className="h-full w-full object-cover" />
              )}
              <span className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/20" />
              {Number(video.duration) > 0 && (
                <span className="absolute right-1.5 top-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-bold text-white">
                  {formatTime(video.duration)}
                </span>
              )}
              <span className="absolute inset-x-0 bottom-0 p-2 text-white">
                {video.title && <span className="line-clamp-2 text-[11px] font-bold leading-tight">{video.title}</span>}
                <span className="mt-1 flex items-center gap-1 text-[10px] text-white/80">
                  {video.profiles?.avatar_url && (
                    <img src={avatarUrl(video.profiles.avatar_url)} alt="" loading="lazy" className="h-4 w-4 rounded-full object-cover" />
                  )}
                  <span className="truncate">{handle ? `@${handle}` : video.profiles?.display_name || "Membre"}</span>
                </span>
                <span className="mt-0.5 flex items-center gap-1 text-[10px] text-white/70">
                  <Eye size={10} /> {formatCount(video.views)}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => openVideo(rows[0].id)}
        className="mt-3 w-full rounded-xl py-2 text-xs font-black"
        style={{ background: "var(--baaro-gold, #D4A93C)", color: "#000" }}
      >
        Voir plus de vidéos
      </button>
    </section>
  );
}
