import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Eye, LayoutGrid } from "lucide-react";
import { COLORS } from "../theme.js";
import { setSimpleMode } from "../lib/simpleMode.js";
import { LanguagePicker, SpeakButton } from "./SimpleModeKit.jsx";

const STORAGE_KEY = "baaro:onboarding_done";

/**
 * Accueil en 2 écrans, gros boutons, sans jargon :
 *  1. Choisir sa langue
 *  2. Choisir Simple ou Complet
 * Visible une seule fois (localStorage).
 */
export function OnboardingModal({ forceOpen = false, onClose }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(1);

  useEffect(() => {
    if (forceOpen) {
      setStep(1);
      setOpen(true);
      return;
    }
    try {
      if (!localStorage.getItem(STORAGE_KEY)) setOpen(true);
    } catch {
      setOpen(true);
    }
  }, [forceOpen]);

  const finish = (simple) => {
    if (typeof simple === "boolean") setSimpleMode(simple);
    try {
      localStorage.setItem(STORAGE_KEY, "1");
    } catch {
      /* ignore */
    }
    setOpen(false);
    onClose?.();
  };

  if (!open) return null;

  const title1 = t("onboarding2.language", "Choisis ta langue");
  const title2 = t("onboarding2.how", "Comment veux-tu utiliser BAARO ?");

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
    >
      <div
        className="w-full max-w-md rounded-3xl border shadow-2xl overflow-hidden max-h-[92vh] overflow-y-auto"
        style={{ borderColor: COLORS.borderGold, background: COLORS.surface }}
      >
        <div className="px-5 pt-6 pb-2 text-center">
          <h2
            id="onboarding-title"
            className="text-2xl font-extrabold"
            style={{ color: COLORS.ivory }}
          >
            {step === 1 ? title1 : title2}
          </h2>
          <div className="mt-3 flex justify-center">
            <SpeakButton text={step === 1 ? title1 : title2} />
          </div>
        </div>

        {step === 1 && (
          <div className="px-5 pt-3 pb-6 flex flex-col gap-4">
            <LanguagePicker columns={2} />
            <button
              type="button"
              onClick={() => setStep(2)}
              className="w-full min-h-14 rounded-2xl text-lg font-extrabold active:scale-95 transition"
              style={{
                background: "linear-gradient(135deg, #D9AE52 0%, #2DBFA6 100%)",
                color: COLORS.bg,
              }}
            >
              {t("onboarding2.next", "Continuer")}
            </button>
          </div>
        )}

        {step === 2 && (
          <div className="px-5 pt-3 pb-6 flex flex-col gap-3">
            <button
              type="button"
              onClick={() => finish(true)}
              className="w-full min-h-24 px-4 py-4 rounded-2xl border-2 flex items-center gap-4 text-start active:scale-95 transition"
              style={{
                background: "rgba(45,191,166,0.16)",
                borderColor: "rgba(45,191,166,0.7)",
                color: COLORS.ivory,
              }}
            >
              <Eye size={36} style={{ color: "#2DBFA6" }} />
              <span>
                <span className="block text-xl font-extrabold">
                  {t("onboarding2.simple", "Simple")}
                </span>
                <span className="block text-sm opacity-80">
                  {t("onboarding2.simple_desc", "Gros boutons. Je peux écouter.")}
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => finish(false)}
              className="w-full min-h-24 px-4 py-4 rounded-2xl border-2 flex items-center gap-4 text-start active:scale-95 transition"
              style={{
                background: "rgba(255,255,255,0.05)",
                borderColor: "rgba(255,255,255,0.18)",
                color: COLORS.ivory,
              }}
            >
              <LayoutGrid size={36} style={{ color: COLORS.gold }} />
              <span>
                <span className="block text-xl font-extrabold">
                  {t("onboarding2.full", "Complet")}
                </span>
                <span className="block text-sm opacity-80">
                  {t("onboarding2.full_desc", "Tous les outils.")}
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => setStep(1)}
              className="min-h-12 text-base font-semibold"
              style={{ color: COLORS.muted }}
            >
              {t("onboarding2.back", "Retour")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
