const UUID = "[0-9a-fA-F-]{36}";
const SHORT_PATH = new RegExp(`^/p-(${UUID})/?$`);
const PENDING_KEY = "baaro:pending_share";
const PENDING_VIDEO_KEY = "baaro:pending_video_share";
const PENDING_TTL_MS = 60 * 60 * 1000;

const pendingId = (saved) => {
  const age = Date.now() - Number(saved?.at);
  return typeof saved?.id === "string" && saved.id.trim() &&
    Number.isFinite(age) && age >= 0 && age < PENDING_TTL_MS
    ? saved.id
    : null;
};

export function postShareUrl(origin, postId) {
  return new URL(`/p-${encodeURIComponent(postId)}`, origin).toString();
}

export function videoShareUrl(origin, videoId) {
  const id = String(videoId ?? "").trim();
  if (!id) throw new TypeError("Un identifiant vidéo est requis.");

  const url = new URL("/", origin);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new TypeError("Le lien de partage doit utiliser HTTP ou HTTPS.");
  }
  url.searchParams.set("video", id);
  return url.toString();
}

/** Copie aussi dans les anciennes WebView Android sans Clipboard API. */
export async function copyTextToClipboard(text) {
  const value = String(text ?? "");
  if (!value) return false;

  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Certaines WebView exposent l’API sans accorder la permission.
    }
  }

  if (typeof document === "undefined" || !document.body) return false;

  const textarea = document.createElement("textarea");
  const previousFocus = document.activeElement;
  textarea.value = value;
  textarea.setAttribute("readonly", "");
  textarea.setAttribute("aria-hidden", "true");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  textarea.style.top = "0";

  try {
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    return Boolean(document.execCommand?.("copy"));
  } catch {
    return false;
  } finally {
    textarea.remove();
    previousFocus?.focus?.();
  }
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
    return pendingId(saved);
  } catch {
    return null;
  }
}

export function rememberSharedVideo(id) {
  try {
    localStorage.setItem(PENDING_VIDEO_KEY, JSON.stringify({ id, at: Date.now() }));
  } catch {}
}

export function takeSharedVideo() {
  try {
    const saved = JSON.parse(localStorage.getItem(PENDING_VIDEO_KEY) || "null");
    localStorage.removeItem(PENDING_VIDEO_KEY);
    return pendingId(saved);
  } catch {
    return null;
  }
}
