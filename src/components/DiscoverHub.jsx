import { useState, useEffect, useCallback, useRef } from "react";
import { Compass, Play, Pause, ExternalLink, Users, Trophy, Video, Camera, Radio, MessageCircle, RefreshCw } from "lucide-react";
import { supabase } from "../supabaseClient.js";
import { COLORS } from "../theme.js";
import FollowButton from "../features/friends/FollowButton.jsx";
import { getProfilesByIds } from "../lib/queries.js";
import DailyQuiz from "./DailyQuiz.jsx";
import BAAROContentLibrary from "./BAAROContentLibrary.jsx";

const DAILY_CHALLENGES = [
  { title: "Montre ton talent", detail: "Publie une courte vidéo de quelque chose que tu sais faire.", action: "videos", label: "Créer une vidéo" },
  { title: "Fais découvrir ton quartier", detail: "Partage un lieu ou une belle découverte près de chez toi.", action: "post", label: "Partager une découverte" },
  { title: "Lance une discussion", detail: "Pose une question qui donne envie à la communauté de réagir.", action: "debates", label: "Lancer un débat" },
  { title: "Fais découvrir ta culture", detail: "Raconte une tradition, une expression ou une histoire de chez toi.", action: "post", label: "Publier une histoire" },
  { title: "Encourage un créateur", detail: "Découvre une vidéo et laisse un commentaire constructif.", action: "videos", label: "Découvrir les vidéos" },
  { title: "Passe en direct", detail: "Rejoins une discussion en direct ou découvre les débats en cours.", action: "live", label: "Voir les lives" },
  { title: "Partage une astuce", detail: "Publie un conseil pratique qui peut aider quelqu’un aujourd’hui.", action: "post", label: "Partager une astuce" },
];

function getLocalDayIndex(length) {
  const now = new Date();
  const start = new Date(now.getFullYear(), 0, 0);
  return Math.floor((now - start) / 86400000) % length;
}

