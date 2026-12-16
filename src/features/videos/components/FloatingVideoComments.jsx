import { useEffect, useState } from "react";
import { MessageCircle } from "lucide-react";
import { avatarUrl } from "../../../lib/mediaUrl.js";
import { baaroLogo } from "../constants.js";

export default function FloatingVideoComments({ comments = [], total = 0, onOpen }) {
  const latest = comments
    .filter((item) => !item.hidden_at && (String(item.content || "").trim() || item.audio_url))
    .slice(-5);

  const latestKey = latest.map((item) => item.id).join("|");
  const [index, setIndex] = useState(Math.max(0, latest.length - 1));

  // Un nouveau commentaire devient immédiatement le commentaire affiché.
  useEffect(() => {
    setIndex(Math.max(0, latest.length - 1));
  }, [latestKey]);

  // Rotation régulière, sans répéter deux fois de suite le même commentaire.
  useEffect(() => {
    if (latest.length < 2) return undefined;

    const timer = window.setInterval(() => {
      setIndex((value) => (value + 1) % latest.length);
    }, 3800);

    return () => window.clearInterval(timer);
  }, [latestKey]);

  const current = latest.length
    ? latest[((index % latest.length) + latest.length) % latest.length]
    : null;

  if (!total && !current) return null;

  const handle = current?.profiles?.handle?.replace(/^@/, "") || "membre";
  const content = String(current?.content || "").trim()
    || (current?.audio_url ? "🎤 Message vocal" : "");

  return (
    <div
      className="absolute bottom-24 left-3 z-40 w-[min(72%,19rem)] pointer-events-none"
      aria-live="polite"
      aria-label="Commentaires récents"
      onClick={(event) => event.stopPropagation()}
    >
      <style>{`
        @keyframes baaro-floating-comment {
          0% { opacity: 0; transform: translate3d(0, 13px, 0); }
          12%, 86% { opacity: 1; transform: translate3d(0, 0, 0); }
          100% { opacity: 0; transform: translate3d(0, -12px, 0); }
        }

        .baaro-floating-comment {
          animation: baaro-floating-comment 3.7s cubic-bezier(.2,.7,.2,1) both;
          will-change: transform, opacity;
        }

        @media (prefers-reduced-motion: reduce) {
          .baaro-floating-comment {
            animation: none;
            will-change: auto;
          }
        }
      `}</style>

      {current && (
        <div
          key={current.id}
          className="baaro-floating-comment flex items-center gap-2 rounded-2xl border border-white/10 bg-black/50 px-2.5 py-2 text-white shadow-lg backdrop-blur-md"
        >
          <img
            src={current.profiles?.avatar_url ? avatarUrl(current.profiles.avatar_url) : baaroLogo}
            alt=""
            className="h-8 w-8 shrink-0 rounded-full object-cover"
            loading="lazy"
          />

          <div className="min-w-0">
            <p className="truncate text-[10px] font-extrabold text-white/80">
              @{handle}
            </p>
            <p className="line-clamp-2 break-words text-xs leading-snug">
              {content}
            </p>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onOpen?.();
        }}
        className="pointer-events-auto mt-2 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/60 px-3 py-2 text-[11px] font-extrabold text-white shadow-lg backdrop-blur-md active:scale-95"
        aria-label={`Voir les ${total} commentaires`}
      >
        <MessageCircle size={13} />
        Voir les commentaires · {total}
      </button>
    </div>
  );
}
