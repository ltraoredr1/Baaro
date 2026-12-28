import { useRef, useState } from "react";
import { supabase } from "../../../supabaseClient.js";

// Lecture du flux : état (son, progression, erreurs) et actions sur les éléments.
// IMPORTANT : ce hook ne décide JAMAIS quelle vidéo joue. Le seul observateur
// (IntersectionObserver de VideosTab) choisit la vidéo active et lance/coupe la lecture.
export function useFeedPlayback({ visibleVideos } = {}) { // eslint-disable-line no-unused-vars
  const [playingId, setPlayingId] = useState(null);
  const [muted, setMuted] = useState(() => {
    try {
      const saved = localStorage.getItem("baaro:video-muted");
      if (saved === "false") return false;
      if (saved === "true") return true;
    } catch {}
    return false; // son activé par défaut
  });
  const [videoErrors, setVideoErrors] = useState({});
  const videoRefs = useRef({});
  const audioRefs = useRef({});
  const mutedRef = useRef(false);
  mutedRef.current = muted;
  const playingIdRef = useRef(null);
  playingIdRef.current = playingId;
  const viewedRef = useRef(new Set());

  const watchedRef = useRef({}); // secondes réellement lues, par vidéo
  const lastSampleRef = useRef({});
  const watchedRangesRef = useRef({});
  const maxRatioRef = useRef({}); // part réellement regardée (0..1), pour le classement

  const failuresRef = useRef({});

  // Enregistre une vue, une seule fois par vidéo.
  const registerView = (id) => {
    if (id == null) return;
    const key = String(id);
    if (viewedRef.current.has(key)) return;
    viewedRef.current.add(key);
    supabase.rpc("register_video_view", { p_video_id: key }).then(({ data, error }) => {
      // Le compteur affiché suit la réponse du serveur (une seule vue par jour et par personne)
      if (!error && data && Number.isFinite(Number(data.views))) {
        window.dispatchEvent(new CustomEvent("baaro:video-views", {
          detail: { id: key, views: Number(data.views) },
        }));
      }
      if (error) {
        // Trois essais au plus : pas d'appels en boucle (invité, vidéo retirée).
        failuresRef.current[key] = (failuresRef.current[key] || 0) + 1;
        if (failuresRef.current[key] < 3) viewedRef.current.delete(key);
        watchedRef.current[key] = 0;
        console.debug("view registration:", error.message);
      }
    });
  };

  const syncAudioTime = (videoEl, audio) => {
    if (!videoEl || !audio) return;
    let time = videoEl.currentTime || 0;
    if (Number.isFinite(audio.duration) && audio.duration > 0) time %= audio.duration;
    if (Math.abs((audio.currentTime || 0) - time) > 0.4) {
      try { audio.currentTime = time; } catch { /* métadonnées indisponibles */ }
    }
  };

  const playAudioFor = (id, videoEl) => {
    const key = String(id);
    const audio = audioRefs.current[key];

    // Une seule piste audio peut jouer à la fois dans le flux.
    Object.entries(audioRefs.current).forEach(([otherId, otherAudio]) => {
      if (otherId !== key && otherAudio && !otherAudio.paused) {
        otherAudio.pause();
      }
    });

    if (!audio) return;

    audio.muted = mutedRef.current;
    syncAudioTime(videoEl, audio);

    if (!mutedRef.current) {
      const result = audio.play();
      if (result && typeof result.catch === "function") {
        result.catch(() => {});
      }
    } else {
      audio.pause();
    }
  };

  const pause = (id) => {
    if (id == null) return;
    const key = String(id);
    const video = videoRefs.current[key];
    if (!video) return;
    video.pause();
    audioRefs.current[key]?.pause();
    setPlayingId((current) => (String(current) === key ? null : current));
  };

  const resume = (id) => {
    if (id == null) return;
    const key = String(id);
    const video = videoRefs.current[key];
    if (!video) return;
    video.play().then(() => {
      setPlayingId(key);
      playAudioFor(key, video);
    }).catch(() => {});
  };

  const togglePlay = (id) => {
    if (id == null) return;
    const video = videoRefs.current[String(id)];
    if (!video) return;
    if (video.paused) resume(id);
    else pause(id);
  };

  const setMutedExplicit = (nextMuted) => {
    const next = Boolean(nextMuted);
    mutedRef.current = next;
    setMuted(next);
    try {
      localStorage.setItem("baaro:video-muted", String(next));
    } catch {}
    Object.entries(videoRefs.current).forEach(([id, video]) => {
      if (video) video.muted = next || video.dataset.muteOriginal === "1";
      const audio = audioRefs.current[id];
      if (audio) {
        audio.muted = next;
        if (next) audio.pause();
      }
    });
    if (!next && playingIdRef.current != null) {
      const key = String(playingIdRef.current);
      const video = videoRefs.current[key];
      if (video && !video.paused) playAudioFor(key, video);
    }
  };

  const toggleMute = () => setMutedExplicit(!mutedRef.current);

  const toggleFullscreen = async (id) => {
    const video = videoRefs.current[String(id)];
    if (!video || typeof document === "undefined") return;

    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen?.();
        return;
      }

      // Attendre les premières images pour éviter un écran noir.
      if (video.readyState < 2 && video.src) {
        await new Promise((resolve) => {
          let timer;
          const done = () => {
            video.removeEventListener("loadeddata", done);
            video.removeEventListener("canplay", done);
            if (timer) clearTimeout(timer);
            resolve();
          };
          video.addEventListener("loadeddata", done, { once: true });
          video.addEventListener("canplay", done, { once: true });
          timer = setTimeout(done, 1200);
        });
      }

      // API vidéo standard.
      if (typeof video.requestFullscreen === "function") {
        try {
          await video.requestFullscreen();
          return;
        } catch {
          // Essayer les solutions de repli.
        }
      }

      // Ancienne API WebKit, notamment sur iOS.
      if (typeof video.webkitEnterFullscreen === "function") {
        try {
          video.webkitEnterFullscreen();
          return;
        } catch {
          // Essayer le conteneur.
        }
      }

      // Repli utile sur les WebView Android qui n'exposent pas
      // requestFullscreen directement sur l'élément vidéo.
      const container = video.closest?.("article") || video.parentElement;
      if (typeof container?.requestFullscreen === "function") {
        await container.requestFullscreen();
      }
    } catch {
      // Le navigateur ou la WebView peut refuser le plein écran.
    }
  };

  const resetWatchSample = (id) => {
    const key = String(id);
    const video = videoRefs.current[key];
    if (!video) {
      delete lastSampleRef.current[key];
      return;
    }
    lastSampleRef.current[key] = {
      time: Number(video.currentTime) || 0,
      wall: Date.now(),
    };
  };

  const handleTimeUpdate = (id, event) => {
    const video = event.currentTarget;
    const audio = audioRefs.current[id];
    if (audio && !video.paused) syncAudioTime(video, audio);

    const key = String(id);
    const mediaTime = Number(video.currentTime) || 0;
    const wallTime = Date.now();

    if (
      video.paused ||
      video.seeking ||
      (typeof document !== "undefined" && document.visibilityState !== "visible") ||
      !Number.isFinite(video.duration) ||
      video.duration <= 0
    ) {
      lastSampleRef.current[key] = { time: mediaTime, wall: wallTime };
      return;
    }

    const previous = lastSampleRef.current[key];
    lastSampleRef.current[key] = { time: mediaTime, wall: wallTime };
    if (!previous) return;

    const mediaDelta = mediaTime - previous.time;
    const wallDelta = (wallTime - previous.wall) / 1000;
    const rate = Math.max(0.25, Number(video.playbackRate) || 1);

    // Écarte les seeks, les retards de chargement et les écarts irréalistes.
    if (
      wallDelta <= 0 || wallDelta > 2.5 ||
      mediaDelta <= 0 || mediaDelta > wallDelta * rate + 0.35
    ) return;

    // Fusionne les intervalles déjà vus : revoir une portion ne la recompte pas.
    const ranges = [
      ...(watchedRangesRef.current[key] || []),
      [previous.time, mediaTime],
    ].sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const range of ranges) {
      const last = merged[merged.length - 1];
      if (last && range[0] <= last[1] + 0.15) {
        last[1] = Math.max(last[1], range[1]);
      } else {
        merged.push([range[0], range[1]]);
      }
    }
    watchedRangesRef.current[key] = merged;

    const uniqueWatched = merged.reduce((sum, range) => sum + range[1] - range[0], 0);
    watchedRef.current[key] = uniqueWatched;
    maxRatioRef.current[key] = Math.max(
      maxRatioRef.current[key] || 0,
      Math.min(1, uniqueWatched / video.duration),
    );

    const needed = Math.min(2, video.duration * 0.8);
    if (uniqueWatched >= needed) registerView(key);
  };

  return {
    videoRefs, audioRefs, playingId, setPlayingId, muted, setMutedExplicit,
    videoErrors, setVideoErrors, syncAudioTime, playAudioFor,
    pause, resume, togglePlay, toggleMute, toggleFullscreen, handleTimeUpdate,
    maxRatioRef, watchedSecondsRef: watchedRef, resetWatchSample, registerView,
  };
}
