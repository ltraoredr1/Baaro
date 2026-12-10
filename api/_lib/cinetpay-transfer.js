/**
 * Helpers CinetPay Transfer partagés par /api/payouts et /api/payout-webhook.
 * Le token passe en query string (contrainte CinetPay) : ne jamais logger les URL.
 */
export const CINETPAY_TRANSFER_TOKEN = process.env.CINETPAY_TRANSFER_TOKEN || "";
const CHECK_BASE = "https://client.cinetpay.com/v1/transfer/check/money";
const TIMEOUT_MS = 15_000;

export async function fetchWithTimeout(url, options = {}, timeoutMs = TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Montant XOF attendu : unités internes (1 XOF = 100) multiples de 500. */
export function xofFromMinor(amountMinor) {
  const minor = Number(amountMinor);
  if (!Number.isSafeInteger(minor) || minor <= 0 || minor % 500 !== 0) return null;
  return minor / 100;
}

/**
 * Interroge CinetPay. Retourne { found: true, transfer } | { found: false } ;
 * lève une erreur si le fournisseur est injoignable.
 */
export async function checkTransfer({ transactionId, clientTransactionId }) {
  const key = transactionId
    ? `transaction_id=${encodeURIComponent(transactionId)}`
    : `client_transaction_id=${encodeURIComponent(clientTransactionId)}`;
  const response = await fetchWithTimeout(
    `${CHECK_BASE}?token=${encodeURIComponent(CINETPAY_TRANSFER_TOKEN)}&lang=fr&${key}`,
    { headers: { Accept: "application/json" } }
  );
  if (response.status >= 500) throw new Error(`CINETPAY_HTTP_${response.status}`);
  const data = await response.json().catch(() => ({}));
  const transfer = Array.isArray(data?.data) ? data.data[0] : data?.data || null;
  if (Number(data?.code) !== 0 || !transfer) return { found: false, code: data?.code };
  return { found: true, transfer };
}

/**
 * Applique le résultat fournisseur vérifié à un payout.
 * Retourne { status, httpStatus, error? }.
 */
export async function applyTransferResult(admin, payout, transfer) {
  if (payout.status === "paid") return { status: "paid", httpStatus: 200, idempotent: true };

  const providerStatus = String(transfer.treatment_status || "").trim().toUpperCase();
  const providerTransactionId = String(transfer.transaction_id || "").trim();

  if (payout.status === "cancelled") {
    if (providerStatus === "VAL") {
      // Fonds rendus au créateur ET transfert payé : alerte de rapprochement manuel.
      console.error("[payout] CRITICAL paid after cancel", {
        payout_id: payout.id,
        provider_reference: providerTransactionId,
      });
      await admin
        .from("economy_payouts")
        .update({ failure_reason: `PAID_AFTER_CANCEL:${providerTransactionId}`.slice(0, 500) })
        .eq("id", payout.id)
        .eq("status", "cancelled");
    }
    return { status: "cancelled", httpStatus: 200, idempotent: true };
  }

  const expected = xofFromMinor(payout.amount_minor);
  const paid = Number(transfer.amount);
  if (expected == null || !Number.isFinite(paid) || paid !== expected) {
    console.error("[payout] amount mismatch", { payout_id: payout.id, expected, paid });
    return { status: payout.status, httpStatus: 400, error: "Montant inattendu." };
  }

  const currency = String(transfer.currency || "").trim().toUpperCase();
  if (currency && currency !== "XOF") {
    console.error("[payout] currency mismatch", { payout_id: payout.id, currency });
    return { status: payout.status, httpStatus: 400, error: "Devise fournisseur inattendue." };
  }

  // Seul VAL est un succès final documenté par CinetPay.
  if (providerStatus === "VAL") {
    if (!providerTransactionId) {
      return { status: payout.status, httpStatus: 502, error: "Référence fournisseur manquante." };
    }
    const { error } = await admin.rpc("complete_economy_payout", {
      p_payout_id: payout.id,
      p_provider: "cinetpay",
      p_provider_reference: providerTransactionId,
    });
    if (error) {
      console.error("[payout] complete rpc", error.message);
      return { status: payout.status, httpStatus: 500, error: "Finalisation impossible." };
    }
    return { status: "paid", httpStatus: 200 };
  }

  if (providerStatus === "REJ") {
    const { error } = await admin.rpc("cancel_economy_payout", {
      p_payout_id: payout.id,
      p_reason: `PROVIDER_REJECTED:${String(transfer.comment || "").slice(0, 400)}`,
    });
    if (error) {
      console.error("[payout] cancel rpc", error.message);
      return { status: payout.status, httpStatus: 500, error: "Annulation impossible." };
    }
    return { status: "cancelled", httpStatus: 200 };
  }

  const update = { status: "processing", provider: "cinetpay" };
  if (providerTransactionId) update.provider_reference = providerTransactionId;
  const { error } = await admin
    .from("economy_payouts")
    .update(update)
    .eq("id", payout.id)
    .in("status", ["requested", "processing", "unknown"]);
  if (error) {
    console.error("[payout] processing update failed", { payout_id: payout.id, error: error.message });
    return { status: payout.status, httpStatus: 500, error: "Enregistrement du statut impossible." };
  }
  return { status: "processing", httpStatus: 200 };
}
