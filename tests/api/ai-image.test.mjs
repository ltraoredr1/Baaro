import test from "node:test";
import assert from "node:assert/strict";
import { AI_IMAGE_MAX_BYTES, parseAiImage } from "../../api/_lib/ai/image-input.js";
import { callOpenAICompatible } from "../../api/_lib/ai/openai-compatible.js";

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString("base64");

test("accepte un vrai JPEG et ignore l'absence d'image", () => {
  assert.equal(parseAiImage(undefined), null);
  assert.deepEqual(parseAiImage({ mimeType: "image/jpeg", data: jpeg }), { mimeType: "image/jpeg", data: jpeg });
});

test("refuse un type inconnu, un faux contenu et une image trop lourde", () => {
  assert.throws(() => parseAiImage({ mimeType: "image/svg+xml", data: jpeg }), { status: 400 });
  assert.throws(() => parseAiImage({ mimeType: "image/png", data: jpeg }), { status: 400 });
  assert.throws(() => parseAiImage({ mimeType: "image/jpeg", data: "A".repeat(AI_IMAGE_MAX_BYTES * 2) }), { status: 413 });
});

test("Gemini reçoit l'image avec le dernier message seulement", async () => {
  let body;
  globalThis.fetch = async (_url, options) => {
    body = JSON.parse(options.body);
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: "ok" }] } }] }) };
  };
  await callOpenAICompatible({
    key: "k",
    base: "https://generativelanguage.googleapis.com/v1beta",
    model: "m",
    messages: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: "c" }],
    image: { mimeType: "image/jpeg", data: jpeg },
  });
  assert.equal(body.contents[0].parts.length, 1);
  assert.deepEqual(body.contents[2].parts[1], { inlineData: { mimeType: "image/jpeg", data: jpeg } });
});

test("accepte un vrai PDF, refuse un faux ou un trop lourd", () => {
  const pdf = Buffer.from("%PDF-1.7\n").toString("base64");
  assert.equal(parseAiImage({ mimeType: "application/pdf", data: pdf }).data, pdf);
  assert.throws(() => parseAiImage({ mimeType: "application/pdf", data: jpeg }), { status: 400 });
  assert.throws(() => parseAiImage({ mimeType: "application/pdf", data: "A".repeat(4_000_004) }), { status: 413 });
});
