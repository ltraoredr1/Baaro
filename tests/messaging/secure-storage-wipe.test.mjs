import test from "node:test";
import assert from "node:assert/strict";
import { setSecureItem, wipeSecureStorage } from "../../src/lib/messageOutbox.js";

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

test("a private encrypted write already in flight cannot recreate data after logout wipe", async (t) => {
  const values = new Map();
  const keys = new Map();
  const localStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
  const database = {
    createObjectStore() {},
    close() {},
    transaction() {
      const transaction = {
        objectStore: () => ({
          get: (key) => ({ result: keys.get(key) }),
          add: (value, key) => {
            if (keys.has(key)) throw new Error("key already exists");
            keys.set(key, value);
            return { result: undefined };
          },
          delete: (key) => {
            keys.delete(key);
            return { result: undefined };
          },
        }),
      };
      queueMicrotask(() => transaction.oncomplete?.());
      return transaction;
    },
  };
  const indexedDB = {
    open() {
      const request = { result: database };
      queueMicrotask(() => {
        request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    },
  };

  let startEncryption;
  let finishEncryption;
  const encryptionStarted = new Promise((resolve) => {
    startEncryption = resolve;
  });
  const encryptionResult = new Promise((resolve) => {
    finishEncryption = resolve;
  });
  const crypto = {
    getRandomValues: (buffer) => buffer.fill(7),
    subtle: {
      generateKey: async () => ({ generated: true }),
      encrypt: async () => {
        startEncryption();
        return encryptionResult;
      },
    },
  };

  const restoreStorage = replaceGlobal("localStorage", localStorage);
  const restoreIndexedDb = replaceGlobal("indexedDB", indexedDB);
  const restoreCrypto = replaceGlobal("crypto", crypto);
  t.after(() => {
    restoreStorage();
    restoreIndexedDb();
    restoreCrypto();
  });

  const pendingWrite = setSecureItem("baaro:draft:private-user", "private draft");
  await encryptionStarted;
  const pendingWipe = wipeSecureStorage();
  finishEncryption(new Uint8Array([1, 2, 3]).buffer);

  await Promise.all([pendingWrite, pendingWipe]);
  assert.equal(values.has("baaro:draft:private-user"), false);
  assert.equal(keys.has("local-v1"), false);
});
