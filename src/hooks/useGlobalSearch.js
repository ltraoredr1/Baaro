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
const MAX_RPC_LIMIT = 30;

export function useGlobalSearch(query, delay = 300, limit = 8) {
  const [results, setResults] = useState(EMPTY_RESULTS);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [retryTick, setRetryTick] = useState(0);
  const cacheRef = useRef(new Map());

  const normalizedQuery = normalizeQuery(query);
  const safeLimit = Number.isFinite(Number(limit))
    ? Math.max(1, Math.min(Math.floor(Number(limit)), MAX_RPC_LIMIT))
    : 8;
  const safeDelay = Number.isFinite(Number(delay))
    ? Math.max(0, Math.min(Number(delay), 1500))
    : 300;

  useEffect(() => {
    const q = normalizedQuery;

    if (!isSearchable(q)) {
      setResults(EMPTY_RESULTS);
      setError(null);
      setLoading(false);
      return undefined;
    }

    const cacheKey = `${safeLimit}:${q.toLowerCase()}`;
    const cache = cacheRef.current;
    const cached = cache.get(cacheKey);

    if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
      // Réinsérer la clé en fin de Map : les entrées récemment utilisées survivent
      // lorsque le cache atteint sa limite.
      cache.delete(cacheKey);
      cache.set(cacheKey, cached);
      setResults(cached.value);
      setError(null);
      setLoading(false);
      return undefined;
    }
    if (cached) cache.delete(cacheKey);

    // Supabase RPC ne prend pas ici de signal AbortController exploitable.
    // Ce drapeau empêche toute réponse ancienne d'écraser la recherche actuelle.
    let cancelled = false;
    setLoading(true);
    setError(null);
    // Ne pas vider les résultats pendant la frappe : l'interface reste stable
    // pendant le délai et la requête réseau. Le modal indique déjà le chargement.

    const timer = setTimeout(async () => {
      try {
        const { data, error: rpcError } = await supabase.rpc('global_discovery_search', {
          p_query: q,
          p_limit: safeLimit,
        });
        if (cancelled) return;
        if (rpcError) throw rpcError;

        const value = normalizeResults(data);
        cache.set(cacheKey, { at: Date.now(), value });
        while (cache.size > CACHE_MAX) {
          cache.delete(cache.keys().next().value);
        }
        setResults(value);
        setError(null);
      } catch (e) {
        if (cancelled) return;
        // Garder les derniers résultats visibles si le réseau échoue.
        setError(userError(e, 'Recherche indisponible'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, safeDelay);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [normalizedQuery, safeDelay, safeLimit, retryTick]);

  const retry = () => {
    cacheRef.current.clear();
    setRetryTick((n) => n + 1);
  };

  return { results, loading, error, retry };
}
