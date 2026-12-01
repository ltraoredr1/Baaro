const AUTH_USER_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isProfileUserId(value) {
  return typeof value === "string" && AUTH_USER_ID_RE.test(value);
}

/** Retourne une URL web normalisée ou null si le schéma/hôte est invalide. */
export function normalizeProfileWebUrl(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;

  const candidate = /^[a-z][a-z\d+.-]*:/i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(candidate);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      !url.hostname ||
      url.username ||
      url.password
    ) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

export function isValidProfilePhone(value) {
  const compact = String(value ?? "").trim().replace(/[\s().-]/g, "");
  return /^\+?\d{6,15}$/.test(compact);
}
