/// <reference types="vite/client" />
// src/features/settings/index.tsx
// Réglages BAARO — différenciation marchés émergents + profil + compte + recherche
//
// Version corrigée :
// - Réglages gérés par useSettings (état + stockage local + DOM + cloud, un seul chemin).
// - Thème et langue appliqués par des effets (aussi quand ils viennent du cloud).
// - Réglages natifs (anti-capture, biométrie) appliqués dans App.jsx dès le démarrage
//   (plus ici : ils ne s'appliquaient qu'à l'ouverture de cet onglet).
// - Biométrie : un seul interrupteur. APK = verrou natif (confirmBiometricEnable),
//   web = empreinte WebAuthn (enableBiometric / disableBiometric).
// - Messages : couleur ⚠️ dédiée et disparition automatique.
// - Section 2FA comptée dans « aucun résultat ».
// - Import / export / copie du JSON remplacés par : télécharger mes données,
//   inviter des amis, vider le cache, aide & support.
// - Section « Utilisateurs bloqués ».
// - Date de naissance lue via get_my_private_profile (phone / birth_date privés).
// - Code mort supprimé, réinitialisation complète (cloud + profil privé).
import { userError } from "../../lib/userError.js";
import DeviceSessionsPanel from "./DeviceSessionsPanel.jsx";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  User,
  Palette,
  Globe2,
  Shield,
  LogOut,
  Sparkles,
  Check,
  Wifi,
  WifiOff,
  Bot,
  Languages,
  MapPin,
  Gauge,
  Accessibility,
  Search,
  ShieldCheck,
  FileText,
  RotateCcw,
  Pencil,
  Download,
  KeyRound,
  Smartphone,
  Trash2,
  Volume2,
  ImagePlus,
  X,
  Share2,
  LifeBuoy,
  Eraser,
  UserX,
  Info,
  RefreshCw,
} from "lucide-react";
import { Capacitor } from "@capacitor/core";
import { checkUpdateNative } from "../../lib/nativeUpdater.js";
import { COLORS } from "../../theme.js";
import { setAppLanguage, SUPPORTED_LANGUAGES } from "../../../i18n.js";
import { supabase } from "../../supabaseClient.js";
import { uploadExternalMedia } from "../../lib/externalMedia.js";
import { useSettings } from "../../hooks/useSettings.js";
import { STORAGE_KEY as LOCAL_KEY } from "../../lib/appSettings.js";
import {
  confirmBiometricEnable,
  applyNativeSettings,
  markBiometricDevice,
  isBiometricVerifiedOnDevice,
} from "../../lib/nativeSettings.js";
import { resetAllPreferences } from "../../lib/resetPreferences.js";
import { enableBiometric, disableBiometric } from "../../lib/biometric.js";
import { wipeSecureStorage } from "../../lib/messageOutbox.js";
import { clearSmsNumbers } from "../../lib/smsFallback.js";
import { NotificationPrefsPanel } from "./NotificationPrefsPanel.jsx";
import NotificationSoundSettings from "./NotificationSoundSettings.jsx";
import AndroidSystemPanel from "./AndroidSystemPanel.jsx";
import BlockedUsersPanel from "./BlockedUsersPanel.jsx";
import ModerationPanel from "./ModerationPanel.jsx";
import { PushSettings } from "../../components/PushSettings.jsx";
import { useSimpleMode } from "../../lib/simpleMode.js";

import ProfilePhotosEditor from "../../components/ProfilePhotosEditor.jsx";
import ProfileContactsLinks from "../../components/ProfileContactsLinks.jsx";
import { PrivacyPage } from "../../components/PrivacyPage.jsx";
import { HelpPage } from "../../components/HelpPage.jsx";
import { MfaPanel } from "../../components/mfa/MfaPanel.jsx";
import {
  displayHandle,
  normalizeHandle,
  suggestHandle,
  checkHandleAvailable,
  resolveUniqueHandle,
  isHandleUniqueViolation,
} from "../../lib/username.js";
import {
  APP_VERSION,
  THEMES,
  LANGUAGES,
  BETA_LANGS,
  COUNTRIES,
  CURRENCIES,
  AI_REGIONS,
  MAX_CUSTOM_IMAGE_BYTES,
} from "./constants";
import type { CustomTheme } from "./constants";
import { STRINGS, localeSettings } from "./strings";
import { DEFAULT_CUSTOM_THEME, uiLang } from "./state";
import type { SettingsState } from "./state";
import { ToggleRow, ActionRow, CollapsibleSection, inputStyle } from "./ui";

/** Adresse du support (si absente, la ligne « Aide & support » est masquée). */
const SUPPORT_EMAIL = import.meta.env.VITE_SUPPORT_EMAIL as string | undefined;

type Props = {
  user_id?: string | null;
  userProfile?: {
    display_name?: string;
    handle?: string;
    avatar_url?: string;
    cover_url?: string;
    flag?: string;
    bio?: string;
    first_name?: string;
    last_name?: string;
    birth_date?: string | null;
    location?: string;
    country?: string | null;
    registered_country?: string | null;
    country_changed_at?: string | null;
    country_change_available_at?: string | null;
  } | null;
  setUserProfile?: (p: unknown) => void;
  currentTheme?: string;
  onSelectTheme?: (id: string) => void;
  onReplayOnboarding?: () => void;
  guestAccountFocus?: number;
};

