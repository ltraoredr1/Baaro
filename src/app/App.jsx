import { useEffect, useState, Suspense, lazy } from "react";
import { Routes, Route, useNavigate, useParams, useLocation, Navigate } from "react-router-dom";
import { useApp } from "../contexts/AppContext.jsx";
import { LoadingScreen } from "./TabFallback.jsx";
import { ErrorBoundary } from "../components/ErrorBoundary.jsx";
import { callSocial } from "../lib/notifyInteraction.js";
import { useSettings } from "../hooks/useSettings.js";
import { usePushNotifications } from "../hooks/usePushNotifications.js";
import { applyNativeSettings } from "../lib/nativeSettings.js";
import { unlockAudio } from "../lib/callRingtone.js";
import { getPushState } from "../lib/pushState.js";
import { NativeAppPrompt } from "../components/NativeAppPrompt.jsx";
import { openNotificationUrl } from "../lib/openNotificationTarget.js";
import {
  shareTargetFromPath,
  rememberSharedStory,
  takeSharedStory,
  rememberSharedPost,
  rememberSharedVideo,
  takeSharedPost,
  takeSharedVideo,
} from "../lib/shareLinks.js";

// ---------------------------------------------------------------
// Chargement à la demande : le bundle de démarrage ne contient plus
// que l'authentification, le routeur et le contexte.
// ---------------------------------------------------------------
const loadMainShell = () =>
  import("./MainShell.jsx").then((m) => ({ default: m.MainShell }));
const MainShell = lazy(loadMainShell);
// Téléchargement lancé tout de suite, EN PARALLÈLE de la vérification de session
// (la plupart des ouvertures sont des utilisateurs déjà connectés).
loadMainShell();

const SharedPostPage = lazy(() => import("../features/feed/SharedPostPage.jsx"));
const SharedVideoPage = lazy(() => import("../features/videos/SharedVideoPage.jsx"));
const AuthScreen = lazy(() => import("../features/auth/index.js"));
const BiometricGate = lazy(() => import("../features/auth/BiometricGate.jsx"));
const InvitePage = lazy(() => import("../pages/InvitePage.jsx"));
const PrivacyPage = lazy(() =>
  import("../components/PrivacyPage.jsx").then((m) => ({ default: m.PrivacyPage }))
);
const HelpPage = lazy(() =>
  import("../components/HelpPage.jsx").then((m) => ({ default: m.HelpPage }))
);
const MfaGate = lazy(() =>
  import("../components/mfa/MfaGate.jsx").then((m) => ({ default: m.MfaGate }))
);
const LegalPage = lazy(() =>
  import("../components/LegalPage.jsx").then((m) => ({ default: m.LegalPage }))
);
const AdminSchemaGuard = lazy(() => import("../pages/AdminSchemaGuard.jsx"));

function InviteRouteGate() {
  const { code } = useParams();
  const { user, loading } = useApp();

  useEffect(() => {
    if (!code || loading) return;
    if (!user?.id) {
      try { localStorage.setItem("pending_invite_code", code); } catch {}
    }
  }, [code, user?.id, loading]);

  if (loading) return <LoadingScreen />;
  return (
    <ErrorBoundary>
      <InvitePage />
    </ErrorBoundary>
  );
}

function PrivacyRoute() {
  const navigate = useNavigate();
  return <PrivacyPage onBack={() => navigate(-1)} />;
}

function HelpRoute() {
  const navigate = useNavigate();
  return <HelpPage onBack={() => navigate(-1)} />;
}

function LegalRoute({ type }) {
  const navigate = useNavigate();
  return <LegalPage type={type} onBack={() => navigate(-1)} />;
}

function AdminSchemaRoute() {
  return (
    <AdminSchemaGuard>
      <div className="min-h-screen bg-black p-6 text-white">
        <h1 className="text-xl font-bold">Administration du schéma</h1>
        <p className="mt-2 text-sm text-white/60">Accès administrateur vérifié.</p>
      </div>
    </AdminSchemaGuard>
  );
}

