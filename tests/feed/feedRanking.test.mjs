import test from "node:test";
import assert from "node:assert/strict";
import { rankRows, scorePost } from "../../src/lib/feedRanking.js";

const NOW = Date.parse("2026-11-30T12:00:00.000Z");
const context = { userId: "me", following: new Set(["friend"]), now: NOW };

const post = (id, createdAt, extra = {}) => ({
  id,
  author_id: "other",
  created_at: createdAt,
  likes_count: 0,
  comments_count: 0,
  reposts_count: 0,
  views_count: 0,
  ...extra,
});

test("reclasse ensemble les pages chargées selon le score, pas seulement leur ordre d’arrivée", () => {
  const recentPage = [post("recent-low", "2026-11-30T11:30:00.000Z")];
  const olderPage = [post("older-high", "2026-11-29T12:00:00.000Z", { likes_count: 500 })];

  assert.deepEqual(rankRows([...recentPage, ...olderPage], context).map(({ id }) => id), [
    "older-high",
    "recent-low",
  ]);
});

test("le bonus d’abonnement augmente le score, sans supprimer les autres critères", () => {
  const followed = post("followed", "2026-11-30T10:00:00.000Z", { author_id: "friend" });
  const other = post("other", "2026-11-30T10:00:00.000Z", { author_id: "other" });

  assert.ok(scorePost(followed, context) > scorePost(other, context));
});

test("conserve l’ordre d’entrée lorsque deux publications ont le même score", () => {
  const sameTime = "2026-11-30T10:00:00.000Z";
  const rows = [post("first", sameTime), post("second", sameTime)];

  assert.deepEqual(rankRows(rows, context).map(({ id }) => id), ["first", "second"]);
});
