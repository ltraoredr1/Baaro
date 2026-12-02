import { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { useTranslation } from "react-i18next";

const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY;
let scriptPromise = null;

function loadTurnstileScript() {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (window.turnstile) return Promise.resolve(true);
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise((resolve) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.defer = true;
    s.onload = () => resolve(true);
    s.onerror = () => {
      scriptPromise = null; // permet de réessayer après une coupure réseau
      s.remove();
      resolve(false);
    };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

export function TurnstileWidget({ onVerify, isGuest = false }) {
  const containerRef = useRef(null);
  const widgetId = useRef(null);
  const { t } = useTranslation();
  const [status, setStatus] = useState("loading");
  const [attempt, setAttempt] = useState(0);
  const onVerifyRef = useRef(onVerify);

  useEffect(() => {
    onVerifyRef.current = onVerify;
  }, [onVerify]);

  useEffect(() => {
    // BYPASS INVITE + APK NATIF = pas de widget, pas de boucle
    if (isGuest) {
      onVerifyRef.current("guest-bypass-token");
      setStatus("bypass");
      return;
    }
    if (Capacitor.isNativePlatform()) {
      onVerifyRef.current("native-bypass");
      setStatus("bypass");
      return;
    }
    if (!SITE_KEY) {
      setStatus("no-key");
      onVerifyRef.current(null);
      return;
    }

    let cancelled = false;
    loadTurnstileScript().then((loaded) => {
      if (cancelled ||!containerRef.current) return;
      if (!loaded ||!window.turnstile) {
        setStatus("blocked");
        onVerifyRef.current(null);
        return;
      }
      try {
        widgetId.current = window.turnstile.render(containerRef.current, {
          sitekey: SITE_KEY,
          theme: "dark",
          callback: (token) => {
            setStatus("verified");
            onVerifyRef.current(token);
          },
          "error-callback": () => {
            setStatus("error");
            onVerifyRef.current(null);
          },
          "expired-callback": () => {
            setStatus("expired");
            onVerifyRef.current(null);
          },
        });
        setStatus("ready");
      } catch {
        setStatus("error");
        onVerifyRef.current(null);
      }
    });

    return () => {
      cancelled = true;
      if (widgetId.current!== null && window.turnstile) {
        try { window.turnstile.remove(widgetId.current); } catch {}
      }
    };
  }, [isGuest, attempt]); // FIX BOUCLE: onVerify retiré des dépendances

  if (isGuest || Capacitor.isNativePlatform()) return null;

  return (
    <div>
      <div ref={containerRef} />
      {status === "loading" && <p style={{fontSize:14, opacity:0.7}}>{t("auth2.start_wait", "Un instant…")}</p>}
      {["error", "blocked", "expired", "no-key"].includes(status) && (
        <div style={{ textAlign: "center" }}>
          <p style={{ fontSize: 15, marginBottom: 8, color: "#fda4af" }}>
            {t("auth2.check_fail", "La vérification n'a pas marché. Appuie sur « Réessayer ».")}
          </p>
          <button
            type="button"
            onClick={() => {
              setStatus("loading");
              setAttempt((a) => a + 1);
            }}
            style={{
              minHeight: 48,
              padding: "0 24px",
              borderRadius: 16,
              border: "1px solid rgba(217,174,82,0.6)",
              background: "rgba(217,174,82,0.15)",
              color: "#D9AE52",
              fontSize: 16,
              fontWeight: 800,
            }}
          >
            {t("auth2.retry", "Réessayer")}
          </button>
        </div>
      )}
    </div>
  );
}
