const STORAGE_PREFIX = 'baaro_story_muted_authors_v1_';

export function loadMutedStoryAuthors(userId, storage) {
  if (!userId) return new Set();
  try {
    storage = storage ?? globalThis.localStorage;
    if (!storage) return new Set();
    const value = JSON.parse(storage.getItem(`${STORAGE_PREFIX}${userId}`) || '[]');
    return new Set(Array.isArray(value)
      ? value.filter((id) => typeof id === 'string' && id.length > 0).slice(0, 500)
      : []);
  } catch {
    return new Set();
  }
}

export function saveMutedStoryAuthors(userId, authorIds, storage) {
  if (!userId) return false;
  try {
    storage = storage ?? globalThis.localStorage;
    if (!storage) return false;
    const ids = [...new Set([...authorIds].filter((id) => typeof id === 'string' && id.length > 0))].slice(0, 500);
    const key = `${STORAGE_PREFIX}${userId}`;
    if (ids.length) storage.setItem(key, JSON.stringify(ids));
    else storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function filterStoriesByMutedAuthors(stories, mutedIds, currentUserId) {
  if (!mutedIds?.size) return stories;
  return stories.filter((story) =>
    story.author_id === currentUserId || !mutedIds.has(String(story.author_id))
  );
}
