import { supabase } from "../../../supabaseClient.js";

// Classement « Pour toi ». Profil local, synchronisé avec Supabase (video_watch_events).
const profileKey = (userId) => `baaro:feed-profile:v1:${userId ? String(userId) : "guest"}`;
const W = { interest: 0.3, engagement: 0.15, watch: 0.3, discovery: 0.1, fresh: 0.15 };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export function loadProfile(userId = null) {
  try {
    const p = JSON.parse(localStorage.getItem(profileKey(userId)) || "{}");
    return {
      tags: p.tags || {},
      authors: p.authors || {},
      seen: p.seen || {},
      fav: p.fav || {},
      bookmarks: p.bookmarks || {},
      interactions: p.interactions || {},
    };
  } catch {
    return { tags: {}, authors: {}, seen: {}, fav: {}, bookmarks: {}, interactions: {} };
  }
}

function saveProfile(p, userId = null) {
  try {
    const top = (o, n) => Object.fromEntries(Object.entries(o).slice(-n));
    localStorage.setItem(
      profileKey(userId),
      JSON.stringify({
        tags: top(p.tags, 150),
        authors: top(p.authors, 200),
        seen: top(p.seen, 300),
        fav: top(p.fav || {}, 200),
        bookmarks: top(p.bookmarks || {}, 500),
        interactions: top(p.interactions || {}, 500),
      })
    );
  } catch {
    /* stockage indisponible */
  }
}

