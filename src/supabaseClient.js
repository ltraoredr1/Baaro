import { createClient } from "@supabase/supabase-js";
import { Capacitor } from "@capacitor/core";
import { API_BASE } from "./config.js";
import { getDeviceId } from "./device.js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  console.error("VITE_SUPABASE_URL / ANON_KEY manquantes");
}

const isNative = Capacitor.isNativePlatform();

// Si la base répond SESSION_NOT_REGISTERED (appareil pas encore enregistré),
// on enregistre l'appareil puis on rejoue la requête une seule fois.
let registeringSession = null;
const registerSessionNow = () => {
  if (registeringSession) return registeringSession;
  registeringSession = (async () => {
    try {
      const { data } = await supabase.auth.getSession();
      const token = data?.session?.access_token;
      if (!token) return false;
      const res = await fetch(`${API_BASE}/api/register-device`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ deviceId: getDeviceId() }),
      });
      return res.ok;
    } catch {
      return false;
    }
  })();
  setTimeout(() => { registeringSession = null; }, 3000);
  return registeringSession;
};

const guardedFetch = async (input, init) => {
  const res = await fetch(input, init);
  try {
    if (res.status !== 401 && res.status !== 403) return res;
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : "";
    if (!url.startsWith(`${supabaseUrl}/rest/v1`)) return res;
    const body = init?.body;
    if (body != null && typeof body !== "string" && !(body instanceof Blob) && !(body instanceof FormData)) return res;
    const text = await res.clone().text();
    if (!text.includes("SESSION_NOT_REGISTERED")) return res;
    if (!(await registerSessionNow())) return res;
    return await fetch(input, init);
  } catch {
    return res;
  }
};

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  global: { fetch: guardedFetch },
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: !isNative,
    storageKey: "baaro-auth",
  },
});

// compat pour tous les imports existants
export default supabase;

// ========== ID UNIQUE ==========
// getSession() lit la session locale (aucun appel réseau, fonctionne hors ligne),
// alors que getUser() interroge le serveur Supabase À CHAQUE appel.
// La sécurité reste assurée côté serveur : les règles RLS vérifient le JWT.
const getSessionUserId = async () => {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data?.session?.user?.id || null;
};

export const getCurrentUserId = async () => {
  const id = await getSessionUserId();
  if (!id) throw new Error("Non connecté");
  return id;
};

// ========== FOLLOWS (auth.users.id) ==========
export const followUser = async (targetUserId) => {
  const user_id = await getCurrentUserId();

  if (!targetUserId || targetUserId === user_id) {
    throw new Error("Cible invalide");
  }

  const { data: existing, error: lookupError } = await supabase
    .from("follows")
    .select("id,status,is_friend")
    .eq("follower_id", user_id)
    .eq("followed_id", targetUserId)
    .maybeSingle();

  if (lookupError) return { data: null, error: lookupError };

  if (existing) {
    if (existing.is_friend || existing.status === "pending") {
      return {
        data: existing,
        error: new Error("Une relation d'amitié ou une demande existe déjà"),
      };
    }
    // Un ancien refus doit pouvoir redevenir un abonnement en un clic.
    if (existing.status !== "rejected") return { data: existing, error: null };
  }

  const { data, error } = await supabase.rpc("toggle_follow", {
    p_target: targetUserId,
  });

  return { data, error };
};

export const unfollowUser = async (targetUserId) => {
  const user_id = await getCurrentUserId();

  if (!targetUserId || targetUserId === user_id) {
    throw new Error("Cible invalide");
  }

  const { data, error } = await supabase
    .from("follows")
    .delete()
    .eq("follower_id", user_id)
    .eq("followed_id", targetUserId)
    .eq("status", "accepted")
    .eq("is_friend", false)
    .select("id");

  return {
    data,
    error: error || (!data?.length
      ? new Error("Vous ne suivez pas ce compte.")
      : null),
  };
};

export const isFollowing = async (targetUserId) => {
  let uid = null;
  try {
    uid = await getSessionUserId();
  } catch {
    return false;
  }
  if (!uid || !targetUserId || uid === targetUserId) return false;
  const { data } = await supabase.from("follows").select("follower_id").eq("follower_id", uid).eq("followed_id", targetUserId).eq("status", "accepted").maybeSingle();
  return Boolean(data);
};


