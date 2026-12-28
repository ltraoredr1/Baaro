import test from "node:test";
import assert from "node:assert/strict";
import {
  AI_HISTORY_LEGACY_PREFIX,
  aiHistoryKey,
  readAiMemory,
  removeAiHistory,
  writeAiMemory,
} from "../../src/features/ai/aiHistoryStorage.js";

function fakeStorage(entries) {
  const map = new Map(Object.entries(entries));
  return {
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    removeItem: (k) => map.delete(k),
    keys: () => [...map.keys()],
  };
}

test("chaque compte et chaque mode a sa propre clé", () => {
  const keys = [aiHistoryKey("a"), aiHistoryKey("b"), aiHistoryKey("a", true)];
  assert.equal(new Set(keys).size, 3);
});

test("sans compte, aucune clé de stockage", () => {
  assert.equal(aiHistoryKey(null), null);
  assert.equal(aiHistoryKey(""), null);
});

test("la purge de l'ancien format conserve les historiques par compte", () => {
  const storage = fakeStorage({
    baaro_ai_chat_v1_anon: "x",
    baaro_ai_chat_v1_anon_griot: "x",
    baaro_ai_chat_v2_a: "x",
    autre: "x",
  });
  removeAiHistory(AI_HISTORY_LEGACY_PREFIX, storage);
  assert.deepEqual(storage.keys(), ["baaro_ai_chat_v2_a", "autre"]);
});

test("la déconnexion efface tous les historiques IA et rien d'autre", () => {
  const storage = fakeStorage({
    baaro_ai_chat_v1_anon: "x",
    baaro_ai_chat_v2_a: "x",
    baaro_ai_chat_v2_a_griot: "x",
    baaro_griot_mode: "1",
  });
  removeAiHistory(undefined, storage);
  assert.deepEqual(storage.keys(), ["baaro_griot_mode"]);
});

test("la mémoire est propre au compte, bornée, effaçable et purgée à la déconnexion", () => {
  const map = new Map();
  const storage = {
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
  assert.equal(writeAiMemory("a", "x".repeat(900), storage), true);
  assert.equal(readAiMemory("a", storage).length, 500);
  assert.equal(readAiMemory("b", storage), "");
  assert.equal(writeAiMemory(null, "x", storage), false);
  writeAiMemory("a", "  ", storage);
  assert.equal(map.size, 0);
  writeAiMemory("a", "Je vends des tissus", storage);
  removeAiHistory(undefined, storage);
  assert.equal(readAiMemory("a", storage), "");
});
