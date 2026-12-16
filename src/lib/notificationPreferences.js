import { callSocial } from "./notifyInteraction.js";
import { supabase } from "../supabaseClient.js";

/**
 * Préférences push BAARO.
 * Catégorie "earnings" (gains créateur, tips, payouts, économie réelle XOF).
 *
 * Toutes les lectures / écritures serveur passent par /api/social
 * (actions "get_preferences" et "save_preferences"). Ce module ne touche
 * plus directement à la table notification_preferences.
 */
export const DEFAULT_NOTIFICATION_PREFERENCES = {
  push_enabled: true,
  messages: true,
  social: true,
  live: true,
  earnings: true,
  marketing: false,
};

const LOCAL_KEY = "baaro:notif_prefs";

async function currentUserId() {
  try {
    const { data, error } = await supabase.auth.getUser();
    return error ? null : data?.user?.id || null;
  } catch {
    return null;
  }
}

function storageKey(userId) {
  return userId ? `${LOCAL_KEY}:${userId}` : `${LOCAL_KEY}:guest`;
}

function loadLocal(userId) {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return { ...DEFAULT_NOTIFICATION_PREFERENCES };
    const parsed = JSON.parse(raw);
    if ("wallet" in parsed && !("earnings" in parsed)) {
      parsed.earnings = parsed.wallet;
      delete parsed.wallet;
    }
    return { ...DEFAULT_NOTIFICATION_PREFERENCES, ...parsed };
  } catch {
    return { ...DEFAULT_NOTIFICATION_PREFERENCES };
  }
}

function saveLocal(prefs, userId) {
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(prefs));
  } catch {
    /* ignore */
  }
}

export async function getNotificationPreferences() {
  const userId = await currentUserId();
  try {
    const result = await callSocial("get_preferences");
    if ((await currentUserId()) !== userId) {
      const activeUserId = await currentUserId();
      return { ok: true, data: loadLocal(activeUserId), local: true, cancelled: true };
    }
    if (!result) {
      return { ok: true, data: loadLocal(userId), local: true };
    }

    if (!result.ok) {
      const message = result.body?.error || `HTTP ${result.status}`;
      console.error("getNotificationPreferences:", message);
      return { ok: true, data: loadLocal(userId), local: true, error: message };
    }

    const data = { ...DEFAULT_NOTIFICATION_PREFERENCES, ...result.body.data };
    delete data.wallet;
    saveLocal(data, userId);
    return { ok: true, data };
  } catch (e) {
    return { ok: true, data: loadLocal(userId), local: true, error: e.message };
  }
}

export async function saveNotificationPreferences(patch) {
  const userId = await currentUserId();
  try {
    const safe = {};
    const keys = Object.keys(DEFAULT_NOTIFICATION_PREFERENCES);
    for (const key of keys) {
      if (key in patch) safe[key] = Boolean(patch[key]);
    }
    if ("wallet" in patch && !("earnings" in safe)) {
      safe.earnings = Boolean(patch.wallet);
    }
    if (Object.keys(safe).length === 0) {
      return { ok: false, error: "Aucune preference valide" };
    }

    const previous = loadLocal(userId);
    const merged = { ...previous, ...safe };
    if ("push_enabled" in safe) merged.push_enabled = previous.push_enabled;
    delete merged.wallet;
    saveLocal(merged, userId);

    const result = await callSocial("save_preferences", { preferences: safe });
    if (!result) {
      if ("push_enabled" in safe) {
        return {
          ok: false,
          local: true,
          error: "Impossible de modifier les notifications du compte sans connexion serveur.",
        };
      }
      return { ok: true, local: true };
    }

    if (!result.ok) {
      const message = result.body?.error || `HTTP ${result.status}`;
      console.error("saveNotificationPreferences:", message);
      if ("push_enabled" in safe) {
        return { ok: false, local: true, error: message };
      }
      return { ok: true, local: true, error: message };
    }
    if ("push_enabled" in safe) {
      if ((await currentUserId()) === userId) {
        saveLocal({ ...loadLocal(userId), push_enabled: safe.push_enabled }, userId);
      }
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * Son des notifications : synchronisation avec le serveur.
 * Le serveur choisit le canal Android / le son Web d'après ces valeurs.
 * Le volume n'est PAS synchronisé (non applicable aux sons système).
 *
 * @param {{ sound_id: string, sound_silent: boolean }} soundPrefs
 * @returns {Promise<{ ok: boolean, synced?: boolean, skipped?: boolean, error?: string }>}
 */
export async function saveSoundPreferences(soundPrefs) {
  try {
    const result = await callSocial("save_preferences", {
      preferences: {
        sound_id: soundPrefs.sound_id,
        sound_silent: Boolean(soundPrefs.sound_silent),
      },
    });

    // Non connecté : rien à synchroniser.
    if (!result) return { ok: true, skipped: true };

    if (!result.ok) {
      return { ok: false, error: result.body?.error || `HTTP ${result.status}` };
    }

    // sound_synced === false : migration SQL pas encore appliquée côté serveur.
    return { ok: true, synced: result.body?.sound_synced !== false };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/** Lit le son enregistré sur le serveur ; null si indisponible. */
export async function fetchServerSoundPreferences() {
  try {
    const result = await callSocial("get_preferences");

    if (!result || !result.ok) return null;

    const data = result.body?.data || {};

    return {
      sound_id: typeof data.sound_id === "string" ? data.sound_id : null,
      sound_silent: data.sound_silent === true,
    };
  } catch {
    return null;
  }
}

/**
 * @param {object} preferences
 * @param {"message"|"social"|"live"|"earnings"|"marketing"|string} category
 */
export function shouldNotify(preferences, category) {
  if (!preferences || !preferences.push_enabled) return false;
  switch (category) {
    case "message":
      return preferences.messages !== false;
    case "social":
      return preferences.social !== false;
    case "live":
      return preferences.live !== false;
    case "earnings":
    case "wallet":
      return preferences.earnings !== false;
    case "marketing":
      return preferences.marketing === true;
    default:
      return true;
  }
}

/** Langue, fuseau et heures calmes : serveur uniquement. */
export async function savePushContext(context) {
  try {
    const result = await callSocial("save_preferences", { preferences: context });
    return { ok: !result || result.ok };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}