function AppShell() {
  const {
    user,
    isGuest,
    loading,
    authRecoveryError,
    retrySessionRecovery,
    enableGuestMode,
  } = useApp();
  const navigate = useNavigate();
  const { search } = useLocation();
  const sharedPostId = new URLSearchParams(search).get("post");
  const sharedVideoId = new URLSearchParams(search).get("video");
  const [skippedPostId, setSkippedPostId] = useState(null);
  const [skippedVideoId, setSkippedVideoId] = useState(null);

  // Lien partagé retrouvé après la connexion.
  useEffect(() => {
    if (loading || !(user?.id || isGuest)) return;
    const saved = takeSharedPost();
    if (!saved || new URLSearchParams(window.location.search).get("post")) return;
    const next = `?post=${encodeURIComponent(saved)}`;
    navigate({ pathname: "/", search: next }, { replace: true });
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent("baaro:open-shared-link", { detail: { search: next } }));
    }, 0);
  }, [user?.id, isGuest, loading, navigate]);

  useEffect(() => {
    if (loading || !(user?.id || isGuest)) return;
    const saved = takeSharedVideo();
    const params = new URLSearchParams(window.location.search);
    if (!saved || params.has("post") || params.has("video")) return;
    const next = `?video=${encodeURIComponent(saved)}`;
    navigate({ pathname: "/", search: next }, { replace: true });
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent("baaro:open-shared-link", { detail: { search: next } }));
    }, 0);
  }, [user?.id, isGuest, loading, navigate]);

  // Story partagée : le visiteur doit d'abord se connecter, on garde le lien.
  const sharedStoryId = new URLSearchParams(search).get("story");
  useEffect(() => {
    if (loading) return;
    if (sharedStoryId && !user?.id && !isGuest) {
      rememberSharedStory(sharedStoryId);
      return;
    }
    if (!(user?.id || isGuest)) return;
    const saved = takeSharedStory();
    if (!saved || new URLSearchParams(window.location.search).has("story")) return;
    const next = `?story=${encodeURIComponent(saved)}`;
    navigate({ pathname: "/", search: next }, { replace: true });
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent("baaro:open-shared-link", { detail: { search: next } }));
    }, 0);
  }, [sharedStoryId, user?.id, isGuest, loading, navigate]);

  // Activation/synchronisation push pour tout le cycle de vie de l'application.
  // Les invités restent exclus afin de ne pas enregistrer de jeton anonyme.
  usePushNotifications(user?.id && !isGuest ? user.id : null);

  // 1. Invite en attente après login
  useEffect(() => {
    if (loading || !user?.id) return;
    try {
      const pendingNotificationUrl = sessionStorage.getItem(
        "baaro:pending_notification_url"
      );
      if (pendingNotificationUrl) {
        sessionStorage.removeItem("baaro:pending_notification_url");
        navigate("/", { replace: true });
        window.setTimeout(() => openNotificationUrl(pendingNotificationUrl), 0);
        return;
      }
      const pending = localStorage.getItem("pending_invite_code");
      if (pending) {
        localStorage.removeItem("pending_invite_code");
        navigate(`/invite/${pending}`, { replace: true });
      }
    } catch {}
  }, [user?.id, loading, navigate]);

  // 2. Deep link natif - SAFE sur web
  useEffect(() => {
    let listener;
    let cancelled = false;
    const setup = async () => {
      try {
        const { App: CapApp } = await import("@capacitor/app");
        if (cancelled) return;
        const l = await CapApp.addListener("appUrlOpen", (event) => {
          try {
            const url = new URL(event.url);
            const isTrustedLink =
              (url.protocol === "https:" && url.hostname === "baaro-xi.vercel.app") ||
              url.protocol === "com.baaro.app:";
            if (!isTrustedLink) return;
            const shortTarget = shareTargetFromPath(url.pathname);
            if (shortTarget) url.search = `?${shortTarget.param}=${shortTarget.id}`;
            let code = null;
            if (url.pathname.startsWith("/invite/")) {
              code = url.pathname.split("/").pop();
            } else if (url.host === "invite") {
              code = url.pathname.slice(1);
            }
            if (code) navigate(`/invite/${code}`, { replace: true });
            else if (
              url.searchParams.has("post") ||
              url.searchParams.has("video") ||
              url.searchParams.has("story") ||
              url.searchParams.has("invite")
            ) {
              navigate({ pathname: "/", search: url.search }, { replace: true });
              window.dispatchEvent(
                new CustomEvent("baaro:open-shared-link", {
                  detail: { search: url.search },
                })
              );
            } else if (
              ["open_message", "open_debate", "open_profile", "open_shop"].some(
                (key) => url.searchParams.has(key)
              ) || url.searchParams.get("open") === "call"
            ) {
              if (loading || !user?.id) {
                try {
                  sessionStorage.setItem("baaro:pending_notification_url", url.href);
                } catch {}
                navigate("/", { replace: true });
                return;
              }
              navigate("/", { replace: true });
              window.setTimeout(() => openNotificationUrl(url.href), 0);
            }
          } catch {}
        });
        if (cancelled) {
          l.remove();
          return;
        }
        listener = l;
      } catch {}
    };
    setup();
    return () => {
      cancelled = true;
      listener?.remove();
    };
  }, [loading, navigate, user?.id]);

  // 3. Stories programmées
  // Premier passage retardé de 5 s : il ne concurrence plus le chargement initial.
  useEffect(() => {
    if (loading || !user?.id || user.is_anonymous === true) return;
    const sweep = () => {
      if (document.visibilityState === "hidden") return;
      callSocial("publish_due").catch(() => {});
    };
    const first = setTimeout(sweep, 5000);
    const timer = setInterval(sweep, 60_000);
    document.addEventListener("visibilitychange", sweep);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", sweep);
    };
  }, [user?.id, user?.is_anonymous, loading]);

  // 4. Débloquer Web Audio au premier geste (sonneries / sons in-app)
  useEffect(() => {
    const unlock = () => {
      unlockAudio();
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
      window.removeEventListener("touchstart", unlock, true);
    };
    window.addEventListener("pointerdown", unlock, true);
    window.addEventListener("keydown", unlock, true);
    window.addEventListener("touchstart", unlock, true);
    return () => {
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
      window.removeEventListener("touchstart", unlock, true);
    };
  }, []);

  if (loading) return <LoadingScreen />;

  if (authRecoveryError) {
    return (
      <main className="min-h-screen min-h-[100dvh] flex items-center justify-center bg-slate-950 px-6 text-slate-100">
        <section className="w-full max-w-md space-y-5 text-center" role="alert">
          <h1 className="text-3xl font-black text-amber-400">BAARO</h1>
          <p className="text-sm text-slate-300">
            {authRecoveryError} Réessayez, ou ouvrez l’application en mode invité local.
            Ce mode ne crée pas de compte et ne donne pas accès aux fonctions privées.
          </p>
          <button
            type="button"
            onClick={retrySessionRecovery}
            className="w-full rounded-xl bg-amber-400 px-4 py-3 text-sm font-bold text-slate-950"
          >
            Réessayer
          </button>
          <button
            type="button"
            onClick={enableGuestMode}
            className="w-full rounded-xl border border-white/20 px-4 py-3 text-sm font-semibold text-slate-100"
          >
            Continuer en mode invité local
          </button>
        </section>
      </main>
    );
  }

  const isRealUser = Boolean(user?.id && user.is_anonymous !== true);
  const isAllowedGuest = Boolean(isGuest || user?.is_anonymous);

  if (!isRealUser && !isAllowedGuest) {
    if (sharedPostId && sharedPostId !== skippedPostId) {
      return (
        <Suspense fallback={<LoadingScreen />}>
          <SharedPostPage
            postId={sharedPostId}
            onContinue={() => {
              rememberSharedPost(sharedPostId);
              setSkippedPostId(sharedPostId);
            }}
          />
        </Suspense>
      );
    }
    if (sharedVideoId && sharedVideoId !== skippedVideoId) {
      return (
        <Suspense fallback={<LoadingScreen />}>
          <SharedVideoPage
            videoId={sharedVideoId}
            onContinue={() => {
              rememberSharedVideo(sharedVideoId);
              setSkippedVideoId(sharedVideoId);
            }}
          />
        </Suspense>
      );
    }
    return (
      <Suspense fallback={<LoadingScreen />}>
        <AuthScreen />
      </Suspense>
    );
  }

  return (
    <ErrorBoundary>
      <Suspense fallback={<LoadingScreen />}>
        <BiometricGate>
          <MainShell />
        </BiometricGate>
      </Suspense>
    </ErrorBoundary>
  );
}

