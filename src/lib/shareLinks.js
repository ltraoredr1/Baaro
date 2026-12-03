const UUID = "[0-9a-fA-F-]{36}";
const SHORT_PATH = new RegExp(`^/p-(${UUID})/?$`);
const PENDING_KEY = "baaro:pending_share";
const PENDING_TTL_MS = 60 * 60 * 1000;

export function postShareUrl(origin, postId) {
  return new URL(`/p-${encodeURIComponent(postId)}`, origin).toString();
}

export function postIdFromPath(pathname) {
  return SHORT_PATH.exec(pathname || "")?.[1] || null;
}

/** /p-<id> devient /?post=<id> avant le démarrage du routeur. */
export function normalizeShareLocation() {
  const id = postIdFromPath(window.location.pathname);
  if (!id) return;
  const params = new URLSearchParams(window.location.search);
  params.set("post", id);
  window.history.replaceState(window.history.state, "", `/?${params}`);
}

/** Garde le lien pendant la connexion (e-mail, Google...). */
export function rememberSharedPost(id) {
  try { localStorage.setItem(PENDING_KEY, JSON.stringify({ id, at: Date.now() })); } catch {}
}

export function takeSharedPost() {
  try {
    const saved = JSON.parse(localStorage.getItem(PENDING_KEY) || "null");
    localStorage.removeItem(PENDING_KEY);
    return saved && Date.now() - saved.at < PENDING_TTL_MS ? saved.id : null;
  } catch {
    return null;
  }
}
