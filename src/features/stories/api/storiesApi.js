// Seul fichier (avec highlightsApi) qui parle à Supabase pour les stories.
import { supabase } from '../../../supabaseClient.js';
import { uploadExternalMedia } from '../../../lib/externalMedia.js';
import { resolveStoryMedia } from '../lib/privateMedia.js';
import { MAX_UPLOAD_BYTES, MAX_AUDIO_BYTES, FOLLOWS, REACTIONS } from '../constants.js';

const COLUMNS =
  'id, author_id, media_url, media_type, caption, audio_url, audio_title, audio_artist, audio_license, audio_source_url, poll, product, background, stickers, visibility, publish_at, expires_at, created_at';
/** Cache des vues déjà enregistrées, isolé par utilisateur pour éviter les fuites entre sessions. */
const recordedStoryViews = new Map(); // userKey -> Set(storyId)
const pendingStoryViews = new Map(); // userKey -> Set(storyId)

function viewSet(map, userKey) {
  let set = map.get(userKey);
  if (!set) {
    set = new Set();
    map.set(userKey, set);
  }
  return set;
}

function pendingViewMap(userKey) {
  let map = pendingStoryViews.get(userKey);
  if (!map) {
    map = new Map();
    pendingStoryViews.set(userKey, map);
  }
  return map;
}

/** À appeler au logout / changement de compte pour ne pas bloquer les vues du nouvel utilisateur. */
export function clearStoryViewCache(userId) {
  if (userId) {
    const key = String(userId);
    recordedStoryViews.delete(key);
    pendingStoryViews.delete(key);
  } else {
    recordedStoryViews.clear();
    pendingStoryViews.clear();
  }
}

/** Transforme une erreur Supabase en message lisible, en gardant le code d'origine. */
function friendlyError(error, fallback) {
  const code = error?.code;
  const raw = String(error?.message || '');
  let message = raw || fallback;
  if (code === '23505') message = 'Tu as déjà fait cette action.';
  else if (code === '23503') message = 'Cette story n’existe plus.';
  else if (code === '42501' || /row-level security/i.test(raw)) message = 'Action non autorisée sur cette story.';
  else if (code === 'PGRST301' || /jwt/i.test(raw)) message = 'Session expirée, reconnecte-toi.';
  else if (/failed to fetch|networkerror|load failed/i.test(raw)) message = 'Connexion impossible, réessaie.';
  const wrapped = new Error(message);
  wrapped.code = code;
  return wrapped;
}

/** Découpe les filtres .in() : une URL trop longue fait échouer PostgREST. */
async function selectInChunks(ids, run, size = 100) {
  const chunks = [];
  for (let i = 0; i < ids.length; i += size) chunks.push(ids.slice(i, i + size));
  const results = await Promise.all(chunks.map(run));
  for (const result of results) if (result.error) throw result.error;
  return results.flatMap((result) => result.data || []);
}

// ---------- Lecture ----------
export async function fetchActiveStories(userId, followingIds = []) {
  const now = new Date().toISOString();
  const priorityIds = [...new Set([userId, ...followingIds].filter(Boolean))];

  const query = () => supabase
    .from('stories')
    .select(COLUMNS)
    .gt('expires_at', now)
    .lte('publish_at', now)
    .is('deleted_at', null)
    .order('created_at', { ascending: false });

  const requests = [
    query().limit(30),
  ];

  // Récupère séparément les stories des abonnements et du propriétaire :
  // elles ne sont plus exclues simplement parce que 30 stories récentes existent.
  if (priorityIds.length) {
    requests.push(query().in('author_id', priorityIds).limit(1000));
  }

  const results = await Promise.all(requests);
  for (const result of results) {
    if (result.error) throw result.error;
  }

  const unique = new Map();
  for (const result of results) {
    for (const story of result.data || []) unique.set(story.id, story);
  }
  const data = [...unique.values()];

  const ids = [...new Set(data.map((s) => s.author_id).filter(Boolean))];
  const profiles = await selectInChunks(ids, (chunk) => supabase
    .from('profiles')
    .select('id, display_name, handle, avatar_url, flag')
    .in('id', chunk));
  const map = new Map(profiles.map((p) => [p.id, p]));
  return resolveStoryMedia(data.map((s) => ({ ...s, profiles: map.get(s.author_id) || null })));
}

