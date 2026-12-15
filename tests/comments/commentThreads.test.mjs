import test from "node:test";
import assert from "node:assert/strict";
import { orderThreads } from "../../src/lib/commentThreads.js";
import { activeMention, applyMention, splitMentions } from "../../src/lib/mentionText.js";

test("range les réponses sous leur commentaire", () => {
  const out = orderThreads([
    { id: "a", created_at: "2026-01-01T10:00:00Z" },
    { id: "b", created_at: "2026-01-01T10:01:00Z" },
    { id: "c", created_at: "2026-01-01T10:02:00Z", parent_comment_id: "a" },
  ]);
  assert.deepEqual(out.map((x) => [x.id, x.depth]), [["a", 0], ["c", 1], ["b", 0]]);
  assert.equal(out[1].parent.id, "a");
});

test("conserve les niveaux de réponses imbriquées", () => {
  const out = orderThreads([
    { id: "root", created_at: "2026-01-01T10:00:00Z" },
    { id: "reply", parent_comment_id: "root", created_at: "2026-01-01T10:01:00Z" },
    { id: "nested", parent_comment_id: "reply", created_at: "2026-01-01T10:02:00Z" },
    { id: "deep", parent_comment_id: "nested", created_at: "2026-01-01T10:03:00Z" },
  ]);
  assert.deepEqual(out.map((item) => [item.id, item.depth]), [
    ["root", 0], ["reply", 1], ["nested", 2], ["deep", 3],
  ]);
  assert.equal(out[2].parent.id, "reply");
  assert.equal(out[3].parent.id, "nested");
});

test("une réponse sans parent chargé reste visible", () => {
  const out = orderThreads([{ id: "x", parent_comment_id: "absent", created_at: "2026-01-01" }]);
  assert.equal(out.length, 1);
  assert.equal(out[0].depth, 0);
});

test("des données cycliques ne font rien disparaître", () => {
  const out = orderThreads([
    { id: "a", parent_comment_id: "b", created_at: "1" },
    { id: "b", parent_comment_id: "a", created_at: "2" },
  ]);
  assert.equal(out.length, 2);
});

test("le commentaire épinglé passe en tête", () => {
  const out = orderThreads([
    { id: "a", created_at: "1" },
    { id: "b", created_at: "2", is_pinned: true },
    { id: "c", created_at: "3", parent_comment_id: "b" },
  ]);
  assert.deepEqual(out.map((x) => x.id), ["b", "c", "a"]);
});

test("tri populaire : les plus aimés d'abord, réponses sous leur fil", () => {
  const out = orderThreads([
    { id: "a", created_at: "1", likes_count: 1 },
    { id: "b", created_at: "2", likes_count: 5 },
    { id: "c", created_at: "3", likes_count: 5 },
    { id: "r", created_at: "4", parent_comment_id: "a" },
  ], { sort: "top" });
  assert.deepEqual(out.map((x) => x.id), ["b", "c", "a", "r"]);
});

test("détecte les mentions sans toucher aux e-mails", () => {
  const parts = splitMentions("Salut @awa_diop et @bob. écris à moi@mail.com");
  assert.deepEqual(parts.filter((p) => p.type === "mention").map((p) => p.handle), ["awa_diop", "bob"].filter((h) => h.length >= 3));
  assert.equal(parts.map((p) => p.value).join(""), "Salut @awa_diop et @bob. écris à moi@mail.com");
});

test("saisie d'une mention", () => {
  assert.equal(activeMention("coucou @aw"), "aw");
  assert.equal(activeMention("coucou @aw "), null);
  assert.equal(activeMention("mail@aw"), null);
  assert.equal(applyMention("coucou @aw", "@awa_diop"), "coucou @awa_diop ");
});
