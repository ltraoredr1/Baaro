import test from "node:test";
import assert from "node:assert/strict";
import { chatObjectKey } from "../../api/_lib/chat-media-purge.js";

const base = "https://cdn.example.com";

test("accepte un fichier du dossier chat de l'expéditeur", () => {
  assert.equal(chatObjectKey(`${base}/chat/u1/a.jpg`, "u1", base), "chat/u1/a.jpg");
});

test("refuse le fichier d'un autre, d'un autre dossier ou d'un autre site", () => {
  for (const url of [
    `${base}/chat/u2/a.jpg`,
    `${base}/posts/u1/a.jpg`,
    `${base}/chat/u1/../u2/a.jpg`,
    `${base}/chat/u1/%2e%2e/a.jpg`,
    "https://autre.example.com/chat/u1/a.jpg",
  ]) {
    assert.equal(chatObjectKey(url, "u1", base), null, url);
  }
});