export function extractTags(v) {
  const text = `${v?.title || ""} ${v?.description || ""}`
    .normalize("NFC")
    .toLowerCase()
    .normalize("NFC");
  return [...new Set(text.match(/#[\p{L}\p{N}_]{2,40}/gu) || [])];
}

// À appeler quand l'utilisateur quitte une vidéo (ratio = part regardée, 0..1).
export function recordWatch(video, ratio, userId = null, watchedSeconds = 0) {
  if (!video) return;
  const r = clamp(Number(ratio) || 0, 0, 1);
  const p = loadProfile(userId);
  const before = p.seen[video.id];

  // Un zapping n'est négatif que si la vidéo a réellement été exposée.
  // Une vidéo bloquée, passée trop vite ou jamais démarrée ne pénalise personne.
  if (r < 0.03) {
    const duration = Math.max(0, Number(video.duration) || 0);
    const minimumExposure = duration > 0 ? Math.min(2, duration * 0.8) : 2;
    const actualWatched = Math.max(0, Number(watchedSeconds) || 0);

    if (before == null && actualWatched >= minimumExposure) {
      p.seen[video.id] = 0;
      for (const t of extractTags(video)) {
        p.tags[t] = clamp((p.tags[t] || 0) - 0.35, -2, 5);
      }
      if (video.author_id) {
        const a = p.authors[video.author_id] || [0, 0];
        p.authors[video.author_id] = [a[0] + 1, a[1]];
      }
      saveProfile(p, userId);
    }
    return;
  }

  // Une vidéo revue n'ajoute que la progression : sinon les allers-retours gonflent les goûts.
  if (before == null || r > before) {
    p.seen[video.id] = r;
    const delta = before == null ? r - 0.3 : r - before; // jusqu'au bout = +, zappé = −
    for (const t of extractTags(video)) p.tags[t] = clamp((p.tags[t] || 0) + delta, -2, 5);
    const a = p.authors[video.author_id] || [0, 0];
    p.authors[video.author_id] = before == null ? [a[0] + 1, a[1] + r] : [a[0], a[1] + r - before];
    saveProfile(p, userId);
  }
  // Écriture réseau seulement si la part regardée progresse,
  // ou après 10 minutes sur cet appareil.
  const syncKey = `baaro:video-watch-sync:${userId ? String(userId) : "guest"}:${video.id}`;
  const stamp = `${Date.now()}:${r}`;

  try {
    const [lastAt, lastRatio] = String(localStorage.getItem(syncKey) || "0:0").split(":").map(Number);
    if (Date.now() - lastAt < 10 * 60 * 1000 && r <= (lastRatio || 0) + 0.05) return;
    localStorage.setItem(syncKey, stamp);
  } catch {
    // Si le stockage est indisponible, on conserve la synchronisation.
  }

  const releaseSyncLock = () => {
    try {
      if (localStorage.getItem(syncKey) === stamp) localStorage.removeItem(syncKey);
    } catch {}
  };

  try {
    supabase
      .rpc("record_video_watch", {
        p_video_id: video.id,
        p_ratio: r,
      })
      .then(
        (result) => {
          if (result?.error) releaseSyncLock();
        },
        releaseSyncLock
      );
  } catch {
    releaseSyncLock();
  }
}

function authorStats(v, p) {
  const [n, sum] = p.authors[v.author_id] || [0, 0];
  return { n, avg: n ? sum / n : 0.5 };
}

// Préférence créateur fondée sur les visionnages réels.
// La confiance augmente progressivement avec le nombre de vidéos regardées.
function creatorAffinity(v, p) {
  if (!v?.author_id) return 0;

  const { n, avg } = authorStats(v, p);
  if (n < 2) return 0;

  const confidence = clamp(n / (n + 3), 0, 1);
  return clamp((avg - 0.35) * 0.24, -0.08, 0.12) * confidence;
}

function discoveryScore(v, p) {
  const { n } = authorStats(v, p);
  return (1 / (1 + Math.log10(1 + Number(v.views || 0)))) * (1 / (1 + n * 0.5));
}

// Réduit l'avantage d'un engagement élevé lorsqu'il n'est pas
// accompagné d'un visionnage réel. Nécessite un échantillon suffisant.
function engagementQualityFactor(video) {
  const views = Math.max(0, Number(video?.views) || 0);
  const watchCount = Math.max(0, Number(video?.watch_ratio_count) || 0);
  const watchSum = Math.max(0, Number(video?.watch_ratio_sum) || 0);

  if (views < 20 || watchCount < 10) return 1;

  const engagementActions =
    Math.max(0, Number(video?.likes) || 0) +
    2 * Math.max(0, Number(video?.comments_count) || 0) +
    3 * Math.max(0, Number(video?.shares_count) || 0) +
    3 * Math.max(0, Number(video?.saves_count) || 0);
  const engagementRate = engagementActions / views;
  const retention = clamp(watchSum / watchCount, 0, 1);

  if (engagementRate >= 0.20 && retention < 0.12) return 0.55;
  if (engagementRate >= 0.12 && retention < 0.20) return 0.72;
  if (engagementRate >= 0.08 && retention < 0.25) return 0.85;
  return 1;
}

// Les interactions explicites renforcent l'intérêt pour une vidéo.
export function recordInteraction(videoId, type, userId = null) {
  if (!videoId || !type) return;
  const weights = { like: 1.2, unlike: -1.2, comment: 1.4, share: 1.6 };
  const weight = weights[type];
  if (weight == null) return;

  const p = loadProfile(userId);
  const key = String(videoId);
  p.interactions[key] = clamp((Number(p.interactions[key]) || 0) + weight, -2, 5);
  saveProfile(p, userId);
}

export function scoreVideo(v, p) {
  const tags = extractTags(v);
  const interest = tags.length
    ? clamp(0.5 + tags.reduce((s, t) => s + (p.tags[t] || 0), 0) / tags.length / 4, 0, 1)
    : 0.5;
  const views = Math.max(Number(v.views || 0), 20);
  const engagement = Math.min(1, ((Number(v.likes || 0) + 2 * Number(v.comments_count || 0) + 3 * Number(v.shares_count || 0) + 3 * Number(v.saves_count || 0)) / views) * 5);
  const st = authorStats(v, p);
  const gCount = Number(v.watch_ratio_count || 0);
  const watch = st.n
    ? st.avg
    : gCount >= 5
      ? clamp(Number(v.watch_ratio_sum || 0) / gCount, 0, 1)
      : 0.5;
  const ageH = (Date.now() - new Date(v.created_at).getTime()) / 36e5;
  const fresh = Math.max(0.2, Math.pow(0.5, (Number.isFinite(ageH) ? ageH : 0) / 48));
  const qualityFactor = engagementQualityFactor(v);
  const followsAuthor =
    Boolean(p.fav?.[v.author_id]) || Boolean(p.following?.has(String(v.author_id)));
  const score =
    W.interest * clamp(interest + (followsAuthor ? 0.2 : 0), 0, 1) + W.engagement * engagement * qualityFactor + W.watch * watch +
    W.discovery * discoveryScore(v, p) + W.fresh * fresh +
    creatorAffinity(v, p);
  const personalEngagement = clamp(
    (Number(p.interactions?.[v.id]) || 0) / 8,
    -0.08,
    0.12
  );
  const seenRatio = p.seen[v.id];
  const repeatPenalty = seenRatio == null
    ? 1
    : 1 - 0.9 * clamp(Number(seenRatio) || 0, 0, 1);

  return (score + personalEngagement) * repeatPenalty;
}

export function rankForYou(list, { pinnedId = null, profile = loadProfile() } = {}) {
  let pool = list
    .map((v) => ({ v, s: scoreVideo(v, profile), d: discoveryScore(v, profile) }))
    .sort((a, b) => b.s - a.s);
  const out = [];
  const pin = pinnedId != null ? pool.find((x) => String(x.v.id) === String(pinnedId)) : null;
  if (pin) {
    out.push(pin.v);
    pool = pool.filter((x) => x !== pin);
  }
  while (pool.length) {
    const last = out[out.length - 1]?.author_id;
    const discoverySlot = (out.length + 1) % 5 === 0; // 1 vidéo sur 5
    const cand = discoverySlot ? [...pool].sort((a, b) => b.d - a.d) : pool;
    const pick = cand.find((x) => x.v.author_id !== last) || cand[0]; // pas 2 fois le même créateur
    out.push(pick.v);
    pool = pool.filter((x) => x !== pick);
  }
  return out;
}

/** Classement Tendance BAARO. */
export function rankTrending(list, { profile = loadProfile() } = {}) {
  if (!Array.isArray(list) || list.length < 2) return list || [];
  const maxViews = Math.max(1, ...list.map(v => Math.max(0, Number(v.views || 0))));
  return list.map(video => {
    const views = Math.max(0, Number(video.views || 0));
    const likes = Math.max(0, Number(video.likes || 0));
    const comments = Math.max(0, Number(video.comments_count || 0));
    const shares = Math.max(0, Number(video.shares_count || 0));
    const saves = Math.max(0, Number(video.saves_count || 0));
    const popularity = Math.log1p(views) / Math.log1p(maxViews);
    const engagement = clamp((likes + comments * 2 + shares * 3 + saves * 3) / Math.max(views, 20), 0, 1);
    const count = Math.max(0, Number(video.watch_ratio_count || 0));
    const watch = count > 0 ? clamp(Number(video.watch_ratio_sum || 0) / count, 0, 1) : 0.5;
    const timestamp = new Date(video.created_at || 0).getTime();
    const ageHours = Number.isFinite(timestamp) ? Math.max(0, (Date.now() - timestamp) / 3600000) : Infinity;
    const freshness = Number.isFinite(ageHours) ? Math.pow(0.5, ageHours / 36) : 0;
    const qualityFactor = engagementQualityFactor(video);
    const penalty = profile.seen?.[video.id] != null ? 0.72 : 1;
    const total = popularity * 0.10 + engagement * qualityFactor * 0.30 + watch * 0.40 + freshness * 0.20;
    return { video, score: total * penalty };
  }).sort((a, b) => b.score - a.score).map(item => item.video);
}

// Vidéos enregistrées par l'utilisateur : signal d'intérêt fort.
// rows = lignes video_bookmarks avec la vidéo jointe (author_id, title, description).
export function recordBookmarks(rows, userId = null) {
  const p = loadProfile(userId);
  p.bookmarks ||= {};

  for (const row of rows || []) {
    const v = row?.videos;
    const bookmarkId = row?.video_id || v?.id;
    if (!v || !bookmarkId) continue;

    const key = String(bookmarkId);
    if (p.bookmarks[key]) continue;

    p.bookmarks[key] = Date.now();

    for (const t of extractTags(v)) {
      p.tags[t] = clamp((p.tags[t] || 0) + 1.5, -2, 5);
    }

    if (v.author_id) p.fav[v.author_id] = 1;
  }

  saveProfile(p, userId);
}

// Historique de visionnage venant du serveur (autre appareil, cache vidé).
// Les vidéos déjà connues localement sont ignorées : pas de double comptage.
export function syncWatchHistory(rows, userId = null) {
  const p = loadProfile(userId);
  for (const row of rows || []) {
    const v = row?.videos;
    if (!v || p.seen[row.video_id] != null) continue;
    const r = clamp(Number(row.ratio) || 0, 0, 1);
    p.seen[row.video_id] = r;
    for (const t of extractTags(v)) p.tags[t] = clamp((p.tags[t] || 0) + (r - 0.3), -2, 5);
    if (v.author_id) {
      const a = p.authors[v.author_id] || [0, 0];
      p.authors[v.author_id] = [a[0] + 1, a[1] + r];
    }
  }
  saveProfile(p, userId);
}