export function DiscoverHub({ user_id, onOpenPost, onOpenVideos, onOpenStories, onOpenDebates, onOpenLive, onOpenProfile, isActive = true }) {
  const [videos, setVideos] = useState([]);
  const [suggestions, setSuggestions] = useState([]);
  const [suggestionsError, setSuggestionsError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [playingVideoId, setPlayingVideoId] = useState(null);
  const hasLoadedRef = useRef(false);
  const loadRequestRef = useRef(0);
  const challenge = DAILY_CHALLENGES[getLocalDayIndex(DAILY_CHALLENGES.length)];

  // Références pour contrôler la lecture/pause directe
  const videoRefs = useRef({});
  const countedRef = useRef(new Set());

  // Une vue après 2 s de lecture (ou 80 % d'une vidéo très courte).
  const countView = (post, video) => {
    if (!isActive || document.visibilityState === "hidden" || !user_id ||
        post.author_id === user_id || countedRef.current.has(post.id)) return;
    if (video.paused || video.currentTime < Math.min(2, (video.duration || 2) * 0.8)) return;
    countedRef.current.add(post.id);
    supabase.rpc("register_post_view", { p_post_id: post.id }).then(({ error }) => {
      if (error) {
        countedRef.current.delete(post.id);
        console.debug("view registration:", error.message);
      }
    }).catch(() => countedRef.current.delete(post.id));
  };

  const load = useCallback(async (isCancelled = () => false) => {
    const requestId = ++loadRequestRef.current;
    const isStale = () => isCancelled() || requestId !== loadRequestRef.current;

    if (hasLoadedRef.current) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    try {
      // 1. Charger les vidéos
      const { data: videoRows, error: videoError } = await supabase
        .from("posts")
        .select(
          "id, text, media_url, media_type, created_at, likes_count, comments_count, author_id"
        )
        .eq("media_type", "video")
        .eq("is_shadow", false)
        .not("media_url", "is", null)
        .order("created_at", { ascending: false })
        .limit(12);

      if (videoError) throw videoError;
      if (isStale()) return;
      setLoadError("");

      let videosWithProfiles = videoRows || [];

      // 2. Charger les profils des auteurs
      const authorIds = [
        ...new Set(
          videosWithProfiles
            .map((post) => post.author_id)
            .filter(Boolean)
        ),
      ];

      if (authorIds.length > 0) {
        const { data: profiles, error: profilesError } = await getProfilesByIds(authorIds);

        if (profilesError) {
          console.warn("DiscoverHub - profils vidéo :", profilesError.message);
        }

        if (isStale()) return;

        const profileMap = Object.fromEntries(
          (profiles || []).map((profile) => [profile.id, profile])
        );

        videosWithProfiles = videosWithProfiles.map((post) => ({
          ...post,
          profiles: profileMap[post.author_id] || null,
        }));
      }

      if (isStale()) return;
      setVideos(videosWithProfiles);

      // 3. Suggestions sociales
      let suggestionsList = [];
      let suggestionsFailed = false;
      setSuggestionsError(false);

      if (user_id) {
        try {
          // La fonction SQL existante utilise auth.uid() et accepte uniquement p_limit.
          const { data, error } = await supabase.rpc("get_social_suggestions", {
            p_limit: 8,
          });

          if (error) {
            suggestionsFailed = true;
            setSuggestionsError(true);
            console.warn("DiscoverHub - suggestions :", error.message);
          } else if (Array.isArray(data)) {
            suggestionsList = data
              .filter((profile) => profile?.id && profile.id !== user_id)
              .map((profile) => ({
                ...profile,
                display_name: profile.display_name || profile.full_name || profile.name || "",
                mutual_count: Number(profile.mutual_count) || 0,
              }));
          }
        } catch (error) {
          suggestionsFailed = true;
          setSuggestionsError(true);
          console.warn("DiscoverHub - RPC suggestions :", error?.message || error);
        }
      }

      if (isStale()) return;

      // Pas de requête de secours sur tous les profils : elle pourrait proposer
      // des comptes privés, restreints ou bloqués si le RPC est indisponible.
      if (isStale()) return;
      if (!suggestionsFailed) setSuggestions(suggestionsList);
    } catch (error) {
      if (isStale()) return;

      console.warn("DiscoverHub :", error?.message || error);
      setLoadError("Impossible de charger Découvrir. Vérifie ta connexion puis réessaie.");
      // Conserver les données déjà affichées en cas d'échec ponctuel de l'actualisation.
    } finally {
      if (!isStale()) {
        hasLoadedRef.current = true;
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [user_id]);

  useEffect(() => {
    if (!isActive) return undefined;
    let cancelled = false;
    load(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [load, isActive]);

  // L'onglet reste monté quand on le quitte : on coupe la vidéo.
  useEffect(() => {
    if (isActive) return;
    Object.values(videoRefs.current).forEach((video) => video?.pause());
    setPlayingVideoId(null);
  }, [isActive]);

  useEffect(() => {
    const pauseWhenHidden = () => {
      if (document.visibilityState !== "hidden") return;
      Object.values(videoRefs.current).forEach((video) => video?.pause());
      setPlayingVideoId(null);
    };
    document.addEventListener("visibilitychange", pauseWhenHidden);
    return () => {
      document.removeEventListener("visibilitychange", pauseWhenHidden);
      Object.values(videoRefs.current).forEach((video) => video?.pause());
    };
  }, []);

  // Gestion de la lecture/pause directement sur la carte.
  const handleTogglePlay = async (postId) => {
    const currentVideo = videoRefs.current[postId];
    if (!currentVideo || !isActive || document.visibilityState === "hidden") return;
    Object.keys(videoRefs.current).forEach((id) => {
      if (id !== String(postId)) videoRefs.current[id]?.pause();
    });
    if (!currentVideo.paused) {
      currentVideo.pause();
      setPlayingVideoId(null);
      return;
    }
    try {
      await currentVideo.play();
      if (!isActive || document.visibilityState === "hidden") {
        currentVideo.pause();
        return;
      }
      setPlayingVideoId(postId);
    } catch {
      setPlayingVideoId(null);
    }
  };

  // Redirection explicite vers la publication complète dans le fil parent
  const handleOpenPost = useCallback(
    (e, post) => {
      e.stopPropagation(); // Évite de déclencher la lecture/pause
      if (!post?.id || typeof onOpenPost !== "function") return;

      // Pause la vidéo en cours si elle tourne
      if (videoRefs.current[post.id]) {
        videoRefs.current[post.id].pause();
      }
      onOpenPost(post);
    },
    [onOpenPost]
  );

  if (loading && !hasLoadedRef.current) {
    return (
      <div
        className="h-40 rounded-2xl bg-white/5 animate-pulse"
        role="status"
        aria-label="Chargement de Découvrir"
      />
    );
  }

  return (
    <section className="space-y-4">
      <div className="flex items-center gap-2 px-1">
        <Compass size={20} className="!text-baaro-gold" />
        <div className="min-w-0 flex-1">
          <h2 className="text-white font-bold text-[16px]">Découvrir</h2>
          <p className="text-[12px] text-white/60">Vidéos et personnes pour toi</p>
        </div>
        <button
          type="button"
          onClick={() => load()}
          disabled={loading || refreshing}
          aria-label="Actualiser Découvrir"
          title="Actualiser"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white/75 transition hover:bg-white/10 disabled:opacity-40"
        >
          <RefreshCw size={16} className={loading || refreshing ? "animate-spin" : ""} />
        </button>
      </div>

      {loadError && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-300/20 bg-amber-300/5 px-3 py-2.5" role="status">
          <p className="text-xs leading-relaxed text-amber-100/80">{loadError}</p>
          <button type="button" onClick={() => load()} className="shrink-0 rounded-lg bg-amber-300/15 px-3 py-2 text-xs font-bold text-amber-100">
            Réessayer
          </button>
        </div>
      )}

      {suggestionsError && user_id && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-300/20 bg-amber-300/5 px-3 py-2.5" role="status">
          <p className="text-xs text-amber-100/80">
            Les comptes à découvrir sont temporairement indisponibles.
          </p>
          <button
            type="button"
            onClick={() => load()}
            disabled={loading || refreshing}
            className="shrink-0 rounded-lg bg-amber-300/15 px-3 py-2 text-xs font-bold text-amber-100 disabled:opacity-40"
          >
            Réessayer
          </button>
        </div>
      )}

      {/* RENDEZ-VOUS QUOTIDIENS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <DailyQuiz />

        <article className="rounded-2xl border border-violet-400/20 bg-gradient-to-br from-violet-500/15 to-fuchsia-500/5 p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2 text-violet-300">
            <Trophy size={18} />
            <span className="text-xs font-black uppercase tracking-wider">Défi du jour</span>
          </div>
          <h3 className="text-base font-extrabold text-white">{challenge.title}</h3>
          <p className="text-xs leading-relaxed text-white/65 flex-1">{challenge.detail}</p>
          <button type="button"
            onClick={() => {
              if (challenge.action === "videos") onOpenVideos?.();
              else if (challenge.action === "debates") onOpenDebates?.();
              else if (challenge.action === "live") onOpenLive?.();
              else onOpenPost?.();
            }}
            className="min-h-10 rounded-xl bg-violet-400/20 px-3 py-2 text-xs font-bold text-violet-100 hover:bg-violet-400/30">
            {challenge.label}
          </button>
        </article>
      </div>

      {/* ACCÈS RAPIDE AUX UNIVERS BAARO */}
      <div className="grid grid-cols-4 gap-2">
        {[
          { label: "Vidéos", icon: Video, action: onOpenVideos },
          { label: "Stories", icon: Camera, action: onOpenStories },
          { label: "Lives", icon: Radio, action: onOpenLive },
          { label: "Débats", icon: MessageCircle, action: onOpenDebates },
        ].map(({ label, icon: Icon, action }) => (
          <button key={label} type="button" onClick={() => action?.()}
            className="flex min-h-[76px] flex-col items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-1 py-3 text-white/80 hover:bg-white/10">
            <Icon size={19} className="text-baaro-gold" />
            <span className="text-[11px] font-bold">{label}</span>
          </button>
        ))}
      </div>

      <BAAROContentLibrary />

      {/* GRILLE VIDÉO */}
      {videos.length > 0 && (
        <div className="grid grid-cols-2 gap-2.5">
          {videos.map((post) => {
            const isPlaying = playingVideoId === post.id;

            return (
              <div
                key={post.id}
                onClick={() => handleTogglePlay(post.id)}
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget) return;
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    handleTogglePlay(post.id);
                  }
                }}
                role="button"
                tabIndex={0}
                aria-label={`${playingVideoId === post.id ? "Mettre en pause" : "Lire"} la vidéo de ${post.profiles?.handle || "ce membre"}`}
                className="relative aspect-[9/13] overflow-hidden rounded-[16px] bg-black text-left cursor-pointer group select-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300"
              >
                {/* LECTEUR VIDÉO DIRECT */}
                <video
                  ref={(el) => (videoRefs.current[post.id] = el)}
                  src={post.media_url}
                  playsInline
                  preload="metadata"
                  onEnded={() => setPlayingVideoId(null)}
                  onPause={() => setPlayingVideoId((current) => current === post.id ? null : current)}
                  onPlay={() => {
                    if (!isActive || document.visibilityState === "hidden") {
                      videoRefs.current[post.id]?.pause();
                      return;
                    }
                    setPlayingVideoId(post.id);
                  }}
                  onTimeUpdate={(event) => countView(post, event.currentTarget)}
                  className="absolute inset-0 w-full h-full object-cover"
                />

                <div
                  className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/10 to-transparent pointer-events-none"
                  aria-hidden="true"
                />

                {/* BOUTON PLAY / PAUSE FLOTTANT */}
                <div
                  className="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/50 backdrop-blur flex items-center justify-center transition-transform active:scale-95 z-10"
                >
                  {isPlaying ? (
                    <Pause size={13} className="text-white" />
                  ) : (
                    <Play size={13} className="text-white ml-0.5" />
                  )}
                </div>

                {/* LIEN D'ACCÈS RAPIDE À LA PUBLICATION COMPLÈTE */}
                <button
                  type="button"
                  onClick={(e) => handleOpenPost(e, post)}
                  title="Voir la publication complète"
                  className="absolute top-2 left-2 px-2 py-1 rounded-full bg-black/50 backdrop-blur text-[11px] text-white/90 font-medium flex items-center gap-1 z-10 hover:bg-black/80 transition-colors"
                >
                  <span>Post</span>
                  <ExternalLink size={10} />
                </button>

                {/* CONTENU & AUTEUR (Un clic redirige aussi vers la publication) */}
                <div className="absolute inset-x-0 bottom-0 p-2.5 z-10">
                  <div
                    onClick={(e) => handleOpenPost(e, post)}
                    className="flex items-center gap-1.5 mb-1 cursor-pointer hover:opacity-90 transition-opacity"
                  >
                    {post.profiles?.avatar_url ? (
                      <img
                        src={post.profiles.avatar_url}
                        className="w-5 h-5 rounded-full object-cover bg-white/10"
                        alt=""
                        loading="lazy"
                      />
                    ) : (
                      <div className="w-5 h-5 rounded-full bg-white/10" />
                    )}

                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        if (post.author_id) onOpenProfile?.(post.author_id);
                      }}
                      className="text-[11px] text-white/90 font-bold truncate hover:underline"
                      aria-label="Ouvrir le profil de l'auteur"
                    >
                      {post.profiles?.handle || "@membre"}
                    </button>
                  </div>

                  <div
                    onClick={(e) => handleOpenPost(e, post)}
                    className="text-white text-[12px] line-clamp-2 leading-[1.2] cursor-pointer hover:text-amber-200/90 transition-colors"
                  >
                    {post.text || "Vidéo BAARO"}
                  </div>

                  <div className="text-white/50 text-[11px] mt-1 flex items-center justify-between">
                    <span>♥ {post.likes_count || 0} · 💬 {post.comments_count || 0}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {videos.length === 0 && !loading && !loadError && (
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-6 text-center">
          <Video size={25} className="mx-auto mb-2 text-white/35" />
          <p className="text-sm font-semibold text-white/75">Pas encore de vidéo à découvrir</p>
          <p className="mt-1 text-xs text-white/45">Reviens plus tard pour voir les nouvelles publications de la communauté.</p>
          <button type="button" onClick={() => onOpenVideos?.()} className="mt-3 rounded-xl bg-white/10 px-4 py-2 text-xs font-bold text-white/85">
            Explorer toutes les vidéos
          </button>
        </div>
      )}

      {/* PERSONNES À SUIVRE */}
      {user_id && suggestions.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-2 px-1 pt-2">
            <Users size={14} className="opacity-50" />
            <h3 className="text-xs font-black uppercase tracking-wider opacity-50">
              Personnes à suivre
            </h3>
          </div>

          <div className="flex gap-2.5 overflow-x-auto scrollbar-none pb-1">
            {suggestions.map((suggestion, index) => {
              const profile = suggestion.profile || suggestion;

              if (!profile?.id) return null;

              return (
                <div
                  key={profile.id || index}
                  className="min-w-[110px] rounded-[14px] bg-white/[0.04] border border-white/5 p-3 flex flex-col items-center gap-2"
                >
                  {profile.avatar_url ? (
                    <img
                      src={profile.avatar_url}
                      className="w-12 h-12 rounded-full object-cover bg-white/10"
                      alt=""
                      loading="lazy"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-full bg-white/10" />
                  )}

                  <div className="text-center min-w-0 w-full">
                    <p className="text-[12px] font-bold truncate max-w-[90px] mx-auto text-white">
                      {profile.display_name || profile.handle || "Membre"}
                    </p>
                    <p className="text-[11px] opacity-40 truncate">
                      {profile.mutual_count > 0
                        ? `\( {profile.mutual_count} ami \){profile.mutual_count > 1 ? "s" : ""} en commun`
                        : (profile.handle || "")}
                    </p>
                  </div>

                  {profile.id !== user_id && (
                    <div className="flex items-center gap-1.5">
                      <FollowButton targetId={profile.id} compact />
                      <button
                        type="button"
                        onClick={() => onOpenProfile?.(profile.id)}
                        className="min-h-8 rounded-lg border border-white/10 px-2 text-[10px] font-semibold text-white/70 hover:bg-white/10"
                        aria-label={`Voir le profil de ${profile.display_name || profile.handle || "ce membre"}`}
                      >
                        Profil
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

export default DiscoverHub;
