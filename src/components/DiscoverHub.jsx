import { useState, useEffect, useCallback, useRef } from "react";
import { Compass, Play, Pause, ExternalLink, Users, Brain, Trophy, Video, Camera, Radio, MessageCircle } from "lucide-react";
import { supabase } from "../supabaseClient.js";
import { COLORS } from "../theme.js";
import FollowButton from "../features/friends/FollowButton.jsx";
import { getProfilesByIds } from "../lib/queries.js";

const DAILY_QUIZ = [
  { category: "Géographie", question: "Quelle est la capitale du Mali ?", answers: ["Sikasso", "Bamako", "Ségou", "Mopti"], correct: 1, fact: "Bamako est la capitale du Mali." },
  { category: "Sciences", question: "Quelle planète est surnommée la planète rouge ?", answers: ["Vénus", "Mars", "Jupiter", "Mercure"], correct: 1, fact: "La couleur rouge de Mars vient notamment de l’oxyde de fer présent à sa surface." },
  { category: "Culture", question: "Quel instrument est emblématique de la musique mandingue ?", answers: ["Kora", "Guitare basse", "Violon", "Flûte"], correct: 0, fact: "La kora est un instrument à cordes très présent dans les traditions mandingues." },
  { category: "Sport", question: "Combien de joueurs d’une équipe de football sont sur le terrain au début d’un match ?", answers: ["9", "10", "11", "12"], correct: 2, fact: "Une équipe aligne 11 joueurs, gardien compris." },
  { category: "Histoire", question: "Quel ancien empire a fait de Tombouctou un grand centre intellectuel ?", answers: ["Empire du Mali", "Empire romain", "Empire aztèque", "Empire mongol"], correct: 0, fact: "Tombouctou fut un grand centre intellectuel et commercial de l’Empire du Mali." },
  { category: "Sciences", question: "Quel gaz les plantes absorbent-elles pour la photosynthèse ?", answers: ["Oxygène", "Azote", "Dioxyde de carbone", "Hydrogène"], correct: 2, fact: "Les plantes utilisent le dioxyde de carbone, l’eau et la lumière." },
  { category: "Culture", question: "Dans quel pays se trouve Dakar ?", answers: ["Gambie", "Sénégal", "Guinée", "Bénin"], correct: 1, fact: "Dakar est la capitale du Sénégal." },
  { category: "Nature", question: "Quel est le plus grand mammifère vivant ?", answers: ["Éléphant", "Girafe", "Baleine bleue", "Rhinocéros"], correct: 2, fact: "La baleine bleue est le plus grand animal connu." },
  { category: "Technologie", question: "Que signifie GPS ?", answers: ["Global Positioning System", "General Phone Signal", "Geo Personal Service", "Global Power Source"], correct: 0, fact: "GPS signifie Global Positioning System." },
  { category: "Géographie", question: "Quel fleuve traverse Bamako ?", answers: ["Le Sénégal", "Le Niger", "Le Nil", "Le Congo"], correct: 1, fact: "Le fleuve Niger traverse Bamako." },
  { category: "Sciences", question: "Combien de côtés possède un hexagone ?", answers: ["5", "6", "7", "8"], correct: 1, fact: "Un hexagone possède six côtés." },
  { category: "Culture", question: "Le djembé traditionnel est principalement fabriqué avec…", answers: ["Du bois et une peau", "Du verre", "Du métal", "De la pierre"], correct: 0, fact: "Le djembé traditionnel est un tambour en bois recouvert d’une peau tendue." },
];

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

