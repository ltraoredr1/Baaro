import { useEffect, useState } from "react";
import { X, Sparkles, PenLine, Camera, Video } from "lucide-react";
import { useTranslation } from "react-i18next";
import { COLORS } from "@/theme.js";

const LABELS = { post: ["create.post", "Écrire"], story: ["create.story", "Statut"], video: ["create.video", "Vidéo"] };
const ICONS = { post: PenLine, story: Camera, video: Video };

export default function CreateHub({ open, onClose, panels = {}, initialTab = "post" }) {
  const { t } = useTranslation();
  const keys = Object.keys(panels).filter((k) => panels[k]);
  const [tab, setTab] = useState(initialTab);
  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);
  if (!open || keys.length === 0) return null;
  const active = keys.includes(tab) ? tab : keys[0];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg h-[100dvh] max-h-[100dvh] rounded-none sm:rounded-2xl border shadow-2xl flex flex-col overflow-hidden !border-baaro-border-gold !bg-baaro-surface sm:h-auto sm:max-h-[min(90dvh,720px)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between border-b p-4 text-base font-bold shrink-0 !border-baaro-border !text-baaro-gold"
        >
          <div className="flex items-center gap-2">
            <Sparkles size={14} />
            <span>{t("create.title", "Créer")}</span>
          </div>
          <button type="button" onClick={onClose} aria-label={t("common.close", "Fermer")} className="w-12 h-12 flex items-center justify-center rounded-full text-slate-300 hover:text-white hover:bg-white/10">
            <X size={24} />
          </button>
        </div>

        {keys.length > 1 && (
          <div className="flex gap-2 p-2 shrink-0">
            {keys.map((k) => {
              const Icon = ICONS[k];
              const lab = LABELS[k];
              return (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className="flex-1 min-h-16 flex flex-col items-center justify-center gap-1 rounded-xl text-sm font-bold active:scale-95 transition"
                style={active === k ? { background: COLORS.gold, color: "var(--baaro-text-on-accent, #0B1220)" } : { color: COLORS.ivory, background: "var(--baaro-surface-2)" }}
              >
                {Icon && <Icon size={24} />}
                {lab ? t(lab[0], lab[1]) : k}
              </button>
              );
            })}
          </div>
        )}

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {panels[active]}
        </div>
        </div>
      </div>
    </div>
  );
}
