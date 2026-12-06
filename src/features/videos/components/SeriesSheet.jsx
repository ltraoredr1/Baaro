import { ListVideo, X } from "lucide-react";
import { COLORS } from "../../../theme.js";

/**
 * Liste des parties d'une série ; toucher une partie y saute.
 */
export default function SeriesSheet({
  title = "Série",
  parts = [],
  currentId = null,
  onSelect,
  onClose,
}) {
  return (
    <div
      className="fixed inset-0 z-[75] bg-black/70 backdrop-blur-sm flex items-end justify-center"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl max-h-[70dvh] bg-zinc-950 rounded-t-3xl border border-white/10 flex flex-col"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-4 border-b border-white/10">
          <div className="min-w-0">
            <h3 className="font-black flex items-center gap-2 truncate">
              <ListVideo size={16} className="shrink-0" />
              <span className="truncate">{title}</span>
            </h3>
            <p className="text-[11px] text-white/60">
              {parts.length} partie{parts.length > 1 ? "s" : ""} · lecture enchaînée
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="h-9 w-9 rounded-full bg-white/10 flex items-center justify-center"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {parts.map((part, index) => {
            const current = String(part.video_id) === String(currentId);
            return (
              <button
                key={part.video_id}
                type="button"
                onClick={() => onSelect?.(part.video_id)}
                className="w-full flex items-center gap-3 rounded-2xl px-3 py-3 text-left bg-white/5 active:scale-[.99]"
                style={current ? { outline: `2px solid ${COLORS.gold}` } : undefined}
              >
                <span
                  className="h-8 w-8 shrink-0 rounded-full flex items-center justify-center text-xs font-black"
                  className="!bg-baaro-gold" style={{ color: "#000" }}
                >
                  {index + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-bold truncate">
                    {part.title || `Partie ${index + 1}`}
                  </span>
                  <span className="block text-[12px] text-white/50">
                    Partie {index + 1}
                    {part.duration ? ` · ${part.duration}` : ""}
                    {current ? " · en cours" : ""}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
