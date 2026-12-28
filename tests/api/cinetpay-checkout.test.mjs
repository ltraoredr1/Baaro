import test from "node:test";
import assert from "node:assert/strict";
import {
  cinetPayDescription,
  parseCinetPayNotification,
  readCinetPayCheck,
} from "../../api/_lib/cinetpay-checkout.js";

test("lit une notification en formulaire ou en JSON", () => {
  assert.equal(parseCinetPayNotification("cpm_trans_id=order_1&cpm_site_id=9").cpm_trans_id, "order_1");
  assert.equal(parseCinetPayNotification(Buffer.from('{"cpm_trans_id":"a"}')).cpm_trans_id, "a");
  assert.equal(parseCinetPayNotification({ cpm_trans_id: "b" }).cpm_trans_id, "b");
  assert.deepEqual(parseCinetPayNotification(""), {});
});

test("accepte la réponse de vérification documentée", () => {
  const check = readCinetPayCheck({ code: "00", data: { status: "ACCEPTED", amount: "500", currency: "XOF" } });
  assert.deepEqual(check, { status: "ACCEPTED", accepted: true, refused: false, amount: 500, currency: "XOF" });
});

test("ne livre ni un paiement en attente ni un paiement refusé", () => {
  assert.equal(readCinetPayCheck({ code: "662", data: { status: "WAITING_FOR_CUSTOMER" } }).accepted, false);
  const refused = readCinetPayCheck({ code: "627", data: { status: "REFUSED" } });
  assert.equal(refused.accepted, false);
  assert.equal(refused.refused, true);
});

test("nettoie la description", () => {
  assert.equal(cinetPayDescription("BAARO — tip_500"), "BAARO tip 500");
});
