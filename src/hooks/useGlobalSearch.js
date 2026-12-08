import { userError } from "../lib/userError.js";
import { useEffect, useRef, useState } from 'react';
import { supabase } from '../supabaseClient';
import {
  EMPTY_RESULTS,
  isSearchable,
  normalizeQuery,
  normalizeResults,
} from '../lib/searchUtils.js';

const CACHE_TTL_MS = 60_000;
const CACHE_MAX = 30;

export function useGlobalSearch(query, delay = 300, limit = 8) {
  const [results, setResults] = useState(EMPTY_RESULTS);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [retryTick, setRetryTick] = useState(0);
  const cacheRef = useRef(new Map());

  useEffect(() => {
    const q = normalizeQuery(query);

    if (!isSearchable(q)) {
      setResults(EMPTY_RESULTS);
      setError(null);
      setLoading(false);
      return undefined;
    }

    const cacheKey = `${limit}:${q.toLowerCase()}`;
    const cached = cacheRef.current.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
      setResults(cached.value);
      setError(null);
      setLoading(false);
      return undefined;
    }

    // `cancelled` remplace l'ancien AbortController : supabase.rpc ne reçoit pas le signal,
    // donc l'abort ne stoppait rien ; ce drapeau garantit surtout qu'une réponse tardive
    // n'écrase jamais les résultats d'une requête plus récente.
    let cancelled = false;
    const wait = Number.isFinite(Number(delay)) ? Math.max(0, Math.min(Number(delay), 1500)) : 300;
    setResults(EMPTY_RESULTS);
    setLoading(true);
    setError(null);

    const timer = setTimeout(async () => {
      try {
        const { data, error: rpcError } = await supabase.rpc('global_discovery_search', {
          p_query: q,
          p_limit: limit,
        });
        if (cancelled) return;
        if (rpcError) throw rpcError;

        const value = normalizeResults(data);
        const cache = cacheRef.current;
        cache.set(cacheKey, { at: Date.now(), value });
        if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
        setResults(value);
      } catch (e) {
        if (cancelled) return;
        setResults(EMPTY_RESULTS);
        setError(userError(e, 'Recherche indisponible'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, wait);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, delay, limit, retryTick]);

  const retry = () => {
    cacheRef.current.clear();
    setRetryTick((n) => n + 1);
  };

  return { results, loading, error, retry };
}
