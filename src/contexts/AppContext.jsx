import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { supabase } from "../services/supabase.js";
import { API_BASE } from "../config.js";
import { getDeviceId } from "../device.js";
import { wipeSecureStorage } from "../lib/messageOutbox.js";
import { clearSmsNumbers } from "../lib/smsFallback.js";
import { getSetting } from "../lib/appSettings.js";
import {
  clearGuestFlags,
  clearLocalGuestPreference,
  getAuthDisposition,
  hasLocalGuestPreference,
  isGuestOkThisSession,
  setLocalGuestPreference,
} from "./guestMode.js";

export const AppContext = createContext(null);

const PROFILE_CACHE_KEY = "baaro_profile_cache_v1";
const DEVICE_REG_PREFIX = "baaro_device_reg_v2:";
const DEVICE_REG_EVERY_MS = 5 * 60 * 1000; // 5 min
const SESSION_RECOVERY_TIMEOUT_MS = 4000;

// Champs que le client a le droit d'envoyer. Les champs sensibles
// (is_premium, is_verified, restricted, id, created_at...) sont ignorés.
const EDITABLE_PROFILE_FIELDS = [
  "display_name",
  "handle",
  "flag",
  "bio",
  "avatar_url",
  "cover_url",
  "location",
  "country",
];

// Lecture profil : colonnes explicites (pas de select "*").
// phone volontairement exclu ici — chargé uniquement dans Réglages si propriétaire.
const PROFILE_SELECT = [
  "id",
  "display_name",
  "handle",
  "flag",
  "bio",
  "avatar_url",
  "cover_url",
  "location",
  "country",
  "registered_country",
  "country_changed_at",
  "country_change_available_at",
  "is_private",
  "is_verified",
  "created_at",
  "updated_at",
].join(",");

function pickEditable(updates) {
  const out = {};
  for (const key of EDITABLE_PROFILE_FIELDS) {
    if (updates && Object.prototype.hasOwnProperty.call(updates, key)) {
      out[key] = updates[key];
    }
  }
  return out;
}

const DEFAULT_PROFILE = {
  display_name: "Membre BAARO",
  handle: "@membre",
  flag: "🌍",
  bio: "",
};

function safeGet(key, storage = localStorage) {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}
function safeSet(key, value, storage = localStorage) {
  try {
    storage.setItem(key, value);
  } catch {}
}
function safeRemove(key, storage = localStorage) {
  try {
    storage.removeItem(key);
  } catch {}
}

function toUserProfile(data) {
  return {
    display_name: data.display_name || DEFAULT_PROFILE.display_name,
    handle: data.handle || DEFAULT_PROFILE.handle,
    flag: data.flag || DEFAULT_PROFILE.flag,
    bio: data.bio || DEFAULT_PROFILE.bio,
    avatar_url: data.avatar_url || null,
    cover_url: data.cover_url || null,
    location: data.location || "",
    country: data.country || null,
    registered_country: data.registered_country || null,
    country_changed_at: data.country_changed_at || null,
    country_change_available_at: data.country_change_available_at || null,
    first_name: "",
    last_name: "",
    birth_date: null,
    is_private: !!data.is_private,
    is_verified: !!data.is_verified,
  };
}

