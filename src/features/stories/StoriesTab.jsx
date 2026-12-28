// Orchestrateur : branche les hooks sur les composants. Aucune logique métier ici.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, Eye, EyeOff } from 'lucide-react';
import { COLORS as C } from '../../theme.js';
import { ConnectionStatus } from '../../components/ConnectionStatus.jsx';
import { FutureModulePanel } from '../../components/FutureModulePanel.jsx';
import { EngagementList } from '../../components/EngagementList.jsx';
import { ConfirmDialog } from '../../components/ConfirmDialog.jsx';
import { callSocial } from '../../lib/notifyInteraction.js';

import { productRoute } from './constants.js';
import { clearStoryViewCache, fetchStoryById, recordStoryView } from './api/storiesApi.js';
import { useStories } from './hooks/useStories.js';
import { useStoryViewer } from './hooks/useStoryViewer.js';
import { useStoryActions } from './hooks/useStoryActions.js';
import { useStoryComposer } from './hooks/useStoryComposer.js';
import { useMyProducts } from './hooks/useMyProducts.js';
import { useCartQuantities } from './hooks/useCartQuantities.js';
import { useHighlights } from './hooks/useHighlights.js';
import { useScheduledStories } from './hooks/useScheduledStories.js';
import { useProductStats } from './hooks/useProductStats.js';
import { useMutedStoryAuthors } from './hooks/useMutedStoryAuthors.js';
import { filterStoriesByMutedAuthors } from './lib/mutedStories.js';
import { flattenStoryGroups, groupStoriesByAuthor, orderForViewing } from '../feed/storyRailUtils.js';

import { CreateFab } from './components/CreateFab.jsx';
import { ErrorBanner } from './components/ErrorBanner.jsx';
import { StoryComposer } from './components/StoryComposer.jsx';
import { ScheduledList } from './components/ScheduledList.jsx';
import { HighlightsRow } from './components/HighlightsRow.jsx';
import { HighlightPicker } from './components/HighlightPicker.jsx';
import { ProductStatsPanel } from './components/ProductStatsPanel.jsx';
import { StoryGrid } from './components/StoryGrid.jsx';
import { StoryViewer } from './components/StoryViewer.jsx';
import { StoryInsights } from './components/StoryInsights.jsx';
import { PastStoriesSection } from './components/PastStoriesSection.jsx';

/**
 * Props :
 *  - id             : id de l'utilisateur connecté
 *  - onOpenProfile  : (userId, handle) => void (mentions)
 *  - onOpenProduct  : (product, { storyId, buy }) => void
 *                     (sinon navigation vers productRoute())
 */
