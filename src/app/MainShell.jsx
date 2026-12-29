import { useEffect, useRef, useState, Suspense, lazy, memo } from "react";
import { Capacitor } from "@capacitor/core";
import { Bell, Search } from "lucide-react";
import { useApp } from "../contexts/AppContext.jsx";
import { Header } from "../components/Header.jsx";
import { Navigation } from "../components/Navigation.jsx";
import { LegalFooter } from "../components/LegalFooter.jsx";
import { ListenScreenButton, SpeakButton } from "../components/SimpleModeKit.jsx";
import { ErrorBoundary } from "../components/ErrorBoundary.jsx";
import { useApplyPendingReferral } from "../hooks/useApplyPendingReferral.js";
import { useSettings } from "../hooks/useSettings.js";
import { useToast } from "../components/ToastContext.jsx";
import { COLORS as THEME_COLORS } from "../theme.js";
import { FEED_REFRESH_EVENT, FEED_PULSE_EVENT, TabPulseStyles } from "../lib/feedTabRefresh.jsx";
import { tabs } from "./tabs.jsx";
import { useTabHistory } from "../lib/tabHistory.js";
import { TabFallback } from "./TabFallback.jsx";
import { OfflineBanner } from "../components/OfflineBanner.jsx";
import { FutureModulePanel } from "../components/FutureModulePanel.jsx";
import { saveLastTab, loadLastTab } from "../lib/perf.js";
import { supabase } from "../supabaseClient.js";
// Chemin corrigé vers useCryptoKeys.js
import { useIncomingCalls } from "../features/messaging/hooks/useIncomingCalls.js";
import { openNotificationUrl } from "../lib/openNotificationTarget.js";
import { useIncomingCallFromPush } from "../features/messaging/hooks/useIncomingCallFromPush.js";
import { messageService } from "../features/messaging/lib/messageService.js";
import { useNotificationSound } from "../hooks/useNotificationSound.js";
import AnimatedTab from "../components/ui/AnimatedTab.jsx";
import { OPEN_CHAT_EVENT, openChatWithUser } from "../lib/openChat.js";
import { isChatTag, removeDelivered } from "../lib/deliveredNotifications.js";

// ---------------------------------------------------------------
// Modales / modules secondaires : chargés à la demande (hors du
// chemin critique du premier affichage).
// ---------------------------------------------------------------
const loadProfileModal = () => import("../components/ProfileModal.jsx");
const ProfileModal = lazy(loadProfileModal);

const loadChatCallModal = () =>
  import("../features/messaging/components/ChatCallModal.jsx").then((m) => ({
    default: m.ChatCallModal,
  }));
const ChatCallModal = lazy(loadChatCallModal);

const NotificationDrawer = lazy(() =>
  import("../components/NotificationDrawer.jsx").then((m) => ({ default: m.NotificationDrawer }))
);
const GlobalSearchModal = lazy(() =>
  import("../components/GlobalSearchModal.jsx").then((m) => ({ default: m.GlobalSearchModal }))
);
const OnboardingModal = lazy(() =>
  import("../features/profile/index.js").then((m) => ({ default: m.OnboardingModal }))
);
const GuideHost = lazy(() =>
  import("../features/guide/index.js").then((m) => ({ default: m.GuideHost }))
);
const FloatingAiAssistant = lazy(() => import("../components/FloatingAiAssistant.jsx"));

const THEME_BG_MAP = {
  midnight: "#0B1220",
  oled: "#000000",
  emerald: "#061A14",
  light: "#F8FAFC",
  sunset: "#2A1215",
  ocean: "#0A1628",
  forest: "#0E1F14",
  desert: "#1F1A14",
  custom: "#0B1220",
};

const WELCOME_TOAST_KEY = "baaro:welcome_toast_shown";
const DOUBLE_TAP_DELAY = 350; // ms

const FALLBACK_COLORS = {
  ivory: "#F5F3EF",
};

// Onglets légers gardés en vie pour retrouver immédiatement le fil et les contacts.
// Les modules lourds sont démontés en quittant l’écran pour libérer mémoire,
// timers et abonnements réseau.
const KEEP_ALIVE_TABS = new Set(["feed", "discover", "friends"]);

// Un onglet caché n'est jamais re-rendu par le shell (comparateur mémoïsé).
const KeepAliveSlot = memo(
  function KeepAliveSlot({ active, children }) {
    return (
      <div
        className={active ? "baaro-tab-in" : undefined}
        style={active ? undefined : { display: "none" }}
        aria-hidden={active ? undefined : true}
      >
        {children}
      </div>
    );
  },
  (prev, next) => !prev.active && !next.active
);

function LockedMessages({ onCreateAccount }) {
  const C = THEME_COLORS;
  return (
    <div className="max-w-md mx-auto text-center p-6 sm:p-8 mt-10 rounded-3xl border shadow-xl" style={{ borderColor: C.borderGold, background: C.surface, color: C.ivory }}>
      <div className="text-4xl mb-3" aria-hidden="true">🔒</div>
      <h2 className="font-extrabold text-2xl mb-2" style={{ color: C.ivory }}>Messagerie réservée aux comptes</h2>
      <p className="text-base sm:text-lg mb-4" style={{ color: C.mutedLight }}>
        Crée un compte pour discuter en privé et passer des appels.
      </p>
      <div className="flex justify-center mb-4">
        <SpeakButton text="Messagerie réservée aux comptes. Crée un compte pour discuter en privé et passer des appels." />
      </div>
      <button onClick={onCreateAccount} className="w-full min-h-14 px-5 py-3 rounded-2xl font-extrabold text-lg transition-transform active:scale-[0.98]" style={{ background: C.gold, color: C.bg }}>
        Créer un compte
      </button>
    </div>
  );
}

