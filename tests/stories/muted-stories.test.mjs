import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterStoriesByMutedAuthors,
  loadMutedStoryAuthors,
  saveMutedStoryAuthors,
} from '../../src/features/stories/lib/mutedStories.js';

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

test('muted story authors persist separately per account and can be cleared', () => {
  const storage = memoryStorage();
  saveMutedStoryAuthors('user-a', new Set(['author-1', 'author-1', 'author-2']), storage);
  assert.deepEqual([...loadMutedStoryAuthors('user-a', storage)].sort(), ['author-1', 'author-2']);
  assert.equal(loadMutedStoryAuthors('user-b', storage).size, 0);
  saveMutedStoryAuthors('user-a', new Set(), storage);
  assert.equal(loadMutedStoryAuthors('user-a', storage).size, 0);
});

test('muted authors disappear from the feed while own stories remain visible', () => {
  const stories = [
    { id: 'mine', author_id: 'me' },
    { id: 'hidden', author_id: 'muted' },
    { id: 'other', author_id: 'other' },
  ];
  const filtered = filterStoriesByMutedAuthors(stories, new Set(['muted']), 'me');
  assert.deepEqual(filtered.map((story) => story.id), ['mine', 'other']);
});

test('invalid saved data and unavailable storage fail safely', () => {
  const storage = memoryStorage();
  storage.setItem('baaro_story_muted_authors_v1_user', '{bad json');
  assert.equal(loadMutedStoryAuthors('user', storage).size, 0);
  assert.equal(saveMutedStoryAuthors(null, new Set(), storage), false);
});
