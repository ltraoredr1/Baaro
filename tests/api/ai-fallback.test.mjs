import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Charge api/live.js sans ses dépendances externes et expose la cascade.
const STUBS = {
  stripe: "export default class {}",
  "@supabase/supabase-js": "export const createClient = () => ({})",
  "web-push": "export default {}",
};
registerHooks({
  resolve(specifier, context, next) {
    return STUBS[specifier]
      ? { url: `data:text/javascript,${STUBS[specifier]}`, shortCircuit: true }
      : next(specifier, context);
  },
  load(url, context, next) {
    const result = next(url, context);
    if (!url.endsWith("/api/live.js")) return result;
    return { ...result, source: `${result.source}\nexport { invokeWithFallback };` };
  },
});

for (const name of Object.keys(process.env)) {
  if (/^(LUMEN|GROQ|MISTRAL|GEMINI|BAARO_AI)_/.test(name)) delete process.env[name];
}
const { invokeWithFallback } = await import("../../api/live.js");
const { recordSuccess } = await import("../../api/_lib/ai/router.js");

const calls = [];
let respond;
globalThis.fetch = (url, options) => {
  calls.push({ url: String(url), signal: options.signal });
  return respond(String(url), options.signal);
};
const hang = (_url, signal) =>
  new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
const ask = (extra) =>
  invokeWithFallback({ normalizedMessages: [{ role: "user", content: "Salut" }], system: "s", maxTokens: 10, ...extra });

test.beforeEach(() => {
  calls.length = 0;
  for (const name of ["groq", "mistral", "gemini", "gemini-fallback"]) recordSuccess(name);
  delete process.env.GROQ_API_KEY;
  delete process.env.GEMINI_API_KEY;
});

test("Gemini n'est appelé qu'une fois sans modèle de secours configuré", async () => {
  process.env.GEMINI_API_KEY = "k";
  respond = async () => ({ ok: false, status: 503, json: async () => ({}) });
  await assert.rejects(ask(), { status: 502 });
  assert.equal(calls.length, 1);
});

test("le budget total est respecté et les appels trop lents sont annulés", async () => {
  process.env.GROQ_API_KEY = "k";
  process.env.GEMINI_API_KEY = "k";
  respond = hang;
  const start = Date.now();
  await assert.rejects(ask({ budgetMs: 2100 }), { status: 502 });
  assert.ok(Date.now() - start < 3500);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].signal.aborted, true);
});

test("le secours répond quand le premier fournisseur échoue", async () => {
  process.env.GROQ_API_KEY = "k";
  process.env.GEMINI_API_KEY = "k";
  respond = async (url) =>
    url.includes("groq")
      ? { ok: false, status: 429, json: async () => ({}) }
      : { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: "Bonjour" }] } }] }) };
  assert.equal((await ask()).reply, "Bonjour");
});