export function MainShell() {
  const {
    user,
    userProfile,
    setUserProfile,
    isAnonymous,
  } = useApp();

  const { showToast } = useToast();
  const id = user?.id;
  const { incoming: realtimeIncoming, clear: clearRealtimeIncoming } = useIncomingCalls(isAnonymous ? null : id);
  const { incoming: pushIncoming, clear: clearPushIncoming } = useIncomingCallFromPush(isAnonymous ? null : id);
  const incoming = pushIncoming || realtimeIncoming;
  const clearIncoming = () => {
    clearPushIncoming();
    clearRealtimeIncoming();
  };
  const [outgoingCall, setOutgoingCall] = useState(null);
  useEffect(() => {
    const onCall = (event) => setOutgoingCall(event.detail);
    window.addEventListener("baaro:outgoing-call", onCall);
    return () => window.removeEventListener("baaro:outgoing-call", onCall);
  }, []);
  const { playNotification } = useNotificationSound();
  // Référence stable : évite de recréer le canal temps réel si la fonction change.
  const playRef = useRef(playNotification);
  playRef.current = playNotification;

  const [unreadMessages, setUnreadMessages] = useState(0);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [selectedVideoHashtag, setSelectedVideoHashtag] = useState(null);

  const [activeTab, setActiveTab] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("post")) return "feed";
    if (params.get("video")) return "videos";
    if (params.get("story")) return "stories";
    const last = loadLastTab("feed");
    // Un onglet enregistré qui n'existe plus, ou une page secondaire, ne doit pas laisser un écran vide.
    return tabs[last] && last !== "privacy" ? last : "feed";
  });
  useTabHistory(activeTab, setActiveTab, (tab) => Boolean(tabs[tab]));

  // Ouvre le module visé par les liens de partage générés par BAARO.
  useEffect(() => {
    const openSharedLink = (search = window.location.search) => {
      try {
        const params = new URLSearchParams(search);
        if (params.get("post")) setActiveTab("feed");
        else if (params.get("video")) setActiveTab("videos");
        else if (params.get("story")) setActiveTab("stories");
        else if (params.get("invite") || params.get("group")) setActiveTab("community");
      } catch {}
    };
    const onSharedLink = (event) => openSharedLink(event.detail?.search);
    window.addEventListener("baaro:open-shared-link", onSharedLink);
    openSharedLink();
    return () => window.removeEventListener("baaro:open-shared-link", onSharedLink);
  }, []);

  // Langue et thème : source unique = réglages (useSettings applique déjà le DOM,
  // le stockage local et le cloud). Plus d'état local ni de clé "baaro_theme".
  const { settings, update: updateSettings } = useSettings();
  const lang = settings.lang;
  const setLang = (l) => {
    if (l && l !== settings.lang) void updateSettings({ lang: l });
  };
  const currentTheme = settings.theme || "midnight";
  const setCurrentTheme = (themeId) => {
    if (themeId && themeId !== settings.theme) void updateSettings({ theme: themeId });
  };

  // Couleur de la barre de statut : suit la couleur choisie pour le thème « custom ».
  const statusBg =
    currentTheme === "custom"
      ? settings.customTheme?.bgColor || THEME_BG_MAP.custom
      : THEME_BG_MAP[currentTheme] || THEME_BG_MAP.midnight;

  const [inspectingProfileId, setInspectingProfileId] = useState(null);
  const [profileReadOnly, setProfileReadOnly] = useState(false);
  const [profilePostsAuthorId, setProfilePostsAuthorId] = useState(null);
  const [notifDrawerOpen, setNotifDrawerOpen] = useState(false);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [searchShopId, setSearchShopId] = useState(null);
  const [forceOnboarding, setForceOnboarding] = useState(false);
  const [guestAccountFocus, setGuestAccountFocus] = useState(0);

  // --- ÉTAT GLOBAL POUR LA MODALE DE CRÉATION DU FIL & UI ---
  const [isFeedCreateOpen, setIsFeedCreateOpen] = useState(false);
  const [showUi, setShowUi] = useState(false);

  // Modules secondaires (guide, assistant flottant, tiroirs...) : montés quand le
  // navigateur est au repos, jamais pendant le premier affichage de l'onglet.
  const [lateReady, setLateReady] = useState(false);

  // État lu par l'écouteur du bouton Retour natif (évite de le ré-enregistrer
  // à chaque changement d'onglet).
  const navStateRef = useRef({});
  navStateRef.current = {
    activeTab,
    notifDrawerOpen,
    searchModalOpen,
    inspectingProfileId,
    forceOnboarding,
    isFeedCreateOpen,
  };

  // Onglets déjà visités parmi ceux gardés en vie.
  const keptRef = useRef(new Set());
  if (KEEP_ALIVE_TABS.has(activeTab)) keptRef.current.add(activeTab);

  // Montage différé des modules secondaires + préchargement des modales courantes.
  useEffect(() => {
    let cancelled = false;
    const run = () => {
      if (cancelled) return;
      setLateReady(true);
      loadChatCallModal().catch(() => {});
      loadProfileModal().catch(() => {});
    };
    if (typeof window.requestIdleCallback === "function") {
      const handle = window.requestIdleCallback(run, { timeout: 2500 });
      return () => {
        cancelled = true;
        window.cancelIdleCallback?.(handle);
      };
    }
    const handle = setTimeout(run, 1500);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, []);

  // Compteurs persistants : ils ne dépendent plus de l’ouverture du drawer ou de l’onglet Chat.
  // Premier calcul différé de 2 s (ne concurrence plus l'ouverture de l'onglet) et
  // rafales d'événements regroupées (anti-rebond 400 ms).
  useEffect(() => {
    if (!id || isAnonymous) {
      setUnreadMessages(0);
      setUnreadNotifications(0);
      return undefined;
    }
    let alive = true;
    let debounce = null;

    const refreshCounters = async () => {
      const [conversations, notificationRows] = await Promise.all([
        messageService.getConversations(id).catch(() => null),
        supabase.from("notifications").select("notification_id", { count: "exact", head: true }).eq("user_id", id).eq("read", false),
      ]);
      if (!alive) return;
      // En arrière-plan, on ne retire rien : une alerte tout juste arrivée pourrait disparaître.
      const visible = document.visibilityState === "visible";
      if (conversations) {
        setUnreadMessages(conversations.filter((c) => c.unread).length);
        // Lu ici ou sur un autre appareil : la notification n'a plus lieu d'être.
        const unreadTags = new Set(conversations.filter((c) => c.unread).map((c) => `message-${c.id}`));
        if (visible && !conversations.unreadUnknown) {
          void removeDelivered((tag) => tag.startsWith("message-") && !unreadTags.has(tag));
        }
      }
      if (notificationRows.error) {
        console.warn("[notifications] compteur non actualisé :", notificationRows.error);
        return;
      }
      setUnreadNotifications(notificationRows.count || 0);
      if (visible && !notificationRows.count) void removeDelivered((tag) => !isChatTag(tag));
    };

    const scheduleRefresh = () => {
      clearTimeout(debounce);
      debounce = setTimeout(refreshCounters, 400);
    };

    // Un même événement peut créer une ligne « messages » ET une ligne
    // « notifications » : on ne joue le son qu'une fois par rafale (1,5 s).
    let lastSoundAt = 0;
    const playIncomingSound = () => {
      const now = Date.now();
      if (now - lastSoundAt < 1500) return;
      lastSoundAt = now;
      // Sans argument : utilise le son choisi dans Réglages → Notifications.
      playRef.current?.();
    };

    const first = setTimeout(refreshCounters, 2000);
    // Au retour dans l'app, le temps réel a pu manquer des événements.
    const onVisible = () => {
      if (document.visibilityState === "visible") scheduleRefresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("baaro:notifications-changed", scheduleRefresh);

    const channel = supabase
      .channel(`global-baaro-events:${id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "messages", filter: `recipient_id=eq.${id}` }, (payload) => {
        // Son uniquement pour un NOUVEAU message (pas quand on marque « lu »).
        let muted = false;
        try {
          const prefs = JSON.parse(localStorage.getItem(`baaro:chat_prefs:${id}`) || "{}");
          muted = !!prefs[payload?.new?.conversation_id]?.muted;
        } catch {}
        if (payload?.eventType === "INSERT" && !muted) playIncomingSound();
        scheduleRefresh();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${id}` }, (payload) => {
        // Son pour toute NOUVELLE notification (like, commentaire, abonné…).
        if (payload?.eventType === "INSERT") playIncomingSound();
        scheduleRefresh();
      })
      .subscribe();

    return () => {
      alive = false;
      clearTimeout(first);
      clearTimeout(debounce);
      window.removeEventListener("baaro:notifications-changed", scheduleRefresh);
      document.removeEventListener("visibilitychange", onVisible);
      supabase.removeChannel(channel);
    };
  }, [id, isAnonymous]);

  // Messages en attente : envoyés dès le retour du réseau, quel que soit l'écran.
  useEffect(() => {
    if (!id || isAnonymous) return undefined;
    const flush = () => {
      if (document.visibilityState !== "visible") return;
      import("../features/messaging/lib/backgroundOutbox.js")
        .then((module) => module.flushAllOutbox(id))
        .catch(() => {});
    };
    flush();
    window.addEventListener("online", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      window.removeEventListener("online", flush);
      document.removeEventListener("visibilitychange", flush);
    };
  }, [id, isAnonymous]);

  // « Envoyer un message » depuis un profil, les amis ou les contacts.
  useEffect(() => {
    const onOpenChat = () => setActiveTab("messages");
    window.addEventListener(OPEN_CHAT_EVENT, onOpenChat);
    return () => window.removeEventListener(OPEN_CHAT_EVENT, onOpenChat);
  }, []);

  // Les push ouverts depuis Android/Web amènent directement au bon module.
  useEffect(() => {
    const onOpenMessage = (event) => {
      const conversationId = event.detail?.conversationId;
      if (conversationId) {
        try { sessionStorage.setItem("baaro:open_conversation", conversationId); } catch {}
      }
      setActiveTab("messages");
    };
    window.addEventListener("baaro:open-message", onOpenMessage);
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get("open_message")) {
        const conversationId = params.get("conversation");
        if (conversationId) {
          try { sessionStorage.setItem("baaro:open_conversation", conversationId); } catch {}
        }
        setActiveTab("messages");
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    } catch {}
    return () => window.removeEventListener("baaro:open-message", onOpenMessage);
  }, []);

  useEffect(() => {
    const onShareVideoToUser = (event) => {
      const detail = event.detail || {};
      const recipient = detail.recipient || {};
      const videoId = String(detail.videoId || "").trim();
      const recipientId = String(recipient.id || "").trim();
      if (!detail.requestId || !videoId || !recipientId ||
          typeof detail.shareUrl !== "string" || detail.shareUrl.length > 2048) return;

      try {
        const url = new URL(detail.shareUrl);
        if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return;
        sessionStorage.setItem("baaro:pending_video_message", JSON.stringify({
          requestId: String(detail.requestId).slice(0, 100),
          videoId: videoId.slice(0, 100),
          videoTitle: String(detail.videoTitle || "").slice(0, 120),
          shareUrl: url.toString(),
          recipient: {
            id: recipientId.slice(0, 100),
            displayName: String(recipient.displayName || "Membre Baarö").slice(0, 100),
            avatarUrl: typeof recipient.avatarUrl === "string" ? recipient.avatarUrl.slice(0, 2048) : null,
            flag: typeof recipient.flag === "string" ? recipient.flag.slice(0, 16) : null,
          },
          at: Date.now(),
        }));
      } catch {
        return;
      }

      setActiveTab("messages");
    };

    window.addEventListener("baaro:share-video-to-user", onShareVideoToUser);
    return () => window.removeEventListener("baaro:share-video-to-user", onShareVideoToUser);
  }, []);

  // Profil / boutique ouverts depuis une notification, et clic push natif.
  useEffect(() => {
    const onOpenProfile = (event) => {
      if (!event.detail?.userId) return;
      setProfileReadOnly(true);
      setInspectingProfileId(event.detail.userId);
    };
    const onOpenTab = (event) => {
      const tab = event.detail?.tab;
      if (["debates", "shop", "economy", "messages", "friends", "community"].includes(tab)) setActiveTab(tab);
    };
    const onPushOpen = (event) => {
      const url = event.detail?.url;
      if (url && openNotificationUrl(url)) event.preventDefault();
    };
    window.addEventListener("baaro:open-profile", onOpenProfile);
    window.addEventListener("baaro:open-tab", onOpenTab);
    window.addEventListener("baaro:push-open", onPushOpen);
    try {
      const pendingPush = sessionStorage.getItem("baaro:pending_push_url");
      if (pendingPush && openNotificationUrl(pendingPush)) {
        sessionStorage.removeItem("baaro:pending_push_url");
      }
    } catch {}
    try {
      const params = new URLSearchParams(window.location.search);
      const profileId = params.get("open_profile");
      const shop = params.get("open_shop");
      if (profileId) onOpenProfile({ detail: { userId: profileId } });
      if (shop) {
        try { sessionStorage.setItem("baaro:shop_mode", "orders-seller"); } catch {}
        setActiveTab("shop");
      }
      if (profileId || shop) window.history.replaceState({}, document.title, window.location.pathname);
    } catch {}
    return () => {
      window.removeEventListener("baaro:open-profile", onOpenProfile);
      window.removeEventListener("baaro:open-tab", onOpenTab);
      window.removeEventListener("baaro:push-open", onPushOpen);
    };
  }, []);

  // Application Android au premier plan : le système n'affiche rien, on le fait.
  useEffect(() => {
    const onPushReceived = (event) => {
      const { title, body, data } = event.detail || {};
      if (data?.kind === "incoming_call" || !body) return;
      showToast(title ? `${title} : ${body}` : body, "info", 5000);
    };
    window.addEventListener("baaro:push-received", onPushReceived);
    return () => window.removeEventListener("baaro:push-received", onPushReceived);
  }, [showToast]);

  useApplyPendingReferral({ showToast });

  useEffect(() => {
    const onOpenShop = () => setActiveTab("shop");
    window.addEventListener("baaro:open-shop", onOpenShop);
    return () => window.removeEventListener("baaro:open-shop", onOpenShop);
  }, []);

  // Les notifications push ouvrent la racine avec ?open_debate=<UUID>.
  // L'événement couvre aussi les clics depuis le drawer sans rechargement.
  useEffect(() => {
    const queueDebate = (roomId) => {
      if (!roomId) return;
      try {
        sessionStorage.setItem("baaro:open_debate", String(roomId));
      } catch {}
      setActiveTab("debates");
    };

    const onOpenDebate = (event) => {
      queueDebate(event.detail?.roomId || event.detail?.room_id);
    };

    window.addEventListener("baaro:open-debate", onOpenDebate);

    try {
      const params = new URLSearchParams(window.location.search);
      const roomId = params.get("open_debate");
      if (roomId) {
        queueDebate(roomId);
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    } catch {}

    return () => window.removeEventListener("baaro:open-debate", onOpenDebate);
  }, []);

  const COLORS = {
    ...FALLBACK_COLORS,
    ...(THEME_COLORS || {}),
  };

  /* =========================================================
     DOUBLE APPUI SUR L'ONGLET FEED : recharge le fil + animation
     ========================================================= */
  const lastFeedTapRef = useRef(0);

  const handleSetActiveTab = (tab) => {
    if (tab === "feed") {
      const now = Date.now();
      if (now - lastFeedTapRef.current < DOUBLE_TAP_DELAY) {
        lastFeedTapRef.current = 0;
        window.dispatchEvent(new CustomEvent(FEED_REFRESH_EVENT));
        window.dispatchEvent(new CustomEvent(FEED_PULSE_EVENT));
        if (activeTab === "feed") return;
      } else {
        lastFeedTapRef.current = now;
      }
    }
    setActiveTab(tab);
  };

  /* =========================================================
     NATIVE : BARRE DE STATUT (seulement si thème / couleur change)
     ========================================================= */
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    let cancelled = false;

    (async () => {
      try {
        const { StatusBar, Style } = await import("@capacitor/status-bar");
        if (cancelled) return;
        await StatusBar.setOverlaysWebView({ overlay: false });
        await StatusBar.setStyle({
          style: currentTheme === "light" ? Style.Light : Style.Dark,
        });
        await StatusBar.setBackgroundColor({ color: statusBg });
      } catch {
        // StatusBar indisponible
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [currentTheme, statusBg]);

  /* =========================================================
     NATIVE : BOUTON RETOUR (enregistré UNE seule fois)
     ========================================================= */
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  const lastBackRef = useRef(0);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    let backListener = null;
    let cancelled = false;

    (async () => {
      try {
        const { App: CapApp } = await import("@capacitor/app");
        if (cancelled) return;

        const l = await CapApp.addListener("backButton", () => {
          // Appel plein écran : Retour le réduit en bulle. Réduit : navigation normale.
          if (window.__baaroInCall && !window.__baaroCallMini) {
            window.dispatchEvent(new Event("baaro:call-minimize"));
            return;
          }

          const s = navStateRef.current;

          if (
            s.notifDrawerOpen ||
            s.searchModalOpen ||
            s.inspectingProfileId ||
            s.forceOnboarding ||
            s.isFeedCreateOpen
          ) {
            setNotifDrawerOpen(false);
            setSearchModalOpen(false);
            setInspectingProfileId(null);
            setProfileReadOnly(false);
            setForceOnboarding(false);
            setIsFeedCreateOpen(false);
            return;
          }

          // La page « privacy » renvoie vers les réglages (comme son bouton Retour).
          if (s.activeTab === "privacy") {
            setActiveTab("settings");
            return;
          }

          if (s.activeTab === "videos") {
            setActiveTab("feed");
            return;
          }

          if (s.activeTab !== "feed") {
            setActiveTab("feed");
            return;
          }

          // Sur l'accueil : il faut appuyer deux fois sur Retour (en moins de 2 s) pour quitter.
          const now = Date.now();
          if (now - lastBackRef.current < 2000) {
            CapApp.exitApp();
            return;
          }
          lastBackRef.current = now;
          showToastRef.current?.("Appuie encore une fois sur Retour pour quitter", "info");
        });

        // Démonté pendant l'await : on retire tout de suite l'écouteur.
        if (cancelled) {
          l.remove();
          return;
        }
        backListener = l;
      } catch {
        // Web
      }
    })();

    return () => {
      cancelled = true;
      if (backListener) {
        backListener.remove();
        backListener = null;
      }
    };
  }, []);

  /* =========================================================
     WELCOME TOAST
     ========================================================= */
  useEffect(() => {
    if (!id) return;

    try {
      if (localStorage.getItem(WELCOME_TOAST_KEY)) return;
    } catch {}

    const timer = setTimeout(() => {
      try {
        localStorage.setItem(WELCOME_TOAST_KEY, "1");
      } catch {}

      if (isAnonymous) {
        showToast(
          "Bienvenue! Explore librement. Crée un compte pour gagner.",
          "info",
          5500
        );
      } else {
        showToast(
          "Bienvenue sur BAARO — like, publie et débat pour gagner.",
          "info",
          4500
        );
      }
    }, 900);

    return () => clearTimeout(timer);
  }, [id, isAnonymous, showToast]);

  useEffect(() => {
    saveLastTab(activeTab);
  }, [activeTab]);

  const isImmersive = true;

  // Mode vidéo plein écran : le flux gère son propre défilement, la page ne doit
  // pas avoir de barre (elle réduit la largeur et décale les boutons).
  useEffect(() => {
    if (!isImmersive) return undefined;
    const html = document.documentElement;
    const body = document.body;
    const prev = [html.style.overflow, body.style.overflow];
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    return () => {
      html.style.overflow = prev[0];
      body.style.overflow = prev[1];
    };
  }, [isImmersive]);

  const isKeepAliveActive = KEEP_ALIVE_TABS.has(activeTab);

  const Tab = activeTab === "messages" && isAnonymous
    ? LockedMessages
    : (tabs[activeTab] || null);

  /* =========================================================
     TAB PROPS
     ========================================================= */
  const tabProps = {
    innovation: { user_id: id },
    pro: { user_id: id },
    feed: {
      id,
      user_id: id,
      onOpenProfile: setInspectingProfileId,
      profilePostsAuthorId,
      onExitProfilePosts: () => setProfilePostsAuthorId(null),
      onOpenDebates: () => setActiveTab("debates"),
      onSaveGuestAccount: () => {
        setGuestAccountFocus((value) => value + 1);
        setActiveTab("settings");
      },
      isCreateOpen: isFeedCreateOpen,
      setIsCreateOpen: setIsFeedCreateOpen,
      isActive: activeTab === "feed",
    },

    friends: {
      id,
      onOpenProfile: setInspectingProfileId,
    },

    stories: {
      id,
      onOpenProfile: setInspectingProfileId,
      onNavigateFuture: (_moduleId, action) => {
        if (/audience|confidentialité/i.test(action)) setActiveTab("settings");
        else if (/story.*ia|ia.*story|créer/i.test(action)) setActiveTab("assistant");
      },
    },

    community: {
      id,
      user_id: id,
      onOpenProfile: setInspectingProfileId,
    },

    companies: {
      id,
      onOpenProfile: setInspectingProfileId,
    },

    discover: {
      user_id: id,
      onOpenPost: (post) => {
        const postId = post?.id;
        if (postId) {
          const url = new URL(window.location.href);
          url.searchParams.set("post", String(postId));
          window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
          window.dispatchEvent(new CustomEvent("baaro:open-shared-link", { detail: { search: url.search } }));
        }
        setActiveTab("feed");
      },
      onOpenVideos: () => setActiveTab("videos"),
      onOpenStories: () => setActiveTab("stories"),
      onOpenDebates: () => setActiveTab("debates"),
      onOpenLive: () => setActiveTab("debates"),
      onOpenProfile: setInspectingProfileId,
      isActive: activeTab === "discover",
    },

    saved: {
      id,
      onOpenProfile: setInspectingProfileId,
    },

    privacy: {
      onBack: () => setActiveTab("settings"),
    },

    videos: {
      id,
      initialHashtag: selectedVideoHashtag,
      onHashtagOpened: () => setSelectedVideoHashtag(null),
      onExit: () => setActiveTab("feed"),
      onOpenProfile: setInspectingProfileId,
      onOpenSearch: () => setSearchModalOpen(true),
      onOpenNotifications: () => setNotifDrawerOpen(true),
      notificationCount: unreadNotifications,
    },

    messages: {
      id,
      onOpenProfile: setInspectingProfileId,
      onCreateAccount: () => setActiveTab("settings"),
    },

    debates: {
      id,
      currentUserId: id,
      onOpenProfile: setInspectingProfileId,
    },

    offline: {},

    assistant: {
      id,
      userProfile,
      onNavigate: setActiveTab,
    },

    settings: {
      id,
      userProfile,
      setUserProfile,
      currentTheme,
      onSelectTheme: setCurrentTheme,
      onReplayOnboarding: () => setForceOnboarding(true),
      onOpenPrivacy: () => setActiveTab("privacy"),
      guestAccountFocus,
    },

    shop: {
      id,
      user_id: id,
      openShopId: searchShopId,
      onShopOpened: () => setSearchShopId(null),
    },

    economy: { id },
  };

  return (
    <div
      className="min-h-screen min-h-[100dvh] flex flex-col transition-colors duration-500 relative"
      style={{
        background: isImmersive ? "#000" : "transparent",
        color: COLORS.ivory,
        paddingTop: isImmersive && !showUi ? "0px" : "env(safe-area-inset-top)",
      }}
    >
      <TabPulseStyles />
      <style>{`@keyframes baaroTabIn{from{opacity:0}to{opacity:1}}.baaro-tab-in{animation:baaroTabIn .18s ease-out}@media (prefers-reduced-motion:reduce){.baaro-tab-in{animation:none}}`}</style>

      {incoming && (
        <Suspense fallback={null}>
          <ChatCallModal key={incoming.callRecord?.id} mode="incoming" {...incoming} onClose={clearIncoming} />
        </Suspense>
      )}
      {outgoingCall && (
        <Suspense fallback={null}>
          <ChatCallModal
            key={outgoingCall.roomName}
            {...outgoingCall}
            onClose={() => setOutgoingCall(null)}
          />
        </Suspense>
      )}
      <OfflineBanner />

      {(lateReady || forceOnboarding) && (
        <Suspense fallback={null}>
          <OnboardingModal
            forceOpen={forceOnboarding}
            onClose={() => {
              setForceOnboarding(false);
              // Le guide (visite ou IA, au choix) se propose juste après l'introduction.
              import("../features/guide/index.js")
                .then((m) =>
                  window.dispatchEvent(new CustomEvent(m.ONBOARDING_CLOSED_EVENT))
                )
                .catch(() => {});
            }}
          />
        </Suspense>
      )}

      {/* =====================================================
          HEADER (BOUTON CRÉER INTELLIGENT SELON L'ONGLET)
          ===================================================== */}
      {(!isImmersive || showUi) && (
        <Header
          lang={lang}
          setLang={setLang}
          userProfile={userProfile}
          onOpenProfile={() => setInspectingProfileId(id)}
          onOpenNotifications={() => setNotifDrawerOpen(true)}
          notificationCount={unreadNotifications}
          onOpenSearch={() => setSearchModalOpen(true)}
          showCreate={activeTab === "feed"}
          isCreateOpen={activeTab === "feed" ? isFeedCreateOpen : false}
          onToggleCreate={() => {
            if (activeTab === "feed") {
              setIsFeedCreateOpen((prev) => !prev);
            }
          }}
        />
      )}

      {/* =====================================================
          BOUTON FLOTTANT TRANSPARENT (MODE VIDÉO)
          ===================================================== */}
      {isImmersive && showUi && activeTab !== "videos" && (
        <div className="fixed z-[45] flex items-center gap-2" style={{ left: "0.5rem", top: "max(0.5rem, env(safe-area-inset-top, 0px))" }}>
          <button
            type="button"
            onClick={() => setShowUi((prev) => !prev)}
            aria-label={showUi ? "Masquer recherche et notifications" : "Afficher recherche et notifications"}
            className="h-11 w-11 justify-center rounded-full bg-black/55 text-white font-semibold border border-white/25 shadow-lg backdrop-blur-sm active:bg-white/25 transition-all flex items-center"
            title={showUi ? "Masquer recherche et notifications" : "Afficher recherche et notifications"}
          >
            <span className="text-base leading-none">{showUi ? "✕" : "☰"}</span>
          </button>
          {!showUi && (
            <button
              type="button"
              onClick={() => setSearchModalOpen(true)}
              aria-label="Recherche globale"
              title="Recherche globale"
              className="flex h-11 w-11 items-center justify-center rounded-full border border-white/25 bg-black/55 text-white shadow-lg backdrop-blur-sm transition-all active:bg-white/25"
            >
              <Search size={19} aria-hidden="true" />
            </button>
          )}
          {!showUi && (
            <button
              type="button"
              onClick={() => setNotifDrawerOpen(true)}
              aria-label={
                unreadNotifications > 0
                  ? `Notifications, ${unreadNotifications} non lues`
                  : "Ouvrir les notifications"
              }
              title="Notifications"
              className="relative flex h-11 w-11 items-center justify-center rounded-full border border-white/25 bg-black/55 text-white shadow-lg backdrop-blur-sm transition-all active:bg-white/25"
            >
              <Bell size={18} aria-hidden="true" />
              {unreadNotifications > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#D9AE52] px-1 text-[10px] font-bold text-black">
                  {unreadNotifications > 99 ? "99+" : unreadNotifications}
                </span>
              )}
            </button>
          )}
        </div>
      )}

      {/* =====================================================
          CONTENU PRINCIPAL
          ===================================================== */}
      <div className={`mx-auto w-full flex-1 ${isImmersive && !showUi ? "max-w-none px-0 pt-0 flex flex-col" : "max-w-7xl px-3 sm:px-6 pt-4 sm:pt-6 grid grid-cols-1 md:grid-cols-4 gap-6"}`}>
        {/* Bande du haut : réserve la place du bouton ☰ pour qu'il ne cache jamais le contenu.
            Elle porte aussi la recherche et les notifications. (Vidéos réserve déjà sa place.) */}
        {isImmersive && !showUi && activeTab !== "videos" && (
          <div
            className="flex w-full shrink-0 items-center justify-end gap-2 px-2"
            style={{
              background: "var(--baaro-bg, #0B1220)",
              height: "3.25rem",
              paddingTop: 0,
            }}
          >
            <button
              type="button"
              onClick={() => setShowUi(true)}
              aria-label="Afficher le menu"
              className="me-auto flex h-10 w-10 items-center justify-center rounded-full border"
              style={{ background: COLORS.surface, borderColor: COLORS.border, color: COLORS.ivory }}
            >
              <span className="text-base leading-none">☰</span>
            </button>
            <button
              type="button"
              onClick={() => setSearchModalOpen(true)}
              aria-label="Rechercher"
              className="flex h-10 w-10 items-center justify-center rounded-full border"
              style={{ background: COLORS.surface, borderColor: COLORS.border, color: COLORS.gold }}
            >
              <Search size={18} />
            </button>
            <button
              type="button"
              onClick={() => setNotifDrawerOpen(true)}
              aria-label="Notifications"
              className="relative flex h-10 w-10 items-center justify-center rounded-full border"
              style={{ background: COLORS.surface, borderColor: COLORS.border, color: COLORS.ivory }}
            >
              <Bell size={18} />
              {unreadNotifications > 0 && (
                <span
                  className="absolute -top-1 -end-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold"
                  style={{ background: COLORS.gold, color: "#000" }}
                >
                  {unreadNotifications > 99 ? "99+" : unreadNotifications}
                </span>
              )}
            </button>
          </div>
        )}

        {(!isImmersive || showUi) && (
          <div className="hidden md:block md:col-span-1">
            <Navigation
              variant="side"
              activeTab={activeTab}
              setActiveTab={handleSetActiveTab}
              unreadMessages={unreadMessages}
            />
          </div>
        )}

        <main
          id="main-content"
          className={isImmersive && !showUi ? "w-full flex-1 flex flex-col" : "col-span-1 md:col-span-3 mobile-nav-spacer"}
          style={isImmersive && !showUi ? { paddingBottom: "var(--baaro-nav-h, 0px)" } : undefined}
          tabIndex={-1}
        >
          <ErrorBoundary>
            {/* Onglets gardés en vie : montés une fois, puis simplement cachés/affichés. */}
            {[...keptRef.current].map((key) => {
              const KeptTab = tabs[key];
              if (!KeptTab) return null;
              return (
                <KeepAliveSlot key={key} active={key === activeTab}>
                  <ErrorBoundary>
                    <Suspense fallback={<TabFallback />}>
                      <KeptTab {...(tabProps[key] || {})} />
                    </Suspense>
                  </ErrorBoundary>
                </KeepAliveSlot>
              );
            })}

            {/* Autres onglets : montés à l'ouverture, démontés à la sortie (comme avant). */}
            {!isKeepAliveActive && Tab ? (
              <Suspense fallback={<TabFallback />}>
                <AnimatedTab tabKey={activeTab}>
                  <Tab
                    key={activeTab}
                    {...(tabProps[activeTab] || {})}
                  />
                </AnimatedTab>
              </Suspense>
            ) : null}

            {Tab && (!isImmersive || showUi) && (
              <FutureModulePanel moduleId={activeTab} onNavigate={(moduleId, action) => {
                if (/IA|intelligent|montage|traduction|mémoire/i.test(action)) setActiveTab("assistant");
                else if (/sécurité|confidentialité|appareils|contrôles|export|privacy/i.test(action)) setActiveTab("settings");
                else if (/communauté|modération/i.test(action)) setActiveTab("community");
                else if (/recherche|historique/i.test(action)) setSearchModalOpen(true);
                else if (/vidéo|Story/i.test(action)) setActiveTab(action.includes("Story") ? "stories" : "videos");
              }} />
            )}
          </ErrorBoundary>

          {/* Espace réservé en bas : le contenu remonte au-dessus de la barre de navigation
              fixe et du bouton flottant de l'assistant (cache sinon les boutons du bas). */}
          {(!isImmersive || showUi) && (
            <div
              className="lg:hidden"
              aria-hidden="true"
              style={{ height: "calc(9rem + env(safe-area-inset-bottom))" }}
            />
          )}
        </main>
      </div>

      {(!isImmersive || showUi) && <LegalFooter />}

      {/* BARRE DU BAS : toujours visible, sur tous les onglets. Le contenu est décalé de sa hauteur. */}
      <div className={showUi ? "md:hidden" : undefined}>
        <Navigation
          variant="bar"
          activeTab={activeTab}
          setActiveTab={handleSetActiveTab}
          unreadMessages={unreadMessages}
        />
      </div>

      {/* MODALES ET ASSISTANT (chargés à la demande) */}
      {inspectingProfileId && (
        <Suspense fallback={null}>
          <ProfileModal
            id={inspectingProfileId}
            currentId={id}
            onClose={() => {
              setInspectingProfileId(null);
              setProfileReadOnly(false);
            }}
            onNavigateToMessages={() => {
              if (!isAnonymous) openChatWithUser(inspectingProfileId);
              setInspectingProfileId(null);
              setProfileReadOnly(false);
              setActiveTab("messages");
            }}
            onOpenSettings={() => {
              setInspectingProfileId(null);
              setProfileReadOnly(false);
              setActiveTab("settings");
            }}
            onOpenPublications={(authorId) => {
              setInspectingProfileId(null);
              setProfileReadOnly(false);
              setProfilePostsAuthorId(authorId);
              setActiveTab("feed");
            }}
            readOnly={profileReadOnly}
          />
        </Suspense>
      )}

      {(lateReady || notifDrawerOpen) && (
        <Suspense fallback={null}>
          <NotificationDrawer
            isOpen={notifDrawerOpen}
            onClose={() => setNotifDrawerOpen(false)}
            user_id={id}
          />
        </Suspense>
      )}

      {(lateReady || searchModalOpen) && (
        <Suspense fallback={null}>
          <GlobalSearchModal
            isOpen={searchModalOpen}
            onClose={() => setSearchModalOpen(false)}
            onSelectUser={(pid) => {
              setProfileReadOnly(true);
              setInspectingProfileId(pid);
            }}
            onSelectTab={(tid) => setActiveTab(tid)}
            onSelectResult={(item) => {
              const data = item?.data || {};
              const resultId = data.id;
              if (item?.type === "post" && resultId) {
                const url = new URL(window.location.href);
                url.searchParams.set("post", String(resultId));
                window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
                window.dispatchEvent(new CustomEvent("baaro:open-shared-link", { detail: { search: url.search } }));
                setActiveTab("feed");
                return;
              }
              if (item?.type === "group" && resultId) {
                const url = new URL(window.location.href);
                url.searchParams.set("group", String(resultId));
                window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
                window.dispatchEvent(new CustomEvent("baaro:open-shared-link", { detail: { search: url.search } }));
                setActiveTab("community");
                return;
              }
              if (item?.type === "video" && resultId) {
                const url = new URL(window.location.href);
                url.searchParams.set("video", String(resultId));
                window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
                window.dispatchEvent(new CustomEvent("baaro:open-shared-link", { detail: { search: url.search } }));
                setActiveTab("videos");
                return;
              }
              if (item?.type === "debate" && resultId) {
                try { sessionStorage.setItem("baaro:open_debate", String(resultId)); } catch {}
                setActiveTab("debates");
                return;
              }
              if (item?.type === "hashtag") {
                setSelectedVideoHashtag(String(data.tag || ""));
                setActiveTab("videos");
              }
            }}
            onSelectShop={(shop) => {
              setSearchShopId(shop?.id || null);
              setActiveTab("shop");
            }}
          />
        </Suspense>
      )}

      {lateReady && (
        <Suspense fallback={null}>
          <GuideHost
            activeTab={activeTab}
            onNavigate={setActiveTab}
            isAnonymous={isAnonymous}
            displayName={userProfile?.display_name}
            suppressed={forceOnboarding || (isImmersive && !showUi)}
          />
        </Suspense>
      )}

      <ListenScreenButton hidden={activeTab === "videos" || (isImmersive && !showUi)} />

      {lateReady && !isAnonymous && (
        <Suspense fallback={null}>
          <FloatingAiAssistant
            userProfile={userProfile}
            activeTab={activeTab}
            onNavigate={setActiveTab}
            hidden={activeTab === "assistant" || activeTab === "videos"}
          />
        </Suspense>
      )}
    </div>
  );
}

export default MainShell;
