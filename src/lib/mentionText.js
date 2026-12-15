/** Mentions @pseudo dans un commentaire (fonctions pures, partagées par tous les écrans). */

const CORE = "[a-z0-9_.]";
const makeRe = () => new RegExp(`(^|[^\\w@.])@(${CORE}{3,30})`, "gi");

/** Découpe un texte en morceaux { type: "text" | "mention", value }. */
export function splitMentions(text) {
  const raw = String(text || "");
  const parts = [];
  let last = 0;
  for (const match of raw.matchAll(makeRe())) {
    const handle = match[2].replace(/\.+$/, "");
    if (handle.length < 3) continue;
    const start = match.index + match[1].length;
    if (start > last) parts.push({ type: "text", value: raw.slice(last, start) });
    parts.push({ type: "mention", value: `@${handle}`, handle: handle.toLowerCase() });
    last = start + 1 + handle.length;
  }
  if (last < raw.length) parts.push({ type: "text", value: raw.slice(last) });
  return parts;
}

/** Mot en cours de saisie après un @ en fin de texte (ou null). */
export function activeMention(value) {
  const match = new RegExp(`(?:^|\\s)@(${CORE}{1,30})$`, "i").exec(String(value || ""));
  return match ? match[1].toLowerCase() : null;
}

/** Remplace le mot en cours par le pseudo choisi. */
export function applyMention(value, handle) {
  const clean = String(handle || "").replace(/^@/, "");
  return String(value || "").replace(new RegExp(`(^|\\s)@${CORE}{1,30}$`, "i"), `$1@${clean} `);
}
