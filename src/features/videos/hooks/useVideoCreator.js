import { userError } from "../../../lib/userError.js";
import { useEffect, useRef, useState } from "react";
import { useToast } from "../../../components/ToastContext.jsx";
import {
  discardUploadedMedia,
  uploadExternalMedia,
} from "../../../lib/externalMedia.js";
import {
  looksLikeVideo,
  uploadLargeVideo,
} from "../../../services/mediaService.js";
import { supabase } from "../../../supabaseClient.js";
import { translateMedia } from "../../../lib/translateApi.js";
import i18n, { translationLang } from "../../../../i18n.js";
import {
  addVideoToPlaylist,
  buildCollabPayload,
  createPlaylist,
  getPlaylistVideos,
  listMyPlaylists,
  registerVideoHashtags,
} from "../../../lib/videoEngagement.js";
import { MAX_PHOTO_BYTES, MAX_PHOTOS, TEXT_MAX } from "../constants.js";
import { withFilter } from "../filters/index.js";
import { formatTime } from "../utils/format.js";
import { insertVideo } from "../utils/videosApi.js";
import { clearPhotoDraft, loadPhotoDraft, savePhotoDraft } from "../lib/photoDraft.js";
import { insertStory } from "../../stories/api/storiesApi.js";
import { computeStoryExpiry } from "../../stories/lib/buildStoryPayloads.js";
import { callSocial } from "../../../lib/notifyInteraction.js";
import { clearSeriesCache } from "./useSeriesParts.js";
import { renderStitch } from "../utils/stitchRenderer.js";
import { renderVideoWithFilter } from "../utils/filterRender.js";
import {
  makePhotoDrawer,
  preparePhoto,
  makeScrollDrawer,
  makeTextDrawer,
  scrollDuration,
  textDurationMs,
  readDuration,
  renderToFile,
  makeCover,
  photoSecondsFor,
  photoTotalSeconds,
} from "../utils/videoRenderer.js";
import { useVoiceRecorder } from "./useVoiceRecorder.js";
import { withSignature } from "../utils/watermarkRender.js";

/**
 * Composeur vidéo + collab (stitch / duo / reply) + hashtags.
 */
