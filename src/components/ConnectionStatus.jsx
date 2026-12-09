import { useState, useEffect, useRef } from "react";
import { Wifi, WifiOff } from "lucide-react";
import { COLORS } from "../theme.js";

export function ConnectionStatus() {
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [showBanner, setShowBanner] = useState(false);
  const hideTimerRef = useRef(null);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      setShowBanner(true);
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = setTimeout(() => setShowBanner(false), 3000);
    };

    const handleOffline = () => {
      setIsOnline(false);
      setShowBanner(true);
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      clearTimeout(hideTimerRef.current);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  return (
    <>
      {/* Petit indicateur discret en haut à droite */}
      <div
        role="status"
        aria-live="polite"
        className="fixed top-2 right-2 z-40 flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-bold shadow-lg transition-all duration-300"
        style={{
          background: isOnline ? "var(--baaro-teal-glow, rgba(45,191,166,.15))" : "var(--baaro-danger-glow)",
          color: isOnline ? COLORS.teal : "var(--baaro-danger)",
          border: `1px solid ${isOnline ? COLORS.teal : COLORS.danger}40`,
          backdropFilter: "blur(8px)"
        }}
      >
        {isOnline ? <Wifi size={10} /> : <WifiOff size={10} />}
        <span>{isOnline ? "En ligne" : "Hors ligne"}</span>
      </div>

      {/* Bannière d'alerte quand on passe hors-ligne */}
      {showBanner && !isOnline && (
        <div
          role="alert"
          aria-live="assertive"
          className="fixed top-12 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 px-4 py-2 rounded-xl shadow-2xl animate-in slide-in-from-top fade-in duration-300"
          style={{
            background: "var(--baaro-danger-strong, var(--baaro-danger))",
            color: "#fff",
            backdropFilter: "blur(12px)"
          }}
        >
          <WifiOff size={16} />
          <span className="text-xs font-bold">
            Hors ligne : les écrans déjà chargés restent visibles ; les nouvelles données nécessitent le réseau.
          </span>
        </div>
      )}

      {/* Bannière de retour en ligne */}
      {showBanner && isOnline && (
        <div
          role="alert"
          aria-live="assertive"
          className="fixed top-12 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 px-4 py-2 rounded-xl shadow-2xl animate-in slide-in-from-top fade-in duration-300"
          style={{
            background: "var(--baaro-teal, #2DBFA6)",
            color: "#fff",
            backdropFilter: "blur(12px)"
          }}
        >
          <Wifi size={16} />
          <span className="text-xs font-bold">
            Connexion rétablie ! Synchronisation en cours...
          </span>
        </div>
      )}
    </>
  );
            }
