/**
 * /api/payout-webhook — notifications CinetPay Transfer
 *   ?route=ad-revenue  → revenus publicitaires (régie, secret partagé)
 *   ?route=reconcile   → réconciliation des retraits en vol (cron, CRON_SECRET)
 *
 * Ne jamais faire confiance au body seul : toujours re-interroger CinetPay.
 * Ne jamais logger l'URL contenant le token.
 */
import { timingSafeEqual } from "node:crypto";
import adRevenue from "./_lib/ad-revenue.js";
import { applyCors, getAdminClient, rateLimitAsync } from "./_shared.js";
import {
  CINETPAY_TRANSFER_TOKEN as TOKEN,
  applyTransferResult,
  checkTransfer,
} from "./_lib/cinetpay-transfer.js";

const CRON_SECRET = process.env.CRON_SECRET || "";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Un retrait resté « requested » sans trace chez CinetPay après ce délai n'a jamais été transmis.
const STALE_REQUESTED_MS = 30 * 60_000;

const MAX_WEBHOOK_BYTES = 512 * 1024;

async function readBody(req) {
  let buffer;

  if (req.body && typeof req.body === "object" &&
      !Buffer.isBuffer(req.body)) {
    const size = Buffer.byteLength(JSON.stringify(req.body) || "");
    if (size > MAX_WEBHOOK_BYTES) {
      const error = new Error("Payload webhook trop volumineux.");
      error.status = 413;
      throw error;
    }
    return req.body;
  }

  if (typeof req.body === "string") {
    buffer = Buffer.from(req.body);
  } else if (Buffer.isBuffer(req.body)) {
    buffer = req.body;
  } else {
    const chunks = [];
    let total = 0;

    for await (const chunk of req) {
      const part = Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(chunk);

      total += part.length;

      if (total > MAX_WEBHOOK_BYTES) {
        const error = new Error("Payload webhook trop volumineux.");
        error.status = 413;
        throw error;
      }

      chunks.push(part);
    }

    buffer = Buffer.concat(chunks, total);
  }

  if (buffer.length > MAX_WEBHOOK_BYTES) {
    const error = new Error("Payload webhook trop volumineux.");
    error.status = 413;
    throw error;
  }

  const raw = buffer.toString("utf8");
  if (!raw) return {};

  try {
    return JSON.parse(raw);
  } catch {
    try {
      return Object.fromEntries(new URLSearchParams(raw));
    } catch {
      return {};
    }
  }
}