export async function fetchFollowingIds(userId) {
  const { data, error } = await supabase
    .from(FOLLOWS.table)
    .select(FOLLOWS.following)
    .eq(FOLLOWS.follower, userId)
    .eq(FOLLOWS.statusColumn, FOLLOWS.accepted);
  if (error) {
    console.warn('[Stories] abonnements indisponibles :', error.message);
    return new Set();
  }
  return new Set((data || []).map((r) => r[FOLLOWS.following]));
}

export async function fetchScheduledStories(userId) {
  const { data, error } = await supabase
    .from('stories')
    .select('id, caption, media_type, publish_at')
    .eq('author_id', userId)
    .gt('publish_at', new Date().toISOString())
    .is('deleted_at', null)
    .order('publish_at', { ascending: true });
  if (error) throw error;
  return data || [];
}

/**
 * Stories passées du propriétaire (expirées, non supprimées).
 * Conservées pour l'historique / insights après les 24 h.
 * @param {string} userId
 * @param {{ days?: number, limit?: number }} [opts]
 */
export async function fetchMyPastStories(userId, opts = {}) {
  if (!userId) return [];
  const days = Number.isSafeInteger(opts.days) && opts.days > 0 ? opts.days : 14;
  const limit = Number.isSafeInteger(opts.limit) && opts.limit > 0 ? Math.min(opts.limit, 100) : 40;
  const now = new Date();
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from('stories')
    .select(COLUMNS)
    .eq('author_id', userId)
    .lte('expires_at', now.toISOString())
    .gte('publish_at', since)
    .is('deleted_at', null)
    .order('publish_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return resolveStoryMedia(data || []);
}

/**
 * Republie une story expirée en créant une nouvelle publication de 24 heures.
 */
export async function republishPastStory(storyId, userId) {
  if (!storyId || !userId) throw new Error('Story ou utilisateur invalide.');

  const publishAt = new Date();
  const { data: story, error } = await supabase
    .from('stories')
    .select(COLUMNS)
    .eq('id', storyId)
    .eq('author_id', userId)
    .lte('expires_at', publishAt.toISOString())
    .is('deleted_at', null)
    .maybeSingle();

  if (error) throw friendlyError(error, 'Impossible de récupérer cette story.');
  if (!story) throw new Error('Cette story est introuvable ou n’est plus disponible.');

  const payload = {
    author_id: userId,
    media_type: story.media_type,
    media_url: story.media_url,
    caption: story.caption,
    audio_url: story.audio_url,
    audio_title: story.audio_title,
    audio_artist: story.audio_artist,
    audio_license: story.audio_license,
    audio_source_url: story.audio_source_url,
    poll: story.poll,
    product: story.product,
    background: story.background,
    stickers: story.stickers || [],
    visibility: story.visibility || 'public',
    publish_at: publishAt.toISOString(),
    expires_at: new Date(publishAt.getTime() + 24 * 60 * 60 * 1000).toISOString(),
  };

  const requestId = globalThis.crypto?.randomUUID?.()
    || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = Math.floor(Math.random() * 16);
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });

  return insertStories([payload], requestId);
}

/**
 * Compteurs en lot pour plusieurs stories (historique).
 * Utilise count exact par story pour rester correct sous RLS
 * (évite le sous-comptage d'un SELECT de lignes limité).
 * @param {string[]} storyIds
 * @returns {Promise<Record<string, { views: number, likes: number }>>}
 */
export async function fetchStoryCountsBatch(storyIds) {
  const ids = [...new Set((storyIds || []).filter(Boolean))];
  if (!ids.length) return {};
  const out = {};
  // Parallèle bornée pour ne pas saturer PostgREST sur un long historique.
  const chunkSize = 8;
  for (let i = 0; i < ids.length; i += chunkSize) {
    const chunk = ids.slice(i, i + chunkSize);
    await Promise.all(
      chunk.map(async (id) => {
        out[id] = await fetchStoryCounts(id);
      })
    );
  }
  return out;
}

/** Map storyId -> emoji choisi par l'utilisateur. */
export async function fetchMyReactions(userId, storyIds) {
  if (!userId || !storyIds?.length) return new Map();
  const data = await selectInChunks(storyIds, (chunk) => supabase
    .from('story_reactions')
    .select('story_id, reaction')
    .eq('user_id', userId)
    .in('story_id', chunk));
  return new Map(data.map((r) => [r.story_id, r.reaction]));
}

