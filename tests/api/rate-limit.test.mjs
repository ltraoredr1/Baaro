import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// _shared.js importe Stripe et Supabase, inutiles ici : on les remplace.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "stripe") {
      return { url: "data:text/javascript,export default class {}", shortCircuit: true };
    }
    if (specifier === "@supabase/supabase-js") {
      return { url: "data:text/javascript,export const createClient = () => ({})", shortCircuit: true };
    }
    return next(specifier, context);
  },
});

process.env.VERCEL_ENV = "production";
process.env.UPSTASH_REDIS_REST_URL = "https://redis.test";
process.env.UPSTASH_REDIS_REST_TOKEN = "test";

// Faux Upstash avec horloge contrôlée.
let now = 0;
const db = new Map();
globalThis.fetch = async (url) => {
  const [command, rawKey, seconds, option] = new URL(url).pathname.slice(1).split("/");
  const key = decodeURIComponent(rawKey);
  let entry = db.get(key);
  if (entry?.expiresAt <= now) entry = undefined;
  let result;
  if (command === "incr") {
    entry ||= { count: 0, expiresAt: Infinity };
    result = ++entry.count;
  } else if (option === "NX" && entry.expiresAt !== Infinity) {
    result = 0;
  } else {
    entry.expiresAt = now + Number(seconds) * 1000;
    result = 1;
  }
  db.set(key, entry);
  return { ok: true, json: async () => ({ result }) };
};

const { rateLimitAsync } = await import("../../api/_shared.js");
const req = { headers: { "x-forwarded-for": "203.0.113.7" } };
const call = (options) => rateLimitAsync(req, { key: "t", max: 2, windowMs: 60_000, ...options });

test("la fenêtre se termine même si les requêtes continuent", async () => {
  db.clear();
  now = 0;
  assert.equal((await call()).ok, true);
  assert.equal((await call()).ok, true);
  now = 40_000;
  assert.equal((await call()).status, 429);
  now = 60_000;
  assert.equal((await call()).ok, true);
});

test("deux comptes derrière la même IP ont chacun leur quota", async () => {
  db.clear();
  await call({ identifier: "a" });
  await call({ identifier: "a" });
  assert.equal((await call({ identifier: "a" })).status, 429);
  assert.equal((await call({ identifier: "b" })).ok, true);
});

test("une clé restée sans expiration est réparée", async () => {
  db.clear();
  now = 0;
  db.set("rl:t:203.0.113.7", { count: 50, expiresAt: Infinity });
  assert.equal((await call()).status, 429);
  now = 60_000;
  assert.equal((await call()).ok, true);
});
