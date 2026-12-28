import { userError } from "../../../lib/userError.js";
import { useCallback, useEffect, useRef, useState } from 'react';
import { History, Eye, Heart, ChevronDown, ChevronUp } from 'lucide-react';
import { COLORS as C } from '../../../theme.js';
import { fetchMyPastStories, fetchStoryCountsBatch, republishPastStory } from '../api/storiesApi.js';
import { formatAbsoluteShort, formatRelativePast } from '../lib/storyTime.js';

/**
 * Historique des stories passées (expirées) du propriétaire,
 * avec compteurs de vues / réactions.
 */
export function PastStoriesSection({ userId, onOpenStory, onOpenInsights }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState([]);
  const [counts, setCounts] = useState({});
  const [error, setError] = useState('');
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [itemsUserId, setItemsUserId] = useState(null);
  const [republishingId, setRepublishingId] = useState(null);
  const [notice, setNotice] = useState('');
  const requestId = useRef(0);

  const load = useCallback(async () => {
    if (!userId) return;
    const current = ++requestId.current;
    setLoading(true);
    setError('');
    try {
      const list = await fetchMyPastStories(userId, { days: 14, limit: 40 });
      if (current !== requestId.current) return;
      setItems(list);
      setItemsUserId(userId);
      setLoadedOnce(true);
      if (list.length) {
        try {
          const batch = await fetchStoryCountsBatch(list.map((s) => s.id));
          if (current !== requestId.current) return;
          setCounts(batch);
        } catch (countsError) {
          if (current !== requestId.current) return;
          console.warn('[Stories] past counts:', countsError);
          setCounts({});
        }
      } else {
        setCounts({});
      }
    } catch (e) {
      if (current !== requestId.current) return;
      console.error('[Stories] past:', e);
      setError(userError(e, 'Impossible de charger l’historique'));
    } finally {
      if (current === requestId.current) setLoading(false);
    }
  }, [userId]);

  const republish = useCallback(async (story) => {
    if (!userId || !story?.id || republishingId !== null) return;
    setRepublishingId(story.id);
    setError('');
    setNotice('');
    try {
      await republishPastStory(story.id, userId);
      setNotice('Story republiée pour 24 heures.');
      await load();
    } catch (e) {
      console.error('[Stories] republish:', e);
      setError(userError(e, 'Impossible de republier cette story.'));
    } finally {
      setRepublishingId(null);
    }
  }, [userId, republishingId, load]);

  useEffect(() => {
    requestId.current += 1;
    setItems([]);
    setItemsUserId(null);
    setCounts({});
    setError('');
    setLoadedOnce(false);
    setLoading(false);
  }, [userId]);

  useEffect(() => {
    if (open && !loadedOnce && userId) load();
  }, [open, loadedOnce, userId, load]);

  if (!userId) return null;
  const visibleItems = itemsUserId === userId ? items : [];

  return (
    <div className="rounded-2xl border overflow-hidden !border-baaro-border" >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-2 px-3 py-3 text-left !bg-baaro-surface2 !text-baaro-ivory"
      >
        <div className="flex items-center gap-2 min-w-0">
          <History size={16} className="!text-baaro-gold" />
          <span className="font-bold text-sm truncate">Historique (stories passées)</span>
        </div>
        {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </button>

      {open && (
        <div className="p-3 space-y-2 !bg-baaro-surface" >
          {loading && (
            <p className="text-sm !text-baaro-muted" >
              Chargement…
            </p>
          )}
          {!loading && error && (
            <p className="text-sm text-red-300">{error}</p>
          )}
          {!loading && notice && (
            <p className="text-sm text-emerald-400">{notice}</p>
          )}
          {!loading && !error && visibleItems.length === 0 && (
            <p className="text-sm !text-baaro-muted" >
              Aucune story expirée sur les 14 derniers jours.
            </p>
          )}
          {!loading &&
            !error &&
            visibleItems.map((story) => {
              const c = counts[story.id];
              const thumb =
                story.media_type === 'image' && story.media_url
                  ? story.media_url
                  : null;
              return (
                <div
                  key={story.id}
                  className="flex items-center gap-3 rounded-xl border p-2 !border-baaro-border !bg-baaro-surface2"
                >
                  <button
                    type="button"
                    onClick={() => onOpenStory?.(story)}
                    className="h-12 w-12 rounded-lg overflow-hidden border shrink-0 flex items-center justify-center text-xs font-bold !border-baaro-border-gold !bg-baaro-surface"
                    aria-label="Voir la story"
                  >
                    {thumb ? (
                      <img src={thumb} alt="" className="h-full w-full object-cover" />
                    ) : story.media_type === 'video' ? (
                      '🎬'
                    ) : (
                      'Aa'
                    )}
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold truncate">
                      {story.caption?.trim() || (story.media_type === 'text' ? 'Story texte' : 'Story')}
                    </div>
                    <div className="text-[11px] !text-baaro-muted" >
                      {formatAbsoluteShort(story.publish_at)} · {formatRelativePast(story.publish_at)}
                    </div>
                    <div className="flex items-center gap-3 mt-0.5 text-[12px] !text-baaro-muted" >
                      <span className="inline-flex items-center gap-0.5">
                        <Eye size={11} /> {c ? c.views : '—'}
                      </span>
                      <span className="inline-flex items-center gap-0.5">
                        <Heart size={11} /> {c ? c.likes : '—'}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => republish(story)}
                    disabled={republishingId !== null}
                    className="text-[11px] font-semibold px-2 py-1.5 rounded-lg shrink-0 disabled:opacity-50 !text-baaro-gold"
                    style={{ background: 'rgba(217,174,82,0.15)' }}
                  >
                    {republishingId === story.id ? 'Publication…' : 'Republier'}
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenInsights?.(story, c)}
                    className="text-[12px] font-semibold px-2 py-1.5 rounded-lg shrink-0 !text-baaro-gold" style={{ background: 'rgba(217,174,82,0.15)' }}
                  >
                    Insights
                  </button>
                </div>
              );
            })}

          {(loadedOnce || error) && (
            <button
              type="button"
              onClick={load}
              className="text-[12px] font-medium w-full py-1.5 !text-baaro-muted"
              disabled={loading}
            >
              {error ? 'Réessayer' : 'Actualiser'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
