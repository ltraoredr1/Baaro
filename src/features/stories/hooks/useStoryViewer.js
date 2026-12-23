import { useCallback, useEffect, useRef, useState } from 'react';
import { STORY_DURATION } from '../constants.js';

/** Navigation + barre de progression de la visionneuse plein écran. */
export function useStoryViewer(stories, onOpen) {
  // On suit la story par son id : un rechargement du fil ne doit pas en changer.
  const [currentId, setCurrentId] = useState(null);
  const [isPaused, setIsPaused] = useState(false);
  const [progress, setProgress] = useState(0);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [translatedCaption, setTranslatedCaption] = useState(null);
  const timer = useRef(null);
  const mediaTimeout = useRef(null);
  const elapsedRef = useRef(0);
  const startedAtRef = useRef(0);
  const lastIndexRef = useRef(0);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  const found = currentId === null ? -1 : stories.findIndex((s) => s.id === currentId);
  let index = null;
  if (found >= 0) index = found;
  else if (currentId !== null && stories.length) index = Math.min(lastIndexRef.current, stories.length - 1);
  if (index !== null) lastIndexRef.current = index;

  const currentStory = index !== null ? stories[index] : null;
  const storyId = currentStory?.id ?? null;
  const needsMediaLoad = (story) => Boolean(story?.media_url && story.media_type !== 'text');

  const reset = () => {
    clearTimeout(mediaTimeout.current);
    mediaTimeout.current = null;
    elapsedRef.current = 0;
    startedAtRef.current = 0;
    setProgress(0);
    setTranslatedCaption(null);
  };

  const show = (story) => {
    reset();
    setIsPaused(false);
    setMediaLoading(needsMediaLoad(story));
    setCurrentId(story.id);
  };

  const close = useCallback(() => {
    reset();
    setMediaLoading(false);
    setIsPaused(false);
    setCurrentId(null);
  }, []);

  const next = useCallback(() => {
    if (index === null) return;
    if (index < stories.length - 1) show(stories[index + 1]);
    else close();
  }, [index, stories, close]);

  const previous = useCallback(() => {
    if (index !== null && index > 0) show(stories[index - 1]);
  }, [index, stories]);

  // Glisser : auteur suivant / précédent (ou fermeture après le dernier).
  const nextAuthor = useCallback(() => {
    if (index === null) return;
    const author = stories[index]?.author_id;
    const target = stories.findIndex((s, i) => i > index && s.author_id !== author);
    if (target >= 0) show(stories[target]);
    else close();
  }, [index, stories, close]);

  const previousAuthor = useCallback(() => {
    if (index === null) return;
    const author = stories[index]?.author_id;
    let i = index - 1;
    while (i >= 0 && stories[i].author_id === author) i -= 1;
    if (i < 0) return;
    const previousId = stories[i].author_id;
    while (i > 0 && stories[i - 1].author_id === previousId) i -= 1;
    show(stories[i]);
  }, [index, stories]);

  // Précharge le média suivant pour un passage sans attente.
  const upcoming = index !== null ? stories[index + 1] : null;
  useEffect(() => {
    if (!upcoming?.media_url || typeof document === 'undefined') return undefined;
    if (upcoming.media_type === 'image') { new Image().src = upcoming.media_url; return undefined; }
    if (upcoming.media_type !== 'video') return undefined;
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.src = upcoming.media_url;
    return () => { video.removeAttribute('src'); video.load(); };
  }, [upcoming?.id]);

  // Story supprimée ou expirée pendant la lecture : passer à la suivante.
  useEffect(() => {
    if (currentId === null || found >= 0) return;
    if (currentStory) show(currentStory);
    else close();
  }, [currentId, found, storyId]);

  // Appelé pour CHAQUE story affichée (vues, compteurs), pas seulement la première.
  useEffect(() => {
    if (!currentStory) return;
    Promise.resolve(onOpenRef.current?.(currentStory)).catch(() => {});
  }, [storyId]);

  // Un média défaillant ou un réseau bloqué ne doit jamais laisser le viewer
  // derrière un spinner permanent. Les handlers du composant couvrent les
  // erreurs immédiates ; ce garde-fou couvre les timeouts de chargement.
  useEffect(() => {
    if (!currentStory?.media_url || !mediaLoading) return undefined;
    const timeoutMs = currentStory.media_type === 'video' ? 45_000 : 10_000;
    mediaTimeout.current = setTimeout(() => {
      mediaTimeout.current = null;
      setMediaLoading(false);
      next();
    }, timeoutMs);
    return () => clearTimeout(mediaTimeout.current);
  }, [storyId, mediaLoading, next]);

  // Défilement auto des images / textes (les vidéos pilotent via onTimeUpdate)
  useEffect(() => {
    if (!currentStory || isPaused || mediaLoading || currentStory.media_type === 'video') return;
    startedAtRef.current = Date.now();
    const tick = () => {
      const elapsed = elapsedRef.current + (Date.now() - startedAtRef.current);
      const pct = (elapsed / STORY_DURATION) * 100;
      if (pct >= 100) { elapsedRef.current = STORY_DURATION; setProgress(100); next(); }
      else { setProgress(pct); timer.current = setTimeout(tick, 50); }
    };
    timer.current = setTimeout(tick, 50);
    return () => {
      clearTimeout(timer.current);
      if (startedAtRef.current) elapsedRef.current += Date.now() - startedAtRef.current;
      startedAtRef.current = 0;
    };
  }, [storyId, isPaused, mediaLoading, next]);

  useEffect(() => {
    if (index === null) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') { close(); return; }
      // Ne pas voler les touches (espace, flèches) pendant la saisie d'une réponse.
      if (event.target?.closest?.('input, textarea, select, button, [contenteditable="true"]')) return;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next();
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') previous();
      else if (event.key === ' ') {
        event.preventDefault();
        setIsPaused((paused) => !paused);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [index, next, previous, close]);

  // Accepte un index ou la story elle-même (quand la liste change au même moment).
  const open = useCallback((target) => {
    const s = typeof target === 'number' ? stories[target] : target;
    if (s) show(s);
  }, [stories]);

  return {
    index, currentStory, isPaused, setIsPaused, progress, setProgress,
    mediaLoading, setMediaLoading, translatedCaption, setTranslatedCaption,
    open, close, next, previous, nextAuthor, previousAuthor,
  };
}