export default function SettingsTab({
  userProfile,
  setUserProfile,
  currentTheme,
  onSelectTheme,
  onReplayOnboarding,
  guestAccountFocus = 0,
}: Props) {
  const [user, setUser] = useState<{
    id: string;
    email?: string;
    phone?: string;
    is_anonymous?: boolean;
  } | null>(null);

  // Source unique des réglages : état + stockage local + DOM + cloud.
  const {
    settings: rawSettings,
    update: updateSettings,
    reset: resetSettings,
    syncStatus,
    syncError,
    retrySync,
  } = useSettings();
  const [simpleOn, setSimpleOn] = useSimpleMode();
  const settings = rawSettings as SettingsState;

  const [countryOpen, setCountryOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [resetKey, setResetKey] = useState(0);

  // Profile edit
  const [isEditing, setIsEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const [editFirstName, setEditFirstName] = useState("");
  const [editLastName, setEditLastName] = useState("");
  const [editBirthDate, setEditBirthDate] = useState("");
  const [editLocation, setEditLocation] = useState("");
  const [editCountry, setEditCountry] = useState("");
  const [editHandle, setEditHandle] = useState("");
  const [editFlag, setEditFlag] = useState("");
  const [editBio, setEditBio] = useState("");
  const [profileLoading, setProfileLoading] = useState(false);

  // Secure guest
  const [secureEmail, setSecureEmail] = useState("");
  const [securePassword, setSecurePassword] = useState("");
  const [secureLoading, setSecureLoading] = useState(false);
  const [secureOauthLoading, setSecureOauthLoading] = useState<string | null>(
    null
  );
  const [secureMessage, setSecureMessage] = useState("");
  const [showLoginFallback, setShowLoginFallback] = useState(false);

  const [mfaLoading, setMfaLoading] = useState(false);
  const [mfaFactorCount, setMfaFactorCount] = useState<number | null>(null);
  const [customImageInputEl, setCustomImageInputEl] =
    useState<HTMLInputElement | null>(null);
  const [customUploading, setCustomUploading] = useState(false);
  const [sessionInfo, setSessionInfo] = useState<{
    expiresAt?: string | null;
    email?: string | null;
    userAgent?: string;
  } | null>(null);
  const [accountBusy, setAccountBusy] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [updateBusy, setUpdateBusy] = useState(false);
  const [availableUpdateVersion, setAvailableUpdateVersion] = useState<string | null>(null);
  const [downloadPercent, setDownloadPercent] = useState<number | null>(null);

  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    profile: true,
    contacts: false,
    secure: true,
    appearance: true,
    language: false,
    region: true,
    data: true,
    ai: false,
    translate: false,
    content: false,
    privacy: false,
    blocked: false,
    a11y: false,
    mfa: false,
    sessions: false,
    danger: false,
    notifications: true,
    notif_push: true,
    notif_sound: false,
    notif_prefs: false,
    performance: false,
    about: false,
  });

  const lang = uiLang(settings.lang);
  const t = useCallback(
    (key: string) => {
      const a = localeSettings(lang)?.[key];
      if (typeof a === "string") return a;
      const b = STRINGS[lang]?.[key];
      if (typeof b === "string") return b;
      const c = STRINGS.fr[key];
      return typeof c === "string" ? c : key;
    },
    [lang]
  );

  /** t() avec remplacement de {placeholders}. */
  const tf = (key: string, vars: Record<string, string>) =>
    Object.entries(vars).reduce(
      (out, [k, v]) => out.split(`{${k}}`).join(v),
      t(key)
    );


  // Vérification silencieuse au montage + écoute de la progression de téléchargement.
  useEffect(() => {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") return;

    let cancelled = false;
    const onProgress = (ev: Event) => {
      const detail = (ev as CustomEvent).detail || {};
      if (typeof detail.percent === "number" && detail.percent >= 0) {
        setDownloadPercent(detail.percent);
      }
    };
    window.addEventListener("baaro:native-update-progress", onProgress);

    (async () => {
      try {
        const result = await checkUpdateNative({ prompt: false });
        if (!cancelled && result?.available && result.version) {
          setAvailableUpdateVersion(String(result.version));
        }
      } catch {
        // silencieux
      }
    })();

    return () => {
      cancelled = true;
      window.removeEventListener("baaro:native-update-progress", onProgress);
    };
  }, []);

  const toggleSection = (id: string) =>
    setOpenSections((s) => ({ ...s, [id]: !s[id] }));

  // ---- Effets : message, thème, langue ----

  // Les messages d'information disparaissent seuls.
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), 5000);
    return () => window.clearTimeout(timer);
  }, [message]);

  // NB : les réglages natifs (anti-capture, biométrie) sont appliqués dans App.jsx.

  // Synchronisation thème réglages <-> application, sans boucle.
  const themeSyncRef = useRef<string | undefined>(currentTheme);

  // Réglages -> application (choix de l'utilisateur ou thème venant du cloud)
  useEffect(() => {
    if (!settings.theme) return;
    if (settings.theme === themeSyncRef.current) return;
    themeSyncRef.current = settings.theme;
    onSelectTheme?.(settings.theme);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.theme]);

  // Application -> réglages (thème changé ailleurs dans l'app)
  useEffect(() => {
    if (!currentTheme || currentTheme === themeSyncRef.current) return;
    themeSyncRef.current = currentTheme;
    if (currentTheme !== settings.theme) {
      void updateSettings({ theme: currentTheme });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTheme]);

  // Langue de l'application
  useEffect(() => {
    const base = String(settings.lang || "").split("-")[0];
    if (SUPPORTED_LANGUAGES.includes(base)) {
      void Promise.resolve(setAppLanguage(settings.lang)).catch(console.warn);
    }
  }, [settings.lang]);

  // ---- Chargement du compte et du profil ----
  useEffect(() => {
    let active = true;
    let requestVersion = 0;

    const clearAccountState = () => {
      setUser(null);
      setUserProfile?.(null);
      setSessionInfo(null);
      setMfaFactorCount(null);
      setMfaLoading(false);
      setIsEditing(false);
      setEditName("");
      setEditFirstName("");
      setEditLastName("");
      setEditBirthDate("");
      setEditLocation("");
      setEditCountry("");
      setEditHandle("");
      setEditFlag("");
      setEditBio("");
      setSecureEmail("");
      setSecurePassword("");
      setSecureMessage("");
      setShowLoginFallback(false);
    };

    const loadAccount = async (authUser: {
      id: string;
      email?: string;
      phone?: string;
      is_anonymous?: boolean;
    } | null) => {
      const version = ++requestVersion;
      const isCurrent = () => active && requestVersion === version;

      if (!authUser?.id) {
        if (isCurrent()) clearAccountState();
        return;
      }

      setUser({
        id: authUser.id,
        email: authUser.email ?? undefined,
        phone: authUser.phone ?? undefined,
        is_anonymous: authUser.is_anonymous === true,
      });

      // Efface immédiatement les informations de l'ancien compte.
      setUserProfile?.(null);
      setSessionInfo(null);
      setMfaFactorCount(null);
      setMfaLoading(!authUser.is_anonymous);
      setIsEditing(false);
      setEditName("");
      setEditFirstName("");
      setEditLastName("");
      setEditBirthDate("");
      setEditLocation("");
      setEditCountry("");
      setEditHandle("");
      setEditFlag("");
      setEditBio("");

      try {
        const { data: profileData, error: profileError } =
          await supabase
            .from("profiles")
            .select(
              "id, display_name, handle, flag, bio, avatar_url, cover_url, country, registered_country, country_changed_at, country_change_available_at, location, is_verified, created_at"
            )
            .eq("id", authUser.id)
            .maybeSingle();

        if (profileError) throw profileError;
        if (!isCurrent()) return;

        const shortId = authUser.id.replace(/-/g, "").slice(0, 12);
        const profile = profileData || {
          id: authUser.id,
          display_name: authUser.email?.split("@")[0] || "Membre BAARO",
          handle: `@user_${shortId}`,
          flag: "🌍",
          bio: "",
          avatar_url: null,
          cover_url: null,
          country: null,
          location: "",
        };

        try {
          const { data: priv, error: privateError } =
            await supabase.rpc("get_my_private_profile");

          if (privateError) throw privateError;

          const privateRow = Array.isArray(priv) ? priv[0] : priv;
          if (privateRow) {
            profile.first_name = privateRow.first_name || "";
            profile.last_name = privateRow.last_name || "";
            profile.birth_date = privateRow.birth_date ?? null;
          }
        } catch {
          // Les informations privées restent vides si la RPC échoue.
        }

        if (!isCurrent()) return;

        setUserProfile?.({ ...profile });
        setEditName(profile.display_name || "");
        setEditFirstName(profile.first_name || "");
        setEditLastName(profile.last_name || "");
        setEditBirthDate(profile.birth_date || "");
        setEditLocation(profile.location || "");
        setEditCountry(profile.country || profile.registered_country || "");
        setEditHandle(profile.handle || "");
        setEditFlag(profile.flag || "🌍");
        setEditBio(profile.bio || "");

        const { data: sessionData } = await supabase.auth.getSession();
        if (!isCurrent()) return;

        if (sessionData?.session?.user?.id === authUser.id) {
          setSessionInfo({
            expiresAt: sessionData.session.expires_at
              ? new Date(
                  sessionData.session.expires_at * 1000
                ).toLocaleString()
              : null,
            email: authUser.email ?? null,
            userAgent:
              typeof navigator !== "undefined"
                ? navigator.userAgent.slice(0, 120)
                : undefined,
          });
        }

        if (!authUser.is_anonymous) {
          try {
            const factors = await supabase.auth.mfa.listFactors();
            if (!isCurrent()) return;

            const verified = [
              ...(factors.data?.totp || []),
              ...(factors.data?.phone || []),
            ].filter(
              (factor: { status?: string }) =>
                factor.status === "verified"
            );

            setMfaFactorCount(verified.length);
          } catch {
            if (isCurrent()) setMfaFactorCount(0);
          }
        }
      } catch (error) {
        if (isCurrent()) {
          console.error(
            "[settings] Chargement du compte impossible:",
            error
          );
          setUserProfile?.(null);
          setSessionInfo(null);
        }
      } finally {
        if (isCurrent()) setMfaLoading(false);
      }
    };

    const { data: authListener } =
      supabase.auth.onAuthStateChange((_event, session) => {
        Promise.resolve().then(() => {
          if (active) void loadAccount(session?.user || null);
        });
      });

    void supabase.auth.getUser()
      .then(({ data, error }) => {
        if (!active) return;

        if (error) {
          console.warn("[settings] Session indisponible:", error);
          void loadAccount(null);
          return;
        }

        void loadAccount(data?.user || null);
      })
      .catch((error) => {
        if (active) {
          console.warn("[settings] Lecture de session impossible:", error);
          void loadAccount(null);
        }
      });

    return () => {
      active = false;
      requestVersion += 1;
      authListener.subscription.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Enregistre un ou plusieurs réglages. useSettings s'occupe du stockage local,
   * du DOM, du cloud (regroupé) et de profiles.is_private (private_profile).
   */
  async function save(patch: Partial<SettingsState>) {
    const res = await updateSettings(patch as Record<string, unknown>);

    if (res && !res.ok && !res.localOnly) {
      setMessage("❌ " + userError(res.error, t("profile_error")));
    }
    // La synchro cloud est affichée par le bandeau d'état (syncStatus).
  }

  // ---- Thème personnalisé (couleurs + image de fond) ----
  const customTheme: CustomTheme = {
    ...DEFAULT_CUSTOM_THEME,
    ...(settings.customTheme || {}),
  };

  const updateCustomTheme = (patch: Partial<CustomTheme>) => {
    void save({ theme: "custom", customTheme: { ...customTheme, ...patch } });
  };

  const handleCustomImage = async (file: File | null) => {
    if (!file || customUploading) return;
    if (!file.type.startsWith("image/")) {
      setMessage(t("custom_image_invalid"));
      return;
    }
    if (file.size > MAX_CUSTOM_IMAGE_BYTES) {
      setMessage(t("custom_image_too_big"));
      return;
    }
    if (!user?.id) {
      setMessage(t("custom_image_login"));
      return;
    }
    setCustomUploading(true);
    setMessage("");
    try {
      const up = await uploadExternalMedia(file, "theme");
      updateCustomTheme({ bgImage: up.url });
    } catch (err) {
      setMessage("❌ " + userError(err, t("custom_image_invalid")));
    } finally {
      setCustomUploading(false);
    }
  };

  const removeCustomImage = () => {
    void save({ theme: "custom", customTheme: { ...customTheme, bgImage: null } });
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || profileLoading) return;
    setProfileLoading(true);
    setMessage("");
    const accountId = user.id;
    const assertActiveAccount = async () => {
      const { data, error } = await supabase.auth.getUser();
      if (error || data.user?.id !== accountId) {
        throw new Error("SESSION_CHANGED");
      }
    };

    try {
      await assertActiveAccount();
      const name = editName.trim() || displayName;

      if (editBirthDate) {
        const limit = new Date();
        limit.setFullYear(limit.getFullYear() - 13);
        if (new Date(editBirthDate).getTime() > limit.getTime()) {
          setMessage(t("birth_date_too_young"));
          setProfileLoading(false);
          return;
        }
      }
      const desired = normalizeHandle(editHandle, name);

      const availability = await checkHandleAvailable(supabase, desired, user.id);
      let finalHandle = desired;
      let conflictNote = "";

      if (!availability.ok) {
        const resolved = await resolveUniqueHandle(
          supabase,
          desired,
          name,
          user.id
        );
        finalHandle = resolved.handle;
        if (resolved.conflict) {
          conflictNote =
            resolved.message ||
            (availability.suggestion
              ? tf("handle_taken", { h: desired, u: finalHandle })
              : availability.reason || "");
        } else if (availability.reason && !availability.suggestion) {
          setMessage("❌ " + availability.reason);
          setProfileLoading(false);
          return;
        }
      }

      const originalCountry = userProfile?.country || userProfile?.registered_country || "";
      const countryChanged = editCountry !== originalCountry;
      const countryChangeAt = userProfile?.country_change_available_at
        ? new Date(userProfile.country_change_available_at).getTime()
        : 0;
      if (countryChanged && countryChangeAt && countryChangeAt > Date.now()) {
        setMessage(`❌ ${t("country_change_wait")} ${new Date(countryChangeAt).toLocaleDateString()}`);
        setProfileLoading(false);
        return;
      }

      const selectedProfileCountry = COUNTRIES.find((c) => c.code === editCountry);
      const derivedFlag = selectedProfileCountry?.flag || "🌍";
      setEditFlag(derivedFlag);

      await assertActiveAccount();

      const profilePayload = {
        id: accountId,
        display_name: name,
        location: editLocation.trim(),
        country: editCountry || null,
        handle: finalHandle,
        flag: derivedFlag,
        bio: editBio.trim(),
        updated_at: new Date().toISOString(),
      };

      const { error } = await supabase
        .from("profiles")
        .upsert(profilePayload, { onConflict: "id" })
        .select("id")
        .single();

      if (error) {
        if (isHandleUniqueViolation(error)) {
          await assertActiveAccount();
          const resolved = await resolveUniqueHandle(
            supabase,
            desired,
            name,
            user.id
          );
          const { error: err2 } = await supabase
            .from("profiles")
            .upsert({ ...profilePayload, handle: resolved.handle }, { onConflict: "id" })
            .select("id")
            .single();
          if (err2) throw err2;
          finalHandle = resolved.handle;
          conflictNote = tf("handle_assigned", { u: finalHandle });
        } else {
          throw error;
        }
      }

      // La RPC privée utilise auth.uid() : contrôler la session avant.
      await assertActiveAccount();
      const { error: privateError } = await supabase.rpc("update_my_private_profile", {
        p_phone: null, p_first_name: editFirstName.trim(), p_last_name: editLastName.trim(),
        p_birth_date: editBirthDate || null,
      });
      if (privateError) throw privateError;
      if (!editBirthDate && userProfile?.birth_date) {
        const { error: clearBirthDateError } = await supabase.rpc("clear_my_birth_date");
        if (clearBirthDateError) throw clearBirthDateError;
      }
      await assertActiveAccount();
      const updated = {
        ...userProfile,
        display_name: name,
        first_name: editFirstName.trim(),
        last_name: editLastName.trim(),
        birth_date: editBirthDate || null,
        location: editLocation.trim(),
        country: editCountry || null,
        flag: derivedFlag,
        handle: finalHandle,
        bio: editBio.trim(),
      };
      setUserProfile?.(updated);
      setEditHandle(finalHandle);
      setIsEditing(false);
      setMessage(
        conflictNote
          ? tf("profile_updated_note", { n: conflictNote })
          : t("profile_saved")
      );
    } catch (err) {
      console.error(err);
      setMessage(
        isHandleUniqueViolation(err)
          ? t("handle_taken_now")
          : err instanceof Error && err.message === "SESSION_CHANGED"
            ? "La session a changé. Recharge le profil avant de réessayer."
            : t("profile_error")
      );
    } finally {
      setProfileLoading(false);
    }
  };

  const handleSecureWithEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (secureLoading) return;
    setSecureLoading(true);
    setSecureMessage("");
    setShowLoginFallback(false);
    try {
      const { error } = await supabase.auth.updateUser({
        email: secureEmail,
        password: securePassword,
      });
      if (error) {
        if (error.message?.toLowerCase().includes("already been registered")) {
          setSecureMessage(t("account_exists"));
          setShowLoginFallback(true);
          return;
        }
        throw error;
      }
      setSecureMessage(t("secure_check_mail"));
    } catch (err: unknown) {
      const msg = userError(err, t("action_error"));
      setSecureMessage("❌ " + msg);
    } finally {
      setSecureLoading(false);
    }
  };

  const handleLoginExisting = async () => {
    if (secureLoading) return;
    setSecureLoading(true);
    setSecureMessage("");
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: secureEmail,
        password: securePassword,
      });
      if (error) throw error;
      window.location.reload();
    } catch (err: unknown) {
      const msg = userError(err, t("action_error"));
      setSecureMessage("❌ " + msg);
    } finally {
      setSecureLoading(false);
    }
  };

  const handleResetPassword = async () => {
    if (secureLoading || !secureEmail) return;
    setSecureLoading(true);
    setSecureMessage("");
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(secureEmail, {
        redirectTo: `${window.location.origin}/reset-password?flow=recovery`,
      });
      if (error) throw error;
      setSecureMessage(t("reset_sent"));
    } catch (err: unknown) {
      const msg = userError(err, t("action_error"));
      setSecureMessage("❌ " + msg);
    } finally {
      setSecureLoading(false);
    }
  };

  const handleOAuth = async (provider: "google") => {
    if (secureOauthLoading) return;
    setSecureOauthLoading(provider);
    setSecureMessage("");
    try {
      const { error } = await supabase.auth.linkIdentity({
        provider,
        options: { redirectTo: window.location.origin },
      });
      if (error) throw error;
    } catch (err: unknown) {
      const msg = userError(err, t("action_error"));
      setSecureMessage("❌ " + msg);
      setSecureOauthLoading(null);
    }
  };

  // Remet les valeurs par défaut (langue conservée), synchronisé avec le cloud.
  const handleResetPrefs = async () => {
    if (!window.confirm(t("reset_confirm"))) return;
    const res = await resetAllPreferences(resetSettings);
    if (res && !res.ok && !res.localOnly) {
      setMessage("❌ " + userError(res.error, t("action_error")));
      return;
    }
    setResetKey((k) => k + 1); // remonte les panneaux de notifications
    setMessage(res?.partial ? "⚠️ " + t("reset_done") : t("reset_done"));
  };

  // Active / désactive la biométrie (un seul interrupteur pour l'APK et le web).
  // - APK : on vérifie que l'utilisateur peut réellement s'authentifier (verrou natif),
  //   sinon il se verrouillerait hors de l'app.
  // - Web : on enregistre l'empreinte WebAuthn de cet appareil.
  const handleBiometricChange = async (value: boolean) => {
    if (value) {
      const ok = Capacitor.isNativePlatform()
        ? await confirmBiometricEnable()
        : user?.id
          ? await enableBiometric(user.id, displayName)
          : false;
      if (!ok) {
        setMessage("❌ " + t("action_error"));
        return;
      }
      markBiometricDevice(true); // cet appareil est vérifié
    } else {
      markBiometricDevice(false);
      if (user?.id) disableBiometric(user.id);
    }
    void applyNativeSettings({ ...settings, biometric: value }).catch(console.warn);
    void save({ biometric: value });
  };

  // ---- Actions générales ----

  const handleInvite = async () => {
    const url = "https://baaro-xi.vercel.app";
    const text = t("invite_text");
    try {
      if (navigator.share) {
        await navigator.share({ title: "BAARO", text, url });
        return;
      }
      await navigator.clipboard.writeText(`${text} ${url}`);
      setMessage(t("copy_done"));
    } catch (err) {
      // Partage annulé par l'utilisateur : pas une erreur.
      if ((err as Error)?.name !== "AbortError") setMessage(t("action_error"));
    }
  };

  const handleClearCache = async () => {
    if (!window.confirm(t("clear_cache_confirm"))) return;
    setAccountBusy(true);
    try {
      if ("caches" in window) {
        const names = await caches.keys();
        await Promise.all(names.map((n) => caches.delete(n)));
      }
      // Uniquement les données de cache : jamais les réglages ni la session.
      Object.keys(localStorage)
        .filter((k) => k.startsWith("baaro_cache_"))
        .forEach((k) => localStorage.removeItem(k));
      // On garde le déverrouillage biométrique de la session en cours.
      Object.keys(sessionStorage)
        .filter((k) => k !== "baaro_bio_ok")
        .forEach((k) => sessionStorage.removeItem(k));
      setMessage(t("clear_cache_done"));
    } catch {
      setMessage(t("action_error"));
    } finally {
      setAccountBusy(false);
    }
  };

  // Recherche une mise à jour Updater Maison, la télécharge puis propose de redémarrer.
  const handleCheckUpdate = async () => {
    if (updateBusy) return;
    if (!Capacitor.isNativePlatform()) {
      setMessage(t("update_web"));
      return;
    }
    setUpdateBusy(true);
    setMessage("");
    setDownloadPercent(null);
    try {
      // Pré-check pour construire le message de confirmation localisé.
      const preview = await checkUpdateNative({ prompt: false });
      let confirmText: string | undefined;
      if (preview?.available && preview.version) {
        confirmText = tf("update_confirm_prompt", { version: String(preview.version) });
        setAvailableUpdateVersion(String(preview.version));
      }

      const result = await checkUpdateNative({
        prompt: true,
        confirmText,
      });

      if (result?.updated) {
        setAvailableUpdateVersion(null);
        setMessage(t("update_later"));
      } else if (result?.permissionRequired) {
        setMessage(t("update_permission"));
      } else if (result?.installerLaunched) {
        setAvailableUpdateVersion(null);
        setMessage(t("update_installer"));
      } else if (result?.available) {
        setAvailableUpdateVersion(String(result.version));
        setMessage(tf("update_available", { version: String(result.version) }));
      } else if (result?.error) {
        setMessage(t("update_error"));
      } else if (result?.platform && result.platform !== "android") {
        setMessage(t("update_store"));
      } else {
        setAvailableUpdateVersion(null);
        setMessage(t("update_none"));
      }
    } catch (err) {
      console.warn("[settings] update:", err);
      setMessage(t("update_error"));
    } finally {
      setUpdateBusy(false);
      setDownloadPercent(null);
    }
  };

  const handleSupport = () => {
    if (!SUPPORT_EMAIL) return;
    const subject = encodeURIComponent(`BAARO ${APP_VERSION} — support`);
    const body = encodeURIComponent(
      `\n\n---\nVersion : ${APP_VERSION}\nAppareil : ${navigator.userAgent.slice(0, 120)}`
    );
    window.location.href = `mailto:${SUPPORT_EMAIL}?subject=${subject}&body=${body}`;
  };

  const handleDownloadData = async () => {
    if (!window.confirm(t("download_data_confirm"))) return;
    setAccountBusy(true);
    setMessage("");
    try {
      const { data, error } = await supabase.rpc("export_my_data_safe");
      if (error) throw error;

      const fileName = `baaro-mes-donnees-${new Date().toISOString().slice(0, 10)}.json`;
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: "application/json",
      });

      // Mobile : feuille de partage si possible.
      const file = new File([blob], fileName, { type: "application/json" });
      if (navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: "BAARO" });
          setMessage(t("download_data_done"));
          return;
        } catch (shareErr) {
          if ((shareErr as Error)?.name === "AbortError") return;
          // sinon : téléchargement classique ci-dessous
        }
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage(t("download_data_done"));
    } catch (err) {
      console.error(err);
      setMessage(t("download_data_error"));
    } finally {
      setAccountBusy(false);
    }
  };

  const clearLocalAuthData = async () => {
    try {
      localStorage.removeItem(LOCAL_KEY);
      localStorage.removeItem("baaro_settings_v22");
      localStorage.removeItem("baaro_settings_v21");
      localStorage.removeItem("baaro_settings_v20");
      // Ancienne file globale uniquement. Les files par compte sont conservées.
      localStorage.removeItem("baaro_settings_dirty");
    } catch {
      /* ignore */
    }
    try {
      await wipeSecureStorage();
    } catch {
      /* ignore */
    }
    clearSmsNumbers();
  };

  const handleLogout = async () => {
    if (!window.confirm(t("logout_confirm"))) return;
    try { sessionStorage.removeItem("baaro_bio_ok"); } catch { /* ignore */ }
    try {
      await supabase.auth.signOut({ scope: "local" });
    } catch {
      try {
        await supabase.auth.signOut();
      } catch {
        /* ignore */
      }
    }
    await clearLocalAuthData();
    window.location.href = "/";
  };

  const handleLogoutAll = async () => {
    if (!window.confirm(t("logout_all_confirm"))) return;
    setAccountBusy(true);
    setMessage("");
    try {
      const { error } = await supabase.auth.signOut({ scope: "global" });
      if (error) throw error;

      try { sessionStorage.removeItem("baaro_bio_ok"); } catch {}
      await clearLocalAuthData();
      setMessage(t("logout_all_done"));
      window.location.href = "/";
    } catch (err) {
      console.error("[settings] Déconnexion globale non confirmée:", err);
      setMessage("❌ Déconnexion globale impossible. Ta session actuelle est conservée. Réessaie.");
    } finally {
      setAccountBusy(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirmation.trim() !== "SUPPRIMER" || accountBusy) return;
    if (!window.confirm("Dernière confirmation : supprimer définitivement votre compte BAARO et ses données associées ?")) return;

    setAccountBusy(true);
    setMessage("");
    try {
      const { error: rpcError } = await supabase.rpc("delete_own_account");
      if (rpcError) throw rpcError;

      if (user?.id) disableBiometric(user.id);
      try {
        await supabase.auth.signOut({ scope: "global" });
      } catch {
        await supabase.auth.signOut();
      }
      await clearLocalAuthData();
      setDeleteConfirmation("");
      window.location.href = "/";
    } catch (err) {
      console.error("[settings] Suppression du compte non confirmée :", err);
      setMessage("❌ Suppression impossible. Aucune confirmation de suppression serveur reçue. Réessaie ou contacte le support.");
    } finally {
      setAccountBusy(false);
    }
  };

  const displayName =
    userProfile?.display_name ||
    user?.email?.split("@")[0] ||
    t("guest");
  const handle = displayHandle(
    userProfile?.handle,
    userProfile?.display_name || user?.email?.split("@")[0] || "baaro"
  );
  const avatarUrl =
    userProfile?.avatar_url ||
    `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(displayName)}&backgroundColor=1A2740`;
  const activeTheme = settings.theme;
  const themeAccents: Record<string, string> = {
    aurore: "#F5C86B",
    midnight: "#D9AE52",
    oled: "#F5C86B",
    emerald: "#75D6A2",
    sunset: "#F0A36B",
    ocean: "#75BDF5",
    forest: "#B7CF78",
    desert: "#E6BD73",
    light: "#94620B",
  };
  const previewAccent =
    activeTheme === "custom"
      ? customTheme.accent
      : themeAccents[activeTheme] || "#D9AE52";
  const countryMeta =
    COUNTRIES.find((c) => c.code === settings.country) ||
    COUNTRIES[COUNTRIES.length - 1];
  const isAnonymous = user?.is_anonymous === true;
  const selectedLangMeta = LANGUAGES.find((l) => l.code === settings.lang);

  const q = query.trim().toLowerCase();
  const match = useCallback(
    (...keys: string[]) => {
      if (!q) return true;
      return keys.some((k) => {
        const label = t(k).toLowerCase();
        return label.includes(q) || k.includes(q);
      });
    },
    [q, t]
  );

  const visible = useMemo(
    () => ({
      profile: match("profile_section", "display_name", "bio", "contacts_links"),
      secure: isAnonymous && match("secure_account", "email", "password"),
      appearance: match(
        "appearance",
        "theme",
        "theme_custom",
        "custom_bg",
        "custom_accent",
        "custom_image"
      ),
      language: match("language", "lang_beta_hint"),
      region: match("region", "country", "currency"),
      data: match(
        "data_network",
        "data_saver",
        "autoplay_video",
        "offline_sync",
        "sms_fallback"
      ),
      performance: match(
        "performance_section",
        "performance_desc",
        "smart_prefetch",
        "battery_saver",
        "low_bandwidth_mode",
        "local_cache",
        "privacy_ai"
      ),
      ai: match("ai_section", "ai_region", "ai_suggest"),
      translate: match("translate_section", "auto_translate", "translate_media"),
      content: match("content_section", "prefer_debates", "prefer_local"),
      privacy: match(
        "privacy",
        "private_profile",
        "block_screenshots",
        "biometric"
      ),
      blocked:
        !!user && !isAnonymous && match("blocked_users", "blocked_users_desc"),
      a11y: match("a11y", "large_text", "reduce_motion"),
      sessions: match(
        "sessions_section",
        "logout_all",
        "session_current",
        "session_device"
      ),
      danger: match("delete_account", "delete_account_desc"),
      about: match("about_section", "about_desc", "about_tagline", "about_description"),
      notifications: match(
        "notifications_section",
        "notifications_desc",
        "sound_settings",
        "push_title",
        "prefs_title"
      ),
    }),
    [match, isAnonymous, user]
  );

  useEffect(() => {
    if (!guestAccountFocus) return;
    setQuery("");
    setOpenSections((sections) => ({ ...sections, secure: true }));
  }, [guestAccountFocus]);

  useEffect(() => {
    if (!guestAccountFocus || !visible.secure || !openSections.secure) return;
    const frame = window.requestAnimationFrame(() => {
      document.querySelector('[data-section="secure"]')?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [guestAccountFocus, visible.secure, openSections.secure]);

  // La section 2FA s'affiche avec « privacy » ou sur sa propre recherche :
  // elle doit aussi compter pour le message « aucun résultat ».
  const mfaVisible = visible.privacy || match("mfa_section", "mfa_enabled");
  const anyVisible = Object.values(visible).some(Boolean) || mfaVisible;

  // Couleurs du bandeau de message (✅ succès, ⚠️ avertissement, sinon erreur).
  const messageTone = message.startsWith("✅")
    ? { bg: "rgba(45,191,166,0.15)", fg: COLORS.teal }
    : message.startsWith("⚠️")
      ? { bg: "rgba(217,174,82,0.15)", fg: COLORS.gold }
      : { bg: "rgba(239,68,68,0.15)", fg: "#F87171" };

  if (showHelp) {
    return <HelpPage onBack={() => setShowHelp(false)} />;
  }

  if (showPrivacy) {
    return <PrivacyPage onBack={() => setShowPrivacy(false)} />;
  }

  return (
    <div
      className="flex flex-col gap-4 max-w-3xl mx-auto w-full pb-28 px-1"
      style={{ color: COLORS.ivory, minHeight: "60vh" }}
    >
      {/* Header */}
      <div className="flex items-center gap-3">
        <div
          className="grid h-10 w-10 place-items-center rounded-xl border text-sm font-bold"
          style={{
            background: COLORS.surface,
            borderColor: COLORS.borderTeal,
            color: COLORS.teal,
          }}
        >
          B
        </div>
        <div className="flex-1 min-w-0">
          <h2
            className="text-lg font-semibold leading-none"
            style={{ color: COLORS.ivory }}
          >
            {t("title")}
          </h2>
          <p className="text-[11px] mt-1" style={{ color: COLORS.muted }}>
            {user ? t("subtitle_connected") : t("subtitle_local")} ·{" "}
            {t("vs_competitors")}
          </p>
        </div>
      </div>

      {/* Search */}
      <div className="relative">
        <Search
          size={16}
          className="absolute start-3 top-1/2 -translate-y-1/2"
          style={{ color: COLORS.muted }}
        />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("search_placeholder")}
          className="w-full rounded-xl ps-10 pe-3 py-2.5 text-sm outline-none border"
          style={inputStyle}
        />
      </div>

      {message && (
        <div
          className="p-3 rounded-xl text-sm"
          style={{ background: messageTone.bg, color: messageTone.fg }}
        >
          {message}
        </div>
      )}

      {syncStatus !== "synced" && (
        <div
          role="status"
          className="p-3 rounded-xl text-xs flex items-center justify-between gap-2"
          style={{ background: "rgba(217,174,82,0.15)", color: COLORS.gold }}
        >
          <span>
            {syncStatus === "saving" && "Synchronisation…"}
            {syncStatus === "pending" &&
              "Enregistré localement, synchronisation en attente" +
                (syncError ? ` (${syncError})` : "")}
            {syncStatus === "local" &&
              "Enregistré sur cet appareil uniquement (non connecté)"}
          </span>
          {syncStatus === "pending" && (
            <button
              type="button"
              onClick={() => void retrySync()}
              className="font-bold underline"
            >
              Réessayer
            </button>
          )}
        </div>
      )}

      {!anyVisible && (
        <p className="text-sm text-center py-8" style={{ color: COLORS.muted }}>
          {t("no_results")}
        </p>
      )}

      {/* Profile card + edit */}
      {visible.profile && (
        <CollapsibleSection
          id="profile"
          icon={User}
          title={t("profile_section")}
          accent={COLORS.gold}
          open={openSections.profile}
          onToggle={() => toggleSection("profile")}
        >
          {user?.id && (
            <ProfilePhotosEditor
              user_id={user.id}
              profile={userProfile}
              onUpdated={(patch: Record<string, unknown>) => {
                setUserProfile?.({
                  ...(userProfile || {}),
                  ...patch,
                });
              }}
            />
          )}
          <div className="flex items-center gap-3">
            <img
              src={
                userProfile?.avatar_url ||
                avatarUrl
              }
              alt=""
              className="h-14 w-14 rounded-2xl object-cover"
              style={{ border: `1px solid ${COLORS.border}` }}
            />
            <div className="flex-1 min-w-0">
              <p className="font-bold truncate">
                {userProfile?.flag ? `${userProfile.flag} ` : ""}
                {displayName}
              </p>
              <p className="text-xs truncate" style={{ color: COLORS.muted }}>
                {handle}
              </p>
            </div>
          </div>
          {!isEditing ? (
            <button
              type="button"
              onClick={() => {
                setEditName(userProfile?.display_name || displayName);
                setEditFirstName(userProfile?.first_name || "");
                setEditLastName(userProfile?.last_name || "");
                setEditBirthDate(userProfile?.birth_date || editBirthDate || "");
                setEditLocation(userProfile?.location || "");
                setEditCountry(userProfile?.country || userProfile?.registered_country || "");
                setEditHandle(
                  displayHandle(
                    userProfile?.handle,
                    userProfile?.display_name || displayName
                  )
                );
                setEditFlag(userProfile?.flag || "🌍");
                setEditBio(userProfile?.bio || "");
                setIsEditing(true);
              }}
              className="flex items-center justify-center gap-2 w-full py-2.5 rounded-xl text-sm font-bold"
              style={{ background: COLORS.gold, color: COLORS.bg }}
            >
              <Pencil size={14} />
              {t("edit_profile")}
            </button>
          ) : (
            <form onSubmit={handleSaveProfile} className="flex flex-col gap-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  value={editFirstName}
                  onChange={(e) => setEditFirstName(e.target.value)}
                  placeholder={t("first_name")}
                  maxLength={60}
                  className="w-full rounded-xl p-3 text-sm outline-none border"
                  style={inputStyle}
                />
                <input
                  value={editLastName}
                  onChange={(e) => setEditLastName(e.target.value)}
                  placeholder={t("last_name")}
                  maxLength={60}
                  className="w-full rounded-xl p-3 text-sm outline-none border"
                  style={inputStyle}
                />
              </div>
              <input
                value={editName}
                onChange={(e) => {
                  const v = e.target.value;
                  setEditName(v);
                  const h = (editHandle || "").replace(/^@/, "");
                  if (!h || h === "membre" || h === "member" || h.startsWith("user_")) {
                    setEditHandle(suggestHandle(v));
                  }
                }}
                placeholder={t("display_name")}
                className="w-full rounded-xl p-3 text-sm outline-none border"
                style={inputStyle}
              />
              <div>
                <label className="text-xs font-semibold block mb-1" style={{ color: COLORS.muted }}>
                  {t("handle_label")}
                </label>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold" style={{ color: previewAccent }}>@</span>
                  <input
                    value={(editHandle || "").replace(/^@/, "")}
                    onChange={(e) => setEditHandle(e.target.value)}
                    onBlur={async () => {
                      if (!user?.id || !editHandle?.trim()) return;
                      try {
                        const result = await checkHandleAvailable(
                          supabase,
                          editHandle,
                          user.id
                        );
                        if (!result.ok) {
                          setMessage(
                            "⚠️ " +
                              result.reason +
                              (result.suggestion
                                ? ` ${t("handle_suggestion")} : ${result.suggestion}`
                                : "")
                          );
                        }
                      } catch {
                        /* ignore */
                      }
                    }}
                    placeholder="amadou_traore"
                    maxLength={30}
                    className="w-full rounded-xl p-3 text-sm outline-none border"
                    style={inputStyle}
                  />
                </div>
              </div>
              <div className="rounded-xl border px-3 py-2.5 text-sm" style={{ ...inputStyle, opacity: 0.9 }}>
                {t("flag_emoji")}: {editFlag || "🌍"} — {t("flag_auto")}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-semibold block mb-1" style={{ color: COLORS.muted }}>{t("birth_date")}</label>
                  <input
                    type="date"
                    value={editBirthDate}
                    max={new Date(new Date().setFullYear(new Date().getFullYear() - 13)).toISOString().slice(0, 10)}
                    min="1900-01-01"
                    onChange={(e) => setEditBirthDate(e.target.value)}
                    className="w-full rounded-xl p-3 text-sm outline-none border"
                    style={inputStyle}
                  />
                </div>
                <input
                  value={editLocation}
                  onChange={(e) => setEditLocation(e.target.value)}
                  placeholder={t("location")}
                  maxLength={120}
                  className="w-full rounded-xl p-3 text-sm outline-none border self-end"
                  style={inputStyle}
                />
              </div>

              <div className="rounded-xl border p-3" style={{ borderColor: COLORS.border }}>
                <label className="text-xs font-semibold block mb-1" style={{ color: COLORS.muted }}>
                  {user?.email ? t("account_email") : t("account_phone")}
                </label>
                <input
                  value={user?.email || user?.phone || ""}
                  readOnly
                  disabled
                  className="w-full rounded-xl p-3 text-sm border opacity-80"
                  style={inputStyle}
                />
                <p className="text-[11px] mt-1" style={{ color: COLORS.muted }}>
                  {user?.email
                    ? t("auth_email_note")
                    : user?.phone
                    ? t("auth_phone_note")
                    : t("auth_none_note")}
                </p>
              </div>

              <div className="rounded-xl border p-3" style={{ borderColor: COLORS.border }}>
                <label className="text-xs font-semibold block mb-1" style={{ color: COLORS.muted }}>{t("current_country")}</label>
                <select
                  value={editCountry}
                  onChange={(e) => {
                    const value = e.target.value;
                    setEditCountry(value);
                    setEditFlag(COUNTRIES.find((c) => c.code === value)?.flag || "🌍");
                  }}
                  className="w-full rounded-xl p-3 text-sm outline-none border"
                  style={inputStyle}
                >
                  <option value="">{t("choose_country")}</option>
                  {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.flag} {c.label}</option>)}
                </select>
                <p className="text-[11px] mt-1" style={{ color: COLORS.muted }}>
                  {userProfile?.registered_country ? `${t("registered_country")} : ${userProfile.registered_country}. ` : ""}
                  {userProfile?.country_change_available_at && new Date(userProfile.country_change_available_at).getTime() > Date.now()
                    ? `${t("country_change_wait")} ${new Date(userProfile.country_change_available_at).toLocaleDateString()}`
                    : t("country_change_ready")}
                </p>
              </div>

              <textarea
                value={editBio}
                onChange={(e) => setEditBio(e.target.value)}
                placeholder={t("bio")}
                rows={2}
                maxLength={500}
                className="w-full rounded-xl p-3 text-sm outline-none border resize-none"
                style={inputStyle}
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={profileLoading}
                  className="flex-1 py-2 rounded-xl text-sm font-bold"
                  style={{ background: COLORS.gold, color: COLORS.bg }}
                >
                  {profileLoading ? "…" : t("save_profile")}
                </button>
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className="px-4 py-2 rounded-xl text-sm font-bold"
                  style={{ background: COLORS.surface2, color: COLORS.muted }}
                >
                  {t("cancel")}
                </button>
              </div>
            </form>
          )}
          {user?.id && !isAnonymous && (
            <CollapsibleSection
              id="contacts"
              icon={Globe2}
              title={t("contacts_links")}
              desc={t("contacts_links_desc")}
              accent={COLORS.teal}
              open={openSections.contacts || !!q}
              onToggle={() => toggleSection("contacts")}
            >
              <ProfileContactsLinks user_id={user.id} />
            </CollapsibleSection>
          )}
        </CollapsibleSection>
      )}

      {/* Secure guest account */}
      {visible.secure && (
        <CollapsibleSection
          id="secure"
          icon={ShieldCheck}
          title={t("secure_account")}
          desc={t("secure_account_desc")}
          accent={COLORS.gold}
          open={openSections.secure}
          onToggle={() => toggleSection("secure")}
        >
          {secureMessage && (
            <div
              className="p-3 rounded-xl text-sm"
              style={{
                background: secureMessage.startsWith("✅")
                  ? "rgba(45,191,166,0.15)"
                  : secureMessage.startsWith("⚠️")
                    ? "rgba(217,174,82,0.15)"
                    : "rgba(239,68,68,0.15)",
                color: secureMessage.startsWith("✅")
                  ? COLORS.teal
                  : secureMessage.startsWith("⚠️")
                    ? COLORS.gold
                    : "#F87171",
              }}
            >
              {secureMessage}
            </div>
          )}
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => handleOAuth("google")}
              disabled={!!secureOauthLoading}
              className="w-full py-2.5 rounded-xl text-sm font-semibold border disabled:opacity-50"
              style={{ borderColor: COLORS.border, color: COLORS.ivory }}
            >
              {secureOauthLoading === "google" ? "…" : t("link_google")}
            </button>
          </div>
          <form onSubmit={handleSecureWithEmail} className="flex flex-col gap-2">
            <input
              type="email"
              required
              value={secureEmail}
              onChange={(e) => {
                setSecureEmail(e.target.value);
                setShowLoginFallback(false);
              }}
              placeholder={t("email")}
              className="w-full rounded-xl p-3 text-sm outline-none border"
              style={inputStyle}
            />
            <input
              type="password"
              required
              minLength={6}
              value={securePassword}
              onChange={(e) => setSecurePassword(e.target.value)}
              placeholder={t("password")}
              className="w-full rounded-xl p-3 text-sm outline-none border"
              style={inputStyle}
            />
            <button
              type="submit"
              disabled={secureLoading}
              className="w-full py-2.5 rounded-xl text-sm font-bold disabled:opacity-50"
              style={{
                background: `linear-gradient(135deg, ${COLORS.gold} 0%, ${COLORS.teal} 100%)`,
                color: COLORS.bg,
              }}
            >
              {secureLoading ? "…" : t("secure_with_email")}
            </button>
          </form>
          {showLoginFallback && (
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={handleLoginExisting}
                disabled={secureLoading}
                className="w-full py-2.5 rounded-xl text-sm font-bold border"
                style={{ borderColor: COLORS.borderGold, color: COLORS.gold }}
              >
                {t("login_existing")}
              </button>
              <button
                type="button"
                onClick={handleResetPassword}
                className="text-xs underline text-center"
                style={{ color: COLORS.muted }}
              >
                {t("forgot_password")}
              </button>
            </div>
          )}
        </CollapsibleSection>
      )}

      {/* 🔔 NOTIFICATIONS (Push + Son + Préférences) */}
      {visible.notifications && (
        <CollapsibleSection
          id="notifications"
          icon={Volume2}
          title={t("notifications_section")}
          desc={t("notifications_desc")}
          accent={COLORS.gold}
          open={openSections.notifications}
          onToggle={() => toggleSection("notifications")}
        >
          <CollapsibleSection id="notif_push" icon={Smartphone} title={t("push_title")} accent={COLORS.teal} open={openSections.notif_push} onToggle={() => toggleSection("notif_push")}>
            <PushSettings key={resetKey} t={t} />
          </CollapsibleSection>
          <CollapsibleSection id="notif_sound" icon={Volume2} title={t("sound_settings")} desc={t("sound_settings_desc")} accent={COLORS.gold} open={openSections.notif_sound} onToggle={() => toggleSection("notif_sound")}>
            <NotificationSoundSettings key={resetKey} C={COLORS} />
          </CollapsibleSection>
          <CollapsibleSection id="notif_prefs" icon={Bot} title={t("prefs_title")} accent={COLORS.teal} open={openSections.notif_prefs} onToggle={() => toggleSection("notif_prefs")}>
            <NotificationPrefsPanel key={resetKey} />
          </CollapsibleSection>
        </CollapsibleSection>
      )}

      {/* Appearance */}
      {visible.appearance && (
        <CollapsibleSection
          id="appearance"
          icon={Palette}
          title={t("appearance")}
          accent={COLORS.teal}
          open={openSections.appearance}
          onToggle={() => toggleSection("appearance")}
        >
          <p className="text-xs font-semibold" style={{ color: COLORS.muted }}>
            {t("theme")}
          </p>
          <div className="grid grid-cols-3 gap-2">
            {THEMES.map((th) => {
              const selected = activeTheme === th.id;
              const isCustom = th.id === "custom";
              const previewAccent = isCustom
                ? customTheme.accent
                : themeAccents[th.id] || "#D9AE52";
              return (
                <button
                  key={th.id}
                  type="button"
                  onClick={() => save({ theme: th.id })}
                  className="p-3 rounded-xl border text-center text-xs font-bold"
                  style={{
                    background: isCustom ? customTheme.bgColor : th.bg,
                    backgroundImage:
                      isCustom && customTheme.bgImage
                        ? `url("${customTheme.bgImage}")`
                        : undefined,
                    backgroundSize: "cover",
                    backgroundPosition: "center",
                    borderColor: selected ? previewAccent : COLORS.border,
                    color: th.id === "light" ? "#0B1220" : COLORS.ivory,
                  }}
                >
                  {t(th.labelKey)}
                  {selected && (
                    <Check
                      size={12}
                      className="inline ms-1"
                      style={{ color: previewAccent }}
                    />
                  )}
                </button>
              );
            })}
          </div>

          {activeTheme === "custom" && (
            <div
              className="rounded-xl border p-3 flex flex-col gap-3"
              style={{ borderColor: COLORS.border, background: COLORS.surface2 }}
            >
              <div className="flex items-center justify-between gap-3">
                <label
                  htmlFor="baaro-custom-bg"
                  className="text-xs font-semibold"
                  style={{ color: COLORS.muted }}
                >
                  {t("custom_bg")}
                </label>
                <input
                  id="baaro-custom-bg"
                  type="color"
                  value={customTheme.bgColor}
                  onChange={(e) => updateCustomTheme({ bgColor: e.target.value })}
                  className="h-9 w-14 rounded-lg border cursor-pointer bg-transparent"
                  style={{ borderColor: COLORS.border }}
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <label
                  htmlFor="baaro-custom-accent"
                  className="text-xs font-semibold"
                  style={{ color: COLORS.muted }}
                >
                  {t("custom_accent")}
                </label>
                <input
                  id="baaro-custom-accent"
                  type="color"
                  value={customTheme.accent}
                  onChange={(e) => updateCustomTheme({ accent: e.target.value })}
                  className="h-9 w-14 rounded-lg border cursor-pointer bg-transparent"
                  style={{ borderColor: COLORS.border }}
                />
              </div>
              <div className="flex flex-col gap-2">
                <p className="text-xs font-semibold" style={{ color: COLORS.muted }}>
                  {t("custom_image")}
                </p>
                {customTheme.bgImage && (
                  <div
                    className="h-20 w-full rounded-xl border"
                    style={{
                      borderColor: COLORS.border,
                      backgroundImage: `url("${customTheme.bgImage}")`,
                      backgroundSize: "cover",
                      backgroundPosition: "center",
                    }}
                  />
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => customImageInputEl?.click()}
                    disabled={customUploading}
                    className="disabled:opacity-50 flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-bold border"
                    style={{ borderColor: COLORS.borderTeal, color: COLORS.teal }}
                  >
                    <ImagePlus size={14} />
                    {customUploading ? "…" : t("custom_upload")}
                  </button>
                  {customTheme.bgImage && (
                    <button
                      type="button"
                      onClick={removeCustomImage}
                      className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-xs font-bold border"
                      style={{ borderColor: COLORS.border, color: "#F87171" }}
                    >
                      <X size={14} />
                      {t("custom_remove")}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
          <input
            ref={setCustomImageInputEl}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0] || null;
              handleCustomImage(f);
              e.target.value = "";
            }}
          />
        </CollapsibleSection>
      )}

      {/* Language */}
      {visible.language && (
        <CollapsibleSection
          id="language"
          icon={Globe2}
          title={t("language")}
          accent={COLORS.gold}
          open={openSections.language || !!q}
          onToggle={() => toggleSection("language")}
        >
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {LANGUAGES.map((l) => {
              const selected = settings.lang === l.code;
              const isBeta = BETA_LANGS.has(l.code);
              return (
                <button
                  key={l.code}
                  type="button"
                  onClick={() => save({ lang: l.code })}
                  className="py-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5"
                  style={{
                    background: selected ? COLORS.goldGlow : COLORS.surface2,
                    borderColor: selected ? COLORS.borderGold : COLORS.border,
                    color: selected ? COLORS.gold : COLORS.ivory,
                  }}
                >
                  <span>{l.label}</span>
                  {isBeta && (
                    <span
                      className="text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded-full"
                      style={{
                        background: "rgba(217,174,82,0.18)",
                        color: COLORS.gold,
                      }}
                    >
                      {t("beta_badge")}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {BETA_LANGS.has(settings.lang) && (
            <p className="text-[11px] leading-relaxed" style={{ color: previewAccent }}>
              {t("lang_beta_hint")}
            </p>
          )}
          {selectedLangMeta && !selectedLangMeta.fullUi && (
            <p className="text-[11px] leading-relaxed" style={{ color: COLORS.muted }}>
              {t("lang_partial_hint")}
            </p>
          )}
        </CollapsibleSection>
      )}

      {/* Region */}
      {visible.region && (
        <CollapsibleSection
          id="region"
          icon={MapPin}
          title={t("region")}
          desc={t("region_desc")}
          accent={COLORS.gold}
          open={openSections.region || !!q}
          onToggle={() => toggleSection("region")}
        >
          <p className="text-xs font-semibold" style={{ color: COLORS.muted }}>
            {t("country")}
          </p>
          <button
            type="button"
            onClick={() => setCountryOpen((v) => !v)}
            className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl border text-sm"
            style={inputStyle}
          >
            <span>
              {countryMeta.flag} {countryMeta.label}
            </span>
            <span style={{ color: COLORS.muted }}>
              {countryOpen ? "▲" : "▼"}
            </span>
          </button>
          {countryOpen && (
            <div
              className="grid grid-cols-2 gap-1.5 max-h-64 overflow-y-auto rounded-xl p-2 border"
              style={{ background: COLORS.bg, borderColor: COLORS.border }}
            >
              {COUNTRIES.map((c) => (
                <button
                  key={c.code}
                  type="button"
                  onClick={() => {
                    save({ country: c.code });
                    setCountryOpen(false);
                  }}
                  className="text-start text-xs px-2 py-2 rounded-lg"
                  style={{
                    background:
                      settings.country === c.code
                        ? COLORS.goldGlow
                        : "transparent",
                    color:
                      settings.country === c.code ? COLORS.gold : COLORS.ivory,
                  }}
                >
                  {c.flag} {c.label}
                </button>
              ))}
            </div>
          )}
          <p className="text-xs font-semibold" style={{ color: COLORS.muted }}>
            {t("currency")}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {CURRENCIES.map((c) => {
              const selected = settings.currency === c.code;
              return (
                <button
                  key={c.code}
                  type="button"
                  onClick={() => save({ currency: c.code })}
                  className="px-2.5 py-1.5 rounded-lg border text-[11px] font-bold"
                  style={{
                    background: selected ? COLORS.tealGlow : COLORS.surface2,
                    borderColor: selected ? COLORS.borderTeal : COLORS.border,
                    color: selected ? COLORS.teal : COLORS.ivory,
                  }}
                >
                  {c.code}
                </button>
              );
            })}
          </div>
        </CollapsibleSection>
      )}

      {/* Data */}
      {visible.data && (
        <CollapsibleSection
          id="data"
          icon={settings.data_saver ? WifiOff : Wifi}
          title={t("data_network")}
          desc={t("data_network_desc")}
          accent={COLORS.teal}
          open={openSections.data || !!q}
          onToggle={() => toggleSection("data")}
        >
          <ToggleRow
            title={t("data_saver")}
            desc={t("data_saver_desc")}
            enabled={settings.data_saver}
            onChange={(v) => save({ data_saver: v })}
          />
          <ToggleRow
            title={t("autoplay_video")}
            desc={t("autoplay_video_desc")}
            enabled={settings.autoplay_video}
            onChange={(v) => save({ autoplay_video: v })}
          />
          <ToggleRow
            title={t("offline_sync")}
            desc={t("offline_sync_desc")}
            enabled={settings.offline_sync}
            onChange={(v) => save({ offline_sync: v })}
          />
          <ToggleRow
            title={t("sms_fallback")}
            desc={t("sms_fallback_desc")}
            enabled={settings.sms_fallback}
            onChange={async (v) => {
              if (v) {
                try {
                  const { requestSmsPermission } = await import("../../lib/smsFallback.js");
                  const ok = await requestSmsPermission();
                  if (!ok) return; // permission refusée ou non disponible : on n'active pas
                } catch (err) {
                  console.warn("[settings] sms permission:", err);
                  setMessage(t("action_error"));
                  return;
                }
              }
              void save({ sms_fallback: v });
            }}
          />
        </CollapsibleSection>
      )}

      {/* Performance & innovation */}
      {visible.performance && (
        <CollapsibleSection id="performance" icon={Gauge} title={t("performance_section")} desc={t("performance_desc")} accent={COLORS.teal} open={openSections.performance || !!q} onToggle={() => toggleSection("performance")}>
          <ToggleRow title={t("smart_prefetch")} desc={t("smart_prefetch_desc")} enabled={settings.smart_prefetch} onChange={(v) => save({ smart_prefetch: v })} />
          <ToggleRow title={t("battery_saver")} desc={t("battery_saver_desc")} enabled={settings.battery_saver} onChange={(v) => save({ battery_saver: v })} />
          <ToggleRow title={t("low_bandwidth_mode")} desc={t("low_bandwidth_mode_desc")} enabled={settings.low_bandwidth_mode} onChange={(v) => save({ low_bandwidth_mode: v })} />
          <ToggleRow title={t("local_cache")} desc={t("local_cache_desc")} enabled={settings.local_cache} onChange={(v) => save({ local_cache: v })} />
          <ToggleRow title={t("privacy_ai")} desc={t("privacy_ai_desc")} enabled={settings.privacy_ai} onChange={(v) => save({ privacy_ai: v })} />
        </CollapsibleSection>
      )}

      {/* AI */}
      {visible.ai && (
        <CollapsibleSection
          id="ai"
          icon={Bot}
          title={t("ai_section")}
          desc={t("ai_section_desc")}
          accent={COLORS.purple}
          open={openSections.ai || !!q}
          onToggle={() => toggleSection("ai")}
        >
          <p className="text-xs font-semibold" style={{ color: COLORS.muted }}>
            {t("ai_region")}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {AI_REGIONS.map((r) => {
              const selected = settings.ai_region === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => save({ ai_region: r.id })}
                  className="py-2.5 rounded-xl border text-xs font-bold"
                  style={{
                    background: selected
                      ? "rgba(139,92,246,0.2)"
                      : COLORS.surface2,
                    borderColor: selected ? COLORS.purple : COLORS.border,
                    color: selected ? "#C4B5FD" : COLORS.ivory,
                  }}
                >
                  {t(r.labelKey)}
                </button>
              );
            })}
          </div>
          <ToggleRow
            title={t("ai_suggest")}
            desc={t("ai_suggest_desc")}
            enabled={settings.ai_suggest}
            onChange={(v) => save({ ai_suggest: v })}
          />
        </CollapsibleSection>
      )}

      {/* Translate */}
      {visible.translate && (
        <CollapsibleSection
          id="translate"
          icon={Languages}
          title={t("translate_section")}
          desc={t("translate_section_desc")}
          accent={COLORS.teal}
          open={openSections.translate || !!q}
          onToggle={() => toggleSection("translate")}
        >
          <ToggleRow
            title={t("auto_translate")}
            desc={t("auto_translate_desc")}
            enabled={settings.auto_translate}
            onChange={(v) => save({ auto_translate: v })}
          />
          <ToggleRow
            title={t("translate_media")}
            desc={t("translate_media_desc")}
            enabled={settings.translate_media}
            onChange={(v) => save({ translate_media: v })}
          />
        </CollapsibleSection>
      )}

      {/* Content */}
      {visible.content && (
        <CollapsibleSection
          id="content"
          icon={Gauge}
          title={t("content_section")}
          desc={t("content_section_desc")}
          accent={COLORS.gold}
          open={openSections.content || !!q}
          onToggle={() => toggleSection("content")}
        >
          <ToggleRow
            title={t("prefer_debates")}
            desc={t("prefer_debates_desc")}
            enabled={settings.prefer_debates}
            onChange={(v) => save({ prefer_debates: v })}
          />
          <ToggleRow
            title={t("prefer_local")}
            desc={t("prefer_local_desc")}
            enabled={settings.prefer_local}
            onChange={(v) => save({ prefer_local: v })}
          />
        </CollapsibleSection>
      )}

      {/* Privacy */}
      {visible.privacy && (
        <CollapsibleSection
          id="privacy"
          icon={Shield}
          title={t("privacy")}
          accent={COLORS.gold}
          open={openSections.privacy || !!q}
          onToggle={() => toggleSection("privacy")}
        >
          <ToggleRow
            title={t("private_profile")}
            desc={t("private_profile_desc")}
            enabled={settings.private_profile}
            onChange={(v) => save({ private_profile: v })}
          />
          <ToggleRow
            title={t("block_screenshots")}
            desc={t("block_screenshots_desc")}
            enabled={settings.block_screenshots}
            onChange={(v) => save({ block_screenshots: v })}
          />
          <ToggleRow
            title={t("biometric")}
            desc={t("biometric_desc")}
            enabled={settings.biometric && isBiometricVerifiedOnDevice()}
            onChange={(v) => void handleBiometricChange(v)}
          />
        </CollapsibleSection>
      )}

      {/* Utilisateurs bloqués */}
      {visible.blocked && user?.id && (
        <CollapsibleSection
          id="blocked"
          icon={UserX}
          title={t("blocked_users")}
          desc={t("blocked_users_desc")}
          accent={COLORS.gold}
          open={openSections.blocked || !!q}
          onToggle={() => toggleSection("blocked")}
        >
          <BlockedUsersPanel user_id={user.id} t={t} />
        </CollapsibleSection>
      )}

      {user?.id && <ModerationPanel key={user.id} />}

      {/* 2FA status (affichage) */}
      {mfaVisible && (
        <CollapsibleSection
          id="mfa"
          icon={KeyRound}
          title={t("mfa_section")}
          desc={t("mfa_desc")}
          accent={COLORS.teal}
          open={openSections.mfa || !!q}
          onToggle={() => toggleSection("mfa")}
        >
          {!user || isAnonymous ? (
            <p className="text-sm" style={{ color: COLORS.muted }}>
              {t("mfa_guest")}
            </p>
          ) : (
            <MfaPanel />
          )}
        </CollapsibleSection>
      )}

      {/* A11y */}
      {visible.a11y && (
        <CollapsibleSection
          id="a11y"
          icon={Accessibility}
          title={t("a11y")}
          accent={COLORS.teal}
          open={openSections.a11y || !!q}
          onToggle={() => toggleSection("a11y")}
        >
          <ToggleRow
            title={lang === "en" ? "Simple mode" : "Mode simple"}
            desc={lang === "en" ? "Big buttons, few tabs, listen" : "Gros boutons, peu d'onglets, écoute"}
            enabled={simpleOn}
            onChange={(v) => setSimpleOn(v)}
          />
          <ToggleRow
            title={t("large_text")}
            desc={t("large_text_desc")}
            enabled={settings.large_text}
            onChange={(v) => save({ large_text: v })}
          />
          <ToggleRow
            title={t("reduce_motion")}
            desc={t("reduce_motion_desc")}
            enabled={settings.reduce_motion}
            onChange={(v) => save({ reduce_motion: v })}
          />
        </CollapsibleSection>
      )}

      {/* Sessions */}
      {visible.sessions && (
        <CollapsibleSection
          id="sessions"
          icon={Smartphone}
          title={t("sessions_section")}
          desc={t("sessions_desc")}
          accent={COLORS.teal}
          open={openSections.sessions || !!q}
          onToggle={() => toggleSection("sessions")}
        >
          {sessionInfo ? (
            <div
              className="rounded-xl border p-3 text-xs space-y-1"
              style={{ background: COLORS.surface2, borderColor: COLORS.border }}
            >
              <p className="font-bold text-sm" style={{ color: COLORS.ivory }}>
                {t("session_current")}
              </p>
              {sessionInfo.email && (
                <p style={{ color: COLORS.muted }}>{sessionInfo.email}</p>
              )}
              <p style={{ color: COLORS.muted }}>
                {t("session_device")}:{" "}
                {sessionInfo.userAgent || t("session_unknown")}
              </p>
              <p style={{ color: COLORS.muted }}>
                {t("session_expires")}:{" "}
                {sessionInfo.expiresAt || t("session_unknown")}
              </p>
            </div>
          ) : (
            <p className="text-sm" style={{ color: COLORS.muted }}>
              {t("session_unknown")}
            </p>
          )}
          <DeviceSessionsPanel userId={user?.id} />

          <button
            type="button"
            disabled={accountBusy || !user}
            onClick={handleLogoutAll}
            className="w-full py-2.5 rounded-xl text-sm font-bold border disabled:opacity-50"
            style={{ borderColor: COLORS.borderGold, color: COLORS.gold }}
          >
            {t("logout_all")}
          </button>
        </CollapsibleSection>
      )}

      {/* Danger zone — suppression compte */}
      {visible.danger && user && !isAnonymous && (
        <CollapsibleSection
          id="danger"
          icon={Trash2}
          title={t("delete_account")}
          desc={t("delete_account_desc")}
          accent="#F87171"
          open={openSections.danger || !!q}
          onToggle={() => toggleSection("danger")}
        >
          <div className="flex flex-col gap-3 rounded-xl border p-3"
            style={{ borderColor: "rgba(248,113,113,0.4)", background: "rgba(248,113,113,0.06)" }}>
            <p className="text-sm" style={{ color: COLORS.muted }}>
              Cette action est définitive. Pour confirmer, saisis exactement SUPPRIMER.
            </p>
            <input
              type="text"
              value={deleteConfirmation}
              onChange={(e) => setDeleteConfirmation(e.target.value)}
              placeholder="SUPPRIMER"
              autoComplete="off"
              maxLength={20}
              disabled={accountBusy}
              className="w-full rounded-xl p-3 text-sm outline-none border"
              style={inputStyle}
            />
            <button
              type="button"
              onClick={handleDeleteAccount}
              disabled={accountBusy || deleteConfirmation.trim() !== "SUPPRIMER"}
              className="w-full rounded-xl py-3 text-sm font-bold disabled:opacity-40"
              style={{ background: "#B91C1C", color: "#FFFFFF" }}
            >
              {accountBusy ? "Suppression en cours…" : "Supprimer définitivement mon compte"}
            </button>
          </div>
        </CollapsibleSection>
      )}

      {/* À propos */}
      {visible.about && (
        <CollapsibleSection
          id="about"
          icon={Info}
          title={t("about_section")}
          desc={t("about_desc")}
          accent={COLORS.teal}
          open={openSections.about || !!q}
          onToggle={() => toggleSection("about")}
        >
          <div className="flex items-center gap-3">
            <div
              className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl border text-lg font-bold"
              style={{
                background: COLORS.surface2,
                borderColor: COLORS.borderTeal,
                color: COLORS.teal,
              }}
            >
              B
            </div>
            <div className="min-w-0">
              <p className="font-bold leading-tight">BAARO</p>
              <p className="text-xs" style={{ color: COLORS.muted }}>
                {t("about_tagline")}
              </p>
            </div>
          </div>
          <p className="text-xs leading-relaxed" style={{ color: COLORS.muted }}>
            {t("about_description")}
          </p>
          <div
            className="flex items-center justify-between rounded-xl border px-3 py-2.5 text-sm"
            style={{ background: COLORS.surface2, borderColor: COLORS.border }}
          >
            <span style={{ color: COLORS.muted }}>{t("version")}</span>
            <span className="font-semibold">{APP_VERSION}</span>
          </div>
          <ActionRow
            icon={RefreshCw}
            label={
              updateBusy
                ? (downloadPercent != null
                    ? tf("update_progress", { percent: String(downloadPercent) })
                    : t("update_checking"))
                : availableUpdateVersion
                  ? tf("update_badge", { version: availableUpdateVersion })
                  : t("update_check")
            }
            onClick={handleCheckUpdate}
            disabled={updateBusy}
            tone="gold"
          />
          <AndroidSystemPanel t={t} />
          <ActionRow
            icon={FileText}
            label={t("privacy_policy")}
            onClick={() => setShowPrivacy(true)}
          />
          {SUPPORT_EMAIL && (
            <ActionRow
              icon={LifeBuoy}
              label={t("contact_us")}
              onClick={handleSupport}
            />
          )}
          <p
            className="text-center text-[10px] pt-1"
            style={{ color: COLORS.muted }}
          >
            © {new Date().getFullYear()} BAARO. {t("about_rights")}
          </p>
        </CollapsibleSection>
      )}

      <section
        className="rounded-2xl border overflow-hidden"
        style={{ background: COLORS.surface, borderColor: COLORS.border }}
      >
        {onReplayOnboarding && (
          <div className="px-4 border-t first:border-t-0" style={{ borderColor: COLORS.border }}>
            <ActionRow
              icon={Sparkles}
              label={t("replay_onboarding")}
              onClick={onReplayOnboarding}
              tone="gold"
            />
          </div>
        )}
        <div className="px-4 border-t first:border-t-0" style={{ borderColor: COLORS.border }}>
          <ActionRow
            icon={FileText}
            label={t("privacy_policy")}
            onClick={() => setShowPrivacy(true)}
          />
        </div>
        {user && !isAnonymous && (
          <div className="px-4 border-t first:border-t-0" style={{ borderColor: COLORS.border }}>
            <ActionRow
              icon={Download}
              label={t("download_data")}
              onClick={handleDownloadData}
              disabled={accountBusy}
            />
          </div>
        )}
        <div className="px-4 border-t first:border-t-0" style={{ borderColor: COLORS.border }}>
          <ActionRow
            icon={Share2}
            label={t("invite_friends")}
            onClick={handleInvite}
            tone="gold"
          />
        </div>
        <div className="px-4 border-t first:border-t-0" style={{ borderColor: COLORS.border }}>
          <ActionRow
            icon={Eraser}
            label={t("clear_cache")}
            onClick={handleClearCache}
            disabled={accountBusy}
          />
        </div>
        <div className="px-4 border-t first:border-t-0" style={{ borderColor: COLORS.border }}>
          <ActionRow
            icon={LifeBuoy}
            label={t("help_support")}
            onClick={() => setShowHelp(true)}
          />
        </div>
        <div className="px-4 border-t first:border-t-0" style={{ borderColor: COLORS.border }}>
          <ActionRow icon={RotateCcw} label={t("reset_prefs")} onClick={handleResetPrefs} />
        </div>
        <div className="px-4 border-t first:border-t-0" style={{ borderColor: COLORS.border }}>
          <ActionRow icon={LogOut} label={t("logout")} onClick={handleLogout} tone="danger" />
        </div>
      </section>

      <p className="text-center text-[10px] py-1" style={{ color: COLORS.muted }}>
        {t("version")} {APP_VERSION}
      </p>
    </div>
  );
}