export async function fetchStoryCounts(storyId) {
  const [viewsResult, likesResult] = await Promise.all([
    supabase.from('story_views').select('viewer_id', { count: 'exact', head: true }).eq('story_id', storyId),
    supabase.from('story_reactions').select('user_id', { count: 'exact', head: true }).eq('story_id', storyId),
  ]);
  if (viewsResult.error) throw viewsResult.error;
  if (likesResult.error) throw likesResult.error;
  return { views: viewsResult.count ?? 0, likes: likesResult.count ?? 0 };
}

/** shop_products n'a pas de user_id : on passe par shops.owner_id -> shop_id. */
export async function fetchMyProducts(userId) {
  const { data: shops, error: se } = await supabase.from('shops').select('id').eq('owner_id', userId);
  if (se) throw se;
  const shopIds = (shops || []).map((x) => x.id);
  if (!shopIds.length) return [];
  const { data, error } = await supabase
    .from('shop_products')
    .select('*')
    .in('shop_id', shopIds)
    .eq('is_available', true);
  if (error) throw error;
  return data || [];
}

/** Produit à jour (prix / stock), car story.product est une copie figée. */
export async function fetchLiveProduct(productId) {
  const { data, error } = await supabase.from('shop_products').select('*').eq('id', productId).maybeSingle();
  if (error) throw error;
  return data || null;
}

/**
 * Recherche de profils (mentions, identification).
 * - accepte « @handle » ; les caractères spéciaux du filtre sont neutralisés ;
 * - les handles qui commencent par la saisie passent en premier ;
 * - `excludeId` retire l'utilisateur courant des résultats.
 * @param {string} query
 * @param {{ excludeId?: string, limit?: number }} [opts]
 */
export async function searchProfiles(query, opts = {}) {
  const term = String(query || '')
    .trim()
    .replace(/^@+/, '')
    .replace(/[%,()*]/g, '')
    .replace(/[\\_]/g, '\\$&');
  if (term.length < 2) return [];
  const limit = Number.isSafeInteger(opts.limit) && opts.limit > 0 ? Math.min(opts.limit, 20) : 6;
  const { data, error } = await supabase
    .from('profiles')
    .select('id, display_name, handle, avatar_url')
    .or(`handle.ilike.%${term}%,display_name.ilike.%${term}%`)
    .limit(limit + 1 + (opts.excludeId ? 1 : 0));
  if (error) throw error;

  const lower = term.replace(/\\/g, '').toLowerCase();
  const rank = (p) => {
    const handle = String(p.handle || '').toLowerCase();
    if (handle === lower) return 0;
    if (handle.startsWith(lower)) return 1;
    return 2;
  };
  return (data || [])
    .filter((p) => !opts.excludeId || p.id !== opts.excludeId)
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, limit);
}

export async function fetchProductStats() {
  const { data, error } = await supabase.rpc('get_story_product_stats');
  if (error) throw error;
  return data || [];
}

/** Abonnés (et amis proches déjà choisis) avec leur état. */
export async function fetchCloseFriendCandidates(userId) {
  const [close, followers] = await Promise.all([
    supabase.from('story_close_friends').select('member_id').eq('owner_id', userId),
    supabase.from(FOLLOWS.table).select(FOLLOWS.follower)
      .eq(FOLLOWS.following, userId).eq(FOLLOWS.statusColumn, FOLLOWS.accepted).limit(1000),
  ]);
  if (close.error) throw close.error;
  if (followers.error) throw followers.error;
  const chosen = new Set((close.data || []).map((r) => r.member_id));
  const ids = [...new Set([...chosen, ...(followers.data || []).map((r) => r[FOLLOWS.follower])])]
    .filter((id) => id && id !== userId);
  const profiles = await selectInChunks(ids, (chunk) => supabase
    .from('profiles').select('id, display_name, handle').in('id', chunk));
  return profiles
    .map((p) => ({ ...p, selected: chosen.has(p.id) }))
    .sort((a, b) => Number(b.selected) - Number(a.selected)
      || String(a.display_name || a.handle || '').localeCompare(String(b.display_name || b.handle || '')));
}

/** Parmi ces stories, celles que l'utilisateur a déjà vues. */
export async function fetchSeenStoryIds(userId, storyIds) {
  if (!userId || !storyIds?.length) return [];
  const rows = await selectInChunks(storyIds, (chunk) => supabase
    .from('story_views').select('story_id').eq('viewer_id', userId).in('story_id', chunk));
  return rows.map((r) => r.story_id);
}

