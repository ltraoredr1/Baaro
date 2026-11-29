import test from "node:test";
import assert from "node:assert/strict";
import {
  countResults,
  flattenResults,
  formatCount,
  isSearchable,
  loadRecents,
  normalizeQuery,
  normalizeResults,
  pushRecent,
  saveRecents,
  splitHighlight,
} from "../../src/lib/searchUtils.js";

test("normalizeQuery réduit les espaces et borne la longueur", () => {
  assert.equal(normalizeQuery("  ba   ro  "), "ba ro");
  assert.equal(normalizeQuery(null), "");
  assert.equal(normalizeQuery("a".repeat(200)).length, 80);
});

test("isSearchable ignore les @ et # de tête", () => {
  assert.equal(isSearchable("a"), false);
  assert.equal(isSearchable("@a"), false);
  assert.equal(isSearchable("#"), false);
  assert.equal(isSearchable("ab"), true);
  assert.equal(isSearchable("@ab"), true);
});

test("normalizeResults tolère null, objets partiels et valeurs invalides", () => {
  assert.equal(countResults(normalizeResults(null)), 0);
  const r = normalizeResults({ users: [{ id: 1 }], posts: "oops", videos: null });
  assert.deepEqual(r.users, [{ id: 1 }]);
  assert.deepEqual(r.posts, []);
  assert.deepEqual(r.videos, []);
  assert.deepEqual(r.shops, []);
});

test("flattenResults respecte l'ordre d'affichage et le filtre", () => {
  const r = normalizeResults({ users: [{ id: "u" }], posts: [{ id: "p" }], hashtags: [{ tag: "t" }] });
  assert.deepEqual(flattenResults(r).map((i) => i.type), ["users", "posts", "hashtags"]);
  assert.deepEqual(flattenResults(r, "posts").map((i) => i.type), ["posts"]);
  assert.equal(countResults(r), 3);
});

test("splitHighlight surligne sans casser sur les caractères spéciaux", () => {
  assert.deepEqual(splitHighlight("Bamako Bamako", "bam"), [
    { text: "Bam", match: true },
    { text: "ako ", match: false },
    { text: "Bam", match: true },
    { text: "ako", match: false },
  ]);
  // Caractères regex : ne doit ni lever d'erreur ni mal découper
  assert.deepEqual(splitHighlight("a.b (c)", "(c)"), [
    { text: "a.b ", match: false },
    { text: "(c)", match: true },
  ]);
  assert.deepEqual(splitHighlight("abc", "@"), [{ text: "abc", match: false }]);
  assert.deepEqual(splitHighlight(null, "ab"), [{ text: "", match: false }]);
});

test("pushRecent déduplique, met en tête et plafonne", () => {
  assert.deepEqual(pushRecent(["b", "Ab"], "ab"), ["ab", "b"]);
  assert.deepEqual(pushRecent(["x"], "a"), ["x"]); // trop court : ignoré
  assert.equal(pushRecent(["1", "2", "3"], "nouveau", 3).length, 3);
  assert.deepEqual(pushRecent(undefined, "ab"), ["ab"]);
});

test("loadRecents / saveRecents survivent à un stockage défaillant", () => {
  const store = new Map();
  const ok = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  saveRecents(ok, ["ab", "cd"]);
  assert.deepEqual(loadRecents(ok), ["ab", "cd"]);

  const broken = {
    getItem() { throw new Error("denied"); },
    setItem() { throw new Error("quota"); },
  };
  assert.deepEqual(loadRecents(broken), []);
  assert.doesNotThrow(() => saveRecents(broken, ["x"]));
  assert.deepEqual(loadRecents({ getItem: () => "{pas du json" }), []);
  assert.deepEqual(loadRecents(null), []);
});

test("formatCount compacte les grands nombres", () => {
  assert.equal(formatCount(950), "950");
  assert.equal(formatCount(1200), "1.2 k");
  assert.equal(formatCount(2_000_000), "2 M");
  assert.equal(formatCount(undefined), "0");
});
