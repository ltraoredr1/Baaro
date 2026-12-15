import test from "node:test";
import assert from "node:assert/strict";
import { pickSuggestions } from "../../src/lib/videoSuggestions.js";

const now = Date.parse("2026-12-15T12:00:00Z");
const hoursAgo = (h) => new Date(now - h * 3_600_000).toISOString();
const video = (id, author, over = {}) => ({ id, author_id: author, thumbnail_url: "t.jpg", views: 10, likes: 1, comments_count: 0, created_at: hoursAgo(5), ...over });

test("choisit 3 vidéos de créateurs différents, les plus populaires d'abord", () => {
  const out = pickSuggestions([
    video("a1", "A", { likes: 50 }),
    video("a2", "A", { likes: 40 }),
    video("b1", "B", { likes: 20 }),
    video("c1", "C", { likes: 5 }),
  ], { now });
  assert.deepEqual(out.map((v) => v.id), ["a1", "b1", "c1"]);
});

test("complète avec un même créateur s'il n'y en a pas assez", () => {
  const out = pickSuggestions([video("a1", "A", { likes: 9 }), video("a2", "A"), video("b1", "B")], { now });
  assert.equal(out.length, 3);
});

test("ignore les vidéos sans miniature et celles exclues", () => {
  const out = pickSuggestions([video("x", "A", { thumbnail_url: null }), video("y", "B"), video("z", "C")], { now, excludeIds: ["z"] });
  assert.deepEqual(out.map((v) => v.id), ["y"]);
});

test("une vidéo récente passe devant une ancienne à popularité égale", () => {
  const out = pickSuggestions([video("old", "A", { created_at: hoursAgo(500) }), video("new", "B", { created_at: hoursAgo(1) })], { now, limit: 1 });
  assert.equal(out[0].id, "new");
});
