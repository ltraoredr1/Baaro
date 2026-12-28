import { userError } from "../../../lib/userError.js";
import { useState, useRef, useEffect } from "react";
import {
  Check,
  Clock3,
  Download,
  Expand,
  Heart,
  MessageCircle,
  Eye,
  Music2,
  Play,
  PlusCircle,
  Repeat2,
  Share2,
  Send,
  Volume2,
  VolumeX,
  Radio,
  UsersRound,
  Scissors,
  MoreHorizontal,
} from "lucide-react";
import { COLORS } from "../../../theme.js";
import { supabase } from "../../../supabaseClient.js";
import { VideoTranslateControls } from "../../../components/VideoTranslateControls.jsx";
import { TipButton } from "../../../components/TipButton.jsx";
import VideoPollWidget from "./VideoPollWidget.jsx";
import VideoProductWidget from "./VideoProductWidget.jsx";
import CollabBadge from "./CollabBadge.jsx";
import RemixSheet from "./RemixSheet.jsx";
import { baaroLogo } from "../constants.js";
import { feedImageUrl, avatarUrl } from "../../../lib/mediaUrl.js";
import {
  loadGoogleCast,
  isAirPlayAvailable,
  openAirPlay,
  startGoogleCast,
  stopCastSync,
} from "../lib/videoCasting.js";
import { formatCount, formatViews, formatPublished, formatPublishedFull } from "../utils/format.js";
import { useTranslation } from "react-i18next";

