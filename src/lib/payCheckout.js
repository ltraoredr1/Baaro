import { supabase } from "../supabaseClient.js";
import { createPayment } from "./paymentProvider.js";

/** Prépare un paiement côté serveur puis redirige vers CinetPay. */
export async function payCheckout(rpcName, args) {
  const { data, error } = await supabase.rpc(rpcName, args);
  if (error) throw error;
  const payment = await createPayment({ provider: "cinetpay", checkoutIntentId: data.id });
  if (!payment?.payment_url) throw new Error("PAYMENT_URL_MISSING");
  window.location.href = payment.payment_url;
}
