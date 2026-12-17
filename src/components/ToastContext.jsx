import { randomId } from "../lib/id.js";
import { createContext, useContext, useState, useCallback, useEffect, useRef } from "react";
import { Sparkles, Coins, CheckCircle2, AlertCircle, X } from "lucide-react";
import { COLORS } from "../theme.js";
import { isSimpleMode, canSpeak, speak } from "../lib/simpleMode.js";

const ToastContext = createContext({
  showToast: () => {},
  showPointsReward: () => {},
});

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timersRef = useRef(new Map());

  useEffect(() => {
    return () => {
      for (const timer of timersRef.current.values()) clearTimeout(timer);
      timersRef.current.clear();
    };
  }, []);

  const removeToast = useCallback((id) => {
    const timer = timersRef.current.get(id);
    if (timer) clearTimeout(timer);
    timersRef.current.delete(id);
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback((message, type = "info", duration = 4000) => {
    const id = randomId("toast");
    // Assez de temps pour lire : plus long pour les erreurs et les longs messages.
    const text = typeof message === "string" ? message : "";
    const shown = Math.min(
      15000,
      Math.max(duration, type === "error" ? 9000 : 6000, text.length * 70)
    );
    setToasts((prev) => [...prev, { id, message, type, duration: shown }].slice(-5));
    const timer = setTimeout(() => {
      timersRef.current.delete(id);
      removeToast(id);
    }, shown);
    timersRef.current.set(id, timer);
    // Mode simple : le message est aussi lu à voix haute (sauf les points).
    try {
      const lang = document.documentElement.lang || "fr";
      if (text && type !== "points" && isSimpleMode() && canSpeak(lang)) speak(text, lang);
    } catch {
      /* ignore */
    }
  }, [removeToast]);

  const showPointsReward = useCallback((pts, reason) => {
    showToast(`+${pts} pts — ${reason}`, "points", 4000);
  }, [showToast]);

  return (
    <ToastContext.Provider value={{ showToast, showPointsReward }}>
      {children}
      {/* Toast container */}
      <div className="fixed top-20 end-4 z-[120] flex flex-col gap-2 max-w-sm w-full pointer-events-none px-2"
        role="status"
        aria-live="polite">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            onClick={() => removeToast(toast.id)}
            className="pointer-events-auto flex items-center gap-3 p-4 rounded-xl shadow-2xl transition-all transform animate-float border"
            style={{
              background: toast.type === "points"
                ? `linear-gradient(135deg, ${COLORS.surface2}, ${COLORS.goldGlow})`
                : "var(--baaro-panel, var(--baaro-surface, #111A2C))",
              borderColor: toast.type === "points" ? COLORS.borderGold : COLORS.border,
              backdropFilter: "blur(12px)",
            }}
          >
            {toast.type === "points" && (
              <div className="w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs !text-baaro-gold" style={{ background: COLORS.goldGlow }}>
                <Coins size={18} />
              </div>
            )}
            {toast.type === "success" && (
              <CheckCircle2 size={18} style={{ color: COLORS.success }} />
            )}
            {toast.type === "error" && (
              <AlertCircle size={18} style={{ color: COLORS.danger }} />
            )}
            {toast.type === "info" && (
              <Sparkles size={18} className="!text-baaro-gold" />
            )}

            <div className="flex-1 text-base font-semibold leading-snug !text-baaro-ivory" >
              {toast.message}
            </div>

            <button onClick={() => removeToast(toast.id)} aria-label="Fermer" className="w-10 h-10 flex items-center justify-center rounded-md hover:opacity-80 !text-baaro-muted" >
              <X size={20} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