const IMAGE_EXT = /\.(jpe?g|png|webp|gif|avif)(\?|#|$)/i;

// Un média est une image si media_type le dit, ou si l'URL a une extension d'image
export function isImageVideo(video) {
  if (!video) return false;
  if (video.media_type === "image" || video.type === "image") return true;
  const url = video.video_url || video.media_url || "";
  return IMAGE_EXT.test(url);
}

// Une vidéo (ou image) plein écran du flux, avec ses boutons d'action.
// loadMode : "active" et "preload" (chargement), "keep" (précédente, gardée), "none" (rien).
export default function VideoCard({
  video,
  sound,
  liked,
  user,
  playback,
  actions,
  hideVolumeControl = false,
  isActive = false,
  loadMode = "active",
  dataSaver = false,
  onShowViewers,
  series = null,
  onOpenSeries,
  videoWidgetRequest = null,
  onVideoWidgetRequestHandled,
  onMenuOpenChange,
}) {
  const { t: tr } = useTranslation();
  const {
    videoRefs,
    audioRefs,
    playingId,
    setPlayingId,
    muted,
    videoErrors,
    setVideoErrors,
    syncAudioTime,
    playAudioFor,
    toggleMute,
    toggleFullscreen,
    handleTimeUpdate,
    resetWatchSample,
  } = playback;

  const {
    openComments,
    handleRepost,
    handleShare,
    onShareToUser,
    handleStory,
    storyBusyId,
    shareId,
    onUseSound,
    startDuo,
    startStitch,
    onOpenProfile,
    onDownload,
  } = actions;

  // Tolère les deux noms possibles selon la version du hook
  const handleLike = actions.handleLike || actions.toggleLike;

  const [liveViews, setLiveViews] = useState(null);
  useEffect(() => {
    setLiveViews(null);
    const onViews = (event) => {
      const { id, views } = event.detail || {};
      if (String(id) === String(video.id)) setLiveViews((current) => Math.max(Number(current) || 0, views));
    };
    window.addEventListener("baaro:video-views", onViews);
    return () => window.removeEventListener("baaro:video-views", onViews);
  }, [video.id]);
  const [captionOpen, setCaptionOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [translationOpen, setTranslationOpen] = useState(false);
  const [shareMenuOpen, setShareMenuOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [remixOpen, setRemixOpen] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [lightFailed, setLightFailed] = useState(false);
  // Le menu se ferme dès que la vidéo n'est plus à l'écran.
  useEffect(() => {
    if (!isActive) {
      setMoreOpen(false);
      setShareMenuOpen(false);
    }
  }, [isActive]);

  useEffect(() => {
    onMenuOpenChange?.(isActive && (moreOpen || shareMenuOpen));
    return () => {
      if (isActive) onMenuOpenChange?.(false);
    };
  }, [isActive, moreOpen, shareMenuOpen, onMenuOpenChange]);
  const [showHeartAnim, setShowHeartAnim] = useState(false);
  const [dragging, setDragging] = useState(false);
  // Progression locale : seule cette carte se redessine pendant la lecture.
  const [progress, setProgress] = useState(0);
  const [castAvailable, setCastAvailable] = useState(false);
  const [airPlayAvailable, setAirPlayAvailable] = useState(false);
  const [castBusy, setCastBusy] = useState(false);

  useEffect(() => {
    const videoEl = videoRefs.current[video.id];
    const audioEl = audioRefs.current[video.id];
    if (videoEl) {
      videoEl.volume = Math.max(0, Math.min(1, Number(video.original_volume ?? 1)));
    }
    if (audioEl) {
      audioEl.volume = Math.max(0, Math.min(1, Number(video.sound_volume ?? 1)));
    }
  }, [video.id, video.original_volume, video.sound_volume, sound?.url, loadMode, videoRefs, audioRefs]);

  const clickTimeoutRef = useRef(null);
  const heartTimeoutRef = useRef(null);
  const lastClickTimeRef = useRef(0);
  const draggingRef = useRef(false);

  const id = String(video.id);
  const isImage = isImageVideo(video);
  const shouldLoad = loadMode !== "none";
  const useLight = !!(dataSaver && video.video_mobile_url && !lightFailed);

  useEffect(() => {
    return () => {
      if (clickTimeoutRef.current) clearTimeout(clickTimeoutRef.current);
      if (heartTimeoutRef.current) clearTimeout(heartTimeoutRef.current);
    };
  }, []);

  useEffect(() => {
    const el = videoRefs.current[video.id];
    if (lightFailed && isActive && el) el.play().catch(() => {});
  }, [lightFailed]); // eslint-disable-line react-hooks/exhaustive-deps

  // Charge automatiquement les sous-titres déjà générés à la publication.
  // La lecture reste publique grâce à la politique SELECT de video_captions.
  useEffect(() => {
    if (isImage || !isActive || !shouldLoad) return undefined;

    const videoEl = videoRefs.current[video.id];
    if (!videoEl) return undefined;

    let cancelled = false;
    let autoTrack = null;

    const loadAutomaticCaptions = async () => {
      try {
        const { data, error } = await supabase
          .from("video_captions")
          .select("language,vtt_url")
          .eq("video_id", video.id)
          .eq("kind", "translated")
          .eq("status", "ready")
          .not("vtt_url", "is", null)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (error) throw error;
        if (cancelled || !data?.vtt_url) return;

        let captionUrl;
        try {
          captionUrl = new URL(data.vtt_url);
        } catch {
          return;
        }

        if (captionUrl.protocol !== "https:" && captionUrl.protocol !== "http:") {
          return;
        }

        // Ne remplace jamais une piste ajoutée manuellement par le spectateur.
        if (videoEl.querySelector('track[data-baaro-auto-caption="1"]')) return;

        autoTrack = document.createElement("track");
        autoTrack.kind = "subtitles";
        autoTrack.label = `BAARO · ${String(data.language || "fr").toUpperCase()}`;
        autoTrack.srclang = String(data.language || "fr").toLowerCase().split("-")[0];
        autoTrack.src = captionUrl.toString();
        autoTrack.default = true;
        autoTrack.dataset.baaroAutoCaption = "1";

        const showTrack = () => {
          if (!cancelled && autoTrack?.track) {
            autoTrack.track.mode = "showing";
          }
        };

        autoTrack.addEventListener("load", showTrack, { once: true });
        videoEl.appendChild(autoTrack);
        showTrack();
      } catch (error) {
        console.warn("BAARO sous-titres automatiques indisponibles :", error);
      }
    };

    loadAutomaticCaptions();

    return () => {
      cancelled = true;
      if (autoTrack?.parentNode) autoTrack.parentNode.removeChild(autoTrack);
    };
  }, [video.id, isImage, isActive, shouldLoad, videoRefs]);

  const mediaSrc =
    video.media_url || video.video_url || video.image_url || video.thumbnail_url;
  const isPlaying = playingId === id;
  const profile = video.profiles || {};
  const caption = [video.title, video.description].filter(Boolean).join(" · ");
  const handleClean = profile.handle?.replace(/^@/, "") || "membre";

  const authorId = video.author_id || video.user_id || profile.id;
  const isOwner = !!user?.id && authorId === user.id;
  const canTip = !!user?.id && !!authorId && !isOwner;

  // Chargement léger de la vidéo active et de la suivante : moins d’attente sans charger tout le fil.
  const videoPreload =
    loadMode === "none" ? "none" : loadMode === "keep" || dataSaver ? "metadata" : "auto";

  useEffect(() => {
    if (isImage || !isActive || !shouldLoad) return;

    let cancelled = false;
    const videoEl = videoRefs.current[video.id];

    setAirPlayAvailable(isAirPlayAvailable(videoEl));

    loadGoogleCast().then((available) => {
      if (!cancelled) setCastAvailable(Boolean(available));
    }).catch(() => {
      if (!cancelled) setCastAvailable(false);
    });

    return () => {
      cancelled = true;
      stopCastSync(videoEl);
    };
  }, [video.id, isImage, isActive, shouldLoad, videoRefs]);

  const handleCast = async (keepLocal) => {
    const videoEl = videoRefs.current[video.id];
    if (!videoEl || castBusy) return;

    setCastBusy(true);

    try {
      await startGoogleCast(videoEl, keepLocal);
      if (!keepLocal) audioRefs.current[video.id]?.pause();
    } catch (error) {
      window.alert(userError(error, "Impossible de démarrer la diffusion."));
    } finally {
      setCastBusy(false);
    }
  };

  useEffect(() => {
    if (!isActive) return;

    const openCastFromHeader = () => {
      if (!castAvailable) {
        window.alert("Google Cast n'est pas disponible pour cette vidéo.");
        return;
      }
      handleCast(false);
    };

    window.addEventListener("baaro:cast-active-video", openCastFromHeader);
    return () => {
      window.removeEventListener("baaro:cast-active-video", openCastFromHeader);
    };
  }, [isActive, castAvailable, castBusy]);

  const handleAirPlay = () => {
    try {
      openAirPlay(videoRefs.current[video.id]);
    } catch (error) {
      window.alert(userError(error, "AirPlay indisponible."));
    }
  };


  // Hors de la zone de chargement : on coupe la lecture et on libère le réseau et la mémoire.
  useEffect(() => {
    if (loadMode !== "none" || isImage) return;
    const el = videoRefs.current[video.id];
    if (el) {
      el.pause();
      try {
        el.load();
      } catch {
        // rien à libérer
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadMode]);

  // Le son associé ne joue que pour la vidéo active.
  useEffect(() => {
    if (!isActive) {
      audioRefs.current[video.id]?.pause();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive]);

  // --- PLAY / PAUSE direct sur l'élément (indépendant du hook) ---
  const togglePlayPause = () => {
    if (isImage || !isActive) return;
    const el = videoRefs.current[video.id];
    if (!el) return;
    if (el.paused) el.play().catch(() => {});
    else el.pause();
  };

  // --- TAP (play/pause) ET DOUBLE-TAP (like) ---
  const handleCardClick = (e) => {
    e.stopPropagation();
    if (!isActive) return;

    const now = Date.now();
    const delta = now - lastClickTimeRef.current;

    if (delta > 0 && delta < 300) {
      // DOUBLE TAP : LIKE + ANIMATION
      if (clickTimeoutRef.current) {
        clearTimeout(clickTimeoutRef.current);
        clickTimeoutRef.current = null;
      }
      lastClickTimeRef.current = 0;
      setShowHeartAnim(true);
      if (heartTimeoutRef.current) clearTimeout(heartTimeoutRef.current);
      heartTimeoutRef.current = setTimeout(() => setShowHeartAnim(false), 800);
      if (!liked) handleLike?.(video.id);
    } else {
      // SIMPLE TAP : PLAY / PAUSE
      lastClickTimeRef.current = now;
      if (clickTimeoutRef.current) clearTimeout(clickTimeoutRef.current);
      clickTimeoutRef.current = setTimeout(() => {
        togglePlayPause();
        clickTimeoutRef.current = null;
      }, 220);
    }
  };

  // --- SCRUBBING (tap + glisser, souris et tactile) ---
  const seekToPointer = (e) => {
    const videoEl = videoRefs.current[video.id];
    if (!videoEl || !Number.isFinite(videoEl.duration) || !videoEl.duration) return;

    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    videoEl.currentTime = ratio * videoEl.duration;

    const audioEl = audioRefs.current[video.id];
    if (audioEl) syncAudioTime(videoEl, audioEl);
  };

  const handleSeekStart = (e) => {
    e.stopPropagation();
    draggingRef.current = true;
    setDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // capture non supportée : le glisser reste limité à la barre
    }
    seekToPointer(e);
  };

  const handleSeekMove = (e) => {
    if (!draggingRef.current) return;
    e.stopPropagation();
    seekToPointer(e);
  };

  const handleSeekEnd = (e) => {
    if (!draggingRef.current) return;
    e.stopPropagation();
    draggingRef.current = false;
    setDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // déjà relâché
    }
  };

  return (
    <article
      className="relative h-full w-full bg-black overflow-hidden select-none"
      onClick={handleCardClick}
    >
      {isImage ? (
        shouldLoad ? (
          <img
            src={feedImageUrl(mediaSrc)}
            alt={caption || "Image BAARO"}
            loading="lazy"
            decoding="async"
            fetchPriority="low"
            className="absolute inset-0 h-full w-full object-contain"
            draggable={false}
          />
        ) : null
      ) : (
        <video
          ref={(el) => {
            if (el) videoRefs.current[video.id] = el;
            else delete videoRefs.current[video.id];
          }}
          data-id={id}
          src={shouldLoad ? (useLight ? video.video_mobile_url : (video.video_url || video.media_url)) : undefined}
          poster={video.thumbnail_url ? feedImageUrl(video.thumbnail_url) : undefined}
          className="absolute inset-0 h-full w-full object-cover"
          playsInline
          crossOrigin="anonymous"
          muted={muted || !!video.mute_original}
          data-mute-original={video.mute_original ? "1" : "0"}
          loading="lazy"
          preload={videoPreload}
          onPlay={(event) => {
            resetWatchSample(video.id);
            // Sécurité : une vidéo qui n'est plus active ne doit jamais jouer.
            if (!isActive) {
              event.currentTarget.pause();
              audioRefs.current[video.id]?.pause();
              return;
            }
            setPlayingId(id);
            playAudioFor(video.id, event.currentTarget);
          }}
          onPause={() => {
            resetWatchSample(video.id);
            setPlayingId((current) => (current === id ? null : current));
            audioRefs.current[video.id]?.pause();
          }}
          onEnded={() => {
            const audio = audioRefs.current[video.id];
            if (audio) {
              audio.pause();
              try { audio.currentTime = 0; } catch {}
            }
            setPlayingId((current) => (current === id ? null : current));
          }}
          onSeeking={() => resetWatchSample(video.id)}
          onSeeked={(event) => {
            resetWatchSample(video.id);
            syncAudioTime(event.currentTarget, audioRefs.current[video.id]);
          }}
          onWaiting={() => {
            resetWatchSample(video.id);
            setBuffering(true);
          }}
          onPlaying={() => {
            resetWatchSample(video.id);
            setBuffering(false);
          }}
          onTimeUpdate={(event) => {
            if (!isActive) return;
            const el = event.currentTarget;
            setProgress(el.duration > 0 && Number.isFinite(el.duration) ? el.currentTime / el.duration : 0);
            handleTimeUpdate(video.id, event);
          }}
          onCanPlay={() => setBuffering(false)}
          onError={() => {
            if (shouldLoad && useLight) {
              setLightFailed(true);
              return;
            }
            if (shouldLoad) {
              setVideoErrors((prev) => ({ ...prev, [video.id]: true }));
            }
          }}
        />
      )}

      {sound && shouldLoad && (
        <audio
          ref={(el) => {
            if (el) audioRefs.current[video.id] = el;
            else delete audioRefs.current[video.id];
          }}
          src={sound.url}
          loop
          preload={loadMode === "active" ? "metadata" : "none"}
          muted={muted}
        />
      )}

      <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-transparent pointer-events-none" />

      {/* Animation cœur au double-tap */}
      {showHeartAnim && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-40 animate-ping">
          <Heart
            size={96}
            style={{ color: COLORS.rose, fill: COLORS.rose }} className="drop-shadow-lg"
          />
        </div>
      )}

      {!isImage && videoErrors[video.id] && (
        <div
          className="absolute inset-0 z-20 flex items-center justify-center bg-black/85 text-center px-6"
          onClick={(e) => e.stopPropagation()}
        >
          <div>
            <div className="text-5xl mb-4">⚠️</div>
            <p className="font-black text-lg">{tr('ui.video_indisponible')}</p>
            <p className="text-xs text-white/50 mt-2 mb-5">
              {tr('ui.le_fichier_n_a_pas_pu_etre_lu')}
            </p>
            <button
              type="button"
              onClick={() => {
                setVideoErrors((prev) => {
                  const copy = { ...prev };
                  delete copy[video.id];
                  return copy;
                });
                const el = videoRefs.current[video.id];
                if (el) {
                  el.load();
                  if (isActive) el.play().catch(() => {});
                }
              }}
              className="px-5 py-2.5 rounded-xl font-bold !bg-baaro-gold"
              style={{ color: "var(--baaro-bg, #0B1220)" }}
            >
              {tr('ui.reessayer')}
            </button>
          </div>
        </div>
      )}

      {!isImage && isActive && isPlaying && buffering && !videoErrors[video.id] && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center" role="status" aria-label={tr('ui.chargement_2')}>
          <span className="h-12 w-12 animate-spin rounded-full border-4 border-white/25 border-t-white" />
        </div>
      )}

      {!isImage && !isPlaying && !videoErrors[video.id] && (
        <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none">
          <span className="h-16 w-16 rounded-full bg-black/20 flex items-center justify-center">
            <Play size={30} fill="white" className="ml-1" />
          </span>
        </div>
      )}

      <CollabBadge video={video} />
      {remixOpen && <RemixSheet video={video} isOwner={isOwner} onClose={() => setRemixOpen(false)} />}

      {video.is_repost && (
        <div className="absolute top-28 left-4 z-20 px-3 py-1.5 rounded-full bg-black/20 text-[11px] font-black flex items-center gap-1.5"
          style={{ border: `1px solid ${COLORS.warning}55`, color: COLORS.warning }}>
          <Repeat2 size={12} />
          REPOST
        </div>
      )}

      {/* Profil et légende : panneau compact et adaptatif */}
      <div
        className="absolute left-3 right-20 bottom-16 z-20 max-h-[30dvh] overflow-y-auto overscroll-contain pr-1 [scrollbar-width:none] [text-shadow:0_1px_3px_rgb(0_0_0/90%)] max-[380px]:left-2 max-[380px]:right-[4.25rem] max-[380px]:bottom-14 max-[380px]:max-h-[28dvh]"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="flex max-w-full items-center gap-2 mb-1.5 text-left rounded-xl p-1 -ml-1 hover:bg-white/10 active:scale-[.98] transition"
          onClick={() => authorId && onOpenProfile?.(authorId)}
          disabled={!authorId}
          aria-label={`Voir le profil de ${profile.display_name || handleClean}`}
        >
          <div className="h-9 w-9 sm:h-10 sm:w-10 rounded-full overflow-hidden border-2 border-white bg-zinc-800 shrink-0">
            {profile.avatar_url ? (
              <img
                src={avatarUrl(profile.avatar_url, 160)}
                alt=""
                loading="lazy"
                decoding="async"
                fetchPriority="low"
                className="h-full w-full object-cover"
              />
            ) : (
              <img src={baaroLogo} alt="BAARO" className="h-full w-full object-cover" />
            )}
          </div>
          <span className="min-w-0">
            <span className="font-black text-xs sm:text-sm truncate block">
              @{handleClean} {profile.flag || ""}
            </span>
            <span className="text-[10px] text-white/65 truncate block">
              {profile.display_name || "Membre BAARO"}
            </span>
          </span>
        </button>

        <button
          type="button"
          onClick={() => setCaptionOpen((open) => !open)}
          className="block w-full text-left rounded-lg py-0.5"
          aria-expanded={captionOpen}
          aria-label={captionOpen ? tr('ui.reduire_la_legende') : tr('ui.lire_la_legende_complete')}
        >
          <p className={`text-xs sm:text-sm font-medium leading-snug break-words ${
            captionOpen
              ? "max-h-[16dvh] overflow-y-auto overscroll-contain"
              : "line-clamp-2"
          }`}>
            {caption || "Publication BAARO"}
          </p>
          {caption.length > 90 && (
            <span className="mt-0.5 inline-block text-[10px] font-semibold text-white/75">
              {captionOpen ? tr('ui.voir_moins') : tr('ui.voir_plus')}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setDetailsOpen((open) => !open)}
          className="mt-1 inline-flex items-center gap-1 rounded-full bg-black/40 px-2.5 py-1 text-[10px] font-semibold text-white/90 border border-white/20"
          aria-expanded={detailsOpen}
        >
          {detailsOpen ? tr('ui.moins_dinfos') : tr('ui.plus_dinfos')}
        </button>

        {detailsOpen && (
          <div className="mt-2 space-y-2 rounded-xl bg-black/45 p-2">
            {series && (
              <button
                type="button"
                onClick={() => onOpenSeries?.()}
                className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-white/30 bg-black/20 px-3 py-1 text-[11px] font-bold text-white"
              >
                <span className="truncate">
                  {series.title} · Partie {series.number}/{series.total}
                </span>
              </button>
            )}

            {!isImage && isActive && (
              <div>
                <button
                  type="button"
                  onClick={() => setTranslationOpen((open) => !open)}
                  className="inline-flex items-center gap-1 rounded-full bg-black/40 px-2.5 py-1 text-[11px] font-semibold text-white border border-white/15"
                  aria-expanded={translationOpen}
                >
                  Traduire {translationOpen ? "−" : "+"}
                </button>
                {translationOpen && (
                  <div className="mt-2 rounded-xl bg-black/55 p-2">
                    <VideoTranslateControls
                      mediaUrl={video.media_url || video.video_url}
                      videoId={video.id}
                      videoRef={{ current: videoRefs.current[video.id] }}
                      audioRefs={audioRefs}
                      audioId={video.id}
                      userMuted={muted}
                      muteOriginal={!!video.mute_original}
                    />
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center gap-1.5 min-w-0 text-[11px] text-white/75">
              <Music2 size={13} className="shrink-0" />
              <span className="truncate">
                {sound
                  ? `${sound.title}${sound.artist ? ` · ${sound.artist}` : ""}`
                  : tr('ui.son_original')}
              </span>
            </div>

            <VideoPollWidget
              video={video}
              user={user}
              isOwner={isOwner}
              openCreateRequest={videoWidgetRequest?.type === "poll" ? videoWidgetRequest.requestId : null}
              onCreateRequestHandled={onVideoWidgetRequestHandled}
            />
            <VideoProductWidget
              video={video}
              user={user}
              isOwner={isOwner}
              openCreateRequest={videoWidgetRequest?.type === "product" ? videoWidgetRequest.requestId : null}
              onCreateRequestHandled={onVideoWidgetRequestHandled}
            />
          </div>
        )}
      </div>

      {/* Colonne d'actions (droite) */}
      <div
        className="absolute right-2 bottom-4 z-30 flex w-10 flex-col items-center gap-2 [&_svg]:drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)] [&_span]:[text-shadow:0_1px_3px_rgb(0_0_0/90%)]"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => handleLike?.(video.id)}
          className="flex flex-col items-center"
          aria-label={tr('ui.j_aime_2')}
        >
          <span
            className={`h-9 w-9 rounded-full flex items-center justify-center ${
              liked ? "bg-[var(--baaro-rose-glow,rgba(236,72,153,.15))]" : "bg-transparent"
            }`}
          >
            <Heart
              size={19}
              style={liked ? { color: COLORS.rose } : undefined}
              className={liked ? "" : "text-white"}
              fill={liked ? "currentColor" : "none"}
            />
          </span>
          <span className="text-[10px] font-black mt-0.5">
            {formatCount(video.likes)}
          </span>
        </button>

        <button
          type="button"
          onClick={() => openComments(video.id)}
          className="flex flex-col items-center"
          aria-label={tr('ui.commentaires')}
        >
          <span className="h-9 w-9 rounded-full bg-transparent active:bg-white/15 flex items-center justify-center">
            <MessageCircle size={19} />
          </span>
          <span className="text-[10px] font-black mt-0.5">
            {formatCount(video.comments_count)}
          </span>
        </button>

        <button
          type="button"
          onClick={() => handleRepost(video)}
          className="flex flex-col items-center"
          aria-label={tr('ui.reposter')}
        >
          <span className="h-9 w-9 rounded-full bg-transparent active:bg-white/15 flex items-center justify-center">
            <Repeat2 size={19} />
          </span>
          <span className="text-[10px] font-black mt-0.5">{tr('ui.reposter')}</span>
        </button>

        <div className="relative">
          <button
            type="button"
            onClick={() => (onShareToUser ? setShareMenuOpen((open) => !open) : handleShare(video))}
            className="flex flex-col items-center"
            aria-label={tr('ui.partager')}
            aria-haspopup={onShareToUser ? "menu" : undefined}
            aria-expanded={onShareToUser ? shareMenuOpen : undefined}
          >
            <span className="h-9 w-9 rounded-full bg-transparent active:bg-white/15 flex items-center justify-center">
              {shareId === video.id ? (
                <Check size={21} style={{ color: COLORS.success }} />
              ) : (
                <Share2 size={19} />
              )}
            </span>
            <span className="text-[10px] font-black mt-0.5">{tr('ui.partager')}</span>
          </button>
          {shareMenuOpen && (
            <div
              role="menu"
              className="absolute right-12 top-0 z-30 w-56 rounded-2xl border p-1 shadow-xl"
              style={{ background: "rgba(11,18,32,.96)", borderColor: "rgba(255,255,255,.12)", color: "#F4EFE3" }}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => { setShareMenuOpen(false); onShareToUser(video); }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-bold active:bg-white/15"
              >
                <Send size={18} /> {tr('ui.envoyer_a_un_membre')}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => { setShareMenuOpen(false); handleShare(video); }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-bold active:bg-white/15"
              >
                <Share2 size={18} /> {tr('ui.partager_le_lien')}
              </button>
            </div>
          )}
        </div>

        {/* POURBOIRE : visible pour tout le monde sauf l'auteur */}
        {canTip && (
          <TipButton recipientId={authorId} videoId={video.id} iconOnly />
        )}

        {/* Actions secondaires regroupées : la colonne reste courte et lisible. */}
        <div className="relative">
            <button
              type="button"
              onClick={() => setMoreOpen((open) => !open)}
              className="flex flex-col items-center"
              aria-label={tr('ui.plus_dactions')}
              aria-haspopup="menu"
              aria-expanded={moreOpen}
            >
              <span className="h-9 w-9 rounded-full bg-transparent active:bg-white/15 flex items-center justify-center">
                <MoreHorizontal size={19} />
              </span>
              <span className="text-[10px] font-black mt-0.5">{tr('ui.plus')}</span>
            </button>
            {moreOpen && (
              <div
                role="menu"
                className="absolute right-12 bottom-0 z-30 w-56 rounded-2xl border p-1 shadow-xl"
                style={{ background: "rgba(11,18,32,.96)", borderColor: "rgba(255,255,255,.12)", color: "#F4EFE3" }}
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setMoreOpen(false); onUseSound?.(video, sound); }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-bold active:bg-white/15"
                >
                  <Music2 size={18} /> {tr('ui.utiliser_ce_son')}
                </button>
                {!isImage && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setMoreOpen(false); setRemixOpen(true); }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-bold active:bg-white/15"
                  >
                    <UsersRound size={18} /> {isOwner ? tr('ui.stitch_et_duo_voir_et_regler') : tr('ui.voir_les_stitch_et_duo')}
                  </button>
                )}
                {isOwner && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setMoreOpen(false); onShowViewers?.(video.id); }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-bold active:bg-white/15"
                  >
                    <Eye size={18} /> {tr('ui.voir_les_spectateurs')}
                  </button>
                )}
                {!isImage && (
                  <>
                    {(isOwner || video.allow_duet !== false) && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setMoreOpen(false); startDuo?.(video); }}
                      className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-bold active:bg-white/15"
                    >
                      <UsersRound size={18} /> {tr('ui.faire_un_duo')}
                    </button>
                    )}
                    {(isOwner || video.allow_remix !== false) && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setMoreOpen(false); startStitch?.(video); }}
                      className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-bold active:bg-white/15"
                    >
                      <Scissors size={18} /> {tr('ui.faire_un_stitch')}
                    </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setMoreOpen(false); toggleFullscreen(video.id); }}
                      className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-bold active:bg-white/15"
                    >
                      <Expand size={18} /> {tr('ui.plein_ecran')}
                    </button>
                  </>
                )}
                {!isImage && isActive && airPlayAvailable && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setMoreOpen(false); handleAirPlay(); }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-bold active:bg-white/15"
                  >
                    <Radio size={18} /> {tr('ui.diffuser_airplay')}
                  </button>
                )}
                {onDownload && (isOwner || video.allow_download === true) && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setMoreOpen(false); onDownload(video, { isImage, sound }); }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-bold active:bg-white/15"
                  >
                    <Download size={18} /> {tr('ui.telecharger')}
                  </button>
                )}
                {isOwner && handleStory && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={storyBusyId === video.id}
                    onClick={() => { setMoreOpen(false); handleStory(video, { isImage }); }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-bold active:bg-white/15 disabled:opacity-50"
                  >
                    <PlusCircle size={18} /> {tr('ui.publier_en_story')}
                  </button>
                )}
              </div>
            )}
        </div>
      </div>

      {/* Durée, progression et date alignées sur une seule ligne */}
      <div
        className="absolute bottom-1 left-3 right-3 z-30 flex items-center gap-2 text-[10px] text-white/75"
        onClick={(e) => e.stopPropagation()}
      >
        {!isImage && (
          <>
            <span className="flex shrink-0 items-center gap-1 tabular-nums">
              <Clock3 size={11} />
              {video.duration || "00:00"}
            </span>

            <div
              className="min-w-0 flex-1 h-5 flex items-center cursor-pointer"
              style={{ touchAction: "none" }}
              onPointerDown={handleSeekStart}
              onPointerMove={handleSeekMove}
              onPointerUp={handleSeekEnd}
              onPointerCancel={handleSeekEnd}
            >
              <div
                className={`w-full rounded-full bg-white/25 overflow-hidden transition-[height] ${
                  dragging ? "h-2" : "h-1"
                }`}
              >
                <div
                  className="h-full transition-[width] duration-100"
                  style={{
                    width: `${progress * 100}%`,
                    background: COLORS.gold,
                  }}
                />
              </div>
            </div>
          </>
        )}

        <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
          <span>
            {formatViews(Math.max(Number(video.views) || 0, liveViews || 0))}
            {video.created_at && (
              <span title={formatPublishedFull(video.created_at)}>
                {" · "}{formatPublished(video.created_at)}
              </span>
            )}
          </span>

          {!hideVolumeControl && !isImage && (
            <button
              type="button"
              onClick={() => toggleMute()}
              className="h-7 w-7 rounded-full flex items-center justify-center"
              aria-label={muted ? tr('ui.activer_le_son') : tr('ui.couper_le_son')}
            >
              {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
