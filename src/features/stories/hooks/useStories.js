import { userError } from "../../../lib/userError.js";
import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../api/storiesApi.js';

/** Abonnements (et mes propres stories) d'abord, puis les autres. Ordre récent→ancien conservé. */
function sortStories(list, following, userId) {
  const rank = (s) => (s.author_id === userId || following.has(s.author_id) ? 0 : 1);
  return [...list].sort((a, b) => {
    const priority = rank(a) - rank(b);
    if (priority) return priority;
    return Date.parse(b.publish_at || b.created_at || 0) - Date.parse(a.publish_at || a.created_at || 0);
  });
}

/** Données : liste, réactions, compteurs, realtime. Aucune UI ici. */
export function useStories(userId, setError) {
  const [stories, setStories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [counts, setCounts] = useState({});
  const [myReactions, setMyReactions] = useState(() => new Map());
  const [seenIds, setSeenIds] = useState(() => new Set());
  const requestVersion = useRef(0);
  const countRequests = useRef(new Map());

  const load = useCallback(async (initial = false) => {
    const version = ++requestVersion.current;
    if (initial) setLoading(true);
    try {
      const following = userId
        ? await api.fetchFollowingIds(userId)
        : new Set();
      const list = await api.fetchActiveStories(userId, [...following]);
      const reactions = userId && list.length
        ? await api.fetchMyReactions(userId, list.map((s) => s.id))
        : new Map();
      if (version !== requestVersion.current) return;
      // Les vues sont secondaires : leur échec ne bloque pas le fil.
      api.fetchSeenStoryIds(userId, list.map((s) => s.id))
        .then((ids) => { if (version === requestVersion.current) setSeenIds((prev) => new Set([...prev, ...ids])); })
        .catch((e) => console.warn('[Stories] vues lues:', e?.message || e));
      setStories(sortStories(list, following, userId));
      setMyReactions(reactions);
      setCounts((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => list.some((s) => s.id === id))));
      setError('');
    } catch (e) {
      if (version !== requestVersion.current) return;
      console.error('[Stories] load:', e);
      setError('Chargement impossible : ' + (userError(e, 'erreur inconnue')));
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [userId, setError]);

  const loadCounts = useCallback(async (storyId) => {
    const current = (countRequests.current.get(storyId) || 0) + 1;
    countRequests.current.set(storyId, current);
    try {
      const c = await api.fetchStoryCounts(storyId);
      if (countRequests.current.get(storyId) === current) setCounts((prev) => ({ ...prev, [storyId]: c }));
    } catch (e) {
      if (countRequests.current.get(storyId) !== current) return;
      console.error('[Stories] counts:', e);
      setCounts((prev) => { const next = { ...prev }; delete next[storyId]; return next; });
    }
  }, []);

  useEffect(() => {
    setStories([]);
    setCounts({});
    setMyReactions(new Map());
    setSeenIds(new Set());
    setLoading(true);
    // Debounce le realtime : un INSERT batch multi-médias ne doit pas
    // déclencher N rechargements complets en rafale.
    let debounceTimer = null;
    let resumeTimer = null;
    const scheduleReload = (delay) => {
      clearTimeout(resumeTimer);
      resumeTimer = setTimeout(() => load(), delay);
    };
    const refreshWhenAvailable = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      scheduleReload(350);
    };
    const unsubscribe = api.subscribeToStories(() => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => load(), 1500);
    });
    window.addEventListener('focus', refreshWhenAvailable);
    window.addEventListener('online', refreshWhenAvailable);
    document.addEventListener('visibilitychange', refreshWhenAvailable);
    load(true);
    return () => {
      requestVersion.current += 1;
      clearTimeout(debounceTimer);
      clearTimeout(resumeTimer);
      window.removeEventListener('focus', refreshWhenAvailable);
      window.removeEventListener('online', refreshWhenAvailable);
      document.removeEventListener('visibilitychange', refreshWhenAvailable);
      unsubscribe();
    };
  }, [load]);

  // Retire les stories arrivées à expiration pendant que l'écran reste ouvert.
  useEffect(() => {
    const timer = setInterval(() => {
      setStories((prev) => {
        const live = prev.filter((s) => !(Date.parse(s.expires_at) <= Date.now()));
        return live.length === prev.length ? prev : live;
      });
    }, 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const ids = stories
      .filter((s) => s.author_id === userId)
      .map((s) => s.id)
      .filter(Boolean);
    if (!ids.length) return undefined;

    let active = true;
    const versions = new Map(ids.map((id) => [id, countRequests.current.get(id) || 0]));
    api.fetchStoryCountsBatch(ids)
      .then((batch) => {
        if (active) setCounts((prev) => {
          const next = { ...prev };
          for (const [id, value] of Object.entries(batch)) {
            if (versions.get(id) === (countRequests.current.get(id) || 0)) next[id] = value;
          }
          return next;
        });
      })
      .catch((error) => {
        if (active) console.warn('[Stories] compteurs groupés:', error);
      });

    return () => { active = false; };
  }, [stories, userId]);

  const markSeen = useCallback((storyId) => {
    setSeenIds((prev) => (prev.has(storyId) ? prev : new Set(prev).add(storyId)));
  }, []);

  // Lancent une exception en cas d'échec (gérée par useStoryActions)
  const toggleReaction = async (story, emoji) => {
    if (!userId) throw new Error('Connecte-toi pour réagir.');
    const current = myReactions.get(story.id);
    if (current === emoji) {
      await api.clearReaction(story.id, userId);
      setMyReactions((p) => { const n = new Map(p); n.delete(story.id); return n; });
    } else {
      await api.setReaction(story.id, userId, emoji);
      setMyReactions((p) => new Map(p).set(story.id, emoji));
    }
    if (story.author_id === userId) loadCounts(story.id);
  };

  const removeStory = async (story) => {
    await api.deleteStory(story.id, userId);
    setStories((prev) => prev.filter((x) => x.id !== story.id));
    setCounts((prev) => { const next = { ...prev }; delete next[story.id]; return next; });
  };

  return { stories, seenIds, markSeen, loading, counts, myReactions, reload: load, loadCounts, toggleReaction, removeStory };
}
