import { userError } from "../../../lib/userError.js";
import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchProductStats } from '../api/storiesApi.js';

export function useProductStats(enabled) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef(0);

  const reload = useCallback(async () => {
    const current = ++requestId.current;
    setLoading(true);
    setError('');
    try {
      const result = await fetchProductStats();
      if (current === requestId.current) setRows(result);
    } catch (e) {
      if (current === requestId.current) setError(userError(e, 'Statistiques indisponibles'));
    } finally {
      if (current === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      requestId.current += 1;
      setLoading(false);
      return undefined;
    }
    reload();
    return () => { requestId.current += 1; };
  }, [enabled, reload]);

  return { rows, loading, error, reload };
}
