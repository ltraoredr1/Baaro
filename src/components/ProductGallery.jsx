import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X, ChevronLeft, ChevronRight } from "lucide-react";

export default function ProductGallery({ images, alt, onClose }) {
  const [index, setIndex] = useState(0);
  const startX = useRef(null);
  const count = images.length;
  const go = useCallback((d) => setIndex((i) => (i + d + count) % count), [count]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowLeft") go(-1);
      if (e.key === "ArrowRight") go(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, onClose]);

  const onTouchEnd = (e) => {
    if (startX.current === null) return;
    const dx = e.changedTouches[0].clientX - startX.current;
    startX.current = null;
    if (Math.abs(dx) > 40) go(dx > 0 ? -1 : 1);
  };

  return createPortal(
    <div className="fixed inset-0 z-[110] flex flex-col bg-black/95" role="dialog" aria-modal="true" aria-label={alt}>
      <div className="flex items-center justify-between p-4 text-white" style={{ paddingTop: "calc(1rem + env(safe-area-inset-top))" }}>
        <span className="text-xs font-bold">{index + 1} / {count}</span>
        <button type="button" onClick={onClose} aria-label="Fermer" className="p-2"><X size={22} /></button>
      </div>
      <div
        className="relative flex min-h-0 flex-1 items-center justify-center"
        onTouchStart={(e) => { startX.current = e.touches[0].clientX; }}
        onTouchEnd={onTouchEnd}
      >
        <img src={images[index]} alt={alt} className="max-h-full max-w-full object-contain" />
        {count > 1 && (<>
          <button type="button" onClick={() => go(-1)} aria-label="Image précédente" className="absolute left-2 rounded-full bg-black/60 p-2 text-white"><ChevronLeft size={22} /></button>
          <button type="button" onClick={() => go(1)} aria-label="Image suivante" className="absolute right-2 rounded-full bg-black/60 p-2 text-white"><ChevronRight size={22} /></button>
        </>)}
      </div>
      {count > 1 && (
        <div className="flex justify-center gap-2 overflow-x-auto p-4" style={{ paddingBottom: "calc(1rem + env(safe-area-inset-bottom))" }}>
          {images.map((src, i) => (
            <button key={src + i} type="button" onClick={() => setIndex(i)} className="h-14 w-14 shrink-0 overflow-hidden rounded-lg border-2" style={{ borderColor: i === index ? "#D4AF37" : "transparent" }}>
              <img src={src} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>,
    document.body,
  );
}
