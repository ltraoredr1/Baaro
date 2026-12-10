import { timingSafeEqual } from 'node:crypto';
import { applyCors, getAdminClient, rateLimitAsync } from '../_shared.js';

const SECRET = process.env.BAARO_AD_REVENUE_SECRET || '';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^[A-Za-z0-9:_.-]{6,120}$/;
const MAX_GROSS_MINOR = 1_000_000_000; // 10 000 000 XOF par écriture : au-delà, erreur de la régie.

const ERRORS = [
  [/CREATOR_NOT_FOUND/, 404, 'Créateur introuvable.'],
  [/MONETIZATION_DISABLED/, 409, 'Monétisation désactivée pour ce créateur.'],
  [/AD_REVENUE_NOT_FOUND/, 404, 'Revenu publicitaire introuvable.'],
  [/INVALID_ECONOMY_EVENT/, 400, 'Données de revenu publicitaire invalides.'],
];

function safeEqual(given, expected) {
  const a = Buffer.from(String(given || '')), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function fail(res, status, error) {
  return res.status(status).json({ ok: false, error });
}

/**
 * POST /api/ad-revenue (secret x-baaro-ad-secret)
 *  { action?: 'record', creator_id, gross_minor, provider_fee_minor?, idempotency_key, reference_id?, metadata? }
 *  { action: 'reverse', idempotency_key, ratio?, reason? }   ratio = part cumulée annulée (0..1)
 */
export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== 'POST') return fail(res, 405, 'Méthode non autorisée.');
  const limit = await rateLimitAsync(req, { key: 'ad-revenue', max: 120, windowMs: 60000 });
  if (!limit.ok) return res.status(limit.status).json(limit.body);
  if (!SECRET || !safeEqual(req.headers['x-baaro-ad-secret'], SECRET)) return fail(res, 401, 'Non autorisé.');

  let b = req.body || {};
  if (typeof b === 'string') {
    try { b = JSON.parse(b); } catch { return fail(res, 400, 'JSON invalide.'); }
  }
  const action = String(b.action || 'record');
  const idempotency = String(b.idempotency_key || '').trim();
  if (!KEY_RE.test(idempotency)) return fail(res, 400, 'idempotency_key invalide.');

  try {
    const admin = getAdminClient();

    if (action === 'reverse') {
      const ratio = b.ratio == null ? 1 : Number(b.ratio);
      if (!Number.isFinite(ratio) || ratio <= 0 || ratio > 1) return fail(res, 400, 'ratio invalide (0 < ratio ≤ 1).');
      const { data, error } = await admin.rpc('reverse_ad_creator_revenue', {
        p_idempotency_key: idempotency,
        p_ratio: ratio,
        p_reason: String(b.reason || 'ad_adjustment').slice(0, 200),
      });
      if (error) throw error;
      return res.status(200).json({ ok: true, reversed_minor: Number(data || 0) });
    }

    if (action !== 'record') return fail(res, 400, 'Action inconnue.');

    const creatorId = String(b.creator_id || '');
    const grossMinor = Number(b.gross_minor);
    const feeMinor = Number(b.provider_fee_minor ?? 0);
    const referenceId = b.reference_id == null || b.reference_id === '' ? null : String(b.reference_id);
    const metadata = b.metadata && typeof b.metadata === 'object' && !Array.isArray(b.metadata) ? b.metadata : {};

    if (!UUID_RE.test(creatorId)) return fail(res, 400, 'creator_id invalide.');
    if (referenceId && !UUID_RE.test(referenceId)) return fail(res, 400, 'reference_id invalide.');
    if (!Number.isSafeInteger(grossMinor) || grossMinor <= 0 || grossMinor > MAX_GROSS_MINOR) return fail(res, 400, 'gross_minor invalide.');
    if (!Number.isSafeInteger(feeMinor) || feeMinor < 0 || feeMinor > grossMinor) return fail(res, 400, 'provider_fee_minor invalide.');
    if (JSON.stringify(metadata).length > 4000) return fail(res, 400, 'metadata trop volumineux.');

    const { data, error } = await admin.rpc('record_ad_creator_revenue', {
      p_idempotency_key: idempotency,
      p_creator_id: creatorId,
      p_gross_minor: grossMinor,
      p_provider_fee_minor: feeMinor,
      p_reference_id: referenceId,
      p_metadata: metadata,
    });
    if (error) throw error;
    return res.status(200).json({ ok: true, ledger_id: data });
  } catch (e) {
    const msg = String(e?.message || '');
    const hit = ERRORS.find(([re]) => re.test(msg));
    if (hit) return fail(res, hit[1], hit[2]);
    console.error('[ad-revenue]', msg);
    return fail(res, 500, 'Revenu publicitaire impossible.');
  }
}
