import test from "node:test";
import assert from "node:assert/strict";
import { getClientIp } from "../../api/_lib/client-ip.js";

test("uses the proxy-appended rightmost address, not a spoofable first entry", () => {
  assert.equal(
    getClientIp({ "x-forwarded-for": "203.0.113.44, 198.51.100.27" }),
    "198.51.100.27",
  );
});

test("validates forwarded addresses and supports IPv6", () => {
  assert.equal(
    getClientIp({ "x-forwarded-for": "not-an-ip, 2001:db8::9" }),
    "2001:db8::9",
  );
  assert.equal(
    getClientIp({ "x-forwarded-for": ["garbage", "203.0.113.8"] }),
    "203.0.113.8",
  );
});

test("falls back to x-real-ip and then unknown", () => {
  assert.equal(getClientIp({ "x-real-ip": " 203.0.113.2 " }), "203.0.113.2");
  assert.equal(getClientIp({ "x-real-ip": "attacker-input" }), "unknown");
});
