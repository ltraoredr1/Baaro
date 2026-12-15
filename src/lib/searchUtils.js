// Utilitaires purs de la recherche globale (aucune dépendance, testables avec `node --test`).

export const MIN_QUERY_LENGTH = 2;
export const MAX_QUERY_LENGTH = 80;
export const RECENT_KEY = 'baaro:recent-searches';
export const MAX_RECENTS = 6;

export const SECTION_ORDER = ['users', 'groups', 'posts', 'videos', 'shops', 'debates', 'hashtags'];

export const EMPTY_RESULTS = Object.freeze({
  users: [],
  groups: [],
  debates: [],
  posts: [],
  videos: [],
  shops: [],
  hashtags: [],
});

/** Trim, espaces multiples réduits, longueur bornée. */
export function normalizeQuery(query) {
  return String(query ?? '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_QUERY_LENGTH);
}

/** Une requête est exploitable si, sans @ / # de tête, elle garde 2 caractères. */
export function isSearchable(query) {
  const bare = normalizeQuery(query).replace(/^[@#]+/, '');
  return bare.length >= MIN_QUERY_LENGTH;
}

/** Garantit une forme stable même si le RPC renvoie null, un objet partiel ou des non-tableaux. */
export function normalizeResults(data) {
  const out = { ...EMPTY_RESULTS };
  if (!data || typeof data !== 'object') return out;
  for (const key of SECTION_ORDER) {
    out[key] = Array.isArray(data[key]) ? data[key] : [];
  }
  return out;
}

export function countResults(results) {
  return SECTION_ORDER.reduce((sum, key) => sum + (results?.[key]?.length || 0), 0);
}

/** Aplatit les résultats dans l'ordre d'affichage, pour la navigation clavier. */
export function flattenResults(results, filter = 'all') {
  const items = [];
  for (const key of SECTION_ORDER) {
    if (filter !== 'all' && filter !== key) continue;
    for (const data of results?.[key] || []) items.push({ type: key, data });
  }
  return items;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Découpe `text` en segments { text, match } pour surligner la requête.
 * Insensible à la casse, ignore @ / # de tête. Retourne toujours au moins un segment.
 */
export function splitHighlight(text, query) {
  const source = String(text ?? '');
  const needle = normalizeQuery(query).replace(/^[@#]+/, '');
  if (!source || needle.length < MIN_QUERY_LENGTH) return [{ text: source, match: false }];

  const re = new RegExp(escapeRegExp(needle), 'gi');
  const parts = [];
  let last = 0;
  let m;
  while ((m = re.exec(source)) !== null) {
    if (m.index > last) parts.push({ text: source.slice(last, m.index), match: false });
    parts.push({ text: m[0], match: true });
    last = m.index + m[0].length;
    if (m[0].length === 0) re.lastIndex += 1; // sécurité anti-boucle infinie
  }
  if (last < source.length) parts.push({ text: source.slice(last), match: false });
  return parts.length ? parts : [{ text: source, match: false }];
}

/** Ajoute une recherche en tête de l'historique (sans doublon, insensible à la casse). */
export function pushRecent(list, query, max = MAX_RECENTS) {
  const q = normalizeQuery(query);
  if (!isSearchable(q)) return Array.isArray(list) ? list : [];
  const rest = (Array.isArray(list) ? list : []).filter(
    (item) => typeof item === 'string' && item.toLowerCase() !== q.toLowerCase()
  );
  return [q, ...rest].slice(0, max);
}

export function loadRecents(storage) {
  try {
    const raw = storage?.getItem(RECENT_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((s) => typeof s === 'string').slice(0, MAX_RECENTS)
      : [];
  } catch {
    return [];
  }
}

export function saveRecents(storage, list) {
  try {
    storage?.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    /* stockage plein ou bloqué : l'historique est un confort, pas une nécessité */
  }
}

/** Nombre compact : 1 200 -> 1,2 k */
export function formatCount(value) {
  const n = Number(value) || 0;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace('.0', '')} M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace('.0', '')} k`;
  return String(n);
}
