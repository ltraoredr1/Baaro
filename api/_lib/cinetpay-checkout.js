// Paiements entrants CinetPay (Checkout v2).
// https://docs.cinetpay.com/api/1.0-en/checkout/verification
export const CINETPAY_PAYMENT_URL = "https://api-checkout.cinetpay.com/v2/payment";
export const CINETPAY_CHECK_URL = "https://api-checkout.cinetpay.com/v2/payment/check";

// La notification arrive en formulaire (x-www-form-urlencoded) ; JSON accepté aussi.
export function parseCinetPayNotification(input) {
  if (input && typeof input === "object" && !Buffer.isBuffer(input)) return input;
  const text = String(input || "").trim();
  if (!text) return {};
  if (text.startsWith("{")) {
    try {
      return JSON.parse(text);
    } catch {
      return {};
    }
  }
  return Object.fromEntries(new URLSearchParams(text));
}

// Seule la réponse de vérification fait foi, jamais le contenu de la notification.
export function readCinetPayCheck(response) {
  const data = response?.data || {};
  const status = String(data.status || "").toUpperCase();
  return {
    status,
    accepted: response?.code === "00" && status === "ACCEPTED",
    refused: status === "REFUSED",
    amount: Number(data.amount),
    currency: String(data.currency || "").toUpperCase(),
  };
}

// CinetPay déconseille les caractères spéciaux dans la description.
export function cinetPayDescription(text) {
  return String(text || "").replace(/[^\p{L}\p{N} .:-]+/gu, " ").replace(/\s+/g, " ").trim() || "BAARO";
}
