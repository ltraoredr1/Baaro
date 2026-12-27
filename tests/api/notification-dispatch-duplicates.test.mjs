import test from "node:test";
import assert from "node:assert/strict";
import { loadQueuedPairs, pushBatchIds } from "../../api/_lib/notification-routing.js";

const row = (idempotency_key) => ({ notification_id: "n1", user_id: "u2", idempotency_key });

test("reconnaît l'envoi immédiat d'un message", () => {
  assert.ok(pushBatchIds(row("message:m1")).includes("notification:message:m1"));
});

test("reconnaît un lot commun à plusieurs destinataires (story, débat)", () => {
  assert.ok(pushBatchIds(row("story:s1:a1:u2")).includes("notification:story:s1:a1"));
});

test("sans clé, seul le lot de la base compte", () => {
  assert.deepEqual(pushBatchIds(row(null)), ["db:n1"]);
});

test("la recherche des envois déjà faits reste en petites requêtes", async () => {
  const sizes = [];
  const rows = Array.from({ length: 50 }, (_, i) => ({
    notification_id: `n${i}`,
    user_id: `u${i}`,
    idempotency_key: `interaction:video_comment:u${i}:${"a".repeat(100)}`,
  }));
  const admin = {
    from: () => ({
      select: () => ({
        in: (_, batches) => ({
          in: async () => {
            sizes.push(batches.length);
            return { data: batches.includes("db:n42") ? [{ batch_id: "db:n42", user_id: "u42" }] : [], error: null };
          },
        }),
      }),
    }),
  };
  const pairs = await loadQueuedPairs(admin, rows);
  assert.equal(sizes.length, 5);
  assert.ok(Math.max(...sizes) <= 40);
  assert.deepEqual([...pairs], ["db:n42|u42"]);
});
