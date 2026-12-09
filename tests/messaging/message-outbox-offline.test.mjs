import test from "node:test";
import assert from "node:assert/strict";
import { getOutbox, initOutbox, wipeSecureStorage } from "../../src/lib/messageOutbox.js";

function replaceGlobal(name, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, {
    configurable: true,
    writable: true,
    value,
  });
  return () => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else delete globalThis[name];
  };
}

function createStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    clear: () => values.clear(),
    key: (index) => [...values.keys()][index] ?? null,
    get length() { return values.size; },
  };
  return new Proxy(storage, {
    ownKeys: () => [...values.keys()],
    getOwnPropertyDescriptor: (target, key) =>
      values.has(key) ? { configurable: true, enumerable: true, value: values.get(key) } :
        Object.getOwnPropertyDescriptor(target, key),
  });
}

test("legacy outbox survives when encrypted durable storage is unavailable", async (t) => {
  const userId = "legacy-migration-no-crypto";
  const legacyKey = `baaro_outbox_v1:${userId}`;
  const storage = createStorage({
    [legacyKey]: JSON.stringify([{ clientMessageId: "pending-1", queuedAt: Date.now(), text: "pending" }]),
  });
  const restoreStorage = replaceGlobal("localStorage", storage);
  const restoreCrypto = replaceGlobal("crypto", undefined);
  const restoreIndexedDb = replaceGlobal("indexedDB", undefined);
  t.after(() => { restoreStorage(); restoreCrypto(); restoreIndexedDb(); });

  await initOutbox(userId);
  assert.equal(getOutbox(userId).length, 1);
  assert.ok(storage.getItem(legacyKey), "legacy plaintext must remain recoverable until an encrypted copy exists");
});

test("explicit secure wipe removes legacy story drafts", async (t) => {
  const storage = createStorage({
    "baaro_story_draft_user-a": "draft data",
    "baaro_outbox_v1:user-a": "[]",
  });
  const restoreStorage = replaceGlobal("localStorage", storage);
  const restoreCrypto = replaceGlobal("crypto", undefined);
  const restoreIndexedDb = replaceGlobal("indexedDB", undefined);
  t.after(() => { restoreStorage(); restoreCrypto(); restoreIndexedDb(); });

  await wipeSecureStorage();
  assert.equal(storage.getItem("baaro_story_draft_user-a"), null);
  assert.equal(storage.getItem("baaro_outbox_v1:user-a"), null);
});
