import test from "node:test";
import assert from "node:assert/strict";
import { pushBatchIds } from "../../api/_lib/notification-routing.js";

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
