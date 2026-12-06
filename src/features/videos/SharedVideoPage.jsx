import { useEffect, useState } from "react";
import { supabase } from "../../supabaseClient.js";

const VIDEO_SELECT = `
  id, title, description, video_url, thumbnail_url, created_at, author_id,
  profiles:author_id (display_name, handle, flag, avatar_url)
`;

function safeHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
}

function dateLabel(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("fr-FR");
}

/** Aperçu public d’un lien vidéo; RLS Supabase masque les vidéos non accessibles. */
export default function SharedVideoPage({ videoId, onContinue }) {
  const [state, setState] = useState({ loading: true, video: null, failed: false });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setState({ loading: true, video: null, failed: false });

    (async () => {
      const { data, error } = await supabase
        .from("videos")
        .select(VIDEO_SELECT)
        .eq("id", videoId)
        .maybeSingle();
      if (error) throw error;
      if (alive) setState({ loading: false, video: data || null, failed: false });
    })().catch(() => {
      if (alive) setState({ loading: false, video: null, failed: true });
    });

    return () => { alive = false; };
  }, [videoId, attempt]);

  const { loading, video, failed } = state;
  const mediaUrl = safeHttpsUrl(video?.video_url);
  const posterUrl = safeHttpsUrl(video?.thumbnail_url);
  const profile = video?.profiles || {};
  const author = profile.display_name || (profile.handle ? `@${profile.handle}` : "Membre BAARO");

  return (
    <div className="min-h-screen min-h-[100dvh] px-4 py-6" style={{ background: "#0B1220", color: "#F5F3EF" }}>
      <main className="mx-auto flex max-w-md flex-col gap-4">
        <h1 className="text-2xl font-extrabold" style={{ color: "#D9AE52" }}>BAARO</h1>
        {loading && <p role="status">Chargement de la vidéo…</p>}
        {!loading && !video && (
          <div className="flex flex-col gap-3 rounded-3xl border p-5" style={{ borderColor: "rgba(217,174,82,0.25)" }}>
            <p>{failed ? "Le chargement a échoué." : "Cette vidéo n’est pas accessible ou a été supprimée."}</p>
            {failed && (
              <button type="button" onClick={() => setAttempt((n) => n + 1)} className="min-h-12 rounded-2xl border font-bold">
                Réessayer
              </button>
            )}
          </div>
        )}
        {video && (
          <article className="flex flex-col gap-3 rounded-3xl border p-4" style={{ borderColor: "rgba(217,174,82,0.25)", background: "rgba(255,255,255,0.04)" }}>
            <div className="flex items-center gap-3">
              {safeHttpsUrl(profile.avatar_url)
                ? <img src={safeHttpsUrl(profile.avatar_url)} alt="" className="h-11 w-11 rounded-full object-cover" />
                : <span className="text-3xl" aria-hidden="true">{profile.flag || "🌍"}</span>}
              <div className="min-w-0">
                <p className="truncate font-bold">{author}</p>
                {dateLabel(video.created_at) && <p className="text-xs opacity-60">{dateLabel(video.created_at)}</p>}
              </div>
            </div>
            <h2 className="break-words text-lg font-extrabold">{video.title || "Vidéo BAARO"}</h2>
            {mediaUrl
              ? <video src={mediaUrl} poster={posterUrl || undefined} controls playsInline preload="metadata" className="w-full rounded-2xl bg-black" />
              : <p className="rounded-2xl bg-black/40 p-4 text-sm opacity-75">La vidéo ne peut pas être lue dans cet aperçu.</p>}
            {video.description && <p className="whitespace-pre-wrap break-words">{video.description}</p>}
          </article>
        )}
        <button type="button" onClick={onContinue} className="min-h-14 rounded-2xl font-extrabold text-lg" style={{ background: "#D9AE52", color: "#000" }}>
          Rejoindre BAARO pour réagir
        </button>
      </main>
    </div>
  );
}