function json(res, status, body) {
  return res.status(status).json(body);
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

function payoutIdFromRef(ref) {
  const id = ref.startsWith("payout_") ? ref.slice("payout_".length) : "";
  return UUID_RE.test(id) ? id : null;
}

async function reconcile(req, res) {
  if (!CRON_SECRET) return json(res, 503, { ok: false, error: "Worker non configuré." });
  if (!safeEqual(req.headers.authorization, `Bearer ${CRON_SECRET}`)) {
    return json(res, 401, { ok: false, error: "Non autorisé." });
  }
  if (!TOKEN) return json(res, 503, { ok: false, error: "Provider non configuré." });

  const admin = getAdminClient();
  const { data: payouts, error } = await admin.rpc("list_payouts_to_reconcile", { p_limit: 25 });
  if (error) {
    console.error("[payout-reconcile] list", error.message);
    return json(res, 500, { ok: false, error: "Lecture impossible." });
  }

  const summary = { checked: 0, paid: 0, cancelled: 0, processing: 0, released: 0, errors: 0 };
  for (const payout of payouts || []) {
    summary.checked += 1;
    try {
      const result = await checkTransfer({ clientTransactionId: `payout_${payout.id}` });
      if (!result.found) {
        const age = Date.now() - new Date(payout.created_at).getTime();
        // Seul un retrait jamais parti chez le fournisseur est libéré automatiquement.
        if (payout.status === "requested" && age > STALE_REQUESTED_MS) {
          const { error: cancelError } = await admin.rpc("cancel_economy_payout", {
            p_payout_id: payout.id,
            p_reason: "NEVER_SENT_TO_PROVIDER",
          });
          if (cancelError) throw cancelError;
          summary.released += 1;
        }
        continue;
      }
      const applied = await applyTransferResult(admin, payout, result.transfer);
      if (applied.error) summary.errors += 1;
      else if (summary[applied.status] !== undefined) summary[applied.status] += 1;
    } catch (e) {
      summary.errors += 1;
      console.error("[payout-reconcile] item", { payout_id: payout.id, error: e?.message });
    }
  }
  return json(res, 200, { ok: true, ...summary });
}

export default async function handler(req, res) {
  if (req.query?.route === "ad-revenue") return adRevenue(req, res);
  if (req.query?.route === "reconcile") {
    try {
      return await reconcile(req, res);
    } catch (e) {
      console.error("[payout-reconcile]", e?.message);
      return json(res, 500, { ok: false, error: "Réconciliation impossible." });
    }
  }
  if (applyCors(req, res)) return;

  // CinetPay pinge en GET pour vérifier l'URL ; POST pour les notifications.
  if (req.method === "GET") return json(res, 200, { ok: true });
  if (req.method !== "POST") return json(res, 405, { ok: false });

  const limit = await rateLimitAsync(req, { key: "payout-webhook", max: 30, windowMs: 60_000 });
  if (!limit.ok) {
    Object.entries(limit.headers || {}).forEach(([key, value]) => res.setHeader(key, value));
    return res.status(limit.status).json(limit.body);
  }

  if (!TOKEN) return json(res, 503, { ok: false, error: "Provider non configuré." });

  let body;
  try {
    body = await readBody(req);
  } catch (error) {
    const status = Number(error?.status) === 413 ? 413 : 500;
    if (status !== 413) {
      console.error("[payout-webhook] body read failed", error?.message);
    }
    return json(res, status, {
      ok: false,
      error: status === 413
        ? "Payload webhook trop volumineux."
        : "Lecture du webhook impossible.",
    });
  }

  const clientTransactionId = String(body.client_transaction_id || "").trim().slice(0, 100);
  const transactionId = String(body.transaction_id || "").trim().slice(0, 100);
  if (!clientTransactionId && !transactionId) {
    return json(res, 400, { ok: false, error: "Référence manquante." });
  }

  let check;
  try {
    check = await checkTransfer({ transactionId, clientTransactionId });
  } catch (err) {
    console.error("[payout-webhook] CinetPay check", err?.name === "AbortError" ? "timeout" : err?.message);
    return json(res, 502, { ok: false, error: "Vérification impossible." });
  }
  if (!check.found) {
    console.error("[payout-webhook] transfer not found", { code: check.code });
    return json(res, 400, { ok: false, error: "Transfert introuvable." });
  }
  const transfer = check.transfer;

  let admin;
  try {
    admin = getAdminClient();
  } catch {
    return json(res, 500, { ok: false, error: "Configuration serveur." });
  }

  const verifiedClientRef = String(transfer.client_transaction_id || "").trim();
  // Empêche une réponse fournisseur de pointer vers un autre payout.
  if (clientTransactionId && verifiedClientRef && verifiedClientRef !== clientTransactionId) {
    console.error("[payout-webhook] client reference mismatch");
    return json(res, 400, { ok: false, error: "Référence fournisseur incohérente." });
  }

  const payoutId = payoutIdFromRef(verifiedClientRef || clientTransactionId);
  if (!payoutId) return json(res, 400, { ok: false, error: "Référence BAARO invalide." });

  const { data: payout, error: payoutError } = await admin
    .from("economy_payouts")
    .select("id, amount_minor, currency, status, created_at")
    .eq("id", payoutId)
    .maybeSingle();
  if (payoutError || !payout) return json(res, 404, { ok: false, error: "Payout introuvable." });

  const result = await applyTransferResult(admin, payout, transfer);
  if (result.error) return json(res, result.httpStatus, { ok: false, error: result.error });
  return json(res, 200, { ok: true, status: result.status, idempotent: Boolean(result.idempotent) });
}
