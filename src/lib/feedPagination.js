import { supabase } from "../supabaseClient.js";
import { withRetry } from "./perf.js";
import { FOLLOWS } from "../features/stories/constants.js";
import { attachRepostCounts } from "./feedState.js";
import { rankRows, scorePost } from "./feedRanking.js";
export { rankRows, scorePost };

// Taille d’une page chronologique; useCursorFeed classe toutes les lignes chargées.
const PAGE_SIZE = 30;

const BASE_COLUMNS = `
  id,
  text,
  media_url,
  media_type,
  updated_at,
  is_pinned,
  created_at,
  author_id,
  likes_count,
  reposts_count,
  comments_count,
  views_count,
  is_shadow,
  shadow_village,
  profiles:author_id ( display_name, handle, flag, avatar_url )
`;

// media_urls = plusieurs médias par publication (colonne facultative)
const COLUMNS_WITH_MEDIA_URLS = BASE_COLUMNS.replace("media_type,", "media_type,\n  media_urls,");

let useMediaUrls = true; // passe à false si la colonne n'existe pas dans la base
let useAudience = true; // idem pour audience (publications réservées aux abonnés)

function feedColumns() {
  const columns = useMediaUrls ? COLUMNS_WITH_MEDIA_URLS : BASE_COLUMNS;
  return useAudience ? columns.replace("author_id,", "author_id,\n  audience,") : columns;
}

/* =========================================================
   CLASSEMENT
   Utilise uniquement des colonnes existantes de `posts` et
   la table des abonnements déjà utilisée par les stories.
   ========================================================= */

const FOLLOWING_TTL_MS = 5 * 60 * 1000;
let followingCache = { userId: null, at: 0, ids: new Set() };

let affinityCache = { userId: null, at: 0, map: new Map() };

async function getAffinity() {
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const userId = sessionData?.session?.user?.id;
    if (!userId) return new Map();
    if (affinityCache.userId === userId && Date.now() - affinityCache.at < FOLLOWING_TTL_MS) {
      return affinityCache.map;
    }
    const { data, error } = await supabase.rpc("get_feed_affinity");
    // Migration absente ou panne : on mémorise aussi l'échec pour ne pas insister.
    const map = new Map(error ? [] : (data || []).map((row) => [row.author_id, Number(row.weight)]));
    affinityCache = { userId, at: Date.now(), map };
    return map;
  } catch {
    return new Map();
  }
}

async function getFollowingIds() {
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const userId = sessionData?.session?.user?.id;
    if (!userId) return { userId: null, ids: new Set() };

    if (followingCache.userId === userId && Date.now() - followingCache.at < FOLLOWING_TTL_MS) {
      return followingCache;
    }

    const { data, error } = await supabase
      .from(FOLLOWS.table)
      .select(FOLLOWS.following)
      .eq(FOLLOWS.follower, userId)
      .eq(FOLLOWS.statusColumn, FOLLOWS.accepted);
    if (error) throw error;

    followingCache = {
      userId,
      at: Date.now(),
      ids: new Set((data || []).map((r) => r[FOLLOWS.following])),
    };
    return followingCache;
  } catch {
    // Abonnements indisponibles : le classement continue sans ce critère
    return { userId: null, ids: new Set() };
  }
}

/* =========================================================
   SESSION AU DÉMARRAGE
   À l'ouverture de l'app, le fil peut partir avant que la
   connexion soit prête : le serveur répond alors « action non
   autorisée ». On attend la session (3 s max) et on réessaie.
   ========================================================= */

function isAuthRaceError(error) {
  const text = `${error?.message || ""} ${error?.details || ""}`.toLowerCase();
  return (
    error?.code === "PGRST301" ||
    error?.status === 401 ||
    /jwt|not authenticated|non authentifi/.test(text)
  );
}

async function waitForSession(timeoutMs = 3000) {
  try {
    const { data } = await supabase.auth.getSession();
    if (data?.session) return true;
  } catch {
    /* on attend l'événement de connexion */
  }
  return new Promise((resolve) => {
    let done = false;
    let subscription = null;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { subscription?.unsubscribe(); } catch { /* déjà fermé */ }
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    try {
      const { data } = supabase.auth.onAuthStateChange((_event, session) => {
        if (session) finish(true);
      });
      subscription = data?.subscription;
      if (done) {
        try { subscription?.unsubscribe(); } catch { /* déjà fermé */ }
      }
    } catch {
      finish(false);
    }
  });
}