export function useVideoCreator({
  user,
  studioFeatures = [],
  loadVideos,
  onRewardPoints,
  soundPicker,
  collab = null,
  onCollabConsumed,
  filter = null,
  onVideoPublished,
}) {
  const { showToast, showPointsReward } = useToast();
  const {
    selectedSound, muteOriginal, stopSoundPreview, resetSound,
    soundVolume, originalVolume,
  } = soundPicker;

  const [showUpload, setShowUpload] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState([]);
  const selectedFile = selectedFiles[0] || null; // compat
  const [previewUrl, setPreviewUrl] = useState("");
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadDescription, setUploadDescription] = useState("");
  const [allowDownload, setAllowDownload] = useState(false);
  const [pendingPoll, setPendingPoll] = useState(null); // { question, options }
  const [pendingProductIds, setPendingProductIds] = useState([]); // string[]
  const [createMode, setCreateMode] = useState("video");
  const [photoFiles, setPhotoFiles] = useState([]);
  const [photoSeconds, setPhotoSeconds] = useState(3);
  const [textContent, setTextContent] = useState("");
  const [textTheme, setTextTheme] = useState(0);
  const [textScroll, setTextScroll] = useState(false);
  const [textSpeed, setTextSpeed] = useState(150);
  const [textFont, setTextFont] = useState("modern");
  const [textAnimation, setTextAnimation] = useState("fade");
  const [textSeconds, setTextSeconds] = useState(0);
  const [textPhoto, setTextPhoto] = useState(null); // { url }
  const [photoTransition, setPhotoTransition] = useState("fade");
  const [photoFit, setPhotoFit] = useState("auto");
  const [photoMotion, setPhotoMotion] = useState("cinema");
  const [photoCaptionPos, setPhotoCaptionPos] = useState("bottom");
  const [soundStart, setSoundStart] = useState(0);
  const [photoTitle, setPhotoTitle] = useState("");
  const [endText, setEndText] = useState("");
  const [textColor, setTextColor] = useState("#ffffff");
  const [textSize, setTextSize] = useState(1);
  const [coverId, setCoverId] = useState(null);
  const [shareToStory, setShareToStory] = useState(false);
  const voice = useVoiceRecorder({ onError: (message) => showToast(message, "error") });
  const [generating, setGenerating] = useState(false);
  const [generateProgress, setGenerateProgress] = useState(0);
  const [generated, setGenerated] = useState(false);
  const [bakedAudio, setBakedAudio] = useState(false);
  const [generatedSeconds, setGeneratedSeconds] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [filterRendering, setFilterRendering] = useState(false);
  const [stitching, setStitching] = useState(false);
  // Étapes d'une publication : "uploading" (envoi du fichier) → "creating" (ligne vidéo)
  // → "metadata" (hashtags, réponse) → "done" (entièrement finalisée). null = au repos.
  const [publishStage, setPublishStage] = useState(null);
  const uploadAbortRef = useRef(null);
  const generateAbortRef = useRef(null);
  useEffect(() => () => generateAbortRef.current?.abort(), []);
  const uploadLockRef = useRef(false);
  const [allowRemix, setAllowRemix] = useState(true);
  const [allowDuet, setAllowDuet] = useState(true);
  // Aperçu du Stitch : le montage est gardé pour ne pas le refaire à la publication.
  const [stitchPreview, setStitchPreview] = useState(null);
  const [previewProgress, setPreviewProgress] = useState(null);
  const previewAbortRef = useRef(null);
  const cancelRequestedRef = useRef(false);

  // Série (parties) : "none" | "new" | "existing".
  const [seriesMode, setSeriesMode] = useState("none");
  const [seriesTitle, setSeriesTitle] = useState("");
  const [seriesId, setSeriesId] = useState("");
  const [mySeries, setMySeries] = useState([]);

  const photoInputRef = useRef(null);
  const photoSessionRef = useRef(0);
  const bakedSoundRef = useRef(null);
  // Valeur à jour pour la reprise du brouillon, qui arrive après coup.
  const soundRef = useRef(selectedSound);
  soundRef.current = selectedSound;
  const previewVideoRef = useRef(null);
  const previewAudioRef = useRef(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  // Séries existantes de l'auteur, chargées à l'ouverture de la fenêtre.
  useEffect(() => {
    if (!showUpload || !user) return undefined;
    let cancelled = false;
    listMyPlaylists()
      .then((rows) => {
        if (!cancelled) setMySeries(rows.filter((row) => row.is_series !== false));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showUpload, user]);

  // Préremplir le titre si réponse / stitch / duo
  useEffect(() => {
    if (!collab?.mode || uploadTitle) return;
    if (collab.mode === "reply" && collab.commentAuthor) {
      setUploadTitle(
        `Réponse à @${String(collab.commentAuthor).replace(/^@/, "")}`,
      );
    } else if (collab.mode === "stitch" && collab.sourceTitle) {
      setUploadTitle(`Stitch · ${collab.sourceTitle}`);
    } else if (collab.mode === "duo" && collab.sourceTitle) {
      setUploadTitle(`Duo · ${collab.sourceTitle}`);
    }
    // Uniquement à l'arrivée de la collab : le titre doit rester effaçable.
  }, [collab]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reprise du montage à l'ouverture de la fenêtre.
  useEffect(() => {
    if (!showUpload || !user || collab || photoFiles.length) return undefined;
    let cancelled = false;
    const session = photoSessionRef.current;
    loadPhotoDraft(user.id).then((draft) => {
      if (cancelled || session !== photoSessionRef.current || !draft?.photos?.length) return;
      const restored = draft.photos.map((item) => ({ ...item, url: URL.createObjectURL(item.file) }));
      setPhotoFiles((prev) => {
        if (!prev.length) return restored;
        restored.forEach((item) => URL.revokeObjectURL(item.url));
        return prev;
      });
      setPhotoSeconds(draft.seconds);
      setPhotoTransition(draft.transition);
      setPhotoFit(draft.fit);
      setPhotoMotion(draft.motion);
      if (draft.captionPos) setPhotoCaptionPos(draft.captionPos);
      setPhotoTitle(draft.title || "");
      setEndText(draft.endText || "");
      setTextColor(draft.textColor || "#ffffff");
      setTextSize(draft.textSize || 1);
      setCoverId(draft.coverId || null);
      if (draft.voice) voice.restore(draft.voice.file, draft.voice.seconds);
      // Un son déjà choisi (« Utiliser ce son ») reste prioritaire.
      if (draft.sound && !soundRef.current) {
        const { file, ...info } = draft.sound;
        soundPicker.setSelectedSound(
          file ? { ...info, file, audio_url: URL.createObjectURL(file) } : info,
        );
        setSoundStart(draft.soundStart || 0);
        soundPicker.setSoundVolume(draft.soundVolume ?? 80);
      }
      showToast("Ton montage photos a été repris.", "info");
    });
    return () => {
      cancelled = true;
    };
  }, [showUpload, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!showUpload || !user || !photoFiles.length) return undefined;
    const timer = setTimeout(() => {
      savePhotoDraft(user.id, {
        photos: photoFiles.map(({ id, file, caption, rotation, seconds, flip, focus }) => ({
          id, file, caption, rotation, seconds, flip: !!flip, focus,
        })),
        seconds: photoSeconds,
        transition: photoTransition,
        fit: photoFit,
        motion: photoMotion,
        captionPos: photoCaptionPos,
        title: photoTitle,
        endText,
        textColor,
        textSize,
        coverId,
        sound: selectedSound?.audio_url ? selectedSound : null,
        soundStart,
        soundVolume,
        voice: voice.clip
          ? { id: `voice-${voice.clip.url}`, file: voice.clip.blob, seconds: voice.clip.seconds }
          : null,
      });
    }, 500);
    return () => clearTimeout(timer);
  }, [showUpload, user?.id, photoFiles, photoSeconds, photoTransition, photoFit, photoMotion, photoCaptionPos, photoTitle, endText, textColor, textSize, coverId, selectedSound, soundStart, soundVolume, voice.clip]);

  const handlePhotosSelected = async (fileList) => {
    // Certains Android ne donnent pas de type : on regarde aussi l'extension.
    const incoming = Array.from(fileList || []).filter(
      (f) =>
        f.type.startsWith("image/") ||
        (!f.type && /\.(jpe?g|png|webp|gif|avif|heic)$/i.test(f.name || "")),
    );
    if (!incoming.length) {
      showToast("Sélectionne des photos.", "error");
      return;
    }
    const usable = incoming.filter((f) => f.size <= MAX_PHOTO_BYTES);
    if (usable.length < incoming.length) {
      showToast("Photo de plus de 40 Mo ignorée.", "error");
    }
    const room = Math.max(0, MAX_PHOTOS - photoFiles.length);
    if (usable.length > room) showToast(`${MAX_PHOTOS} photos maximum.`, "error");
    // Une photo illisible (certains HEIC) est écartée tout de suite, avec son nom.
    const session = photoSessionRef.current;
    const added = [];
    const unreadable = [];
    for (const file of usable.slice(0, room)) {
      const url = URL.createObjectURL(file);
      try {
        await preparePhoto(url, 64);
        added.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, file, url });
      } catch {
        URL.revokeObjectURL(url);
        unreadable.push(file.name || "photo");
      }
    }
    // Fenêtre fermée pendant la lecture : rien ne doit réapparaître.
    if (session !== photoSessionRef.current) {
      added.forEach((item) => URL.revokeObjectURL(item.url));
      return;
    }
    if (unreadable.length) {
      showToast(`Format non lisible : ${unreadable.join(", ")}. Utilise JPG ou PNG.`, "error");
    }
    setPhotoFiles((prev) => {
      const all = [...prev, ...added];
      // Deux sélections rapprochées : libérer ce qui dépasse.
      all.slice(MAX_PHOTOS).forEach((item) => URL.revokeObjectURL(item.url));
      return all.slice(0, MAX_PHOTOS);
    });
  };

  const removePhoto = (id) => {
    const target = photoFiles.find((item) => item.id === id);
    if (target) URL.revokeObjectURL(target.url);
    // Dernière photo retirée par la personne : plus rien à reprendre.
    if (target && photoFiles.length === 1) clearPhotoDraft();
    setPhotoFiles((prev) => prev.filter((item) => item.id !== id));
  };

  const movePhoto = (id, delta) => {
    setPhotoFiles((prev) => {
      const from = prev.findIndex((item) => item.id === id);
      const to = from + delta;
      if (from < 0 || to < 0 || to >= prev.length) return prev;
      const next = [...prev];
      [next[from], next[to]] = [next[to], next[from]];
      return next;
    });
  };

  const setPhotoCaption = (id, caption) =>
    setPhotoFiles((prev) => prev.map((item) => (item.id === id ? { ...item, caption } : item)));

  const applyPhotoPreset = (preset) => {
    if (!preset) return;
    setPhotoTransition(preset.transition);
    setPhotoMotion(preset.motion);
    setPhotoFit(preset.fit);
    setPhotoSeconds(preset.seconds);
  };

  const setPhotoItemSeconds = (id, seconds) =>
    setPhotoFiles((prev) =>
      prev.map((item) => (item.id === id ? { ...item, seconds: Number(seconds) || photoSeconds } : item)),
    );

  // Répartit la durée de la musique entre les photos (2 à 30 s chacune).
  const fitPhotosTo = (seconds) => {
    if (!photoFiles.length || !(seconds > 0)) return;
    const each = Math.floor(Math.min(30, Math.max(2, seconds / photoFiles.length)) * 10) / 10;
    setPhotoSeconds(each);
    setPhotoFiles((prev) => prev.map((item) => ({ ...item, seconds: undefined })));
  };

  const setPhotoFocus = (id, focus) =>
    setPhotoFiles((prev) => prev.map((item) => (item.id === id ? { ...item, focus } : item)));

  const rotatePhoto = (id) =>
    setPhotoFiles((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, rotation: ((item.rotation || 0) + 90) % 360 } : item,
      ),
    );

  const flipPhoto = (id) =>
    setPhotoFiles((prev) =>
      prev.map((item) => (item.id === id ? { ...item, flip: !item.flip } : item)),
    );

  const shufflePhotos = () =>
    setPhotoFiles((prev) => {
      if (prev.length < 2) return prev;
      const next = [...prev];
      for (let i = next.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [next[i], next[j]] = [next[j], next[i]];
      }
      return next;
    });


  // Photo de fond derrière le texte (null = retour au dégradé).
  const chooseTextPhoto = (file) => {
    if (file && file.size > MAX_PHOTO_BYTES) {
      showToast("Photo de plus de 40 Mo ignorée.", "error");
      return;
    }
    setTextPhoto(file ? { url: URL.createObjectURL(file) } : null);
  };

  useEffect(() => () => {
    if (textPhoto?.url) URL.revokeObjectURL(textPhoto.url);
  }, [textPhoto]);

  const cancelGenerate = () => generateAbortRef.current?.abort();

  const handleGenerate = async () => {
    if (generating || voice.recording) return;
    const wantSound = !!selectedSound?.audio_url;
    const speech = createMode === "photo" ? voice.clip : null;
    let audioCtx = null;

    try {
      if (wantSound || speech) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) {
          audioCtx = new AC();
          audioCtx.resume?.().catch(() => {});
        }
      }

      stopSoundPreview();
      const controller = new AbortController();
      generateAbortRef.current = controller;
      setGenerating(true);
      setGenerateProgress(0);

      let drawFrame;
      let totalMs;
      let videoBitsPerSecond;
      let coverMs;

      if (createMode === "photo") {
        if (!photoFiles.length) {
          showToast("Ajoute au moins une photo.", "error");
          setGenerating(false);
          return;
        }
        if (photoFiles.length > MAX_PHOTOS) {
          showToast(`Maximum ${MAX_PHOTOS} photos.`, "error");
          setGenerating(false);
          return;
        }
        // Une par une, pour ne pas saturer la mémoire.
        const images = [];
        for (const item of photoFiles) {
          images.push(await preparePhoto(item.url, undefined, item.rotation, !!item.flip));
          if (controller.signal.aborted) return;
          setGenerateProgress((images.length / photoFiles.length) * 0.15);
        }
        const durations = photoSecondsFor(
          images.length,
          photoSeconds,
          speech?.seconds,
          photoFiles.map((item) => item.seconds ?? photoSeconds),
        );
        const each = durations[0] || photoSeconds;
        totalMs = photoTotalSeconds(durations) * 1000;
        // Milieu de la photo choisie comme couverture (la première par défaut).
        const cover = Math.max(0, photoFiles.findIndex((item) => item.id === coverId));
        coverMs = (photoTotalSeconds(durations.slice(0, cover)) + durations[cover] / 2) * 1000;
        drawFrame = makePhotoDrawer(images, each, {
          transition: photoTransition,
          fit: photoFit,
          motion: photoMotion,
          captions: photoFiles.map((item) => item.caption),
          durations,
          captionPos: photoCaptionPos,
          title: photoTitle,
          endText,
          focuses: photoFiles.map((item) => item.focus),
          textStyle: { color: textColor, size: textSize },
        });
      } else {
        const text = textContent.trim();
        if (!text) {
          showToast("Écris ton texte.", "error");
          setGenerating(false);
          return;
        }

        const image = textPhoto ? await preparePhoto(textPhoto.url) : null;
        if (textScroll || text.length > TEXT_MAX) {
          totalMs = scrollDuration(text, textSpeed);
          drawFrame = makeScrollDrawer(text, textTheme, totalMs, { font: textFont, image });
          // Fond presque fixe : débit réduit, fichier plus léger à envoyer.
          videoBitsPerSecond = 1400000;
        } else {
          totalMs = textDurationMs(text, textSeconds);
          drawFrame = makeTextDrawer(text, textTheme, {
            font: textFont,
            image,
            animation: textAnimation,
            totalMs,
          });
        }
      }

      // Pseudo de l'auteur : sans réseau, la signature reste « BAARO » seule.
      let handle = "";
      if (user?.id) {
        const { data } = await supabase
          .from("profiles")
          .select("handle")
          .eq("id", user.id)
          .abortSignal(AbortSignal.any
            ? AbortSignal.any([controller.signal, AbortSignal.timeout(4000)])
            : controller.signal)
          .maybeSingle();
        const clean = data?.handle?.replace(/^@/, "");
        if (clean) handle = `@${clean}`;
      }
      if (controller.signal.aborted) return;
      // La signature passe après le filtre : ses couleurs restent nettes.
      const finalDraw = await withSignature(
        filter?.spec ? withFilter(drawFrame, filter.spec) : drawFrame,
        handle,
      );
      const file = await renderToFile({
        drawFrame: finalDraw,
        totalMs,
        audioUrl: wantSound ? selectedSound.audio_url : null,
        audioStart: createMode === "photo" ? soundStart : 0,
        audioDuration: Number(selectedSound?.duration) || 0,
        audioVolume: createMode === "photo" ? soundVolume / 100 : 1,
        voiceUrl: speech?.url || null,
        audioCtx,
        onProgress: (p) => setGenerateProgress(0.15 + p * 0.85),
        signal: controller.signal,
        videoBitsPerSecond,
      });
      try {
        if (typeof finalDraw.release === "function") finalDraw.release();
      } catch {
        // release optionnel
      }
      // Photos : milieu de la première ; texte : texte entièrement écrit.
      drawFrame.hideEnd = true;
      file._cover = await makeCover(finalDraw, coverMs ?? totalMs - 1);
      if (controller.signal.aborted) return;

      handleFileSelected(file);
      setGenerated(true);
      bakedSoundRef.current = wantSound && audioCtx ? selectedSound : null;
      setBakedAudio((wantSound || !!speech) && !!audioCtx);
      setGeneratedSeconds(Math.round(totalMs / 1000));
      showToast("Génération réussie !", "success");
    } catch (error) {
      if (error?.name === "AbortError") return;
      console.error(error);
      showToast(
        userError(error, "Création impossible."),
        "error",
      );
    } finally {
      audioCtx?.close?.().catch(() => {});
      setGenerating(false);
      setGenerateProgress(0);
    }
  };

  const backToCreator = () => {
    selectedFiles.forEach((f) => {
      if (f._previewUrl) URL.revokeObjectURL(f._previewUrl);
    });
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFiles([]);
    setPreviewUrl("");
    setGenerated(false);
    setBakedAudio(false);
  };

  const resetUpload = () => {
    photoSessionRef.current += 1;
    cancelGenerate();
    resetSound();
    photoFiles.forEach((item) => URL.revokeObjectURL(item.url));
    setPhotoFiles([]);
    setTextContent("");
    setTextScroll(false);
    setTextSpeed(150);
    setTextFont("modern");
    setTextAnimation("fade");
    setTextSeconds(0);
    setTextPhoto(null);
    setPhotoTransition("fade");
    setPhotoFit("auto");
    setPhotoMotion("cinema");
    setSoundStart(0);
    setPhotoTitle("");
    setEndText("");
    setTextColor("#ffffff");
    setTextSize(1);
    setCoverId(null);
    setShareToStory(false);
    voice.discard();
    setGenerated(false);
    setBakedAudio(false);
    selectedFiles.forEach((f) => {
      if (f._previewUrl) URL.revokeObjectURL(f._previewUrl);
    });
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFiles([]);
    setPreviewUrl("");
    setUploadTitle("");
    setUploadDescription("");
    setAllowDownload(false);
    setAllowRemix(true);
    setAllowDuet(true);
    cancelPreview();
    setStitchPreview(null);
    setPendingPoll(null);
    setPendingProductIds([]);
    setSeriesMode("none");
    setSeriesTitle("");
    setSeriesId("");
    setUploadProgress(0);
    onCollabConsumed?.();
  };

  const handleFileSelected = (fileOrList) => {
    const list =
      fileOrList && typeof fileOrList.length === "number"
        ? Array.from(fileOrList)
        : fileOrList
        ? [fileOrList]
        : [];

    const videos = list.filter((f) => looksLikeVideo(f));
    if (videos.length === 0) {
      showToast("Sélectionne au moins une vidéo.", "error");
      return;
    }

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    selectedFiles.forEach((f) => {
      if (f._previewUrl) URL.revokeObjectURL(f._previewUrl);
    });

    const withPreview = videos.map((f) => {
      f._previewUrl = URL.createObjectURL(f);
      return f;
    });

    setGenerated(false);
    setBakedAudio(false);
    setSelectedFiles(withPreview);
    setPreviewUrl(withPreview[0]._previewUrl);
  };

  // Ce qui change le montage : extrait, filtre.
  const composeKey = () => JSON.stringify([
    collab?.sourceVideoId,
    collab?.stitchStartMs,
    collab?.stitchEndMs,
    collab?.stitchTitle,
    filter?.anyActive && !generated
      ? [filter.spec, filter.face?.active ? filter.face.resolved : null]
      : null,
  ]);

  const composeVideo = async (file, { signal, muted, onProgress }) => {
    const stitch = collab?.mode === "stitch" && collab.sourceUrl;
    const key = composeKey();
    if (stitch && stitchPreview?.file === file && stitchPreview.key === key) return stitchPreview.out;

    let out = file;
    if (filter?.anyActive && !generated && !file._filterBaked) {
      setFilterRendering(true);
      try {
        out = await renderVideoWithFilter({
          file,
          signal,
          spec: filter.spec,
          fx: filter.face?.active ? filter.face.resolved : null,
          onProgress,
        });
      } catch (error) {
        console.error("BAARO filtre:", error);
        throw new Error(
          /Garde BAARO/.test(error?.message || "")
            ? error.message
            : "Le filtre n’a pas pu être appliqué. Vérifie la vidéo puis réessaie.",
          { cause: error },
        );
      } finally {
        setFilterRendering(false);
      }
    }

    if (stitch) {
      if (signal?.aborted) throw new Error("Envoi annulé.");
      setStitching(true);
      try {
        out = await renderStitch({
          file: out,
          sourceUrl: collab.sourceUrl,
          startMs: collab.stitchStartMs,
          endMs: collab.stitchEndMs,
          sourceMuted: !!muted,
          credit: collab.sourceCredit,
          title: collab.stitchTitle,
          signal,
          onProgress,
        });
      } finally {
        setStitching(false);
      }
    }
    return out;
  };

  const previewStitch = async () => {
    const file = selectedFiles[0];
    if (!file || uploadLockRef.current || previewAbortRef.current) return;
    const controller = new AbortController();
    previewAbortRef.current = controller;
    setStitchPreview(null);
    setPreviewProgress(0);
    const key = composeKey();
    try {
      const { data } = await supabase
        .from("videos")
        .select("mute_original")
        .eq("id", collab.sourceVideoId)
        .maybeSingle();
      const out = await composeVideo(file, {
        signal: controller.signal,
        muted: data?.mute_original,
        onProgress: (p) => setPreviewProgress(Math.round(p * 100)),
      });
      if (!controller.signal.aborted) {
        setStitchPreview({ file, key, out, url: URL.createObjectURL(out) });
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        showToast(userError(error, "L’aperçu a échoué. Réessaie."), "error");
      }
    } finally {
      if (previewAbortRef.current === controller) {
        previewAbortRef.current = null;
        setPreviewProgress(null);
      }
    }
  };

  const cancelPreview = () => {
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    setPreviewProgress(null);
  };

  const stitchUrl = stitchPreview?.url;
  useEffect(() => () => {
    if (stitchUrl) URL.revokeObjectURL(stitchUrl);
  }, [stitchUrl]);
  useEffect(() => () => previewAbortRef.current?.abort(), []);

  const handleUpload = async () => {
    if (uploadLockRef.current) return;
    if (previewAbortRef.current) {
      showToast("Attends la fin de l’aperçu, ou annule-le.", "info");
      return;
    }
    const sound = bakedAudio ? bakedSoundRef.current : selectedSound;
    if (!selectedFiles.length) {
      showToast("Sélectionne au moins une vidéo.", "error");
      return;
    }
    if (!user) {
      showToast("Connecte-toi pour publier.", "error");
      return;
    }

    // Série : on crée / retrouve la série AVANT l'envoi des fichiers pour ne
    // rien téléverser si elle est invalide. Les parties sont numérotées à la suite.
    let seriesPlaylistId = null;
    let seriesName = "";
    let nextPart = 1;

    if (seriesMode === "new" && !seriesTitle.trim()) {
      showToast("Donne un nom à ta série.", "error");
      return;
    }
    if (seriesMode === "existing" && !seriesId) {
      showToast("Choisis une série.", "error");
      return;
    }

    uploadLockRef.current = true;
    cancelRequestedRef.current = false;
    setUploading(true);
    setUploadProgress(0);
    setPublishStage("uploading");

    if (seriesMode !== "none") {
      try {
        if (seriesMode === "new") {
          const playlist = await createPlaylist({
            title: seriesTitle.trim().slice(0, 80),
            isSeries: true,
          });
          seriesPlaylistId = playlist.id;
          seriesName = playlist.title || seriesTitle.trim();
          setMySeries((prev) => [playlist, ...prev]);
          // Un nouvel essai réutilise la série au lieu d'en créer une autre.
          setSeriesId(playlist.id);
          setSeriesMode("existing");
        } else {
          seriesPlaylistId = seriesId;
          const existing = mySeries.find((row) => row.id === seriesId);
          seriesName = existing?.title || "Série";
          const items = await getPlaylistVideos(seriesId);
          nextPart =
            items.reduce(
              (max, item) => Math.max(max, Number(item.position) || 0),
              0,
            ) + 1;
        }
      } catch (seriesError) {
        console.error("[series]", seriesError);
        showToast("Impossible de préparer la série.", "error");
        uploadLockRef.current = false;
        setUploading(false);
        setPublishStage(null);
        return;
      }
    }

    const total = selectedFiles.length;
    let done = 0;
    let successCount = 0;
    let metadataWarnings = 0;
    let failure = null;

    for (const file of selectedFiles) {
      const base = Math.round((done / total) * 100);
      const slice = 100 / total;

      // Fichiers déjà sur R2 pour cette publication : à supprimer si la ligne
      // vidéo n'est jamais créée (suppression compensatoire).
      const orphans = [];
      let videoCreated = false;

      try {
        setPublishStage("uploading");

        // Créé dès le début : « Annuler » agit aussi pendant le filtre.
        const controller = new AbortController();
        uploadAbortRef.current = controller;
        if (cancelRequestedRef.current) throw new Error("Envoi annulé.");

        // Vérifié avant tout envoi : l'auteur peut refuser le Duo ou le Stitch.
        let origin = null;
        if ((collab?.mode === "stitch" || collab?.mode === "duo") && collab.sourceVideoId) {
          const { data } = await supabase
            .from("videos")
            .select("author_id, allow_remix, allow_duet, mute_original")
            .eq("id", collab.sourceVideoId)
            .maybeSingle();
          origin = data;
          const allowed = collab.mode === "duo" ? data?.allow_duet : data?.allow_remix;
          if (data && data.author_id !== user.id && allowed === false) {
            throw new Error(
              `L’auteur n’autorise pas le ${collab.mode === "duo" ? "Duo" : "Stitch"} de cette vidéo.`,
            );
          }
        }
        if (collab?.mode === "duo" && !file._duo) {
          throw new Error("Pour un Duo, filme avec la caméra de BAARO à côté de la vidéo.");
        }
        if (collab?.mode === "stitch" && selectedFiles.length !== 1) {
          throw new Error("Le Stitch accepte une seule vidéo à la fois.");
        }

        let durationPromise =
          generated && selectedFiles.length === 1
            ? Promise.resolve(formatTime(generatedSeconds))
            : readDuration(file).catch(() => "00:00");

        // Filtre puis extrait du Stitch, sauf si l'aperçu a déjà fait ce montage.
        const fileToSend = await composeVideo(file, {
          signal: controller.signal,
          muted: origin?.mute_original,
          onProgress: (p) => setUploadProgress(base + Math.round(p * slice * 0.5)),
        });
        if (collab?.mode === "stitch" && fileToSend._seconds) {
          durationPromise = Promise.resolve(formatTime(fileToSend._seconds));
        }

        if (cancelRequestedRef.current) throw new Error("Envoi annulé.");
        const uploaded = await uploadLargeVideo(fileToSend, {
          user_id: user.id,
          signal: controller.signal,
          onProgress: (pct) =>
            setUploadProgress(base + Math.round((pct / 100) * slice * 0.7)),
        });
        const uploadedPath = uploaded.path || uploaded.object_key;
        if (uploadedPath) orphans.push(uploadedPath);
        const publicUrl = uploaded.publicUrl || uploaded.url;

        const duration = await durationPromise;
        if (cancelRequestedRef.current) throw new Error("Envoi annulé.");

        let soundUrl = null;
        if (sound?.audio_url && !bakedAudio) {
          soundUrl = sound.audio_url;
          if (sound.file) {
            const uploadedAudio = await uploadExternalMedia(
              sound.file,
              "videos",
            );
            const audioPath = uploadedAudio.path || uploadedAudio.object_key;
            if (audioPath) orphans.push(audioPath);
            soundUrl = uploadedAudio.publicUrl || uploadedAudio.url;
          }
        }

        // Couverture : facultative, son échec n'empêche pas de publier.
        let thumbnailUrl = null;
        if (file._cover) {
          try {
            const cover = await uploadExternalMedia(
              new File([file._cover], `couverture-${Date.now()}.jpg`, { type: "image/jpeg" }),
              { folder: "posts", signal: controller.signal },
            );
            const coverPath = cover.path || cover.object_key;
            if (coverPath) orphans.push(coverPath);
            thumbnailUrl = cover.publicUrl || cover.url || null;
          } catch (coverError) {
            console.warn("BAARO couverture non envoyée:", coverError);
          }
        }

        if (cancelRequestedRef.current) throw new Error("Envoi annulé.");
        // Étape 2 : création de la publication.
        setPublishStage("creating");
        const collabFields = buildCollabPayload(collab);

        const { data: created, error: dbError } = await insertVideo(
          {
            author_id: user.id,
            video_url: publicUrl,
            ...(thumbnailUrl ? { thumbnail_url: thumbnailUrl } : {}),
            title:
              uploadTitle.trim() ||
              (seriesPlaylistId
                ? `${seriesName} · Partie ${nextPart}`
                : total > 1
                ? `Vidéo BAARO (${done + 1}/${total})`
                : "Vidéo BAARO"),
            description: uploadDescription.trim() || null,
            allow_download: !!allowDownload,
            allow_remix: !!allowRemix,
            allow_duet: !!allowDuet,
            duration,
            views: 0,
            likes: 0,
            // Musique déjà dans la vidéo : pas de sound_id, sinon elle joue deux fois.
            sound_id: sound?.id && !bakedAudio ? String(sound.id) : null,
            ...collabFields,
          },
          sound
            ? {
                sound_title: sound.title || null,
                sound_volume: Math.max(0, Math.min(1, Number(soundVolume ?? 80) / 100)),
                original_volume: Math.max(0, Math.min(1, Number(originalVolume ?? 100) / 100)),
                sound_artist: sound.artist || null,
                sound_license: sound.license || null,
                sound_source_url: sound.source_url || null,
                ...(soundUrl
                  ? { sound_url: soundUrl, mute_original: !!muteOriginal }
                  : {}),
              }
            : {},
        );

        if (dbError || !created?.id) {
          throw dbError || new Error("Publication non créée");
        }

        // À partir d'ici la publication existe : plus aucun nettoyage de fichier,
        // et un échec secondaire ne doit plus la faire passer pour échouée.
        videoCreated = true;
        successCount += 1;

        // Story 24 h : le même fichier est réutilisé, aucun second envoi.
        if (shareToStory && total === 1 && (bakedAudio || !sound)) {
          try {
            const publishAt = new Date().toISOString();
            await insertStory({
              author_id: user.id,
              media_url: publicUrl,
              media_type: "video",
              caption: uploadTitle.trim() || null,
              visibility: "public",
              publish_at: publishAt,
              expires_at: computeStoryExpiry(publishAt),
            });
            callSocial("story_published").catch(() => {});
          } catch (storyError) {
            console.warn("BAARO story non publiée:", storyError);
            showToast("Vidéo publiée, mais la story a échoué.", "info");
          }
        }

        // Rattachement à la série (non bloquant : la vidéo reste publiée).
        if (seriesPlaylistId) {
          try {
            await addVideoToPlaylist(seriesPlaylistId, created.id, nextPart);
            clearSeriesCache(seriesPlaylistId);
            nextPart += 1;
          } catch (partError) {
            metadataWarnings += 1;
            console.warn("BAARO partie non rattachée à la série:", partError);
          }
        }

        // Sondage / produits préparés à la publication
        if (pendingPoll?.question && Array.isArray(pendingPoll.options)) {
          try {
            const opts = pendingPoll.options.map((x) => String(x).trim()).filter(Boolean);
            if (opts.length >= 2) {
              const { error: pollErr } = await supabase.rpc("create_video_poll", {
                p_video_id: created.id,
                p_question: String(pendingPoll.question).trim(),
                p_options: opts,
                p_duration_seconds: null,
                p_allow_multiple: false,
              });
              if (pollErr) console.warn("BAARO poll post-upload:", pollErr);
            }
          } catch (e) {
            console.warn("BAARO poll post-upload:", e);
          }
        }
        if (pendingProductIds?.length) {
          try {
            const rows = pendingProductIds.slice(0, 3).map((product_id) => ({
              video_id: created.id,
              product_id,
            }));
            const { error: prodErr } = await supabase.from("video_products").insert(rows);
            if (prodErr) console.warn("BAARO product post-upload:", prodErr);
          } catch (e) {
            console.warn("BAARO product post-upload:", e);
          }
        }


        // Traitement multilingue réel après publication.
        const wantsCaptions =
          studioFeatures.includes("subtitles") ||
          studioFeatures.includes("translate");

        if (wantsCaptions) {
          try {
            const preferred = translationLang(i18n.language);
            const supported = new Set([
              "fr", "en", "es", "pt", "ar", "zh", "hi", "ru", "ja", "de",
              "sw", "it", "ko", "tr", "nl", "pl", "uk", "vi", "id", "th",
              "bn", "ha", "yo", "ig", "am", "zu", "af", "fa", "he", "sv",
              "bm", "wo", "fuc", "dyu", "snk",
            ]);
            const targetLang = supported.has(preferred) ? preferred : "fr";
            const wantsDub = studioFeatures.includes("translate");

            const result = await translateMedia({
              mediaUrl: publicUrl,
              videoId: created.id,
              targetLang,
              mode: wantsDub ? "dub" : "subtitles",
            });

            if (!result?.ok || !result?.vttUrl) {
              throw new Error("Le worker n'a pas retourné de sous-titres.");
            }

            const rows = [{
              video_id: created.id,
              language: targetLang,
              kind: "translated",
              status: "ready",
              vtt_url: result.vttUrl,
              payload: {
                provider: result.provider || "baaro-worker",
                source_language: result.sourceLang || "auto",
                auto_generated: true,
              },
            }];

            if (wantsDub && result.dubAudioUrl) {
              rows.push({
                video_id: created.id,
                language: targetLang,
                kind: "dubbed",
                status: "ready",
                vtt_url: result.vttUrl,
                payload: {
                  audio_url: result.dubAudioUrl,
                  provider: result.provider || "baaro-worker",
                  auto_generated: true,
                },
              });
            }

            const { error } = await supabase
              .from("video_captions")
              .insert(rows);

            if (error) throw error;

            if (wantsDub && !result.dubAudioUrl) {
              metadataWarnings += 1;
              showToast(
                "Sous-titres créés, mais le doublage vocal est indisponible.",
                "info",
              );
            }
          } catch (error) {
            metadataWarnings += 1;
            console.warn("BAARO traitement multilingue :", error);
            showToast(
              "Vidéo publiée, mais le traitement multilingue a échoué.",
              "info",
            );
          }
        }

        // Récupérer uniquement la vidéo créée, sans recharger le fil.
        try {
          const { data: publishedVideo, error: publishedError } = await supabase
            .from("videos")
            .select(`
              id,title,description,video_url,thumbnail_url,duration,views,likes,
              comments_count,saves_count,shares_count,watch_ratio_sum,watch_ratio_count,
              allow_download,
              is_repost,created_at,author_id,sound_id,playlist_id,
              collab_mode,source_video_id,reply_to_video_id,
              sound_url,sound_title,mute_original,sound_volume,original_volume,
              profiles:author_id(display_name,handle,flag,avatar_url)
            `)
            .eq("id", created.id)
            .maybeSingle();

          if (!publishedError && publishedVideo) {
            onVideoPublished?.(publishedVideo);
          } else if (publishedError) {
            console.warn("BAARO vidéo publiée, insertion locale différée:", publishedError);
          }
        } catch (publishedError) {
          console.warn("BAARO chargement de la vidéo publiée:", publishedError);
        }

        // Étape 3 : métadonnées complémentaires (non bloquantes).
        setPublishStage("metadata");
        const hashtagsOk = await registerVideoHashtags(
          created.id,
          uploadTitle,
          uploadDescription,
        ).catch(() => false);
        if (!hashtagsOk) {
          metadataWarnings += 1;
          console.warn("BAARO hashtags non enregistrés pour", created.id);
        }
      } catch (error) {
        console.error(error);
        failure = error;

        // Fichier envoyé mais publication jamais créée : on le supprime de R2.
        if (!videoCreated && orphans.length) {
          await Promise.all(orphans.map((path) => discardUploadedMedia(path)));
        }
      }

      if (failure) break;

      done += 1;
      setUploadProgress(Math.round((done / total) * 100));
    }

    try {
      if (successCount > 0) {
        onRewardPoints?.("publish_video", "Vidéos publiées");
        showPointsReward?.(
          25 * successCount,
          `${successCount} vidéo(s) publiée(s)`,
        );
      }

      if (!failure) {
        if (generated && createMode === "photo") await clearPhotoDraft();
        setPublishStage("done");
        showToast(
          successCount === 1
            ? "Vidéo publiée avec succès 🎉"
            : `${successCount} vidéos publiées avec succès 🎉`,
          "success",
        );
        if (metadataWarnings > 0) {
          showToast(
            "Publiée, mais certains détails (hashtags…) n'ont pas pu être enregistrés.",
            "info",
          );
        }
        setShowUpload(false);
        resetUpload();
        filter?.reset();
      } else if (successCount > 0) {
        // Échec partiel : ce qui est publié reste publié, on garde le reste à renvoyer.
        showToast(
          `${successCount} vidéo(s) publiée(s) sur ${total}. Échec : ${
            failure.message || "publication impossible"
          }`,
          "error",
        );
        const remaining = selectedFiles.slice(successCount);
        setSelectedFiles(remaining);
        setPreviewUrl(remaining[0]?._previewUrl || "");
      } else {
        showToast(cancelRequestedRef.current ? "Envoi annulé." : `Erreur : ${failure.message || "publication impossible"}`, cancelRequestedRef.current ? "info" : "error");
      }

      // Le fil est actualisé localement via onVideoPublished.
    } finally {
      uploadLockRef.current = false;
      cancelRequestedRef.current = false;
      uploadAbortRef.current = null;
      setUploading(false);
      setUploadProgress(0);
      setPublishStage(null);
    }
  };

  const cancelUpload = () => {
    if (!uploadLockRef.current) return;
    cancelRequestedRef.current = true;
    uploadAbortRef.current?.abort();
  };

  return {
    showUpload,
    setShowUpload,
    selectedFile,
    selectedFiles,
    previewUrl,
    uploadTitle,
    setUploadTitle,
    uploadDescription,
    setUploadDescription,
    allowDownload,
    setAllowDownload,
    allowRemix,
    setAllowRemix,
    allowDuet,
    setAllowDuet,
    // Aperçu affiché seulement s'il correspond encore aux réglages.
    stitchPreviewUrl:
      stitchPreview && stitchPreview.file === selectedFiles[0] && stitchPreview.key === composeKey()
        ? stitchPreview.url
        : null,
    previewProgress,
    previewStitch,
    cancelPreview,
    pendingPoll,
    setPendingPoll,
    pendingProductIds,
    setPendingProductIds,
    createMode,
    setCreateMode,
    photoFiles,
    photoSeconds,
    setPhotoSeconds,
    setPhotoCaption,
    setPhotoItemSeconds,
    applyPhotoPreset,
    photoCaptionPos,
    setPhotoCaptionPos,
    photoTransition,
    setPhotoTransition,
    photoFit,
    setPhotoFit,
    photoMotion,
    setPhotoMotion,
    rotatePhoto,
    flipPhoto,
    shufflePhotos,
    voice,
    shareToStory,
    setShareToStory,
    soundStart,
    setSoundStart,
    soundVolume,
    setSoundVolume: soundPicker.setSoundVolume,
    soundDuration: Number(selectedSound?.duration) || 0,
    photoTitle,
    setPhotoTitle,
    fitPhotosTo,
    endText,
    setEndText,
    textColor,
    setTextColor,
    textSize,
    setTextSize,
    coverId,
    setCoverId,
    setPhotoFocus,
    textFont,
    setTextFont,
    textAnimation,
    setTextAnimation,
    textSeconds,
    setTextSeconds,
    textPhoto,
    chooseTextPhoto,
    textContent,
    setTextContent,
    textTheme,
    setTextTheme,
    textScroll,
    setTextScroll,
    textSpeed,
    setTextSpeed,
    generating,
    generateProgress,
    generated,
    bakedAudio,
    uploading,
    uploadProgress,
    filterRendering,
    stitching,
    publishStage,
    fileInputRef,
    photoInputRef,
    previewVideoRef,
    previewAudioRef,
    handlePhotosSelected,
    removePhoto,
    movePhoto,
    handleGenerate,
    cancelGenerate,
    backToCreator,
    resetUpload,
    handleFileSelected,
    handleUpload,
    cancelUpload,
    seriesMode,
    setSeriesMode,
    seriesTitle,
    setSeriesTitle,
    seriesId,
    setSeriesId,
    mySeries,
    collab,
  };
}