export function DiscoverHub({ user_id, onOpenPost, onOpenVideos, onOpenStories, onOpenDebates, onOpenLive, isActive = true }) {
  const [videos, setVideos] = useState([]);
  const [suggestions, setSuggestions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [playingVideoId, setPlayingVideoId] = useState(null);
  const [quizAnswer, setQuizAnswer] = useState(null);
  const quiz = DAILY_QUIZ[getLocalDayIndex(DAILY_QUIZ.length)];
  const challenge = DAILY_CHALLENGES[getLocalDayIndex(DAILY_CHALLENGES.length)];

  // Références pour contrôler la lecture/pause directe
  const videoRefs = useRef({});
  const countedRef = useRef(new Set());

  // Une vue après 2 s de lecture (ou 80 % d'une vidéo très courte).
  const countView = (post, video) => {
    if (!user_id || post.author_id === user_id || countedRef.current.has(post.id)) return;
    if (video.paused || video.currentTime < Math.min(2, (video.duration || 2) * 0.8)) return;
    countedRef.current.add(post.id);
    supabase.rpc("register_post_view", { p_post_id: post.id }).then(({ error }) => {
      if (error) console.debug("view registration:", error.message);
    });
  };

  const load = useCallback(async (isCancelled = () => false) => {
    setLoading(true);

    try {
      // 1. Charger les vidéos
      const { data: videoRows, error: videoError } = await supabase
        .from("posts")
        .select(
          "id, text, media_url, media_type, created_at, likes_count, comments_count, author_id"
        )
        .eq("media_type", "video")
        .not("media_url", "is", null)
        .order("created_at", { ascending: false })
        .limit(12);

      if (videoError) throw videoError;
      if (isCancelled()) return;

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

        if (isCancelled()) return;

        const profileMap = Object.fromEntries(
          (profiles || []).map((profile) => [profile.id, profile])
        );

        videosWithProfiles = videosWithProfiles.map((post) => ({
          ...post,
          profiles: profileMap[post.author_id] || null,
        }));
      }

      if (isCancelled()) return;
      setVideos(videosWithProfiles);

      // 3. Suggestions sociales
      let suggestionsList = [];

      if (user_id) {
        try {
          const { data, error } = await supabase.rpc(
            "get_social_suggestions",
            {
              p_user_id: user_id,
              p_limit: 8,
            }
          );

          if (error) {
            console.warn("DiscoverHub - suggestions :", error.message);
          } else if (Array.isArray(data)) {
            suggestionsList = data;
          }
        } catch (error) {
          console.warn("DiscoverHub - RPC suggestions :", error?.message || error);
        }
      }

      if (isCancelled()) return;

      if (suggestionsList.length === 0) {
        let query = supabase
          .from("profiles")
          .select("id, display_name, handle, avatar_url")
          .order("created_at", { ascending: false })
          .limit(8);

        if (user_id) {
          query = query.neq("id", user_id);
        }

        const { data: fallback, error: fallbackError } = await query;

        if (fallbackError) {
          console.warn("DiscoverHub - profils suggérés :", fallbackError.message);
        }

        if (isCancelled()) return;
        suggestionsList = fallback || [];
      }

      setSuggestions(suggestionsList);
    } catch (error) {
      if (isCancelled()) return;

      console.warn("DiscoverHub :", error?.message || error);
      setVideos([]);
      setSuggestions([]);
    } finally {
      if (!isCancelled()) {
        setLoading(false);
      }
    }
  }, [user_id]);

  useEffect(() => {
    let cancelled = false;
    load(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [load]);

  // L'onglet reste monté quand on le quitte : on coupe la vidéo.
  useEffect(() => {
    if (isActive) return;
    Object.values(videoRefs.current).forEach((video) => video?.pause());
    setPlayingVideoId(null);
  }, [isActive]);

  // Gestion de la lecture/pause directement sur la carte
  const handleTogglePlay = (postId) => {
    const currentVideo = videoRefs.current[postId];
    if (!currentVideo) return;

    // Met en pause toutes les autres vidéos si une autre jouait
    Object.keys(videoRefs.current).forEach((id) => {
      if (id !== String(postId) && videoRefs.current[id]) {
        videoRefs.current[id].pause();
      }
    });

    if (currentVideo.paused) {
      currentVideo.play().then(() => {
        setPlayingVideoId(postId);
      }).catch(() => {});
    } else {
      currentVideo.pause();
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

  if (loading) {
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
        <div>
          <h2 className="text-white font-bold text-[16px]">Découvrir</h2>
          <p className="text-[12px] text-white/60">Vidéos et personnes pour toi</p>
        </div>
      </div>

      {/* RENDEZ-VOUS QUOTIDIENS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <article className="rounded-2xl border border-amber-400/20 bg-gradient-to-br from-amber-500/15 to-orange-500/5 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-300">
              <Brain size={18} />
              <span className="text-xs font-black uppercase tracking-wider">Quiz du jour</span>
            </div>
            <span className="text-[10px] text-white/45">{quiz.category}</span>
          </div>
          <p className="text-sm font-bold text-white">{quiz.question}</p>
          <div className="grid grid-cols-2 gap-2">
            {quiz.answers.map((answer, index) => {
              const selected = quizAnswer === index;
              const answered = quizAnswer !== null;
              const correct = index === quiz.correct;
              return (
                <button key={answer} type="button" disabled={answered} onClick={() => setQuizAnswer(index)}
                  className={`min-h-10 rounded-xl border px-2 py-2 text-xs font-semibold text-left ${
                    answered && correct ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-200"
                    : selected ? "border-rose-400/60 bg-rose-500/20 text-rose-200"
                    : "border-white/10 bg-black/10 text-white/85 hover:bg-white/10"
                  }`}>
                  {answer}
                </button>
              );
            })}
          </div>
          {quizAnswer !== null && (
            <p className="text-xs text-white/75" role="status">
              {quizAnswer === quiz.correct ? "Bonne réponse ! " : "Pas cette fois. "}{quiz.fact}
            </p>
          )}
        </article>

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

      {/* GRILLE VIDÉO */}
      {videos.length > 0 && (
        <div className="grid grid-cols-2 gap-2.5">
          {videos.map((post) => {
            const isPlaying = playingVideoId === post.id;

            return (
              <div
                key={post.id}
                onClick={() => handleTogglePlay(post.id)}
                className="relative aspect-[9/13] overflow-hidden rounded-[16px] bg-black text-left cursor-pointer group select-none"
              >
                {/* LECTEUR VIDÉO DIRECT */}
                <video
                  ref={(el) => (videoRefs.current[post.id] = el)}
                  src={post.media_url}
                  playsInline
                  preload="metadata"
                  onEnded={() => setPlayingVideoId(null)}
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

                    <span className="text-[11px] text-white/90 font-bold truncate hover:underline">
                      {post.profiles?.handle || "@membre"}
                    </span>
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

      {videos.length === 0 && (
        <p className="text-xs text-white/60 px-1">
          Aucune vidéo à découvrir pour le moment.
        </p>
      )}

      {/* PERSONNES À SUIVRE */}
      {suggestions.length > 0 && (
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
                      {profile.handle || ""}
                    </p>
                  </div>

                  {profile.id !== user_id && (
                    <FollowButton targetId={profile.id} compact />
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