export function StoriesTab({ id, onOpenProfile, onOpenProduct, onNavigateFuture }) {
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [engagement, setEngagement] = useState(null);
  const [highlightTarget, setHighlightTarget] = useState(null);
  const [showStats, setShowStats] = useState(false);
  const [showMutedAuthors, setShowMutedAuthors] = useState(false);
  /** Insights propriétaire : { story, counts } | null */
  const [insights, setInsights] = useState(null);
  /** Viewer dédié aux stories passées (historique) */
  const [pastViewerStories, setPastViewerStories] = useState(null);

  const activeUserIdRef = useRef(id);
  activeUserIdRef.current = id;
  const data = useStories(id, setError);

  // Story ouverte depuis un lien partagé (?story=<id>).
  useEffect(() => {
    const open = (search) => {
      const storyId = new URLSearchParams(search).get('story');
      if (!storyId) return;
      fetchStoryById(storyId)
        .then((story) => {
          if (story) setPastViewerStories([story]);
          else setNotice('Cette story n’est plus disponible.');
          const url = new URL(window.location.href);
          url.searchParams.delete('story');
          window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`);
        })
        .catch(() => setError('Impossible d’ouvrir la story partagée.'));
    };
    const onLink = (event) => open(event.detail?.search || '');
    window.addEventListener('baaro:open-shared-link', onLink);
    open(window.location.search);
    return () => window.removeEventListener('baaro:open-shared-link', onLink);
  }, []);
  const mutedAuthors = useMutedStoryAuthors(id);
  const visibleStories = useMemo(
    () => flattenStoryGroups(orderForViewing(groupStoriesByAuthor(
      filterStoriesByMutedAuthors(data.stories, mutedAuthors.ids, id)
    ))),
    [data.stories, mutedAuthors.ids, id]
  );
  const products = useMyProducts(id);
  const cart = useCartQuantities();
  const highlights = useHighlights(id);
  const scheduled = useScheduledStories(id);
  const stats = useProductStats(showStats && !!id);

  const openInsights = useCallback(
    (story, preloadedCounts) => {
      if (!story || story.author_id !== id) return;
      const c = preloadedCounts ?? data.counts[story.id] ?? null;
      setInsights({ story, counts: c });
      if (!preloadedCounts && !data.counts[story.id]) {
        data.loadCounts(story.id);
      }
    },
    [id, data]
  );

  const openProduct = useCallback(
    (product, opts) => {
      if (onOpenProduct) {
        onOpenProduct(product, opts);
      } else {
        window.location.assign(productRoute(product.id, opts));
      }
    },
    [onOpenProduct]
  );

  const activeList = pastViewerStories || visibleStories;
  // Refs pour casser la dépendance circulaire viewer ↔ actions sans TDZ.
  const actionsRef = useRef(null);
  const viewerRef = useRef(null);

  const viewer = useStoryViewer(activeList, async (s) => {
    actionsRef.current?.clearMsg();

    if (s.author_id === id) {
      data.loadCounts(s.id);
    } else if (id) {
      const recorded = await recordStoryView(s.id, id);
      if (recorded && activeUserIdRef.current === id) data.markSeen(s.id);
    }
  });
  viewerRef.current = viewer;

  const actions = useStoryActions({
    userId: id,
    toggleReaction: data.toggleReaction,
    removeStory: data.removeStory,
    getMyReaction: (story) => data.myReactions?.get(story.id) ?? null,
    onRemoved: () => {
      viewerRef.current?.close();
      setPastViewerStories(null);
    },
  });
  actionsRef.current = actions;

  // Purge le cache de vues local quand l'utilisateur change (multi-comptes).
  useEffect(() => {
    clearStoryViewCache();
  }, [id]);

  const closeViewer = useCallback(() => {
    viewer.close();
    setPastViewerStories(null);
  }, [viewer.close]);

  const hideStoryAuthor = useCallback((story) => {
    if (!story?.author_id || story.author_id === id) return;
    const authorName = story.profiles?.display_name || story.profiles?.handle || 'cet auteur';
    closeViewer();
    mutedAuthors.hide(story.author_id);
    setNotice(`Les stories de ${authorName} sont masquées. Tu peux les réafficher dans « Auteurs masqués ».`);
  }, [id, closeViewer, mutedAuthors.hide]);

  // Pause tant qu'une fenêtre est ouverte par-dessus la visionneuse.
  const overlayOpen = !!(highlightTarget || insights || engagement || actions.pendingRemoval);
  useEffect(() => {
    viewer.setIsPaused(overlayOpen);
  }, [overlayOpen]);

  // Ouvre le viewer dès que la liste « past » est posée
  useEffect(() => {
    if (pastViewerStories?.length) {
      viewer.open(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ouverture ponctuelle sur changement de liste past
  }, [pastViewerStories]);

  const composer = useStoryComposer({
    userId: id,
    setError,
    onCreated: ({ scheduledAt, storyIds = [] } = {}) => {
      data.reload();
      scheduled.reload();

      if (scheduledAt) {
        setNotice(
          'Story programmée pour le ' +
            new Date(scheduledAt).toLocaleString([], {
              dateStyle: 'medium',
              timeStyle: 'short',
            })
        );
      } else {
        // Story publiée tout de suite : notifie abonnés et amis (liste + push).
        // Les stories programmées sont notifiées à l'échéance (balayage dans App.jsx).
        callSocial('story_published', storyIds.length ? { story_ids: storyIds } : {}).catch(() => {});
      }
    },
  });

  const toggleComposer = () => {
    const next = !composer.isOpen;
    composer.setIsOpen(next);

    if (next) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  return (
    <div className="space-y-4 relative">
      <ConnectionStatus />

      <div className="flex items-start justify-between">
        <div>
          <h2
            className="text-xl font-bold !text-baaro-ivory"
          >
            Stories
          </h2>
          <p
            className="text-xs !text-baaro-muted"
          >
            24 h · texte, média, produit, sondage, stickers et musique
          </p>
        </div>

        {id && (
          <button
            type="button"
            onClick={() => setShowStats((v) => !v)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs"
            style={{
              borderColor: C.border,
              color: showStats ? C.gold : C.ivory,
            }}
          >
            <BarChart3 size={14} />
            Stats boutique
          </button>
        )}
      </div>

      {id && mutedAuthors.ids.size > 0 && (
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => setShowMutedAuthors((value) => !value)}
            className="inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs !border-baaro-border !text-baaro-ivory !bg-baaro-surface2"
            aria-expanded={showMutedAuthors}
          >
            {showMutedAuthors ? <Eye size={14} /> : <EyeOff size={14} />}
            Auteurs masqués ({mutedAuthors.ids.size})
          </button>
          {showMutedAuthors && (
            <div className="flex flex-wrap gap-2 rounded-xl border p-2 !border-baaro-border !bg-baaro-surface" >
              {[...mutedAuthors.ids].map((authorId) => {
                const hiddenStory = data.stories.find((story) => story.author_id === authorId);
                const label = hiddenStory?.profiles?.display_name || hiddenStory?.profiles?.handle || `${authorId.slice(0, 8)}…`;
                return (
                  <button
                    key={authorId}
                    type="button"
                    onClick={() => {
                      mutedAuthors.unhide(authorId);
                      setNotice(`Les stories de ${label} sont de nouveau visibles.`);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs !border-baaro-border !text-baaro-gold"
                  >
                    <Eye size={13} /> Réafficher {label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {id && (
        <CreateFab
          isOpen={composer.isOpen}
          onToggle={toggleComposer}
        />
      )}

      <ErrorBanner
        message={error}
        onClose={() => setError('')}
      />
      {error && (
        <button
          type="button"
          onClick={() => data.reload(true)}
          disabled={data.loading}
          className="self-start rounded-lg border px-3 py-2 text-sm disabled:opacity-50 !border-baaro-border !text-baaro-gold"
        >
          {data.loading ? 'Chargement…' : 'Réessayer'}
        </button>
      )}

      <ErrorBanner
        tone="ok"
        message={notice}
        onClose={() => setNotice('')}
      />

      {composer.isOpen && (
        <StoryComposer
          composer={composer}
          userId={id}
          products={products}
          cart={cart}
        />
      )}

      {showStats && (
        <ProductStatsPanel
          stats={stats}
          products={products}
        />
      )}

      <ScheduledList
        items={scheduled.items}
        onCancel={scheduled.cancel}
      />

      {id && (
        <HighlightsRow
          highlights={highlights}
          userId={id}
          canManage
          onOpenProduct={openProduct}
          onOpenProfile={onOpenProfile}
        />
      )}

      <StoryGrid
        stories={visibleStories}
        loading={data.loading}
        userId={id}
        counts={data.counts}
        seenIds={data.seenIds}
        onOpen={(i) => {
          setPastViewerStories(null);
          viewer.open(visibleStories[i]);
        }}
        onCreate={id ? toggleComposer : undefined}
        composerOpen={composer.isOpen}
      />

      {id && (
        <PastStoriesSection
          userId={id}
          onOpenStory={(story) => setPastViewerStories([story])}
          onOpenInsights={(story, counts) => openInsights(story, counts)}
        />
      )}

      <FutureModulePanel
        moduleId="stories"
        onNavigate={(moduleId, action) => onNavigateFuture?.(moduleId, action)}
      />

      <StoryViewer
        stories={activeList}
        userId={id}
        viewer={{ ...viewer, close: closeViewer }}
        actions={actions}
        cart={cart}
        counts={data.counts}
        onOpenEngagement={(type, storyId) =>
          setEngagement({ type, id: storyId })
        }
        onOpenInsights={(story) => openInsights(story)}
        onAddHighlight={setHighlightTarget}
        onOpenProfile={onOpenProfile}
        onOpenProduct={openProduct}
        onHideAuthor={hideStoryAuthor}
      />

      {highlightTarget && (
        <HighlightPicker
          story={highlightTarget}
          highlights={highlights}
          onClose={() => setHighlightTarget(null)}
        />
      )}

      {insights && (
        <StoryInsights
          story={insights.story}
          counts={insights.counts || data.counts[insights.story?.id]}
          userId={id}
          onClose={() => setInsights(null)}
        />
      )}

      {engagement && (
        <EngagementList
          type={engagement.type}
          targetId={engagement.id}
          ownerId={viewer.currentStory?.author_id || id}
          viewerId={id}
          onClose={() => setEngagement(null)}
        />
      )}

      <ConfirmDialog
        open={!!actions.pendingRemoval}
        title="Supprimer cette story ?"
        message="La story sera retirée de ton fil et des lecteurs. Confirmer la suppression ?"
        confirmLabel="Supprimer"
        cancelLabel="Annuler"
        danger
        onConfirm={actions.confirmRemove}
        onCancel={actions.cancelRemove}
      />
    </div>
  );
}

export default StoriesTab;
