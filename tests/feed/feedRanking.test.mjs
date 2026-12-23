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

test("reste stable avec une date ou des compteurs invalides et un contexte incomplet", () => {
  const malformed = post("malformed", "date-invalide", {
    likes_count: "NaN",
    comments_count: -4,
    reposts_count: Infinity,
    views_count: null,
  });

  assert.ok(Number.isFinite(scorePost(malformed)));
  assert.deepEqual(rankRows([malformed, null]).length, 2);
});

test("l’affinité favorise un auteur apprécié et pénalise un auteur masqué", () => {
  const row = post("p", "2026-11-30T10:00:00.000Z", { author_id: "a" });
  const base = scorePost(row, context);
  assert.ok(scorePost(row, { ...context, affinity: new Map([["a", 20]]) }) > base);
  assert.ok(scorePost(row, { ...context, affinity: new Map([["a", -40]]) }) < base);
});

test("alterne les auteurs sans perdre de publication", () => {
  const date = "2026-11-30T10:00:00.000Z";
  const rows = [post("1", date, { author_id: "a" }), post("2", date, { author_id: "a" }), post("3", date, { author_id: "b" })];
  assert.deepEqual(rankRows(rows, context).map(({ id }) => id), ["1", "3", "2"]);
});