// ---------- Écriture ----------
export async function setCloseFriend(userId, memberId, selected) {
  const table = supabase.from('story_close_friends');
  const { error } = selected
    ? await table.upsert({ owner_id: userId, member_id: memberId }, { onConflict: 'owner_id,member_id', ignoreDuplicates: true })
    : await table.delete().eq('owner_id', userId).eq('member_id', memberId);
  if (error) throw friendlyError(error, 'Modification impossible.');
}

/**
 * Enregistre une vue dédupliquée (RPC serveur + cache local par utilisateur).
 * @param {string} storyId
 * @param {string} [userId] identifiant du viewer — indispensable pour isoler le cache multi-comptes
 */
export async function recordStoryView(storyId, userId) {
  if (!storyId || !userId) return false;

  const userKey = String(userId);
  const recorded = viewSet(recordedStoryViews, userKey);

  if (recorded.has(storyId)) return true;

  const pending = pendingViewMap(userKey);
  const existing = pending.get(storyId);
  if (existing) return existing;

  const request = (async () => {
    try {
      const { error } = await supabase.rpc('record_story_view', {
        p_story_id: storyId,
      });

      if (error) {
        console.warn('[Stories] vue non enregistrée :', error.message);
        return false;
      }

      recorded.add(storyId);
      return true;
    } catch (error) {
      console.warn('[Stories] vue non enregistrée :', error?.message || error);
      return false;
    }
  })();

  pending.set(storyId, request);

  try {
    return await request;
  } finally {
    if (pending.get(storyId) === request) {
      pending.delete(storyId);
    }
  }
}

export async function setReaction(storyId, userId, emoji) {
  if (!storyId || !userId || !REACTIONS.includes(emoji)) throw new Error('Réaction invalide.');
  const { error } = await supabase
    .from('story_reactions')
    .upsert({ story_id: storyId, user_id: userId, reaction: emoji }, { onConflict: 'story_id,user_id' });
  if (error) throw friendlyError(error, 'Réaction impossible.');
}

export async function clearReaction(storyId, userId) {
  if (!storyId || !userId) throw new Error('Utilisateur ou story invalide.');
  const { error } = await supabase.from('story_reactions').delete().eq('story_id', storyId).eq('user_id', userId);
  if (error) throw friendlyError(error, 'Réaction impossible.');
}

