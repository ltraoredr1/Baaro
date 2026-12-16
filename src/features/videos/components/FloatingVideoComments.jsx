import { useEffect, useState } from "react";
import { MessageCircle } from "lucide-react";
import { avatarUrl } from "../../../lib/mediaUrl.js";
import { baaroLogo } from "../constants.js";

export default function FloatingVideoComments({ comments = [], total = 0, onOpen, isPlaying = true, hidden = false }) {
  const latest = comments
    .filter((item) => !item.hidden_at && (String(item.content || "").trim() || item.audio_url))
    .slice(-5);

  const latestKey = latest.map((item) => item.id).join("|");
  const [index, setIndex] = useState(Math.max(0, latest.length - 1));

  useEffect(() => {
    setIndex(Math.max(0, latest.length - 1));
  }, [latestKey]);

  useEffect(() => {
    if (hidden || !isPlaying || latest.length < 2) return undefined;

    const timer = window.setInterval(() => {
      setIndex((value) => (value + 1) % latest.length);
    }, 3800);

    return () => window.clearInterval(timer);
  }, [latestKey, latest.length, isPlaying, hidden]);

  const current = latest.length
    ? latest[((index % latest.length) + latest.length) % latest.length]
    : null;

  if (hidden || (!total && !current)) return null;

  const handle = current?.profiles?.handle?.replace(/^@/, "") || "membre";
  const content = String(current?.content || "").trim()
    || (current?.audio_url ? "🎤 Message vocal" : "");

  return (
    <div
      className="baaro-floating-comments absolute z-40 pointer-events-none"
      aria-live="polite"
      aria-label="Commentaires récents"
      onClick={(event) => event.stopPropagation()}
    >
      <style>{`
        .baaro-floating-comments {
          left: max(0.75rem, env(safe-area-inset-left));
          bottom: calc(env(safe-area-inset-bottom) + 7.25rem);
          width: min(78vw, 19rem);
          max-height: 30vh;
        }

        @keyframes baaro-floating-comment {
          0% { opacity: 0; transform: translate3d(0, 13px, 0); }
          12%, 86% { opacity: 1; transform: translate3d(0, 0, 0); }
          100% { opacity: 0; transform: translate3d(0, -12px, 0); }
        }

        .baaro-floating-comment {
          animation: baaro-floating-comment 3.7s cubic-bezier(.2,.7,.2,1) both;
          will-change: transform, opacity;
        }

        @media (max-width: 380px) {
          .baaro-floating-comments {
            width: min(76vw, 17rem);
            left: max(0.5rem, env(safe-area-inset-left));
            bottom: calc(env(safe-area-inset-bottom) + 6.75rem);
          }
        }

        @media (max-height: 520px) and (orientation: landscape) {
          .baaro-floating-comments {
            width: min(52vw, 17rem);
            bottom: calc(env(safe-area-inset-bottom) + 4.5rem);
          }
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
          style={{ animationPlayState: isPlaying ? "running" : "paused" }}
        >
          <img
            src={current.profiles?.avatar_url ? avatarUrl(current.profiles.avatar_url) : baaroLogo}
            alt=""
            className="h-8 w-8 shrink-0 rounded-full object-cover"
            loading="lazy"
          />

          <div className="min-w-0 flex-1">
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
        className="pointer-events-auto mt-2 inline-flex min-h-10 max-w-full items-center gap-1.5 rounded-full border border-white/15 bg-black/65 px-3 py-2 text-[11px] font-extrabold text-white shadow-lg backdrop-blur-md active:scale-95"
        aria-label={`Voir les ${total} commentaires`}
      >
        <MessageCircle size={14} />
        <span className="truncate">Voir les commentaires · {total}</span>
      </button>
    </div>
  );
}
