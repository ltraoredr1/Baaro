import { useEffect, useRef, useState } from 'react';
import { ShieldCheck, Sparkles, ChevronRight, X } from 'lucide-react';
import { FUTURE_MODULES } from '../lib/futureModules.js';
import { COLORS as C } from '../theme.js';

/**
 * Panneau "futur" compact : un petit bouton ; le contenu s'ouvre dans une feuille
 * par-dessus l'écran (il ne masque plus la messagerie).
 * Même API qu'avant : <FutureModulePanel moduleId onNavigate />
 * Option : defaultOpen (false par défaut).
 */
export function FutureModulePanel({ moduleId, onNavigate, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  const triggerRef = useRef(null);
  const dialogRef = useRef(null);
  const closeButtonRef = useRef(null);
  const item = FUTURE_MODULES[moduleId];

  useEffect(() => {
    if (!open) return;

    closeButtonRef.current?.focus();

    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        return;
      }

      if (e.key !== 'Tab') return;

      const buttons = dialogRef.current?.querySelectorAll(
        'button:not([disabled])'
      );
      if (!buttons?.length) return;

      const first = buttons[0];
      const last = buttons[buttons.length - 1];

      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      triggerRef.current?.focus();
    };
  }, [open]);

  if (!item) return null;

  return (
    <>
      <div className="flex justify-end px-4 py-1.5">
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-semibold"
          style={{
            background: C.surface2,
            borderColor: C.borderTeal,
            color: C.tealLight,
          }}
        >
          <ShieldCheck size={14} />
          {item.title}
        </button>
      </div>

      {open && (
        <div className="fixed inset-0 z-[95] flex items-end" role="dialog" aria-modal="true" aria-labelledby="future-panel-title">
          <div role="presentation" className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
          <section
            ref={dialogRef}
            className="relative w-full max-h-[80dvh] overflow-y-auto rounded-t-3xl border-t p-4"
            style={{
              borderColor: C.borderTeal,
              background: `linear-gradient(135deg, ${C.panel}, ${C.surface2})`,
              color: C.ivory,
              paddingBottom: 'calc(1.5rem + env(safe-area-inset-bottom))',
            }}
          >
            <button
              ref={closeButtonRef}
              type="button"
              onClick={() => setOpen(false)}
              className="absolute top-3 right-3 p-2 rounded-full bg-white/10"
              aria-label="Fermer"
            >
              <X size={18} />
            </button>

            <div className="flex items-start justify-between gap-3 pr-10 pt-1">
              <div>
                <div className="flex items-center gap-2">
                  <Sparkles size={15} style={{ color: C.teal }} />
                  <h3 id="future-panel-title" className="text-sm font-bold">{item.title}</h3>
                  <span
                    className="text-[11px] rounded-full px-2 py-0.5"
                    style={{ background: C.tealGlow, color: C.tealLight }}
                  >
                    FUTUR
                  </span>
                </div>
                <p className="text-[12px] mt-1 opacity-60">
                  Fonctionnalités conçues pour rester contrôlables, explicables et sécurisées.
                </p>
              </div>
              <ShieldCheck size={18} style={{ color: C.tealLight }} className="flex-shrink-0" />
            </div>

            <div className="flex flex-wrap gap-1.5 mt-3">
              {item.capabilities.map((x) => (
                <span key={x} className="text-[11px] px-2 py-1 rounded-full border opacity-80">
                  {x}
                </span>
              ))}
            </div>

            <div className="flex flex-wrap gap-2 mt-3">
              {item.actions.map((x, i) => (
                <button
                  key={x}
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onNavigate?.(moduleId, x, i);
                  }}
                  className="text-[11px] font-semibold px-3 py-1.5 rounded-xl border hover:bg-white/5 transition flex items-center gap-1"
                >
                  <span>{x}</span>
                  <ChevronRight size={12} />
                </button>
              ))}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
