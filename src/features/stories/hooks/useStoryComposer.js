import { userError } from "../../../lib/userError.js";
import { useEffect, useMemo, useRef, useState } from 'react';
import { MAX_MEDIA_ITEMS, MAX_SCHEDULE_DAYS, MAX_UPLOAD_BYTES, MAX_AUDIO_BYTES, MAX_STICKERS } from '../constants.js';
import { discardUploadedMedia } from '../../../lib/externalMedia.js';
import { insertStories, uploadStoryAudio, uploadStoryMedia } from '../api/storiesApi.js';
import { validateStoryFiles } from '../lib/nativeValidation.js';
import { buildStoryPayloads } from '../lib/buildStoryPayloads.js';
import { useStoryDraft } from './useStoryDraft.js';

function newRequestId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function storyRequestKey(userId) {
  return `baaro:story-publish:v1:${userId}`;
}

/** État et logique du formulaire de création. */
export function useStoryComposer({ userId, setError, onCreated }) {
  const [isOpen, setIsOpen] = useState(false);
  const [caption, setCaption] = useState('');
  const [background, setBackground] = useState(null);
  const [mediaItems, setMediaItems] = useState([]);
  const [selectedMediaIndex, setSelectedMediaIndex] = useState(0);
  const [audio, setAudio] = useState(null);
  const [showPoll, setShowPoll] = useState(false);
  const [pollData, setPollData] = useState(null);
  const [showProductPicker, setShowProductPicker] = useState(false);
  const [product, setProduct] = useState(null);
  const [stickers, setStickers] = useState([]);
  const [showStickers, setShowStickers] = useState(false);
  const [publishAt, setPublishAt] = useState('');
  const [visibility, setVisibility] = useState('public');
  const [creating, setCreating] = useState(false);
  const [progress, setProgress] = useState('');
  const previewUrls = useRef(new Set());
  const submitLock = useRef(false);
  const ownerRef = useRef(userId);
  const pendingRequestRef = useRef(null);

  const hasPoll = !!(pollData?.question && pollData?.options?.some((o) => o.trim()));
  const isEmpty = !caption.trim() && mediaItems.length === 0 && !audio && !hasPoll && !product && stickers.length === 0;

  const snapshot = useMemo(
    () => ({
      caption,
      background,
      stickers,
      pollData: hasPoll ? pollData : null,
      product,
      audio,
      publishAt,
      visibility,
    }),
    [caption, background, stickers, pollData, hasPoll, product, audio, publishAt, visibility]
  );
  const draft = useStoryDraft(userId, snapshot, isOpen);

  useEffect(() => () => {
    for (const url of previewUrls.current) URL.revokeObjectURL(url);
    previewUrls.current.clear();
  }, []);

  const restoreDraft = () => {
    const d = draft.restore();
    if (!d) return;
    setCaption(d.caption || '');
    setBackground(d.background || null);
    setStickers(d.stickers || []);
    setPollData(d.pollData || null);
    setShowPoll(!!d.pollData);
    setProduct(d.product || null);
    setAudio(d.audio || null);
    setPublishAt(d.publishAt || '');
    setVisibility(d.visibility || 'public');
  };

  const addFiles = (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    const room = Math.max(0, MAX_MEDIA_ITEMS - mediaItems.length);
    if (files.length > room) setError(`Maximum ${MAX_MEDIA_ITEMS} médias par publication`);
    const added = files.slice(0, room).map((file) => {
      const previewUrl = URL.createObjectURL(file);
      previewUrls.current.add(previewUrl);
      return {
        id: Math.random().toString(36).substring(2, 9),
        file,
        type: (
          String(file.type || '').toLowerCase().startsWith('video/') ||
          /\.(mp4|m4v|mov|webm|3gp|3g2)$/i.test(String(file.name || ''))
        ) ? 'video' : 'image',
        previewUrl,
        duration: 0,
      };
    });
    if (added.length) setMediaItems((prev) => [...prev, ...added].slice(0, MAX_MEDIA_ITEMS));
  };

  const moveMedia = (from, to) =>
    setMediaItems((prev) => {
      if (from < 0 || from >= prev.length || to < 0 || to >= prev.length) return prev;
      const next = [...prev];
      const [m] = next.splice(from, 1);
      next.splice(to, 0, m);
      return next;
    });

  const removeMedia = (mediaId) => {
    const gone = mediaItems.find((m) => m.id === mediaId);
    if (gone) {
      URL.revokeObjectURL(gone.previewUrl);
      previewUrls.current.delete(gone.previewUrl);
    }
    const next = mediaItems.filter((m) => m.id !== mediaId);
    setMediaItems(next);
    setSelectedMediaIndex((i) => Math.min(i, Math.max(0, next.length - 1)));
  };

  const closePoll = () => { setShowPoll(false); setPollData(null); };
  const addSticker = (s) => setStickers((prev) => {
    if (prev.length >= MAX_STICKERS) {
      setError(`Maximum ${MAX_STICKERS} stickers`);
      return prev;
    }
    return [...prev, s];
  });
  const removeSticker = (id) => setStickers((prev) => prev.filter((s) => s.id !== id));

  const reset = () => {
    for (const url of previewUrls.current) URL.revokeObjectURL(url);
    previewUrls.current.clear();
    setCaption(''); setBackground(null); setMediaItems([]); setSelectedMediaIndex(0); setAudio(null);
    setPollData(null); setProduct(null); setStickers([]); setPublishAt(''); setVisibility('public');
    setShowPoll(false); setShowProductPicker(false); setShowStickers(false); setIsOpen(false);
  };

  const getRequestId = (signature) => {
    const key = storyRequestKey(userId);
    if (pendingRequestRef.current?.userId === userId && pendingRequestRef.current.signature === signature) {
      return pendingRequestRef.current.id;
    }
    try {
      const saved = JSON.parse(localStorage.getItem(key) || 'null');
      if (saved?.signature === signature && saved?.id) {
        pendingRequestRef.current = { userId, signature, id: saved.id };
        return saved.id;
      }
    } catch {
      // Le stockage local peut être désactivé : le verrou en mémoire reste actif.
    }
    const id = newRequestId();
    pendingRequestRef.current = { userId, signature, id };
    try { localStorage.setItem(key, JSON.stringify({ id, signature })); } catch { /* stockage optionnel */ }
    return id;
  };

  const clearRequestId = () => {
    pendingRequestRef.current = null;
    try { localStorage.removeItem(storyRequestKey(userId)); } catch { /* stockage optionnel */ }
  };

  useEffect(() => {
    if (ownerRef.current === userId) return;
    ownerRef.current = userId;
    reset();
  }, [userId]);

  const submit = async () => {
    if (creating || submitLock.current) return;
    setError('');
    if (isEmpty) return setError('Ajoute du texte, un média, un sondage, un produit, un sticker ou une musique');
    if (!userId) return setError('Tu dois être connecté');
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return setError('Pas de connexion internet. Réessaie quand tu es en ligne.');
    }

    const publishDate = publishAt ? new Date(publishAt) : new Date();
    const publishTime = publishDate.getTime();
    const delay = publishTime - Date.now();
    if (!Number.isFinite(publishTime)) return setError('Date de programmation invalide');
    if (publishAt && delay < 60_000) return setError('Choisis une heure dans le futur (au moins 1 minute)');
    if (publishAt && delay > MAX_SCHEDULE_DAYS * 86_400_000) {
      return setError(`Programmation limitée à ${MAX_SCHEDULE_DAYS} jours`);
    }
    if (mediaItems.some((m) => m.file.size > MAX_UPLOAD_BYTES)) {
      return setError(`Chaque média doit faire au maximum ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} Mo`);
    }

    submitLock.current = true;
    setCreating(true);
    const uploaded = [];
    let insertStarted = false;
    try {
      const mediaKinds = await validateStoryFiles(mediaItems.map((m) => m.file), publishAt);
      if (mediaItems.length && (!mediaKinds || mediaKinds.length !== mediaItems.length)) {
        throw new Error('Validation des médias incomplète');
      }
      const publishIso = publishDate.toISOString();
      const signature = JSON.stringify({
        caption, background, stickers, pollData: hasPoll ? pollData : null,
        product, audio: audio ? {
          audio_url: audio.audio_url || null,
          title: audio.title || '',
          artist: audio.artist || '',
          license: audio.license || audio.license_name || '',
          source_url: audio.source_url || '',
          file: audio.file ? [audio.file.name, audio.file.type, audio.file.size, audio.file.lastModified] : null,
        } : null,
        publishAt: publishAt || 'immediate',
        visibility,
        media: mediaItems.map(({ file }) => [file.name, file.type, file.size, file.lastModified]),
      });
      const requestId = getRequestId(signature);
      const uploadedAssets = [];

      // Un lot multi-fichier → une story par média (schéma media_url unique).
      for (let i = 0; i < mediaItems.length; i += 1) {
        const kind = mediaKinds[i] || {};
        const label = mediaItems.length > 1 ? `Envoi ${i + 1}/${mediaItems.length}` : 'Envoi';
        setProgress(`${label}…`);
        const asset = await uploadStoryMedia(mediaItems[i].file, userId, kind.mime, (pct) => setProgress(`${label} · ${pct} %`), visibility !== 'public');
        uploaded.push(asset);
        uploadedAssets.push(asset);
      }

      let resolvedAudio = audio;
      if (audio?.file) {
        if (audio.file.size > MAX_AUDIO_BYTES) {
          throw new Error(`Le fichier audio doit faire au maximum ${Math.round(MAX_AUDIO_BYTES / 1024 / 1024)} Mo.`);
        }
        setProgress('Envoi du son…');
        const audioAsset = await uploadStoryAudio(audio.file, userId, (pct) => setProgress(`Envoi du son · ${pct} %`), visibility !== 'public');
        uploaded.push(audioAsset);
        resolvedAudio = { ...audio, audio_url: audioAsset.url };
      }

      const rows = buildStoryPayloads({
        userId, caption, background, audio: resolvedAudio, hasPoll, pollData, product, stickers,
        mediaAssets: uploadedAssets, mediaKinds, publishAt: publishIso, visibility,
      });

      setProgress('Publication…');
      insertStarted = true;
      const { storyIds, mediaUrls, audioUrls } = await insertStories(rows, requestId);
      const retainedUrls = new Set([...(mediaUrls || []), ...(audioUrls || [])]);
      await Promise.allSettled(uploadedAssets
        .filter((asset) => asset?.url && !retainedUrls.has(asset.url))
        .map((asset) => discardUploadedMedia(asset.path || asset.object_key)));
      clearRequestId();
      draft.clear();
      reset();
      try {
        await onCreated?.({ scheduledAt: publishAt ? publishIso : null, storyCount: rows.length, storyIds });
      } catch (callbackError) {
        // La création est déjà confirmée : une erreur de rafraîchissement ne
        // doit pas laisser croire que la publication a échoué ni encourager un doublon.
        console.warn('[Stories] post-publication callback:', callbackError?.message || callbackError);
      }
    } catch (e) {
      // Nettoyage sûr si aucune insertion n'a été tentée, ou si PostgreSQL a
      // explicitement confirmé l'échec transactionnel du batch. Un timeout réseau
      // après INSERT est ambigu : ne pas risquer de supprimer un média déjà référencé.
      if (!insertStarted || e?.safeToDiscard) {
        await Promise.allSettled(uploaded.map((asset) => discardUploadedMedia(asset?.path || asset?.object_key)));
      }
      setError('Erreur : ' + (userError(e, 'Impossible de créer la story')));
    } finally {
      submitLock.current = false;
      setProgress('');
      setCreating(false);
    }
  };

  return {
    isOpen, setIsOpen, caption, setCaption, background, setBackground,
    mediaItems, selectedMediaIndex, setSelectedMediaIndex, addFiles, moveMedia, removeMedia,
    audio, setAudio, showPoll, setShowPoll, pollData, setPollData, closePoll,
    showProductPicker, setShowProductPicker, product, setProduct,
    stickers, addSticker, removeSticker, showStickers, setShowStickers,
    publishAt, setPublishAt, visibility, setVisibility,
    hasDraft: draft.hasPending, restoreDraft, discardDraft: draft.discard,
    creating, progress, isEmpty, submit,
  };
}
