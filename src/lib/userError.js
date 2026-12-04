// Jamais de message technique à l'écran : on garde les phrases rédigées en français,
// le reste est remplacé (le détail part dans la console).
const NETWORK = /failed to fetch|networkerror|load failed|network request failed|unable to resolve host|no address associated with hostname|could not resolve|name or service not known|temporary failure in name resolution|dns/i;
const TECHNICAL =
  /\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b|PGRST\w*|JWT|TypeError|ReferenceError|violates|duplicate key|row-level|permission denied|schema cache|does not exist|invalid input|syntax error|undefined|\bnull\b|[{}]|=>|https?:\/\//;
const FRENCH =
  /[éèêàâùûçîïôœ]|\b(le|la|les|un|une|des|de|du|vous|votre|pas|est|impossible|erreur|introuvable|invalide|trop|aucun)\b/i;

export function userError(error, fallback = "Une erreur est survenue. Réessayez.") {
  const raw = String((typeof error === "string" ? error : error?.message) || "").trim();
  if (!raw) return fallback;
  if (NETWORK.test(raw)) {
    return "Connexion Internet indisponible. Activez le Wi-Fi ou les données mobiles, puis appuyez à nouveau sur « Commencer ».";
  }
  if (raw.length <= 200 && FRENCH.test(raw) && !TECHNICAL.test(raw)) return raw;
  console.error("[BAARO]", error);
  return fallback;
}