/* =========================================================
   PAGINATION
   Le curseur reste chronologique (created_at, id) : aucune
   publication n'est sautée ni répétée entre deux pages.
   Le curseur est indépendant du score; le hook reclasse tous les posts chargés.
   ========================================================= */

function buildQuery(columns, cursor, pageSize, authorId) {
  let q = supabase
    .from("posts")
    .select(columns)
    // Ancien backend sans le RPC anonymisé : ne jamais lire Ombre directement.
    .eq("is_shadow", false)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(pageSize);

  if (authorId) q = q.eq("author_id", authorId);

  if (cursor?.created_at && cursor?.id) {
    q = q.or(
      `created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`
    );
  } else if (cursor?.created_at) {
    q = q.lt("created_at", cursor.created_at);
  }
  return q;
}

function missingSecureFeedRpc(error) {
  return ["PGRST202", "42883"].includes(error?.code) ||
    /get_visible_feed_posts|could not find.*function|schema cache/i.test(error?.message || "");
}

export async function fetchFeedPage({
  cursor = null,
  pageSize = PAGE_SIZE,
  authorId = null,
} = {}) {
  // Attend la restauration de la session avant toute requête protégée.
  let sessionReady = await waitForSession(8000);

  if (!sessionReady) {
    try {
      const { data, error } = await supabase.auth.refreshSession();
      sessionReady = !error && Boolean(data?.session);
    } catch {
      sessionReady = false;
    }
  }

  if (!sessionReady) {
    const { data } = await supabase.auth.getSession();
    sessionReady = Boolean(data?.session);
  }

  if (!sessionReady) {
    const error = new Error("Session non restaurée. Reconnectez-vous puis réessayez.");
    error.code = "BAARO_SESSION_NOT_READY";
    throw error;
  }

  let sessionRefreshed = false;
  return withRetry(
    async () => {
      const { data: secureRows, error: secureError } = await supabase.rpc("get_visible_feed_posts", {
        p_cursor_created_at: cursor?.created_at || null,
        p_cursor_id: cursor?.id || null,
        p_page_size: pageSize,
        p_author_id: authorId,
        p_post_id: null,
      });
      let data = secureRows;
      let error = secureError;
      if (error && missingSecureFeedRpc(error)) {
        ({ data, error } = await buildQuery(feedColumns(), cursor, pageSize, authorId));

        // Schéma ancien : réessayer sans les colonnes facultatives du client.
        for (let attempt = 0; error && attempt < 2; attempt += 1) {
          if (useMediaUrls && /media_urls/i.test(error.message || "")) useMediaUrls = false;
          else if (useAudience && /audience/i.test(error.message || "")) useAudience = false;
          else break;
          ({ data, error } = await buildQuery(feedColumns(), cursor, pageSize, authorId));
        }
      }
      if (error) {
        if (isAuthRaceError(error) && !sessionRefreshed) {
          sessionRefreshed = true;
          try { await supabase.auth.refreshSession(); } catch { /* le retry suivant tranchera */ }
        }
        throw error;
      }

      const chronological = data || [];

      // Le curseur se calcule AVANT le classement, sur l'ordre chronologique
      const last = chronological[chronological.length - 1];
      const nextCursor =
        chronological.length === pageSize && last
          ? { created_at: last.created_at, id: last.id }
          : null;

      const postIds = chronological.map((row) => row.id).filter(Boolean);
      const [repostResult, followingResult, affinity] = await Promise.all([
        postIds.length
          ? supabase.rpc("get_post_repost_counts", { p_post_ids: postIds })
          : Promise.resolve({ data: [], error: null }),
        getFollowingIds(),
        getAffinity(),
      ]);
      let rowsForRanking = chronological;
      if (repostResult.error) {
        console.warn("[feed] Impossible de charger les compteurs de reposts :", repostResult.error);
      } else if (postIds.length) {
        rowsForRanking = attachRepostCounts(chronological, repostResult.data || []);
      }

      const { userId, ids } = followingResult;
      const rankingContext = { userId, following: ids, affinity, now: Date.now() };
      const rows = rankRows(rowsForRanking, rankingContext);

      return { rows, nextCursor, rankingContext };
    },
    { retries: 2, baseMs: 400 }
  );
}

export function createFeedLoader(fetchPage = fetchFeedPage) {
  return {
    firstPage() {
      return fetchPage({ cursor: null });
    },
    nextPage(cursor) {
      if (!cursor) return Promise.resolve({ rows: [], nextCursor: null });
      return fetchPage({ cursor });
    },
  };
}
