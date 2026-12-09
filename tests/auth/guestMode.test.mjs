import test from "node:test";
import assert from "node:assert/strict";
import {
  GUEST_KEY,
  GUEST_OK_KEY,
  clearGuestFlags,
  getAuthDisposition,
  hasLocalGuestPreference,
  isGuestOkThisSession,
  setLocalGuestPreference,
} from "../../src/contexts/guestMode.js";

function storage(seed = {}) {
  const values = new Map(Object.entries(seed));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    values,
  };
}

test("migrates the old persisted guest marker without granting anonymous Supabase access", () => {
  const local = storage({ [GUEST_OK_KEY]: "1" });
  const session = storage();

  assert.equal(hasLocalGuestPreference(local), true);
  assert.equal(local.getItem(GUEST_KEY), "1");
  assert.equal(local.getItem(GUEST_OK_KEY), null);
  assert.equal(isGuestOkThisSession(local, session), false);
});

test("local guest selection is persistent but never sets the anonymous-session flag", () => {
  const local = storage();
  const session = storage({ [GUEST_OK_KEY]: "1" });

  setLocalGuestPreference(local, session);

  assert.equal(hasLocalGuestPreference(local), true);
  assert.equal(isGuestOkThisSession(local, session), false);
});

test("clearing auth choice removes local and session guest flags", () => {
  const local = storage({ [GUEST_KEY]: "1", [GUEST_OK_KEY]: "1" });
  const session = storage({ [GUEST_OK_KEY]: "1" });

  clearGuestFlags(local, session);

  assert.equal(local.getItem(GUEST_KEY), null);
  assert.equal(local.getItem(GUEST_OK_KEY), null);
  assert.equal(session.getItem(GUEST_OK_KEY), null);
});

test("restores local guest on an empty session and ignores stale init after runtime choice", () => {
  assert.equal(
    getAuthDisposition("INITIAL_SESSION", null, { localGuestPreference: true }),
    "local-guest"
  );
  assert.equal(
    getAuthDisposition("TOKEN_REFRESHED", { user: { id: "old-user" } }, {
      localGuestPreference: true,
      guestChosenThisRun: true,
    }),
    "local-guest"
  );
});

test("a fresh valid account session takes precedence, and voluntary sign-in exits guest", () => {
  const session = { user: { id: "account-user", is_anonymous: false } };
  assert.equal(
    getAuthDisposition("INITIAL_SESSION", session, { localGuestPreference: true }),
    "authenticated"
  );
  assert.equal(
    getAuthDisposition("SIGNED_IN", session, {
      localGuestPreference: true,
      guestChosenThisRun: true,
    }),
    "authenticated"
  );
});

test("Supabase anonymous sessions remain distinct from local guest and require consent", () => {
  const session = { user: { id: "anonymous-user", is_anonymous: true } };
  assert.equal(
    getAuthDisposition("INITIAL_SESSION", session, { localGuestPreference: true }),
    "local-guest"
  );
  assert.equal(getAuthDisposition("INITIAL_SESSION", session), "reject-anonymous");
  assert.equal(
    getAuthDisposition("SIGNED_IN", session, { anonymousAllowed: true }),
    "supabase-anonymous"
  );
});