export default function App() {
  const { settings } = useSettings();

  useEffect(() => {
    void applyNativeSettings(settings).catch((e) =>
      console.warn("[app] native settings:", e)
    );
  }, [settings.block_screenshots, settings.biometric]);

  // État réel des notifications (reflet notif_push) dès le démarrage.
  useEffect(() => {
    void getPushState().catch(() => {});
  }, []);

  return (
    <ErrorBoundary>
      <Suspense fallback={<LoadingScreen />}>
        <Routes>
          <Route path="/invite/:code" element={<InviteRouteGate />} />
          <Route path="/privacy" element={<PrivacyRoute />} />
          <Route path="/help" element={<HelpRoute />} />
          <Route path="/terms" element={<LegalRoute type="terms" />} />
          <Route path="/community-guidelines" element={<LegalRoute type="community" />} />
          <Route path="/refund-policy" element={<LegalRoute type="refund" />} />
          <Route path="/creator-terms" element={<LegalRoute type="creator" />} />
          <Route path="/merchant-terms" element={<LegalRoute type="merchant" />} />
          <Route path="/cookies" element={<LegalRoute type="cookies" />} />
          <Route path="/admin/schema" element={<AdminSchemaRoute />} />
          <Route path="/*" element={<AppShell />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <NativeAppPrompt />
        <MfaGate />
      </Suspense>
    </ErrorBoundary>
  );
}
