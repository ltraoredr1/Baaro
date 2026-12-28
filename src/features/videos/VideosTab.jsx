import { useEffect, useRef, useState } from "react";
import { recordWatch } from "./lib/feedScore.js";
import HashtagPage from "./components/HashtagPage.jsx";

import CommentsSheet from "./components/CommentsSheet.jsx";
import VideoActivityHistory from "./components/VideoActivityHistory.jsx";
import CreatorInsights from "./components/CreatorInsights.jsx";
import {
  FeedEmpty,
  FeedError,
  FeedLoading,
} from "./components/FeedStatus.jsx";
import CreateVideoFab from "./components/CreateVideoFab.jsx";
import FeedHeader from "./components/FeedHeader.jsx";
import HandsFreeControls from "./components/HandsFreeControls.jsx";
import UploadModal from "./components/UploadModal.jsx";
import VideoCard, { isImageVideo } from "./components/VideoCard.jsx";
import FloatingVideoComments from "./components/FloatingVideoComments.jsx";

import { useCamera } from "./hooks/useCamera.js";
import { useFaceFx } from "./hooks/useFaceFx.js";
import { useVideoFilter } from "./hooks/useVideoFilter.js";
import { useFeedPlayback } from "./hooks/useFeedPlayback.js";
import {
  clearResumePosition,
  getResumePosition,
  saveResumePosition,
} from "./hooks/useResumePosition.js";
import { usePlaybackSettings, SPEEDS } from "./hooks/usePlaybackSettings.js";
import { usePrefersReducedMotion } from "../../hooks/usePrefersReducedMotion.js";
import { useVideoCompression } from "./hooks/useVideoCompression.js";
import { useSoundPicker } from "./hooks/useSoundPicker.js";
import { useSounds } from "./hooks/useSounds.js";
import { useVideoActions } from "./hooks/useVideoActions.js";
import { useVideoComments } from "./hooks/useVideoComments.js";
import { useVideoDownload } from "./hooks/useVideoDownload.js";
import { useVideoCreator } from "./hooks/useVideoCreator.js";
import { useVideoCollab } from "./hooks/useVideoCollab.js";
import { useVideoFeed } from "./hooks/useVideoFeed.js";
import { useSeriesParts } from "./hooks/useSeriesParts.js";
import { getSeriesPosition } from "./utils/seriesNav.js";
import { looksLikeVideo } from "../../services/mediaService.js";

import VideoNextGenStudio from "./VideoNextGenStudio.jsx";
import SeriesSheet from "./components/SeriesSheet.jsx";
import ShareVideoDialog from "./components/ShareVideoDialog.jsx";
import VideoAccountSuggestions from "./components/VideoAccountSuggestions.jsx";

import { useToast } from "../../components/ToastContext.jsx";
import { EngagementList } from "../../components/EngagementList.jsx";