export const sendFriendRequest = async (targetUserId) => {
  const { data, error } = await supabase.rpc("send_friend_request", {
    p_target: targetUserId,
  });
  if (!error && data === true) {
    // Si l'autre avait déjà envoyé une demande, la RPC accepte directement
    const me = await getSessionUserId().catch(() => null);
    const { data: row } = await supabase
      .from("follows")
      .select("status")
      .eq("follower_id", me)
      .eq("followed_id", targetUserId)
      .maybeSingle();
    const interactionType = row?.status === "accepted" ? "friend_accepted" : "friend_request";
    import("./lib/notifyInteraction.js")
      .then((m) =>
        m.notifyInteraction({
          contentType: "user",
          interactionType,
          targetId: targetUserId,
        })
      )
      .catch(() => {});
  }
  return { data, error };
};

export const acceptFriendRequest = async (followId) => {
  const userId = await getCurrentUserId();

  const { data: request, error: lookupError } = await supabase
    .from("follows")
    .select("follower_id")
    .eq("id", followId)
    .eq("followed_id", userId)
    .eq("is_friend", true)
    .eq("status", "pending")
    .maybeSingle();

  if (lookupError) return { data: null, error: lookupError };
  if (!request?.follower_id) {
    return { data: null, error: new Error("FRIEND_REQUEST_NOT_FOUND") };
  }

  const { data, error } = await supabase.rpc("accept_friend_request", {
    p_follow_id: followId,
  });

  if (!error) {
    import("./lib/notifyInteraction.js")
      .then((m) =>
        m.notifyInteraction({
          contentType: "user",
          interactionType: "friend_accepted",
          targetId: request.follower_id,
        })
      )
      .catch(() => {});
  }

  return { data, error };
};

export const rejectFriendRequest = async (followId) => {
  return await supabase.rpc("reject_friend_request", {
    p_follow_id: followId,
  });
};

export const cancelFriendRequest = async (targetUserId) => {
  return await supabase.rpc("cancel_friend_request", { p_target: targetUserId });
};

export const removeFriend = async (otherUserId) => {
  return await supabase.rpc("remove_friend", { p_user: otherUserId });
};

export const getFriends = async () => {
  const { data, error } = await supabase.rpc("get_friends");
  return { data: (data || []).map((r) => r.friend_id), error };
};

export const getPendingRequests = async () => {
  const user_id = await getCurrentUserId();
  return await supabase
    .from("follows")
    .select(
      "id, follower_id, created_at, profiles!follows_follower_id_fkey(display_name,handle,flag,avatar_url)"
    )
    .eq("followed_id", user_id)
    .eq("is_friend", true)
    .eq("status", "pending")
    .order("created_at", { ascending: false });
};

export const getAllUsers = async (limit = 50) => {
  return await supabase
    .from("profiles")
    .select("id,display_name,handle,flag,avatar_url,bio")
    .order("created_at", { ascending: false })
    .limit(limit);
};

export const getUserById = async (user_id) => {
  if (!user_id) return { data: null, error: new Error("id requis") };

  // Champs publics uniquement. Le téléphone n'est renvoyé que si le demandeur
  // est le propriétaire du profil (minimisation des données personnelles).
  const publicCols = "id,display_name,handle,flag,avatar_url,bio";
  let currentId = null;
  try {
    currentId = await getSessionUserId();
  } catch {}
  const isOwner = Boolean(currentId && currentId === user_id);
  const cols = publicCols;

  return await supabase.from("profiles").select(cols).eq("id", user_id).maybeSingle();
};

// ========== COMMENTS FIX 7/12 ==========
export const addComment = async ({ post_id, video_id, text }) => {
  const { callSocial } = await import("./lib/notifyInteraction.js");
  const result = await callSocial("comment", { post_id, video_id, text });
  if (!result) throw new Error("Non authentifié");
  if (!result.ok) throw new Error(result.body?.error || `Erreur serveur (${result.status})`);
  return result.body;
};