export async function sendReply(storyId, userId, body, audioUrl = null, audioSeconds = null) {
  const cleanBody = String(body || '').trim();
  if (!storyId || !userId || cleanBody.length < 1 || cleanBody.length > 2000) throw new Error('Réponse invalide.');
  if (audioUrl && (!/^https:\/\//i.test(audioUrl) || !Number.isInteger(audioSeconds) || audioSeconds < 1 || audioSeconds > 120)) {
    throw new Error('Vocal invalide.');
  }
  const { error } = await supabase.from('story_replies').insert({
    story_id: storyId, sender_id: userId, body: cleanBody,
    audio_url: audioUrl, audio_seconds: audioUrl ? audioSeconds : null,
  });
  if (error) throw friendlyError(error, 'Envoi impossible.');
}

export async function answerSticker(storyId, stickerId, userId, body) {
  const cleanBody = String(body || '').trim();
  if (!storyId || !stickerId || !userId || cleanBody.length < 1 || cleanBody.length > 300) throw new Error('Réponse au sticker invalide.');
  const { error } = await supabase
    .from('story_sticker_responses')
    .insert({ story_id: storyId, sticker_id: stickerId, user_id: userId, body: cleanBody });
  if (error) throw friendlyError(error, 'Envoi impossible.');
}

/** type : 'view' | 'click' | 'add_to_cart' | 'purchase' */
export async function recordProductEvent({ storyId, productId, type, quantity = 1, orderId = null }) {
  if (!storyId || productId === undefined || productId === null) return false;
  if (!['view', 'click', 'add_to_cart', 'purchase'].includes(type)) return false;
  if (!Number.isSafeInteger(quantity) || quantity < 1) return false;
  try {
    const { error } = await supabase.rpc('record_story_product_event', {
      p_story_id: storyId,
      p_product_id: String(productId),
      p_event: type,
      p_quantity: quantity,
      p_order_id: orderId,
    });
    if (error) {
      console.warn('[Stories] événement produit non enregistré :', error.message);
      return false;
    }
    return true;
  } catch (error) {
    console.warn('[Stories] événement produit non enregistré :', error?.message || error);
    return false;
  }
}

export async function insertStory(payload) {
  const { error } = await supabase.from('stories').insert(payload);
  if (error) throw error;
}

/** Un UPSERT sans écrasement rend les reprises réseau idempotentes par lot. */
export async function insertStories(payloads, requestId) {
  if (!Array.isArray(payloads) || payloads.length === 0) return { storyIds: [], mediaUrls: [], audioUrls: [] };
  if (!requestId) throw new Error('Identifiant de publication manquant.');
  const rows = payloads.map((row, index) => ({
    ...row,
    client_request_id: requestId,
    client_request_index: index,
  }));
  const { error } = await supabase.from('stories').upsert(rows, {
    onConflict: 'author_id,client_request_id,client_request_index',
    ignoreDuplicates: true,
  });
  if (error) {
    const wrapped = new Error(error.message || 'Création des stories impossible');
    wrapped.code = error.code;
    // Une erreur SQL explicitement renvoyée signifie que cette transaction a échoué.
    wrapped.safeToDiscard = true;
    throw wrapped;
  }
  // Lire aussi les lignes déjà créées si la première réponse réseau s'est perdue.
  const { data, error: readError } = await supabase
    .from('stories')
    .select('id,media_url,audio_url,client_request_index')
    .eq('author_id', rows[0].author_id)
    .eq('client_request_id', requestId)
    .order('client_request_index', { ascending: true });
  if (readError) throw readError; // insertion possiblement validée : ne pas compenser aveuglément
  if ((data || []).length !== rows.length) {
    throw new Error('Publication partielle non confirmée. Réessaie sans fermer le composeur.');
  }
  return {
    storyIds: data.map((story) => story.id).filter(Boolean),
    mediaUrls: data.map((story) => story.media_url).filter(Boolean),
    audioUrls: data.map((story) => story.audio_url).filter(Boolean),
  };
}

/** Soft-delete : aligne lecture (.is('deleted_at', null)) et can_view_story / record_story_view. */
export async function deleteStory(storyId, authorId) {
  if (!storyId || !authorId) throw new Error('Story ou auteur invalide.');
  const { data, error } = await supabase
    .from('stories')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', storyId)
    .eq('author_id', authorId)
    .is('deleted_at', null)
    .select('id');
  if (error) throw new Error(error.message);
  if (!data?.length) throw new Error('Story introuvable ou déjà supprimée.');
}

export async function uploadStoryMedia(file, userId, verifiedMime, onProgress, isPrivate = false) {
  const uploadFile = verifiedMime && (!file.type || file.type === 'application/octet-stream')
    ? new File([file], file.name || 'story-media', { type: verifiedMime, lastModified: file.lastModified })
    : file;
  return uploadExternalMedia(uploadFile, {
    folder: 'stories', user_id: userId, maxBytes: MAX_UPLOAD_BYTES,
    compress: true, maxImageSide: 1080, imageQuality: 0.82, onProgress, private: isPrivate,
  });
}

export async function uploadStoryAudio(file, userId, onProgress, isPrivate = false) {
  if (!file || !String(file.type || '').toLowerCase().startsWith('audio/')) {
    throw new Error('Fichier audio invalide.');
  }
  if (file.size > MAX_AUDIO_BYTES) {
    throw new Error(`Le fichier audio doit faire au maximum ${Math.round(MAX_AUDIO_BYTES / 1024 / 1024)} Mo.`);
  }
  return uploadExternalMedia(file, {
    folder: 'stories', user_id: userId, maxBytes: MAX_AUDIO_BYTES, compress: false, onProgress, private: isPrivate,
  });
}

let storiesChannelSequence = 0;

export function subscribeToStories(onChange) {
  const channelName = `stories_live:${++storiesChannelSequence}`;
  const ch = supabase
    .channel(channelName)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'stories' }, onChange)
    .subscribe();
  return () => {
    void supabase.removeChannel(ch);
  };
}

export async function fetchStoryById(storyId) {
  const { data, error } = await supabase.from('stories').select(COLUMNS).eq('id', storyId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const { data: profile } = await supabase
    .from('profiles')
    .select('id, display_name, handle, avatar_url, flag')
    .eq('id', data.author_id)
    .maybeSingle();
  const [story] = await resolveStoryMedia([{ ...data, profiles: profile || null }]);
  return story;
}