import { Bell, Search, Gauge, Leaf, History, BarChart3, Users,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";

const IMAGE_DURATION_MS = 6000;

// Nombre de publications montées de chaque côté de la vidéo active.
// Les autres restent des emplacements vides : moins de DOM, moins de mémoire,
// aucun téléchargement.
const RENDER_WINDOW = 2;

const SAVER_NEXT = { auto: "on", on: "off", off: "auto" };
const SAVER_LABEL = { auto: "Auto", on: "Activé", off: "Désactivé" };

const isTypingTarget = (target) => {
  if (!target) return false;

  const tag = target.tagName;

  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
};

export function VideosTab({ onRewardPoints, onExit, onOpenProfile, onOpenSearch, onOpenNotifications, notificationCount = 0, initialHashtag, onHashtagOpened }) {
  const { t: tr } = useTranslation();
  const reducedMotion = usePrefersReducedMotion();
  const feed = useVideoFeed();

  const {
    setVideos,
    videos,
    friends,
    friendsLoading,
    user,
    loading,
    loadingMore,
    hasMore,
    loadError,
    loadVideos,
    loadMore,
    likedMap,
    setLikedMap,
    visibleVideos,
    mode,
    setMode,
  } = feed;

  const { sounds, getVideoSound } = useSounds();
  const playback = useFeedPlayback({ visibleVideos });
  const soundPicker = useSoundPicker(sounds);

  const { settings, update: updateSettings, dataSaverActive } =
    usePlaybackSettings();

  const { showToast } = useToast();
  const [shareToVideo, setShareToVideo] = useState(null);

  const baseFilter = useVideoFilter();
  const faceFx = useFaceFx();
  // Objet unique passé à la caméra, à l'aperçu et à la publication.
  const filter = {
    ...baseFilter,
    face: faceFx,
    anyActive: baseFilter.active || faceFx.active,
    reset: () => {
      baseFilter.reset();
      faceFx.reset();
    },
  };

  const publishAnchorRef = useRef({ id: null, index: 0 });
  const activeIdForPublishRef = useRef(null);
  const visibleVideosForPublishRef = useRef(visibleVideos);
  visibleVideosForPublishRef.current = visibleVideos;

  const handleVideoPublished = (video) => {
    const { id, index } = publishAnchorRef.current;
    feed.insertVideoAtPosition(video, id, index);
  };


  const [studioFeatures, setStudioFeatures] = useState([]);

  const [videoCollab, setVideoCollab] = useState(null);

  const creator = useVideoCreator({
    user,
    studioFeatures,
    loadVideos,
    onRewardPoints,
    soundPicker,
    collab: videoCollab,
    onCollabConsumed: () => setVideoCollab(null),
    filter,
    onVideoPublished: handleVideoPublished,
  });

  const videoCollabActions = useVideoCollab({
    soundPicker,
    onOpenComposer: (payload) => {
      setVideoCollab(payload);
      creator.setShowUpload(true);
    },
  });

  // Compression avant envoi : tout fichier (galerie ou caméra) passe par ici.
  const compression = useVideoCompression();

  const creatorRef = useRef(creator);
  creatorRef.current = creator;

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const handleFileSelected = async (fileOrList) => {
    if (!fileOrList) return;

    const files =
      typeof fileOrList.length === "number"
        ? Array.from(fileOrList)
        : [fileOrList];

    const videos = files.filter((file) => looksLikeVideo(file));

    if (!videos.length) {
      showToast("Sélectionne au moins une vidéo.", "error");
      return;
    }

    if (!settingsRef.current.compressUploads) {
      creatorRef.current.handleFileSelected(videos);
      return;
    }

    const optimizedFiles = [];
    let originalSize = 0;
    let optimizedSize = 0;
    let optimizedCount = 0;
    let interrupted = false;

    for (const file of videos) {
      originalSize += file.size;

      const result = await compression.compress(file);

      if (result.status === "aborted" || !result.file) return;

      const output = result.file;

      if (file._filterBaked) output._filterBaked = true;
      if (file._duo) output._duo = true;

      optimizedFiles.push(output);
      optimizedSize += output.size;

      if (result.status === "done") optimizedCount++;
      if (result.status === "interrupted") interrupted = true;
    }

    if (interrupted) {
      showToast(
        "Optimisation interrompue : vidéos originales conservées.",
        "info"
      );
    } else if (optimizedCount > 0) {
      const toMb = (bytes) => `${(bytes / 1048576).toFixed(1)} Mo`;
      showToast(
        `${optimizedCount} vidéo(s) optimisée(s) : ${toMb(originalSize)} → ${toMb(optimizedSize)}`,
        "success"
      );
    }

    creatorRef.current.handleFileSelected(optimizedFiles);
  };

  const creatorForModal = {
    ...creator,
    handleFileSelected,
    setStitchRange: videoCollabActions.setStitchRange,
    setStitchTitle: videoCollabActions.setStitchTitle,
  };

  // La caméra est initialisée après openUpload pour mémoriser la position.


  const videoActions = useVideoActions({
    user,
    setVideos,
    likedMap,
    setLikedMap,
    loadVideos,
    videoRefs: playback.videoRefs,
    onRewardPoints,
  });

  const { download, startDownload, cancelDownload } = useVideoDownload({ user });

  const commentsState = useVideoComments({
    user,
    setVideos,
    onRewardPoints,
    onReplyWithVideo: (payload) => {
      setVideoCollab(payload);
      creator.setShowUpload(true);
    },
  });

  const openUpload = () => {
    const list = visibleVideosForPublishRef.current || [];
    const id = activeIdForPublishRef.current;
    const index = list.findIndex((video) => String(video.id) === String(id));
    publishAnchorRef.current = {
      id,
      index: index >= 0 ? index : 0,
    };
    creator.setShowUpload(true);
  };

  const camera = useCamera({
    onOpen: openUpload,
    onRecorded: handleFileSelected,
    filter,
    collab: videoCollab,
  });

  // Garder la dernière version de la fonction pour l'événement global.
  const openUploadRef = useRef(openUpload);
  openUploadRef.current = openUpload;

  useEffect(() => {
    const handleGlobalVideoCreate = () => {
      openUploadRef.current();
    };

    window.addEventListener(
      "baaro:open-video-create",
      handleGlobalVideoCreate
    );

    return () => {
      window.removeEventListener(
        "baaro:open-video-create",
        handleGlobalVideoCreate
      );
    };
  }, []);

  const handleUseSound = (video, sound) => {
    const handle =
      video.profiles?.handle?.replace(/^@/, "") || "membre";

    const title = sound?.title || `Son original · @${handle}`;

    soundPicker.chooseSound({
      id: video.sound_id || null,
      title,
      artist: sound?.artist || `@${handle}`,
      audio_url: sound?.url || video.video_url,
    });

    openUpload();
    showToast(`Son « ${title} » sélectionné`, "success");
  };

  const openShareToUser = (video) => {
    if (!user?.id) {
      showToast("Connecte-toi pour envoyer une vidéo à un membre.", "error");
      return;
    }
    setShareToVideo(video);
  };

  const actions = {
    ...videoActions,
    handleLike:
      videoActions.handleLike || videoActions.toggleLike,
    openComments: commentsState.openComments,
    onUseSound: handleUseSound,
    startDuo: videoCollabActions.startDuo,
    startStitch: videoCollabActions.startStitch,
    onOpenProfile,
    onShareToUser: openShareToUser,
    onDownload: startDownload,
  };

  const [studioOpen, setStudioOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [historyTargetId, setHistoryTargetId] = useState(null);
  const [viewersVideoId, setViewersVideoId] = useState(null);
  const [seriesOpen, setSeriesOpen] = useState(false);
  const [videoWidgetRequest, setVideoWidgetRequest] = useState(null);
  const videoWidgetRequestId = useRef(0);

  const requestVideoWidget = (type) => {
    const videoId = activeIdForPublishRef.current;
    if (!videoId) {
      showToast("Attends que la vidéo active soit chargée.", "info");
      return;
    }
    const target = visibleVideosForPublishRef.current?.find(
      (video) => String(video.id) === String(videoId)
    );
    const ownerId = target?.author_id || target?.user_id || target?.profiles?.id;
    if (!target || !user?.id || String(ownerId) !== String(user.id)) {
      showToast("Cette action est réservée à l’auteur de la vidéo.", "info");
      return;
    }
    setVideoWidgetRequest({
      type,
      videoId: String(videoId),
      requestId: ++videoWidgetRequestId.current,
    });
  };

  const clearVideoWidgetRequest = (requestId) => {
    setVideoWidgetRequest((current) =>
      current?.requestId === requestId ? null : current
    );
  };



  const handleStudioCreate = (selectedFeatures) => {
    setStudioOpen(false);

    const features = selectedFeatures || [];
    const wantsInsights = features.includes("insights");
    const creationFeatures = features.filter((key) => key !== "insights");

    setStudioFeatures(creationFeatures);

    if (wantsInsights) setInsightsOpen(true);

    if (creationFeatures.length > 0) {
      showToast(
        `${creationFeatures.length} outil${
          creationFeatures.length > 1 ? "s" : ""
        } Studio sélectionné${creationFeatures.length > 1 ? "s" : ""}`,
        "info"
      );
      openUpload();
    }
  };

  const [activeCardMenuOpen, setActiveCardMenuOpen] = useState(false);

  const overlayOpen =
    activeCardMenuOpen ||
    historyOpen ||
    insightsOpen ||
    !!creator.showUpload ||
    studioOpen ||
    !!commentsState.showComments ||
    !!shareToVideo ||
    !!viewersVideoId ||
    seriesOpen ||
    !!download;

  // --------------------------------------------------
  // FLUX VIDÉO ET DÉTECTION DE LA VIDÉO ACTIVE
  // Gestionnaire de lecture UNIQUE : l'observateur ci-dessous décide
  // quelle publication est active ; aucun autre code ne lance de lecture
  // de sa propre initiative.
  // --------------------------------------------------

  const overlayOpenRef = useRef(false);
  overlayOpenRef.current = overlayOpen;

  const rootRef = useRef(null);
  const scrollRef = useRef(null);
  const progressRef = useRef(null);
  const slideRefs = useRef({});
  const ratiosRef = useRef({});
  const [activeId, setActiveId] = useState(null);
  activeIdForPublishRef.current = activeId;
  const [sharedVideoId, setSharedVideoId] = useState(() =>
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("video")
      : null
  );
  const [hashtagPageTag, setHashtagPageTag] = useState(null);

  useEffect(() => {
    const tag = String(initialHashtag || "").replace(/^#/, "").trim().normalize("NFC").toLowerCase();
    if (!tag) return;
    setHashtagPageTag(tag);
    onHashtagOpened?.();
  }, [initialHashtag, onHashtagOpened]);

  useEffect(() => {
    if (sharedVideoId) setMode("newest");
  }, [sharedVideoId, setMode]);

  useEffect(() => {
    const onSharedLink = (event) => {
      const videoId = new URLSearchParams(event.detail?.search || "").get("video");
      if (!videoId) return;
      setSharedVideoId(videoId);
      loadVideos({ sharedVideoId: videoId });
    };
    window.addEventListener("baaro:open-shared-link", onSharedLink);
    return () => window.removeEventListener("baaro:open-shared-link", onSharedLink);
  }, [loadVideos]);

  // Toujours la dernière valeur, utilisable dans les écouteurs d'événements.
  const activeIdRef = useRef(null);
  activeIdRef.current = activeId;
  const userIdRef = useRef(user?.id || null);
  userIdRef.current = user?.id || null;

  const mutedRef = useRef(playback.muted);
  mutedRef.current = playback.muted;

  const toggleMuteRef = useRef(playback.toggleMute);
  toggleMuteRef.current = playback.toggleMute;

  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  // Vidéo à relancer quand l'application / l'onglet redevient visible.
  const resumeIdRef = useRef(null);
  const feedVisibleRef = useRef(true);
  const lastAutoplayRef = useRef(null);
  const soundHintShownRef = useRef(false);

  // Clé stable : ne change que si la liste des publications change vraiment
  // (et non à chaque like ou commentaire), pour ne pas relancer les effets.
  const feedKey = visibleVideos.map((video) => String(video.id)).join("|");

  // Temps de visionnage : à chaque changement de vidéo active, on enregistre la
  // part regardée de la précédente. Placé avant le `if (loading)` (règle des Hooks).
  const visibleVideosRef = useRef(visibleVideos);
  visibleVideosRef.current = visibleVideos;
  const prevActiveRef = useRef(null);
  useEffect(() => {
    const prev = prevActiveRef.current;
    prevActiveRef.current = activeId;
    if (prev == null || String(prev) === String(activeId)) return;
    const video = visibleVideosRef.current.find(
      (v) => String(v.id) === String(prev)
    );
    if (video) recordWatch(
      video,
      playback.maxRatioRef.current[String(prev)],
      userIdRef.current,
      playback.watchedSecondsRef.current[String(prev)]
    );
  }, [activeId]);

  // La dernière vidéo regardée compte aussi quand on quitte l'écran ou l'application.
  useEffect(() => {
    const flush = () => {
      const id = String(activeIdForPublishRef.current);
      const video = visibleVideosRef.current.find((v) => String(v.id) === id);
      if (video) recordWatch(
        video,
        playback.maxRatioRef.current[id],
        userIdRef.current,
        playback.watchedSecondsRef.current[id]
      );
    };
    const onHidden = () => { if (document.hidden) flush(); };
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      flush();
    };
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (
      !sharedVideoId ||
      !visibleVideos.some((video) => String(video.id) === String(sharedVideoId))
    ) return undefined;
    const node = slideRefs.current[String(sharedVideoId)];
    if (!node) return undefined;
    const frame = window.requestAnimationFrame(() => {
      node.scrollIntoView({ behavior: "auto", block: "start" });
      if (url.searchParams.get("comments") === "1") commentsState.openComments(sharedVideoId);
      url.searchParams.delete("comments");
      url.searchParams.delete("video");
      window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
      setSharedVideoId(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [feedKey, sharedVideoId, visibleVideos]);

  useEffect(() => {
    if (
      !sharedVideoId ||
      loading ||
      loadError ||
      videos.some((video) => String(video.id) === String(sharedVideoId))
    ) return;

    const url = new URL(window.location.href);
    url.searchParams.delete("video");
    window.history.replaceState(
      window.history.state,
      document.title,
      `${url.pathname}${url.search}${url.hash}`
    );
    setSharedVideoId(null);
    showToast("Cette vidéo n’est pas accessible ou a été supprimée.", "error");
  }, [sharedVideoId, loading, loadError, videos, showToast]);

  useEffect(() => {
    if (historyTargetId == null) return;
    const node = slideRefs.current[String(historyTargetId)];
    if (!node) return;
    node.scrollIntoView({ behavior: "smooth", block: "start" });
    setHistoryTargetId(null);
  }, [feedKey, historyTargetId]);

  const activeVideo =
    activeId == null
      ? null
      : visibleVideos.find(
          (video) => String(video.id) === String(activeId)
        ) || null;

  useEffect(() => {
    commentsState.watchVideo(activeId);
  }, [activeId]);

  // Une photo n'a pas de lecture : elle compte comme vue après 2 s à l'écran
  const activeIsImage = Boolean(activeVideo && isImageVideo(activeVideo));
  useEffect(() => {
    if (activeId == null || !activeIsImage) return undefined;
    const timer = window.setTimeout(() => {
      if (document.visibilityState === "visible") playback.registerView?.(activeId);
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [activeId, activeIsImage]); // eslint-disable-line react-hooks/exhaustive-deps

  // Série (parties) de la vidéo active : « Partie N/M » + enchaînement.
  const seriesData = useSeriesParts(activeVideo?.playlist_id || null);
  const seriesPosition = seriesData
    ? getSeriesPosition(seriesData.parts, activeVideo?.id)
    : null;
  const seriesNextId = seriesPosition?.nextId ?? null;

  const getElement = (id) =>
    id == null ? null : playback.videoRefs?.current?.[id] || null;

  // Lecture sûre : si le navigateur refuse la lecture avec le son
  // (politique d'autoplay), on relance en muet au lieu de rester figé.
  const safePlay = (element) => {
    if (!element) return;

    const promise = element.play?.();

    promise?.catch?.((error) => {
      if (error?.name !== "NotAllowedError" || element.muted) return;

      element.muted = true;
      element.play().catch(() => {});

      if (!mutedRef.current) toggleMuteRef.current?.();

      if (!soundHintShownRef.current) {
        soundHintShownRef.current = true;
        showToastRef.current?.(
          "Son coupé par le navigateur — touchez 🔊 pour l'activer",
          "info"
        );
      }
    });
  };

  const pauseAll = () => {
    const refs = playback.videoRefs?.current || {};

    Object.entries(refs).forEach(([id, element]) => {
      if (!element) return;

      if (
        String(id) === String(activeIdRef.current) &&
        !element.paused
      ) {
        resumeIdRef.current = id;
      }

      element.pause();
    });
  };

  const resumeActive = () => {
    if (!feedVisibleRef.current || document.hidden || overlayOpenRef.current) return;

    const id = resumeIdRef.current;
    if (id == null) return;

    resumeIdRef.current = null;
    safePlay(getElement(id));
  };

  const goToOffset = (currentId, delta) => {
    if (currentId == null) return false;

    const index = visibleVideos.findIndex(
      (video) => String(video.id) === String(currentId)
    );

    if (index === -1) return false;

    const target = visibleVideos[index + delta];

    if (!target) return false;

    // Plein écran natif = lié à UN élément <video>.
    // On doit en sortir avant de changer de slide, sinon l'ancien
    // élément (souvent démonté / sans frames) reste affiché → écran noir.
    if (typeof document !== "undefined" && document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }

    slideRefs.current[String(target.id)]?.scrollIntoView({
      behavior: reducedMotion ? "auto" : "smooth",
      block: "start",
    });

    return true;
  };

  // Saute à une vidéo précise (partie d'une série) : dans le fil si elle y est,
  // sinon via le mécanisme de lien partagé qui l'injecte en tête.
  const goToVideoId = (videoId) => {
    if (videoId == null) return false;

    if (typeof document !== "undefined" && document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }

    const slide = slideRefs.current[String(videoId)];

    if (slide) {
      slide.scrollIntoView({
        behavior: reducedMotion ? "auto" : "smooth",
        block: "start",
      });
      return true;
    }

    window.dispatchEvent(
      new CustomEvent("baaro:open-shared-link", {
        detail: { search: `?video=${encodeURIComponent(String(videoId))}` },
      })
    );
    return true;
  };

  const goToNext = (currentId) => goToOffset(currentId, 1);
  const goToPrevious = (currentId) => goToOffset(currentId, -1);

  // Pause / reprise de la vidéo active (directement sur l'élément).
  const toggleActivePlayback = () => {
    if (activeId == null) return;

    const element = getElement(activeId);

    if (element) {
      if (element.paused) safePlay(element);
      else element.pause();
      return;
    }

    playback.togglePlay?.(activeId);
  };

  const pauseActive = () => {
    getElement(activeId)?.pause();
  };

  const resumeActiveVideo = () => {
    safePlay(getElement(activeId));
  };

  const muteActive = () => {
    if (!playback.muted) playback.toggleMute();
  };

  const unmuteActive = () => {
    if (playback.muted) playback.toggleMute();
  };

  // Un seul like par commande mains libres.
  const likeActiveVideo = (videoId) => {
    const targetId = videoId ?? activeId;

    if (targetId == null) return;

    if (likedMap[targetId]) return;

    const likeHandler =
      videoActions.handleLike || videoActions.toggleLike;

    likeHandler?.(targetId);
  };

  const openActiveComments = (videoId) => {
    const targetId = videoId ?? activeId;

    if (targetId == null) return;

    commentsState.openComments(targetId);
  };

  const toggleActiveFullscreen = (videoId) => {
    const targetId = videoId ?? activeId;

    if (targetId == null) return;

    playback.toggleFullscreen(targetId);
  };

  // Réglages rapides (barre du haut)
  const cycleSpeed = () => {
    const index = SPEEDS.indexOf(settings.speed);
    const next = SPEEDS[(index + 1) % SPEEDS.length];

    updateSettings({ speed: next });
    showToast(`Vitesse ×${next}`, "info");
  };

  const cycleDataSaver = () => {
    const next = SAVER_NEXT[settings.dataSaver] || "auto";

    updateSettings({ dataSaver: next });
    showToast(`Économie de données : ${SAVER_LABEL[next]}`, "info");
  };

  // Raccourcis clavier (ordinateur) : toujours la dernière version du gestionnaire.
  const keyHandlerRef = useRef(() => {});

  keyHandlerRef.current = (event) => {
    if (
      overlayOpen ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      isTypingTarget(event.target)
    ) {
      return;
    }

    switch (event.key) {
      case "ArrowDown":
      case "j":
        event.preventDefault();
        goToNext(activeIdRef.current);
        break;
      case "ArrowUp":
      case "k":
        event.preventDefault();
        goToPrevious(activeIdRef.current);
        break;
      case " ":
        event.preventDefault();
        toggleActivePlayback();
        break;
      case "m":
        toggleMuteRef.current?.();
        break;
      case "l":
        likeActiveVideo();
        break;
      case "c":
        openActiveComments();
        break;
      case "f":
        toggleActiveFullscreen();
        break;
      default:
    }
  };

  useEffect(() => {
    const handleKeyDown = (event) => keyHandlerRef.current(event);

    window.addEventListener("keydown", handleKeyDown);

    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Identifier la publication visible à au moins 60 %
  // et couper immédiatement celles qui sortent de l'écran.
  // C'est le SEUL observateur qui décide de la vidéo active.
  useEffect(() => {
    const root = scrollRef.current;

    if (!root || visibleVideos.length === 0) {
      setActiveId(null);
      return undefined;
    }

    ratiosRef.current = {};

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const id = entry.target.dataset.videoId;

          ratiosRef.current[id] = entry.isIntersecting
            ? entry.intersectionRatio
            : 0;

          // Presque sortie de l'écran : on coupe tout de suite.
          // (Pause seulement : la source est gérée par loadMode dans VideoCard.)
          if (entry.intersectionRatio < 0.3) {
            playback.videoRefs?.current?.[id]?.pause();
          }
        });

        let bestId = null;
        let bestRatio = 0;

        Object.entries(ratiosRef.current).forEach(([id, ratio]) => {
          if (ratio >= 0.6 && ratio > bestRatio) {
            bestId = id;
            bestRatio = ratio;
          }
        });

        // Entre deux vidéos (défilement), on garde l'active : sinon les cartes
        // se démontent et l'écran devient noir.
        if (bestId) setActiveId(bestId);
      },
      {
        root,
        threshold: [0, 0.3, 0.6, 1],
      }
    );

    Object.values(slideRefs.current).forEach((node) => {
      if (node) observer.observe(node);
    });

    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feedKey, loading]);

  // Lire la vidéo active et mettre toutes les autres en pause.
  useEffect(() => {
    // Pendant un rechargement le fil est démonté : la vidéo devra redémarrer.
    if (loading) {
      lastAutoplayRef.current = null;
      return;
    }

    if (activeId == null) return;

    const refs = playback.videoRefs?.current || {};

    // Suspendre toutes les vidéos quand une fenêtre est ouverte.
    if (overlayOpen) {
      Object.values(refs).forEach((element) => element?.pause?.());
      resumeIdRef.current = String(activeId);
      return;
    }

    // Reprendre la vidéo active après fermeture de la fenêtre.
    if (resumeIdRef.current != null) {
      const resumeId = String(resumeIdRef.current);
      resumeIdRef.current = null;
      if (resumeId === String(activeId)) {
        const element = refs[resumeId];
        if (element) {
          element.playbackRate = settings.speed;
          safePlay(element);
          lastAutoplayRef.current = String(activeId);
          return;
        }
      }
    }

    const changed = lastAutoplayRef.current !== String(activeId);
    let foundActive = false;

    Object.entries(refs).forEach(([id, element]) => {
      if (!element) return;

      if (String(id) === String(activeId)) {
        foundActive = true;
        element.playbackRate = settings.speed;

        // Lecture automatique seulement au changement de vidéo :
        // une pause volontaire n'est pas annulée par un simple like.
        if (!changed) return;

        if (!feedVisibleRef.current || document.hidden) {
          resumeIdRef.current = id;
          return;
        }

        // Si le src vient d'être posé (passage preload/none → active),
        // s'assurer que le navigateur charge bien les frames.
        if (!element.getAttribute("src") && element.dataset?.id) {
          // src géré par React via loadMode ; on force un load si vide
        }
        if (element.readyState === 0 && element.src) {
          try {
            element.load();
          } catch {
            /* ignore */
          }
        }

        if (element.ended) {
          element.currentTime = 0;
        } else {
          // Reprise de lecture : on repart là où l'utilisateur s'était arrêté.
          const resumeAt = () => {
            const time = getResumePosition(id, element.duration);
            if (time > 0) element.currentTime = time;
          };

          if (element.readyState >= 1) resumeAt();
          else
            element.addEventListener("loadedmetadata", resumeAt, {
              once: true,
            });
        }

        // Attendre d'avoir des données décodables avant play (évite écran noir)
        const tryPlay = () => {
          if (
            String(activeIdRef.current) !== String(id) ||
            overlayOpenRef.current ||
            !element.paused
          ) return;
          safePlay(element);
        };
        if (element.readyState >= 2) {
          tryPlay();
        } else {
          const onReady = () => {
            element.removeEventListener("loadeddata", onReady);
            element.removeEventListener("canplay", onReady);
            tryPlay();
          };
          element.addEventListener("loadeddata", onReady, { once: true });
          element.addEventListener("canplay", onReady, { once: true });
          // Filet de sécurité si les events ne partent pas
          setTimeout(tryPlay, 400);
        }
      } else {
        element.pause();
      }
    });

    // On ne mémorise la vidéo qu'une fois son élément réellement trouvé :
    // sinon une carte montée en retard ne démarrerait jamais.
    if (foundActive) {
      lastAutoplayRef.current = String(activeId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, feedKey, overlayOpen, loading]);

  // Reprise de lecture : mémorise la position de la vidéo active
  // (toutes les 2 s, à la pause, au changement de vidéo, et la supprime à la fin).
  useEffect(() => {
    if (activeId == null) return undefined;
    if (activeVideo && isImageVideo(activeVideo)) return undefined;

    const element = getElement(activeId);

    if (!element) return undefined;

    let lastSave = 0;

    const save = () => {
      // Métadonnées pas encore chargées : la position serait fausse (0).
      if (element.readyState < 1) return;
      saveResumePosition(activeId, element.currentTime, element.duration);
    };

    const handleTime = () => {
      const now = Date.now();

      if (now - lastSave >= 2000) {
        lastSave = now;
        save();
      }
    };

    const handleEnded = () => clearResumePosition(activeId);

    element.addEventListener("timeupdate", handleTime);
    element.addEventListener("pause", save);
    element.addEventListener("ended", handleEnded);

    return () => {
      element.removeEventListener("timeupdate", handleTime);
      element.removeEventListener("pause", save);
      element.removeEventListener("ended", handleEnded);
      save();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, feedKey]);

  // Vitesse de lecture.
  useEffect(() => {
    const element = getElement(activeId);

    if (element) element.playbackRate = settings.speed;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, feedKey, settings.speed]);

  // Pause quand l'application passe en arrière-plan ou que le flux n'est plus affiché.
  useEffect(() => {
    const handleVisibility = () => {
      if (document.hidden) pauseAll();
      else resumeActive();
    };

    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      document.removeEventListener(
        "visibilitychange",
        handleVisibility
      );
      pauseAll();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Le composant peut rester monté sous un autre onglet : on coupe alors la lecture.
  useEffect(() => {
    const node = rootRef.current;

    if (!node) return undefined;

    const observer = new IntersectionObserver(
      ([entry]) => {
        feedVisibleRef.current = entry.isIntersecting;

        if (entry.isIntersecting) resumeActive();
        else pauseAll();
      },
      { threshold: 0.1 }
    );

    observer.observe(node);

    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);

  // Fin de vidéo : suivante (lecture continue) ou boucle.
  useEffect(() => {
    if (activeId == null) return undefined;

    const element = getElement(activeId);

    if (!element) return undefined;

    element.loop = !settings.autoNext && !seriesNextId;

    const handleEnded = () => {
      // Série : la partie suivante passe avant la vidéo suivante du fil.
      if (seriesNextId && goToVideoId(seriesNextId)) return;

      if (!goToNext(activeId)) {
        element.currentTime = 0;
        safePlay(element);
      }
    };

    element.addEventListener("ended", handleEnded);

    return () => {
      element.removeEventListener("ended", handleEnded);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, feedKey, settings.autoNext, seriesNextId]);

  // Images : six secondes puis suivante. Le minuteur est suspendu
  // tant qu'un panneau (commentaires, studio, publication…) est ouvert.
  useEffect(() => {
    if (activeId == null || !settings.autoNext || overlayOpen) {
      return undefined;
    }

    if (!activeVideo || !isImageVideo(activeVideo)) {
      return undefined;
    }

    const timer = setTimeout(() => {
      if (feedVisibleRef.current && !document.hidden) {
        goToNext(activeId);
      }
    }, IMAGE_DURATION_MS);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, feedKey, settings.autoNext, overlayOpen]);

  // Barre de progression (modifiée directement dans le DOM : aucun re-rendu).
  useEffect(() => {
    const bar = progressRef.current;

    if (!bar) return undefined;

    bar.style.transition = "none";
    bar.style.transform = "scaleX(0)";

    if (activeId == null) return undefined;

    if (activeVideo && isImageVideo(activeVideo)) {
      if (!settings.autoNext || overlayOpen) return undefined;

      void bar.offsetWidth; // force le recalcul avant l'animation
      bar.style.transition = `transform ${IMAGE_DURATION_MS}ms linear`;
      bar.style.transform = "scaleX(1)";

      return () => {
        bar.style.transition = "none";
        bar.style.transform = "scaleX(0)";
      };
    }

    const element = getElement(activeId);

    if (!element) return undefined;

    const update = () => {
      if (element.duration > 0) {
        bar.style.transform = `scaleX(${Math.min(
          1,
          element.currentTime / element.duration
        )})`;
      }
    };

    bar.style.transition = "transform 250ms linear";
    element.addEventListener("timeupdate", update);
    update();

    return () => element.removeEventListener("timeupdate", update);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, feedKey, settings.autoNext, overlayOpen, loading]);

  // Économie de données : seule la vidéo active est chargée en entier.
  // La suivante n'est préchargée (métadonnées) que si le réseau le permet.
  const activeIndex = Math.max(
    0,
    visibleVideos.findIndex(
      (video) => String(video.id) === String(activeId)
    )
  );

  // Pagination : charger la page suivante quand on approche de la fin.
  // Doit rester AVANT le return anticipé (règle des Hooks, React #310).
  useEffect(() => {
    // Après une erreur, on attend « Réessayer » (sinon requêtes en boucle).
    if (!hasMore || loadingMore || loading || friendsLoading || loadError) return;

    // Le fil Amis parcourt les pages jusqu'à trouver des vidéos d'amis.
    if (mode === "friends" && friends.length > 0 && visibleVideos.length < 4) {
      loadMore();
      return;
    }

    if (visibleVideos.length === 0 || activeIndex < 0) return;

    // En économie de données, retarder le chargement de la page suivante.
    const loadAhead = dataSaverActive ? 2 : 4;
    if (activeIndex >= visibleVideos.length - loadAhead) loadMore();
  }, [activeIndex, visibleVideos.length, hasMore, loadingMore, loading, loadMore, mode, friends.length, friendsLoading, videos.length, dataSaverActive, loadError]);

  if (hashtagPageTag) {
    return (
      <HashtagPage
        tag={hashtagPageTag}
        onBack={() => setHashtagPageTag(null)}
        onOpenVideo={(row) => {
          const videoId = row?.video_id;
          if (!videoId) return;
          const url = new URL(window.location.href);
          url.searchParams.set("video", String(videoId));
          window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
          window.dispatchEvent(new CustomEvent("baaro:open-shared-link", { detail: { search: url.search } }));
          setHashtagPageTag(null);
        }}
      />
    );
  }

  if (loading) {
    return <FeedLoading />;
  }


  const getLoadMode = (index) => {
    if (index === activeIndex) return "active";
    if (index === activeIndex + 1 && !dataSaverActive) return "preload";
    // La précédente reste en mémoire : revenir en arrière ne recharge pas tout.
    if (index === activeIndex - 1 && !dataSaverActive) return "keep";
    return "none";
  };

  const saverActiveStyle = dataSaverActive
    ? "border-baaro-teal/40"
    : "border-white/20";

  return (
    <div
      ref={rootRef}
      className="relative flex h-screen w-full flex-col overflow-hidden bg-[var(--baaro-bg,#000)]"
      style={{ height: "calc(100dvh - var(--baaro-nav-h, 0px))", paddingTop: "calc(4.5rem + env(safe-area-inset-top, 0px))" }}
    >
      {/* Barre de progression de la publication active */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-[75] h-[3px] bg-white/10">
        <div
          ref={progressRef}
          className="h-full origin-left bg-baaro-gold"
          style={{ transform: "scaleX(0)" }}
        />
      </div>

      <FeedHeader
        onExit={onExit}
        muted={playback.muted}
        onToggleMute={playback.toggleMute}
        onOpenUpload={openUpload}
        onOpenStudio={() => setStudioOpen(true)}
        mode={mode}
        setMode={setMode}
        showModeSwitcher
        headerActions={(
          <>
            <button
              type="button"
              onClick={onOpenSearch}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white shadow-lg backdrop-blur-md transition hover:bg-black/65 active:scale-95"
              aria-label={tr('ui.rechercher_2')}
              title={tr('ui.rechercher_2')}
            >
              <Search size={18} />
            </button>
            <button
              type="button"
              onClick={onOpenNotifications}
              className="relative flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white shadow-lg backdrop-blur-md transition hover:bg-black/65 active:scale-95"
              aria-label={notificationCount > 0 ? `Notifications, ${notificationCount} non lues` : tr('ui.notifications')}
              title={tr('ui.notifications')}
            >
              <Bell size={18} />
              {notificationCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-baaro-gold px-1 text-[10px] font-bold text-black">
                  {notificationCount > 99 ? "99+" : notificationCount}
                </span>
              )}
            </button>
          </>
        )}
        extraActions={(
          <>
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              className="flex h-9 items-center gap-2 rounded-xl bg-white/10 px-3 text-sm font-bold text-white hover:bg-white/20"
              aria-label={tr('ui.ouvrir_lhistorique_video')}
            >
              <History size={16} />
              {tr('ui.historique')}
            </button>
            <button
              type="button"
              onClick={() => setSuggestionsOpen(true)}
              className="flex h-9 items-center gap-2 rounded-xl bg-white/10 px-3 text-sm font-bold text-white hover:bg-white/20"
              aria-label={tr('ui.comptes_a_decouvrir')}
            >
              <Users size={16} />
              {tr('ui.comptes')}
            </button>
            <button
              type="button"
              onClick={() => setInsightsOpen(true)}
              className="flex h-9 items-center gap-2 rounded-xl bg-white/10 px-3 text-sm font-bold text-white hover:bg-white/20"
              aria-label={tr('ui.ouvrir_les_statistiques_createur')}
            >
              <BarChart3 size={16} />
              Stats
            </button>
            <HandsFreeControls
          triggerInHeader={true}
        activeVideoId={activeId}
        isPlaying={!!activeId && playback.playingId === activeId}
        isMuted={playback.muted}
        onNext={() => goToNext(activeId)}
        onPrevious={() => goToPrevious(activeId)}
        onLike={likeActiveVideo}
        onTogglePlayback={toggleActivePlayback}
        onPause={pauseActive}
        onResume={resumeActiveVideo}
        onToggleMute={playback.toggleMute}
        onMute={muteActive}
        onUnmute={unmuteActive}
        onOpenComments={openActiveComments}
        onToggleFullscreen={toggleActiveFullscreen}
        />

            <button
              type="button"
              onClick={cycleSpeed}
              className="flex h-9 items-center gap-1 rounded-full border border-white/20 bg-black/40 px-2.5 text-xs font-bold text-white shadow-lg backdrop-blur-xl transition-all hover:bg-black/60 active:scale-95"
              aria-label={`Vitesse de lecture ×${settings.speed}`}
              title={tr('ui.vitesse_de_lecture')}
            >
              <Gauge size={14} />
              <span>×{settings.speed}</span>
            </button>

            <button
              type="button"
              onClick={cycleDataSaver}
              className={`flex h-9 w-9 items-center justify-center rounded-full border bg-black/40 shadow-lg backdrop-blur-xl transition-all hover:bg-black/60 active:scale-95 ${saverActiveStyle}`}
              aria-label={`Économie de données : ${
                SAVER_LABEL[settings.dataSaver]
              }`}
              title={`Économie de données : ${
                SAVER_LABEL[settings.dataSaver]
              }${dataSaverActive ? " (active)" : ""}`}
            >
              <Leaf size={16} />
            </button>

            {activeVideo && user?.id &&
              (activeVideo.author_id || activeVideo.user_id || activeVideo.profiles?.id) === user.id && (
              <button
                type="button"
                onClick={() => actions.handleDelete(activeVideo.id)}
                className="flex h-9 items-center gap-2 rounded-xl bg-white/10 px-3 text-sm font-bold !text-[var(--baaro-danger)] hover:bg-[var(--baaro-danger-glow)]"
                aria-label={tr('ui.supprimer_cette_video')}
              >
                <Trash2 size={16} />
                {tr('ui.supprimer')}
              </button>
            )}
          </>
        )}
      />

      {/* Flux vertical plein écran */}
      <style>{`.baaro-noscroll{scrollbar-width:none;-ms-overflow-style:none}.baaro-noscroll::-webkit-scrollbar{display:none;width:0;height:0}`}</style>
      <div
        ref={scrollRef}
        className="baaro-noscroll h-full w-full snap-y snap-mandatory overflow-y-scroll overscroll-contain bg-black"
        style={{ WebkitOverflowScrolling: "touch", scrollbarWidth: "none" }}
      >
        {loadError && videos.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <FeedError
              message={loadError}
              onRetry={loadVideos}
            />
          </div>
        ) : visibleVideos.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <FeedEmpty onPublish={openUpload} />
          </div>
        ) : (
          <>
          {loadError && (
            <div className="sticky top-2 z-30 mx-3 mt-2 rounded-xl bg-black/85 p-3 text-center text-sm text-white">
              <p>{loadError}</p>
              <button
                type="button"
                onClick={() => (hasMore ? loadMore() : loadVideos())}
                className="mt-2 rounded-lg bg-white px-3 py-1 font-bold text-black"
              >
                {tr('ui.reessayer')}
              </button>
            </div>
          )}
          {visibleVideos.map((video, index) => {
            const mounted =
              Math.abs(index - activeIndex) <= RENDER_WINDOW;

            return (
              <div
                key={video.id}
                ref={(node) => {
                  const id = String(video.id);

                  if (node) {
                    slideRefs.current[id] = node;
                  } else {
                    delete slideRefs.current[id];
                  }
                }}
                data-video-id={String(video.id)}
                className="relative h-full w-full shrink-0 snap-start snap-always overflow-hidden bg-black"
              >
                {mounted && (
                  <VideoCard
                    video={video}
                    sound={getVideoSound(video)}
                    liked={!!likedMap[video.id]}
                    user={user}
                    playback={playback}
                    actions={actions}
                    isActive={
                      String(video.id) === String(activeId)
                    }
                    loadMode={getLoadMode(index)}
                    dataSaver={dataSaverActive}
                    hideVolumeControl
                    series={
                      seriesPosition &&
                      String(video.id) === String(activeId)
                        ? {
                            title: seriesData.title,
                            number: seriesPosition.number,
                            total: seriesPosition.total,
                          }
                        : null
                    }
                    onOpenSeries={() => setSeriesOpen(true)}
                    onShowViewers={() =>
                      setViewersVideoId(video.id)
                    }
                    videoWidgetRequest={
                      videoWidgetRequest &&
                      videoWidgetRequest.videoId === String(video.id)
                        ? videoWidgetRequest
                        : null
                    }
                    onVideoWidgetRequestHandled={clearVideoWidgetRequest}
                    onMenuOpenChange={setActiveCardMenuOpen}
                  />
                )}
                {String(video.id) === String(activeId) && !isImageVideo(video) && (
                  <FloatingVideoComments
                    comments={commentsState.comments[String(video.id)] || []}
                    total={commentsState.meta[String(video.id)]?.total || video.comments_count || 0}
                    isPlaying={String(playback.playingId) === String(video.id)}
                    hidden={overlayOpen}
                    userId={user?.id || null}
                    sending={commentsState.sending}
                    onQuickReply={(comment, payload) =>
                      commentsState.sendComment(payload?.voice || null, {
                        videoId: String(video.id),
                        parentId: comment.id,
                        text: payload?.text || "",
                      })
                    }
                    onOpen={(comment, options = {}) => {
                      void commentsState.openComments(video.id).then(() => {
                        if (options.reply && comment?.id) {
                          commentsState.setReplyTo({
                            id: comment.id,
                            handle: comment.profiles?.handle?.replace(/^@/, "") || "membre",
                          });
                        }
                      });
                    }}
                  />
                )}
              </div>
            );
          })}
          </>
        )}
      </div>

      {/* Bouton flottant déplaçable : créer une vidéo */}
      <CreateVideoFab
        onClick={openUpload}
        onCreatePoll={() => requestVideoWidget("poll")}
        onAddProduct={() => requestVideoWidget("product")}
        hidden={overlayOpen}
      />

      {/* Préparation du téléchargement */}
      {download && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/80 p-6">
          <div role="dialog" aria-label={tr('ui.telechargement')} className="w-full max-w-xs rounded-3xl border border-white/10 bg-zinc-950 p-5 text-center text-white">
            <p className="font-black">{tr('ui.preparation_avec_la_signature_baaro')}</p>
            <p className="mt-1 text-xs text-white/60">{tr('ui.garde_lapplication_ouverte_duree_celle_d')}</p>
            <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/10">
              <div className="h-full bg-baaro-gold" style={{ width: `${download.progress}%` }} />
            </div>
            <p className="mt-1 text-xs">{download.progress}%</p>
            <button type="button" onClick={cancelDownload} className="mt-4 w-full rounded-xl bg-white/10 py-2.5 text-sm font-bold">
              {tr('ui.annuler')}
            </button>
          </div>
        </div>
      )}

      {/* Commentaires */}
      {commentsState.showComments && (
        <CommentsSheet
          comments={
            commentsState.comments[
              commentsState.showComments
            ] || []
          }
          key={commentsState.showComments}
          total={commentsState.meta[commentsState.showComments]?.total}
          loading={commentsState.meta[commentsState.showComments]?.loading}
          loadError={commentsState.meta[commentsState.showComments]?.error}
          userId={user?.id || null}
          videoAuthorId={
            visibleVideos.find(
              (video) => String(video.id) === String(commentsState.showComments)
            )?.author_id || null
          }
          sending={commentsState.sending}
          onRetry={commentsState.reload}
          onLoadOlder={commentsState.loadOlder}
          onDelete={commentsState.deleteComment}
          onEdit={commentsState.editComment}
          onPin={commentsState.pinComment}
          sort={commentsState.sort}
          onSort={commentsState.setSort}
          hasMore={commentsState.meta[commentsState.showComments]?.hasMore}
          onOpenProfile={(profileId) => {
            commentsState.closeComments();
            onOpenProfile?.(profileId);
          }}
          onOpenReply={async (comment) => {
            const videoId = await commentsState.findVideoReply(comment);
            if (!videoId) return;
            commentsState.closeComments();
            goToVideoId(videoId);
          }}
          newComment={commentsState.newComment}
          setNewComment={commentsState.setNewComment}
          replyTo={commentsState.replyTo}
          onReply={commentsState.setReplyTo}
          onSend={commentsState.sendComment}
          onClose={commentsState.closeComments}
          onReplyWithVideo={commentsState.replyWithVideo}
        />
      )}

      {/* Publication */}
      <UploadModal
        creator={creatorForModal}
        soundPicker={soundPicker}
        camera={camera}
        compression={compression}
        filter={filter}
        compressUploads={settings.compressUploads}
        onCompressChange={(value) =>
          updateSettings({ compressUploads: value })
        }
        studioFeatures={studioFeatures}
      />

      {/* Studio NextGen */}
      <VideoNextGenStudio
        open={studioOpen}
        onClose={() => setStudioOpen(false)}
        onCreate={handleStudioCreate}
        settings={settings}
        onSettingsChange={updateSettings}
        dataSaverActive={dataSaverActive}
      />

      {historyOpen && (
        <VideoActivityHistory
          user={user}
          onClose={() => setHistoryOpen(false)}
          onOpenVideo={(video) => {
            if (!video?.id) return;
            setVideos((current) => [
              video,
              ...current.filter((item) => String(item.id) !== String(video.id)),
            ]);
            setMode("newest");
            setHistoryTargetId(video.id);
            setHistoryOpen(false);
          }}
        />
      )}
      {insightsOpen && <CreatorInsights user={user} onClose={() => setInsightsOpen(false)} />}
      <VideoAccountSuggestions
        open={suggestionsOpen}
        onClose={() => setSuggestionsOpen(false)}
        userId={user?.id}
        onOpenProfile={onOpenProfile}
      />

      {/* Parties de la série */}
      {seriesOpen && seriesData && (
        <SeriesSheet
          title={seriesData.title}
          parts={seriesData.parts}
          currentId={activeId}
          onSelect={(videoId) => {
            setSeriesOpen(false);
            goToVideoId(videoId);
          }}
          onClose={() => setSeriesOpen(false)}
        />
      )}

      {/* Liste des spectateurs */}
      {viewersVideoId && (
        <EngagementList
          type="videoViews"
          targetId={viewersVideoId}
          ownerId={user?.id}
          viewerId={user?.id}
          onClose={() => setViewersVideoId(null)}
        />
      )}
      {shareToVideo && (
        <ShareVideoDialog
          video={shareToVideo}
          user={user}
          onClose={() => setShareToVideo(null)}
          onSelect={(recipient) => {
            const started = videoActions.handleShareToUser(shareToVideo, recipient);
            if (started) setShareToVideo(null);
            return started;
          }}
        />
      )}
    </div>
  );
}

export default VideosTab;
