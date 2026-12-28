import test from "node:test";
import assert from "node:assert/strict";
import { drainOutbox, isPermanentRefusal } from "../../src/lib/outboxPolicy.js";

test("un refus définitif ne bloque pas les messages suivants", async () => {
  const done = [];
  const sent = await drainOutbox([1, 2, 3], async (n) => {
    if (n === 1) throw { code: "42501" };
    done.push(n);
  });
  assert.equal(sent, 2);
  assert.deepEqual(done, [2, 3]);
});

test("une coupure arrête la file pour préserver l'ordre", async () => {
  const tried = [];
  await drainOutbox([1, 2, 3], async (n) => {
    tried.push(n);
    if (n === 2) throw new TypeError("Failed to fetch");
  });
  assert.deepEqual(tried, [1, 2]);
});

test("seuls les refus répétables sont définitifs", () => {
  assert.equal(isPermanentRefusal({ code: "23514" }), true);
  assert.equal(isPermanentRefusal({ code: "PGRST301" }), false);
  assert.equal(isPermanentRefusal(new Error("x")), false);
});
