import test from 'node:test';
import assert from 'node:assert/strict';
import { isPrivateStoryKey, signableKey } from '../../api/_lib/story-private-media.js';

test('seul un fichier privé de l’auteur peut être signé', () => {
  const key = 'stories/abc/private-1f2e.jpg';
  assert.equal(isPrivateStoryKey(key), true);
  assert.equal(signableKey(`private:${key}`, 'abc'), key);
  assert.equal(signableKey(`private:${key}`, 'autre'), null);
  assert.equal(signableKey('private:stories/abc/../x/private-1.jpg', 'abc'), null);
  assert.equal(signableKey('https://media/stories/abc/private-1.jpg', 'abc'), null);
  assert.equal(isPrivateStoryKey('stories/abc/1f2e.jpg'), false);
});
