export const GUEST_KEY = "baaro_is_guest";
export const GUEST_OK_KEY = "baaro_guest_ok";

function read(storage, key) {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(storage, key, value) {
  try {
    storage?.setItem(key, value);
  } catch {}
}

function remove(storage, key) {
  try {
    storage?.removeItem(key);
  } catch {}
}

/**
 * Le marqueur GUEST_OK en localStorage était utilisé par les versions
 * précédentes pour mémoriser le mode invité local. Le migrer vers GUEST_KEY
 * permet désormais de le distinguer du consentement temporaire à l'invité Supabase.
 */
export function hasLocalGuestPreference(
  storage = globalThis.localStorage
) {
  if (read(storage, GUEST_KEY) === "1") return true;
  if (read(storage, GUEST_OK_KEY) !== "1") return false;
  write(storage, GUEST_KEY, "1");
  remove(storage, GUEST_OK_KEY);
  return true;
}

export function setLocalGuestPreference(
  storage = globalThis.localStorage,
  session = globalThis.sessionStorage
) {
  write(storage, GUEST_KEY, "1");
  // Le mode local ne vaut jamais consentement à un compte Supabase anonyme.
  remove(storage, GUEST_OK_KEY);
  remove(session, GUEST_OK_KEY);
}

export function clearLocalGuestPreference(storage = globalThis.localStorage) {
  remove(storage, GUEST_KEY);
  remove(storage, GUEST_OK_KEY);
}

export function clearGuestFlags(
  storage = globalThis.localStorage,
  session = globalThis.sessionStorage
) {
  remove(storage, GUEST_KEY);
  remove(storage, GUEST_OK_KEY);
  remove(session, GUEST_OK_KEY);
}

/** Consentement au flux distinct d'authentification Supabase anonyme. */
export function isGuestOkThisSession(
  storage = globalThis.localStorage,
  session = globalThis.sessionStorage
) {
  return read(storage, GUEST_OK_KEY) === "1" || read(session, GUEST_OK_KEY) === "1";
}

/** Classe un état Supabase sans assimiler l'invité local à un compte anonyme. */
export function getAuthDisposition(
  event,
  session,
  { localGuestPreference = false, guestChosenThisRun = false, anonymousAllowed = false } = {}
) {
  const user = session?.user;
  const hasUser = Boolean(user?.id);
  const isAnonymous = Boolean(user?.is_anonymous);

  // A volontaire signIn() est le seul événement qui peut quitter un choix
  // d'invité effectué pendant ce lancement. INITIAL_SESSION/TOKEN_REFRESHED
  // peuvent provenir d'une récupération asynchrone commencée avant ce choix.
  if (guestChosenThisRun && event !== "SIGNED_IN" && localGuestPreference) {
    return "local-guest";
  }

  if (hasUser && !isAnonymous) return "authenticated";
  if (hasUser && isAnonymous) {
    if (event === "SIGNED_IN" && anonymousAllowed) return "supabase-anonymous";
    if (localGuestPreference) return "local-guest";
    return anonymousAllowed ? "supabase-anonymous" : "reject-anonymous";
  }

  return localGuestPreference ? "local-guest" : "signed-out";
}
