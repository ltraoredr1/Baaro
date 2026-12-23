import test from "node:test";
import assert from "node:assert/strict";
import { flattenStoryGroups, groupStoriesByAuthor } from "../../src/features/feed/storyRailUtils.js";

const story = (id, author_id) => ({ id, author_id });

test("la barre regroupe les stories en une bulle par auteur et conserve l’ordre reçu", () => {
  const groups = groupStoriesByAuthor([
    story("s1", "author-a"),
    story("s2", "author-b"),
    story("s3", "author-a"),
  ]);

  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map((group) => group.authorId), ["author-a", "author-b"]);
  assert.deepEqual(groups.map((group) => group.preview.id), ["s1", "s2"]);
  assert.deepEqual(groups.map((group) => group.startIndex), [0, 2]);
  assert.deepEqual(flattenStoryGroups(groups).map((item) => item.id), ["s1", "s3", "s2"]);
});

test("les stories sans auteur sont isolées et les lignes sans identifiant ignorées", () => {
  const groups = groupStoriesByAuthor([
    story("s1", null),
    { author_id: null },
    story("s2", null),
  ]);
  assert.deepEqual(groups.map((group) => group.preview.id), ["s1", "s2"]);
});

test('ordre de lecture chronologique et reprise à la première non vue', async () => {
  const { firstUnseenIndex, orderForViewing } = await import('../../src/features/feed/storyRailUtils.js');
  const groups = orderForViewing([{ authorId: 'a', stories: [
    { id: '2', publish_at: '2026-01-02T00:00:00Z' }, { id: '1', publish_at: '2026-01-01T00:00:00Z' },
  ] }]);
  assert.deepEqual(groups[0].stories.map((s) => s.id), ['1', '2']);
  assert.equal(firstUnseenIndex(groups[0], new Set(['1'])), 1);
  assert.equal(firstUnseenIndex(groups[0], new Set(['1', '2'])), 0);
});
