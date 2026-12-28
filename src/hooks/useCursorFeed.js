import { useState, useCallback, useRef, useLayoutEffect } from "react";
import { fetchFeedPage } from "../lib/feedPagination.js";
import { readFeedCache, writeFeedCache } from "../lib/feedCache.js";
import { rankRows } from "../lib/feedRanking.js";
import { dedupeFeedRows, mergeFeedRows, mergeLatestFeedRows } from "../lib/feedState.js";

/**
 * Pagination du fil par curseur.
 * - posts : lignes brutes Supabase (à formater côté composant)
 * - setPosts : pour les mises à jour optimistes (reposts, commentaires, etc.)
 * - reload({ silent }) : recharge la première page
 * - refreshLatest() : ajoute les nouveautés sans perdre les pages chargées
 * - loadMore() : charge la page suivante
 */
export function useCursorFeed({ onError, authorId = null, scopeKey = null } = {}) {
  const [posts, setPosts] = useState([]);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);

  const cursorRef = useRef(null);
  const generationRef = useRef(0);
  const refreshVersionRef = useRef(0);
  const loadMoreBusyRef = useRef(false);
  const scopeRef = useRef(scopeKey);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  // Les droits de visibilité changent avec le compte : vider l'ancien fil et
  // invalider ses requêtes avant le prochain chargement.
  useLayoutEffect(() => {
    if (Object.is(scopeRef.current, scopeKey)) return;
    scopeRef.current = scopeKey;
    generationRef.current += 1;
    refreshVersionRef.current += 1;
    cursorRef.current = null;
    loadMoreBusyRef.current = false;
    setPosts([]);
    setHasMore(true);
    setError(null);
    setLoading(true);
    setLoadingMore(false);
  }, [scopeKey]);

  const load = useCallback(async ({ reset = false, silent = false } = {}) => {
    // Un reset invalide les anciennes requêtes de pagination. Leur réponse
    // ne pourra donc pas écraser le nouveau fil si elle arrive en retard.
    const generation = reset ? ++generationRef.current : generationRef.current;
    if (!reset && (loadMoreBusyRef.current || !cursorRef.current)) return null;

    const requestedCursor = reset ? null : cursorRef.current;
    if (reset) {
      loadMoreBusyRef.current = false;
      setLoadingMore(false);
    } else {
      loadMoreBusyRef.current = true;
    }

    setError(null);
    if (reset && !silent) setLoading(true);
    if (!reset) setLoadingMore(true);

    // Premier affichage : le dernier fil connu apparaît pendant le chargement réseau.
    const owner = scopeRef.current;
    let settled = false;
    if (reset && !silent && !authorId) {
      void readFeedCache(owner).then((cached) => {
        if (settled || !cached.length || generation !== generationRef.current) return;
        setPosts((previous) => (previous.length ? previous : cached));
        setLoading(false);
      });
    }

    try {
      const { rows = [], nextCursor = null, rankingContext } = await fetchFeedPage({
        cursor: requestedCursor,
        authorId,
      });

      // undefined = réponse périmée ; null = échec réel.
      if (generation !== generationRef.current) return undefined;
      if (!reset && cursorRef.current !== requestedCursor) return null;
      settled = true;

      if (reset) {
        if (!authorId) writeFeedCache(owner, rows);
        const page = dedupeFeedRows(rows);
        setPosts(rankingContext ? rankRows(page, rankingContext) : page);
      } else {
        // Seule la nouvelle page est classée : les posts déjà vus ne bougent pas
        setPosts((previous) => {
          const merged = mergeFeedRows(previous, rows);
          return rankingContext ? rankRows(merged, rankingContext) : merged;
        });
      }
      cursorRef.current = nextCursor;
      setHasMore(Boolean(nextCursor));
      return rows;
    } catch (e) {
      if (generation === generationRef.current) {
        onErrorRef.current?.(e);
        setError(e);
      }
      // En cas d'échec du reset, conserver le fil et son curseur précédents.
      return generation === generationRef.current ? null : undefined;
    } finally {
      if (!reset && generation === generationRef.current) {
        loadMoreBusyRef.current = false;
        setLoadingMore(false);
      }
      if (generation === generationRef.current) {
        if (reset) setLoading(false);
      }
    }
  }, [authorId]);

  // Charge les nouveautés en parallèle d'une pagination éventuelle, sans
  // modifier le curseur des pages déjà parcourues.
  const refreshLatest = useCallback(async (untilCreatedAt = null) => {
    const generation = generationRef.current;
    const refreshVersion = ++refreshVersionRef.current;
    setError(null);

    try {
      const rows = [];
      let cursor = null;
      let firstPageCursor = null;
      let rankingContext = null;
      let reachedBoundary = false;

      do {
        const page = await fetchFeedPage({ cursor, authorId });
        if (
          generation !== generationRef.current ||
          refreshVersion !== refreshVersionRef.current
        ) return null;

        const pageRows = page.rows || [];
        rows.push(...pageRows);
        rankingContext = page.rankingContext || rankingContext;
        if (cursor === null) firstPageCursor = page.nextCursor || null;
        reachedBoundary = Boolean(
          untilCreatedAt && pageRows.some((row) =>
            row.created_at && row.created_at <= untilCreatedAt
          )
        );
        if (!page.nextCursor || !untilCreatedAt || reachedBoundary) break;
        cursor = page.nextCursor;
      } while (true);

      // Les nouveautés restent en tête
      setPosts((previous) =>
        mergeLatestFeedRows(previous, rankingContext ? rankRows(rows, rankingContext) : rows)
      );
      if (!cursorRef.current) cursorRef.current = firstPageCursor;
      setHasMore(Boolean(cursorRef.current));
      return rows;
    } catch (e) {
      if (
        generation === generationRef.current &&
        refreshVersion === refreshVersionRef.current
      ) {
        onErrorRef.current?.(e);
        setError(e);
      }
      return null;
    }
  }, [authorId]);

  const reload = useCallback((opts) => load({ ...opts, reset: true }), [load]);
  const loadMore = useCallback(() => load({ reset: false }), [load]);

  return { posts, setPosts, hasMore, loading, loadingMore, error, reload, refreshLatest, loadMore };
}
