import { useCallback, useEffect, useState } from 'react';
import { loadMutedStoryAuthors, saveMutedStoryAuthors } from '../lib/mutedStories.js';

const EMPTY_SET = new Set();

export function useMutedStoryAuthors(userId) {
  const [state, setState] = useState(() => ({
    userId,
    ids: loadMutedStoryAuthors(userId),
  }));

  useEffect(() => {
    setState({ userId, ids: loadMutedStoryAuthors(userId) });
  }, [userId]);

  const update = useCallback((authorId, muted) => {
    if (!userId || !authorId || authorId === userId) return;
    setState((current) => {
      const ids = new Set(current.userId === userId ? current.ids : loadMutedStoryAuthors(userId));
      if (muted) ids.add(String(authorId));
      else ids.delete(String(authorId));
      saveMutedStoryAuthors(userId, ids);
      return { userId, ids };
    });
  }, [userId]);

  const hide = useCallback((authorId) => update(authorId, true), [update]);
  const unhide = useCallback((authorId) => update(authorId, false), [update]);
  const ids = state.userId === userId ? state.ids : EMPTY_SET;

  return { ids, hide, unhide };
}
