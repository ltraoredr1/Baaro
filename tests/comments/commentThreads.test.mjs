import test from "node:test";
import assert from "node:assert/strict";
import { orderThreads } from "../../src/lib/commentThreads.js";

test("range les réponses sous leur commentaire", () => {
  const out = orderThreads([
    { id: "a", created_at: "2026-01-01T10:00:00Z" },
    { id: "b", created_at: "2026-01-01T10:01:00Z" },
    { id: "c", created_at: "2026-01-01T10:02:00Z", parent_comment_id: "a" },
  ]);
  assert.deepEqual(out.map((x) => [x.id, x.depth]), [["a", 0], ["c", 1], ["b", 0]]);
  assert.equal(out[1].parent.id, "a");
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
