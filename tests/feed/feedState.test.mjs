import test from "node:test";
import assert from "node:assert/strict";
import {
  attachRepostCounts,
  dedupeFeedRows,
  mergeFeedRows,
  mergeLatestFeedRows,
} from "../../src/lib/feedState.js";
import { buildInteractionMap } from "../../src/lib/feedInteractionState.js";

test("fusionne les nouveaux posts en supprimant les doublons", () => {
  const previous = [{ id: "old" }, { id: "same", text: "ancienne version" }];
  const latest = [{ id: "new" }, { id: "same", text: "version récente" }];
  assert.deepEqual(mergeLatestFeedRows(previous, latest), [
    { id: "new" },
    { id: "same", text: "version récente" },
    { id: "old" },
  ]);
});

test("déduplique une page en conservant la première occurrence", () => {
  const rows = [
    { id: "p1", text: "première" },
    { id: "p1", text: "doublon" },
    { text: "sans identifiant" },
    { text: "sans identifiant non plus" },
  ];
  assert.deepEqual(dedupeFeedRows(rows), [
    { id: "p1", text: "première" },
    { text: "sans identifiant" },
    { text: "sans identifiant non plus" },
  ]);
});

test("fusionne une page suivante sans dupliquer et actualise les posts chevauchants", () => {
  const previous = [
    { id: "p1", text: "ancienne valeur" },
    { id: "p2", text: "à conserver" },
  ];
  const incoming = [
    { id: "p1", text: "valeur actualisée" },
    { id: "p3", text: "nouveau post" },
    { id: "p3", text: "doublon de page" },
  ];
  assert.deepEqual(mergeFeedRows(previous, incoming), [
    { id: "p1", text: "valeur actualisée" },
    { id: "p2", text: "à conserver" },
    { id: "p3", text: "nouveau post" },
  ]);
});

test("recalcule les compteurs de repost depuis les lignes de post_reposts", () => {
  const rows = [
    { id: "p1", reposts_count: 99 },
    { id: "p2", reposts_count: 12 },
    { id: "p3" },
  ];
  const reposts = [
    { post_id: "p1" },
    { post_id: "p1" },
    { post_id: "p2" },
  ];
  assert.deepEqual(attachRepostCounts(rows, reposts), [
    { id: "p1", reposts_count: 2 },
    { id: "p2", reposts_count: 1 },
    { id: "p3", reposts_count: 0 },
  ]);
});

test("construit un index groupé des likes, partages et favoris", () => {
  const map = buildInteractionMap({
    userId: "user-1",
    likes: [
      { post_id: "p1", user_id: "user-1" },
      { post_id: "p1", user_id: "user-2" },
      { post_id: "p2", user_id: "user-2" },
    ],
    shares: [{ post_id: "p1" }, { post_id: "p1" }, { post_id: "p2" }],
    bookmarks: [{ post_id: "p2" }],
  });

  assert.deepEqual(map.get("p1"), {
    reactionCount: 2,
    reaction: "like",
    shareCount: 2,
    saved: false,
  });
  assert.deepEqual(map.get("p2"), {
    reactionCount: 1,
    reaction: null,
    shareCount: 1,
    saved: true,
  });
});

test("ignore les lignes d’interaction sans post_id", () => {
  const map = buildInteractionMap({ likes: [{ user_id: "user-1" }], shares: [{}] });
  assert.equal(map.size, 0);
});

test("construit les compteurs de partages agrégés sans compter une ligne comme un partage", () => {
  const map = buildInteractionMap({
    shares: [
      { post_id: "p1", share_count: 7 },
      { post_id: "p2", share_count: 0 },
    ],
  });

  assert.equal(map.get("p1").shareCount, 7);
  assert.equal(map.get("p2").shareCount, 0);
});

test("utilise les compteurs de repost agrégés sans les recompter comme des lignes", () => {
  const rows = [{ id: "p1", reposts_count: 0 }, { id: "p2", reposts_count: 0 }];
  const aggregates = [
    { post_id: "p1", repost_count: 1250 },
    { post_id: "p2", repost_count: 0 },
  ];

  assert.deepEqual(attachRepostCounts(rows, aggregates), [
    { id: "p1", reposts_count: 1250 },
    { id: "p2", reposts_count: 0 },
  ]);
});