// ---------------------------------------------------------------
// Cache local du profil : l'en-tête (nom, avatar) s'affiche tout de
// suite au démarrage, même sans réseau. Seuls les champs publics sont
// gardés (ni nom civil, ni date de naissance).
// ---------------------------------------------------------------
function readProfileCache(user_id) {
  if (getSetting("local_cache") === false) {
    safeRemove(PROFILE_CACHE_KEY);
    return null;
  }
  try {
    const raw = localStorage.getItem(PROFILE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.id !== user_id || !parsed.data) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function writeProfileCache(user_id, profileData) {
  if (getSetting("local_cache") === false) {
    safeRemove(PROFILE_CACHE_KEY);
    return;
  }
  if (!user_id || !profileData) return;
  safeSet(
    PROFILE_CACHE_KEY,
    JSON.stringify({
      id: user_id,
      data: {
        display_name: profileData.display_name,
        handle: profileData.handle,
        flag: profileData.flag,
        bio: profileData.bio,
        avatar_url: profileData.avatar_url,
        cover_url: profileData.cover_url,
        location: profileData.location,
        country: profileData.country,
        is_private: profileData.is_private,
        is_verified: profileData.is_verified,
      },
    })
  );
}

async function wipeLocalPrivateData() {
  try {
    await wipeSecureStorage();
  } catch {}
  clearSmsNumbers();
}

export function AppProvider({ children }) {
  const [session, setSession] = useState(null);
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [userProfile, setUserProfile] = useState(DEFAULT_PROFILE);
  const [loading, setLoading] = useState(true);
  const [isGuest, setIsGuest] = useState(false);
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [authRecoveryError, setAuthRecoveryError] = useState(null);
  const [authRetry, setAuthRetry] = useState(0);
  const authEventVersionRef = useRef(0);
  const guestChosenThisRunRef = useRef(false);
  const signedOutThisRunRef = useRef(false);
  const authUserIdRef = useRef(null);
  const privateWipePromiseRef = useRef(Promise.resolve());

  const id = user?.id || null;

  const resetUserData = useCallback(() => {
    setUser(null);
    setSession(null);
    setProfile(null);
    setUserProfile(DEFAULT_PROFILE);
    setIsAnonymous(false);
  }, []);

  const queuePrivateWipe = useCallback(() => {
    const pending = privateWipePromiseRef.current
      .catch(() => {})
      .then(() => wipeLocalPrivateData());
    privateWipePromiseRef.current = pending.catch(() => {});
    return pending;
  }, []);

  const activateLocalGuest = useCallback(
    (eventVersion, { needsSignOut = false } = {}) => {
      resetUserData();
      authUserIdRef.current = null;
      setIsGuest(false);
      setIsAnonymous(false);
      setLoading(true);
      void (async () => {
        try {
          // Le mode invité neutralise la session sans détruire les files chiffrées
          // par UUID : elles ne seront chargées qu’après authentification.
          if (needsSignOut) {
            const { error } = await supabase.auth.signOut({ scope: "local" });
            if (error) throw error;
          }
        } catch (error) {
          if (authEventVersionRef.current === eventVersion) {
            setAuthRecoveryError("La session n’a pas pu être neutralisée. Réessayez.");
            setLoading(false);
            if (import.meta.env.DEV) {
              console.error("[BAARO] Échec de fermeture locale de session:", error);
            }
          }
          return;
        }
        if (
          authEventVersionRef.current !== eventVersion ||
          !hasLocalGuestPreference()
        ) {
          return;
        }
        setIsGuest(true);
        setIsAnonymous(false);
        setLoading(false);
      })();
    },
    [resetUserData]
  );

  const retrySessionRecovery = useCallback(() => {
    authEventVersionRef.current += 1;
    setAuthRecoveryError(null);
    setLoading(true);
    setAuthRetry((attempt) => attempt + 1);
  }, []);

  const loadProfile = useCallback(async (user_id) => {
    if (!user_id) {
      setProfile(null);
      setUserProfile(DEFAULT_PROFILE);
      return null;
    }
    if (authUserIdRef.current !== user_id) return null;
    try {
      let { data, error } = await supabase
        .from("profiles")
        .select(PROFILE_SELECT)
        .eq("id", user_id)
        .maybeSingle();
      if (error) throw error;
      if (authUserIdRef.current !== user_id) return null;

      if (!data) {
        const short = String(user_id).replace(/-/g, "").slice(0, 12);
        const fallback = {
          id: user_id,
          display_name: "Membre BAARO",
          handle: `@user_${short}`,
          flag: "🌍",
          bio: "",
          updated_at: new Date().toISOString(),
        };

        const created = await supabase
          .from("profiles")
          .upsert(fallback, { onConflict: "id", ignoreDuplicates: true })
          .select(PROFILE_SELECT)
          .maybeSingle();

        if (!created.error && created.data) {
          data = created.data;
        } else {
          const reread = await supabase
            .from("profiles")
            .select(PROFILE_SELECT)
            .eq("id", user_id)
            .maybeSingle();

          if (reread.error) throw reread.error;
          if (authUserIdRef.current !== user_id) return null;
          data = reread.data || null;

          if (!data && created.error && import.meta.env.DEV) {
            console.error("[BAARO] Création profil échouée:", created.error);
          }
        }
      }
      if (data) {
        if (authUserIdRef.current !== user_id) return null;
        const normalized = { ...data, id: data.id || user_id };
        const mapped = toUserProfile(normalized);
        setProfile(normalized);
        setUserProfile(mapped);
        writeProfileCache(user_id, mapped);
        return normalized;
      }
      return null;
    } catch (error) {
      if (import.meta.env.DEV) {
        console.error("[BAARO] Erreur chargement profil:", error);
      }
      return null;
    }
  }, []);

  // Renvoie true si le serveur a bien enregistré l'appareil.
  const registerDevice = useCallback(async () => {
    const {
      data: { session: currentSession },
    } = await supabase.auth.getSession();
    if (!currentSession?.access_token) return false;
    try {
      const res = await fetch(`${API_BASE}/api/register-device`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${currentSession.access_token}`,
        },
        body: JSON.stringify({ deviceId: getDeviceId() }),
      });
      return Boolean(res?.ok);
    } catch {
      return false;
    }
  }, []);

  const verifyDeviceSession = useCallback(async () => {
    try {
      const { data: { session: currentSession } } =
        await supabase.auth.getSession();
      if (!currentSession?.access_token) return;

      const response = await fetch(`${API_BASE}/api/device-sessions`, {
        headers: {
          Authorization: `Bearer ${currentSession.access_token}`,
        },
        cache: "no-store",
      });
      const result = await response.json().catch(() => ({}));

      if (response.status === 401 && result.code === "SESSION_REVOKED") {
        await supabase.auth.signOut({ scope: "local" }).catch(() => {});
        await wipeLocalPrivateData();
      }
    } catch {
      // Une panne réseau ne déconnecte pas un utilisateur légitime.
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    let timeoutId;
    let sawNonInitialAuthEvent = false;

    const applyAuthState = (event, nextSession, eventVersion) => {
      if (!mounted || authEventVersionRef.current !== eventVersion) return;
      const localGuestPreference = hasLocalGuestPreference();
      const disposition = getAuthDisposition(event, nextSession, {
        localGuestPreference,
        guestChosenThisRun: guestChosenThisRunRef.current,
        anonymousAllowed: isGuestOkThisSession(),
      });
      setAuthRecoveryError(null);

      if (event === "SIGNED_OUT") signedOutThisRunRef.current = true;
      if (event === "SIGNED_IN") signedOutThisRunRef.current = false;

      if (disposition === "local-guest") {
        guestChosenThisRunRef.current = true;
        activateLocalGuest(eventVersion, {
          needsSignOut: Boolean(nextSession?.user),
        });
        if (nextSession?.user) {
        }
        return;
      }

      if (disposition === "reject-anonymous") {
        clearGuestFlags();
        guestChosenThisRunRef.current = false;
        authUserIdRef.current = null;
        resetUserData();
        setIsGuest(false);
        setIsAnonymous(false);
        setLoading(true);
        void queuePrivateWipe().finally(() => {
          if (!mounted || authEventVersionRef.current !== eventVersion) return;
          setLoading(false);
          void supabase.auth.signOut({ scope: "local" }).catch(() => {});
        });
        return;
      }

      if (
        disposition === "authenticated" ||
        disposition === "supabase-anonymous"
      ) {
        if (signedOutThisRunRef.current && event !== "SIGNED_IN") {
          authUserIdRef.current = null;
          resetUserData();
          setIsGuest(false);
          setIsAnonymous(false);
          setLoading(true);
          void queuePrivateWipe().finally(() => {
            if (mounted && authEventVersionRef.current === eventVersion) {
              setLoading(false);
            }
          });
          return;
        }
        const nextUser = nextSession.user;
        const previousUserId = authUserIdRef.current;
        const leavingLocalGuest = guestChosenThisRunRef.current || localGuestPreference;
        if (disposition === "authenticated") {
          clearGuestFlags();
          guestChosenThisRunRef.current = false;
        } else if (event === "SIGNED_IN") {
          // Garder le consentement temporaire du flux Supabase anonyme.
          clearLocalGuestPreference();
          guestChosenThisRunRef.current = false;
        }

        const mustWipe =
          leavingLocalGuest ||
          Boolean(previousUserId && previousUserId !== nextUser.id);
        authUserIdRef.current = nextUser.id;
        const commitSession = () => {
          if (!mounted || authEventVersionRef.current !== eventVersion) return;
          setSession(nextSession);
          setUser(nextUser);
          setIsGuest(false);
          setIsAnonymous(disposition === "supabase-anonymous");
          setLoading(false);
        };

        if (mustWipe) {
          resetUserData();
          setIsGuest(false);
          setIsAnonymous(false);
          setLoading(true);
          void queuePrivateWipe().then(commitSession);
        } else if (event === "SIGNED_IN") {
          setLoading(true);
          void privateWipePromiseRef.current.then(commitSession);
        } else {
          commitSession();
        }
        return;
      }

      if (!localGuestPreference) {
        clearGuestFlags();
        guestChosenThisRunRef.current = false;
      }
      authUserIdRef.current = null;
      resetUserData();
      setIsGuest(false);
      setIsAnonymous(false);
      setLoading(true);
      void queuePrivateWipe().finally(() => {
        if (!mounted || authEventVersionRef.current !== eventVersion) return;
        setLoading(false);
      });
    };

    const initialize = async () => {
      const authVersionAtStart = authEventVersionRef.current;
      let transitionOwnsLoading = false;
      try {
        const {
          data: { session: currentSession },
          error,
        } = await Promise.race([
          supabase.auth.getSession(),
          new Promise((_, reject) => {
            timeoutId = setTimeout(
              () => reject(new Error("SESSION_RECOVERY_TIMEOUT")),
              SESSION_RECOVERY_TIMEOUT_MS
            );
          }),
        ]);
        if (error) throw error;
        if (!mounted || authEventVersionRef.current !== authVersionAtStart) return;
        applyAuthState("INITIAL_SESSION", currentSession, authVersionAtStart);
        transitionOwnsLoading = true;
      } catch (error) {
        if (mounted && authEventVersionRef.current === authVersionAtStart) {
          if (hasLocalGuestPreference()) {
            guestChosenThisRunRef.current = true;
            applyAuthState("INITIAL_SESSION", null, authVersionAtStart);
            transitionOwnsLoading = true;
          } else {
            setAuthRecoveryError("La session locale n’a pas pu être relue.");
          }
        }
        if (import.meta.env.DEV && mounted) {
          console.error("[BAARO] Erreur initialisation auth:", error);
        }
      } finally {
        clearTimeout(timeoutId);
        if (
          mounted &&
          authEventVersionRef.current === authVersionAtStart &&
          !transitionOwnsLoading
        ) {
          setLoading(false);
        }
      }
    };
    initialize();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!mounted) return;
      if (event === "INITIAL_SESSION" && sawNonInitialAuthEvent) return;
      if (event !== "INITIAL_SESSION") sawNonInitialAuthEvent = true;
      const authEventVersion = ++authEventVersionRef.current;
      applyAuthState(event, nextSession, authEventVersion);
    });
    return () => {
      mounted = false;
      clearTimeout(timeoutId);
      subscription?.unsubscribe();
    };
  }, [
    activateLocalGuest,
    authRetry,
    queuePrivateWipe,
    resetUserData,
  ]);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;

    // 1. Affichage immédiat depuis le cache local (puis le réseau met à jour).
    const cached = readProfileCache(id);
    if (cached) {
      setUserProfile((previous) => ({ ...previous, ...cached }));
    }

    const loadUserData = async () => {
      await loadProfile(id);
      if (cancelled) return;

      // 2. Enregistrement de l'appareil : différé de 3 s et au plus une fois
      //    toutes les 12 h (ne ralentit plus chaque ouverture de l'app).
      const regKey = `${DEVICE_REG_PREFIX}${id}`;
      const last = Number(safeGet(regKey) || 0);
      if (Date.now() - last < DEVICE_REG_EVERY_MS) return;

      await new Promise((resolve) => setTimeout(resolve, 3000));
      if (cancelled) return;

      const ok = await registerDevice();
      if (ok) safeSet(regKey, String(Date.now()));
    };
    loadUserData().catch(() => {});

    // Une session révoquée est détectée au plus tard au prochain contrôle.
    const heartbeat = window.setInterval(() => {
      void verifyDeviceSession();
    }, 60_000);

    return () => {
      cancelled = true;
      window.clearInterval(heartbeat);
    };
  }, [id, loadProfile, registerDevice, verifyDeviceSession]);

  const enableGuestMode = useCallback(() => {
    const eventVersion = ++authEventVersionRef.current;
    setAuthRecoveryError(null);
    setLocalGuestPreference();
    guestChosenThisRunRef.current = true;
    signedOutThisRunRef.current = true;
    activateLocalGuest(eventVersion, { needsSignOut: true });
  }, [activateLocalGuest]);

  const logout = useCallback(async () => {
    authEventVersionRef.current += 1;
    setAuthRecoveryError(null);
    guestChosenThisRunRef.current = false;
    signedOutThisRunRef.current = true;
    authUserIdRef.current = null;
    clearGuestFlags();
    safeRemove(PROFILE_CACHE_KEY);
    await queuePrivateWipe();
    try {
      await supabase.auth.signOut();
    } catch {}
    setIsGuest(false);
    setIsAnonymous(false);
    resetUserData();
  }, [queuePrivateWipe, resetUserData]);

  const updateProfile = useCallback(
    async (updates) => {
      if (!id) return { ok: false, error: "Non authentifié" };

      const payload = {
        ...pickEditable(updates),
        id,
        updated_at: new Date().toISOString(),
      };

      const saved = await supabase
        .from("profiles")
        .upsert(payload, { onConflict: "id" })
        .select(PROFILE_SELECT)
        .single();

      if (authUserIdRef.current !== id) {
        return { ok: false, error: "Session modifiée" };
      }
      if (saved.error) {
        const retry = await supabase
          .from("profiles")
          .upsert(payload, { onConflict: "id" })
          .select(PROFILE_SELECT)
          .single();

        if (authUserIdRef.current !== id) {
          return { ok: false, error: "Session modifiée" };
        }
        if (retry.error) {
          if (import.meta.env.DEV) {
            console.error(
              "[BAARO] Persistance profil échouée:",
              saved.error,
              retry.error
            );
          }
          return { ok: false, error: retry.error };
        }

        const mappedRetry = toUserProfile(retry.data);
        setProfile(retry.data);
        setUserProfile((previous) => ({
          ...previous,
          ...mappedRetry,
        }));
        writeProfileCache(id, mappedRetry);
        return { ok: true, profile: retry.data };
      }

      const mapped = toUserProfile(saved.data);
      setProfile(saved.data);
      setUserProfile((previous) => ({
        ...previous,
        ...mapped,
      }));
      writeProfileCache(id, mapped);
      return { ok: true, profile: saved.data };
    },
    [id]
  );

  // Valeur mémoïsée : les composants qui utilisent useApp() ne se re-rendent
  // plus à chaque rendu du fournisseur, seulement quand une valeur change.
  const value = useMemo(
    () => ({
      id,
      user,
      session,
      profile,
      userProfile,
      user_id: id,
      setProfile,
      setUserProfile,
      isGuest,
      isAnonymous,
      loading,
      authRecoveryError,
      enableGuestMode,
      retrySessionRecovery,
      logout,
      updateProfile,
    }),
    [
      id,
      user,
      session,
      profile,
      userProfile,
      isGuest,
      isAnonymous,
      loading,
      authRecoveryError,
      enableGuestMode,
      retrySessionRecovery,
      logout,
      updateProfile,
    ]
  );

  return (
    <AppContext.Provider value={value}>{children}</AppContext.Provider>
  );
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) throw new Error("useApp doit être utilisé dans AppProvider");
  return context;
}

export default AppContext;
