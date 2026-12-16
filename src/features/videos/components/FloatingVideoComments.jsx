import { useEffect, useState } from "react";
import { useVoiceRecorder } from "../hooks/useVoiceRecorder.js";
import { useToast } from "../../../components/ToastContext.jsx";
import { Heart, MessageCircle, Reply, Send, X, Loader2, Mic, Square, Trash2 } from "lucide-react";
import { avatarUrl } from "../../../lib/mediaUrl.js";
import { useCommentLikes } from "../../../lib/useCommentLikes.js";
import { baaroLogo } from "../constants.js";

export default function FloatingVideoComments({ comments = [], total = 0, onOpen, onQuickReply, sending = false, userId = null, isPlaying = true, hidden = false }) {
  const latest = comments
    .filter((item) => !item.hidden_at && (String(item.content || "").trim() || item.audio_url))
    .slice(-5);

  const likes = useCommentLikes("video", latest, userId);
  const latestKey = latest.map((item) => item.id).join("|");
  const [index, setIndex] = useState(Math.max(0, latest.length - 1));
  const [quickReplyOpen, setQuickReplyOpen] = useState(false);
  const [quickReply, setQuickReply] = useState("");
  const { showToast } = useToast();
  const voice = useVoiceRecorder({ onError: (message) => showToast(message, "error") });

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
          className="baaro-floating-comment flex items-center gap-2 rounded-2xl border border-white/10 bg-black/65 px-2.5 py-2 text-white shadow-lg backdrop-blur-md"
          style={{ animationPlayState: isPlaying ? "running" : "paused" }}
        >
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onOpen?.(current);
            }}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
            aria-label={`Ouvrir la discussion de @${handle}`}
          >
            <img
              src={current.profiles?.avatar_url ? avatarUrl(current.profiles.avatar_url) : baaroLogo}
              alt=""
              className="h-8 w-8 shrink-0 rounded-full object-cover"
              loading="lazy"
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[10px] font-extrabold text-white/80">
                @{handle}
              </span>
              <span className="line-clamp-2 break-words text-xs leading-snug">
                {content}
              </span>
            </span>
          </button>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                if (!userId) {
                  onOpen?.(current, { reply: true });
                  return;
                }
                setQuickReplyOpen((value) => !value);
                setQuickReply("");
              }}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white active:scale-90"
              aria-label={`Répondre à @${handle}`}
              title="Répondre"
            >
              <Reply size={15} />
            </button>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                void likes.toggle(current);
              }}
              className={`flex h-9 min-w-9 items-center justify-center gap-1 rounded-full px-1.5 active:scale-90 ${
                likes.isLiked(current) ? "text-rose-400" : "text-white"
              }`}
              aria-label={likes.isLiked(current) ? "Retirer mon j'aime" : "Aimer ce commentaire"}
              aria-pressed={likes.isLiked(current)}
              title="J'aime"
            >
              <Heart size={15} fill={likes.isLiked(current) ? "currentColor" : "none"} />
              {likes.countOf(current) > 0 && (
                <span className="text-[10px] font-bold">{likes.countOf(current)}</span>
              )}
            </button>
          </div>
        </div>
      )}

      {current && quickReplyOpen && (
        <form
          className="pointer-events-auto mt-2 rounded-2xl border border-white/15 bg-black/85 p-2 text-white shadow-xl backdrop-blur-md"
          onClick={(event) => event.stopPropagation()}
          onSubmit={async (event) => {
            event.preventDefault();
            const text = quickReply.trim();
            if ((!text && !voice.clip) || voice.recording || sending || !onQuickReply) return;
            const sent = await onQuickReply(current, {
              text,
              voice: voice.clip,
            });
            if (sent) {
              voice.discard();
              setQuickReply("");
              setQuickReplyOpen(false);
            }
          }}
        >
          <div className="flex items-center gap-2">
            <input
              value={quickReply}
              onChange={(event) => setQuickReply(event.target.value)}
              maxLength={2000}
              enterKeyHint="send"
              placeholder={`Répondre à @${handle}…`}
              aria-label={`Répondre à @${handle}`}
              className="min-w-0 flex-1 bg-transparent px-2 py-2 text-xs text-white outline-none placeholder:text-white/50"
              autoFocus
            />
            {!voice.clip && !voice.recording && (
              <button
                type="button"
                onClick={() => voice.start()}
                disabled={sending}
                aria-label="Enregistrer une réponse vocale"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-white disabled:opacity-40"
              >
                <Mic size={16} />
              </button>
            )}
            {voice.recording && (
              <button
                type="button"
                onClick={voice.stop}
                aria-label="Arrêter l'enregistrement"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-red-500 text-white"
              >
                <Square size={14} fill="currentColor" />
              </button>
            )}
            <button
              type="submit"
              disabled={(!quickReply.trim() && !voice.clip) || voice.recording || sending}
              aria-label="Envoyer la réponse"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-300 text-black disabled:opacity-40"
            >
              {sending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
            </button>
            <button
              type="button"
              onClick={() => {
                voice.discard();
                setQuickReplyOpen(false);
                setQuickReply("");
              }}
              aria-label="Fermer"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-white"
            >
              <X size={15} />
            </button>
          </div>

          {voice.recording && (
            <div className="mt-2 flex items-center gap-2 rounded-xl bg-red-500/15 px-3 py-2 text-xs text-red-200">
              <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
              Enregistrement vocal… {Math.floor(voice.seconds / 60)}:{String(voice.seconds % 60).padStart(2, "0")} / 02:00
            </div>
          )}

          {voice.clip && (
            <div className="mt-2 flex items-center gap-2 rounded-xl bg-white/10 p-2">
              <audio src={voice.clip.url} controls preload="metadata" className="h-9 min-w-0 flex-1" />
              <button
                type="button"
                onClick={voice.discard}
                aria-label="Supprimer le vocal"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10"
              >
                <Trash2 size={15} />
              </button>
            </div>
          )}
        </form>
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
