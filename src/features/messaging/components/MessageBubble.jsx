/**
 * src/features/messaging/components/MessageBubble.jsx
 * Bulle de message : texte, image (agrandissable), vidéo, vocal (lecteur), fichier, supprimé,
 * réponse citée, réactions, favori / épingle, menu d'actions, envoi en cours / échec + réessayer.
 */
import React, { useEffect, useRef, useState } from "react";
import { COLORS as C } from "../../../theme.js";
import {
  Play, Pause, FileText, X, MoreHorizontal, Reply, Copy, Trash2, Star, Pin, Wrench,
} from "lucide-react";
import { CHAT_REACTIONS } from "../lib/chatFeatures.js";
import { VoiceTranscript } from "./VoiceTranscript.jsx";
import { ImageTranslateControls } from "../../../components/ImageTranslateControls.jsx";
import { VideoTranslateControls } from "../../../components/VideoTranslateControls.jsx";
import { ChatTranslate } from "./ChatTranslate.jsx";
import { useAutoTranslate } from "../lib/autoTranslate.js";

/**
 * Anti-injection : une URL de média envoyée par un autre utilisateur n'est jamais
 * utilisée telle quelle (« javascript: », « data: »… permettraient d'exécuter du code
 * en cliquant sur un fichier). Seules les URL https sont acceptées.
 */
export function safeMediaUrl(url) {
  if (typeof url !== "string" || !url || url.length > 2048) return "";
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === "https:" ? parsed.href : "";
  } catch {
    return "";
  }
}

/** Texte court décrivant un message (aperçu dans les citations et la barre de réponse) */
export function messagePreviewText(m) {
  if (!m) return "";
  if (m.deleted_at) return "Message supprimé";
  if (m.type && m.type !== "text" && safeMediaUrl(m.media_url)) {
    if (m.type === "voice") return "🎤 Message vocal";
    if (m.type === "image") return "📷 Photo";
    if (m.type === "video") return "🎬 Vidéo";
    return `📎 ${m.file_name || "Fichier"}`;
  }
  return (m.plaintext ?? "").slice(0, 100) || "…";
}

function renderMessageText(text) {
  return String(text || "").split(/(https?:\/\/[^\s<>]+)/gi).map((part, index) => {
    if (!/^https?:\/\//i.test(part)) return part;
    const match = part.match(/^(.*?)([),.;!?]*)$/);
    const candidate = match?.[1] || part;
    const suffix = match?.[2] || "";
    try {
      const url = new URL(candidate);
      if (url.protocol !== "https:" && url.protocol !== "http:") return part;
      return (
        <React.Fragment key={`${index}-${candidate}`}>
          <a
            href={url.href}
            target="_blank"
            rel="noopener noreferrer"
            className="break-all underline underline-offset-2" style={{ color: C.goldLight }}
          >
            {candidate}
          </a>
          {suffix}
        </React.Fragment>
      );
    } catch {
      return part;
    }
  });
}

function formatDuration(sec) {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function formatSize(bytes) {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} Ko`;
  return `${(bytes / 1024 / 1024).toFixed(1)} Mo`;
}

const SPEEDS = [1, 1.5, 2];

function VoicePlayer({ src, duration, isMe }) {
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [total, setTotal] = useState(Number(duration) || 0);
  const [speedIdx, setSpeedIdx] = useState(0);
  const [error, setError] = useState(false);

  useEffect(() => {
    const a = audioRef.current;
    return () => {
      if (a) a.pause();
    };
  }, []);

  const toggle = async () => {
    const a = audioRef.current;
    if (!a) return;
    try {
      if (a.paused) {
        await a.play();
      } else {
        a.pause();
      }
    } catch {
      setError(true);
    }
  };

  const cycleSpeed = () => {
    const next = (speedIdx + 1) % SPEEDS.length;
    setSpeedIdx(next);
    if (audioRef.current) audioRef.current.playbackRate = SPEEDS[next];
  };

  const seek = (e) => {
    const a = audioRef.current;
    if (!a || !total) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    a.currentTime = ratio * total;
    setCurrent(a.currentTime);
  };

  const progress = total ? Math.min(100, (current / total) * 100) : 0;

  if (error) {
    return (
      <a href={src} target="_blank" rel="noreferrer" className="underline text-xs">
        Lecture impossible — ouvrir le vocal
      </a>
    );
  }

  return (
    <div className="flex items-center gap-2.5 min-w-[190px]">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrent(0);
        }}
        onTimeUpdate={(e) => setCurrent(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          // Les .webm enregistrés par MediaRecorder renvoient souvent Infinity : on garde media_duration
          if (Number.isFinite(d) && d > 0) setTotal(d);
        }}
        onError={() => setError(true)}
      />
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? "Pause" : "Lecture"}
        className={`w-9 h-9 flex-shrink-0 rounded-full flex items-center justify-center ${
          isMe ? "bg-white/20" : "bg-[var(--baaro-accent)] text-[var(--baaro-text-on-accent,#0B1220)]"
        }`}
      >
        {playing ? <Pause size={16} /> : <Play size={16} className="ml-0.5" />}
      </button>
      <div className="flex-1">
        <div
          onClick={seek}
          className={`h-1.5 rounded-full cursor-pointer ${isMe ? "bg-white/25" : "bg-white/15"}`}
        >
          <div
            className={`h-full rounded-full ${isMe ? "bg-white" : "bg-[var(--baaro-accent)]"}`}
            style={{ width: `${progress}%` }}
          />
        </div>
        <div className="flex justify-between text-[11px] mt-1 opacity-70">
          <span>{formatDuration(playing || current ? current : total)}</span>
          {total > 0 && <span>{formatDuration(total)}</span>}
        </div>
      </div>
      <button
        type="button"
        onClick={cycleSpeed}
        className="text-[11px] font-semibold px-1.5 py-0.5 rounded-full bg-black/15"
        aria-label="Vitesse de lecture"
      >
        {SPEEDS[speedIdx]}x
      </button>
    </div>
  );
}

/**
 * Props :
 *  - message, isMe, domId (id HTML pour « aller au message »)
 *  - reply : { name, text } | null — contenu cité si message.reply_to_id (null = message d'origine introuvable)
 *  - reactions : [{ emoji, count, mine }], starred, pinned
 *  - onRetry(message), onReply(message), onDelete(message), onReact(message, emoji), onStar(message), onPin(message)
 */
export function MessageBubble({
  message,
  isMe,
  domId,
  reply,
  reactions = [],
  starred = false,
  pinned = false,
  onRetry,
  onReply,
  onDelete,
  onReact,
  onStar,
  onPin,
}) {
  const [lightbox, setLightbox] = useState(false);
  const videoRef = useRef(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const autoTranslate = useAutoTranslate();

  const isExpired = message.expired;
  const isDeleted = !!message.deleted_at;
  const mediaUrl = safeMediaUrl(message.media_url);
  const isMedia = !isDeleted && message.type && message.type !== "text" && mediaUrl;
  const time = message.created_at
    ? new Date(message.created_at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
    : "";

  const body = message.plaintext ?? message.content ?? message.text;
  const textToShow = isDeleted
    ? "Message supprimé"
    : body || "🔒 Message chiffré (impossible à déchiffrer)";

  const pending = message.pending || message.sending;
  const read = isMe && (message.read_at || message.read);
  const isTmpId = String(message.id || "").startsWith("tmp-");
  const canAct = !pending && !message.failed && !isDeleted && !isTmpId;
  const canCopy = !isMedia && !isDeleted && !!body;
  const hasMenu = onReply || onDelete || onReact || onStar || onPin || canCopy;
  const hasTools =
    !isDeleted &&
    !isExpired &&
    !pending &&
    !message.failed &&
    !isTmpId &&
    ((message.type === "voice" && mediaUrl) ||
      (!isMe && !isMedia && body && String(body).trim().length > 1));

  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(body);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* presse-papiers indisponible */
    }
    setMenuOpen(false);
  };

  const pill = "flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/10 text-[var(--baaro-text-primary)]";

  return (
    <div id={domId} className={`flex ${isMe ? "justify-end" : "justify-start"} px-3 py-1`}>
      <div className={`flex flex-col max-w-[78%] min-w-0 ${isMe ? "items-end" : "items-start"}`}>
        <div
          className={`rounded-2xl px-3 py-2 text-sm ${
            isMe
              ? "bg-[var(--baaro-accent)] text-[var(--baaro-text-on-accent)] rounded-br-sm"
              : "bg-[var(--baaro-surface-2)] text-[var(--baaro-text-primary)] rounded-bl-sm"
          } ${isExpired || isDeleted ? "opacity-50 italic" : ""}`}
        >
          {message.reply_to_id && !isDeleted && (
            <div
              className={`mb-1.5 pl-2 pr-2 py-1 border-l-2 rounded-sm text-xs not-italic ${
                isMe ? "border-white/60 bg-white/10" : "border-[var(--baaro-accent)] bg-white/5"
              }`}
            >
              {reply ? (
                <>
                  <p className="font-semibold opacity-80 truncate">{reply.name}</p>
                  <p className="opacity-75 truncate">{reply.text}</p>
                </>
              ) : (
                <p className="opacity-70 italic">Message d'origine indisponible</p>
              )}
            </div>
          )}

          {isMedia ? (
            message.type === "image" ? (
              <>
                <img
                  src={mediaUrl}
                  alt={message.file_name || "Photo"}
                  loading="lazy"
                  onClick={() => setLightbox(true)}
                  className="rounded-lg max-w-full max-h-72 cursor-zoom-in"
                />
                {lightbox && (
                  <div
                    className="fixed inset-0 z-[100] bg-black/90 flex items-center justify-center p-4"
                    onClick={() => setLightbox(false)}
                    role="dialog"
                    aria-modal="true"
                  >
                    <button
                      type="button"
                      className="absolute top-4 right-4 p-2 rounded-full bg-white/15 text-white"
                      aria-label="Fermer"
                    >
                      <X size={22} />
                    </button>
                    <img src={mediaUrl} alt="" className="max-w-full max-h-full object-contain" />
                    {!pending && !message.failed && !isExpired && (
                      <ImageTranslateControls mediaUrl={mediaUrl} />
                    )}
                  </div>
                )}
              </>
            ) : message.type === "video" ? (
              <div className="space-y-2">
                <video
                  ref={videoRef}
                  src={mediaUrl}
                  controls
                  preload="metadata"
                  playsInline
                  className="rounded-lg max-w-full max-h-72"
                />
                {!pending && !message.failed && !isExpired && (
                  <VideoTranslateControls
                    mediaUrl={mediaUrl}
                    videoRef={videoRef}
                  />
                )}
              </div>
            ) : message.type === "voice" ? (
              <>
                <VoicePlayer src={mediaUrl} duration={message.media_duration} isMe={isMe} />
                {toolsOpen && !pending && !message.failed && !isTmpId && (
                  <VoiceTranscript src={mediaUrl} isMe={isMe} />
                )}
                {hasTools && (
                  <button
                    type="button"
                    onClick={() => setToolsOpen((open) => !open)}
                    aria-expanded={toolsOpen}
                    className={`mt-1.5 flex items-center gap-1 text-[12px] font-semibold px-2 py-0.5 rounded-full ${isMe ? "bg-white/20 hover:bg-white/30" : "bg-white/10 hover:bg-white/15"}`}
                  >
                    <Wrench size={12} /> Outils
                  </button>
                )}
              </>
            ) : (
              <a
                href={mediaUrl}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-2.5 underline-offset-2 hover:underline"
              >
                <FileText size={22} className="flex-shrink-0" />
                <span className="min-w-0">
                  <span className="block truncate">{message.file_name || "Fichier"}</span>
                  {message.media_size ? (
                    <span className="block text-[11px] opacity-70">{formatSize(message.media_size)}</span>
                  ) : null}
                </span>
              </a>
            )
          ) : (
            <>
              <p className="whitespace-pre-wrap break-words">{renderMessageText(textToShow)}</p>
              {!isMe &&
                !isDeleted &&
                !isExpired &&
                !message.decryptFailed &&
                body &&
                String(body).trim().length > 1 &&
                (toolsOpen || autoTranslate) && (
                  <ChatTranslate text={String(body)} isMe={isMe} />
                )}
              {hasTools && (
                <button
                  type="button"
                  onClick={() => setToolsOpen((open) => !open)}
                  aria-expanded={toolsOpen}
                  className={`mt-1.5 flex items-center gap-1 text-[12px] font-semibold px-2 py-0.5 rounded-full ${isMe ? "bg-white/20 hover:bg-white/30" : "bg-white/10 hover:bg-white/15"}`}
                >
                  <Wrench size={12} /> Outils
                </button>
              )}
            </>
          )}

          <div className={`text-[11px] mt-1 flex gap-1.5 items-center ${isMe ? "text-white/70 justify-end" : "opacity-50"}`}>
            {pinned && <Pin size={11} aria-label="Épinglé" />}
            {starred && <Star size={11} fill="currentColor" aria-label="Favori" />}
            <span>{time}</span>
            {isMe && message.viaSms && <span title="Envoyé par SMS (non chiffré)">SMS</span>}
            {isMe && !message.failed && (pending ? <span>⏳</span> : <span>{read ? "✓✓" : "✓"}</span>)}
            {message.failed && (
              <button type="button" onClick={() => onRetry?.(message)} className="underline" style={{ color: "var(--baaro-danger-soft)" }}>
                Échec — réessayer
              </button>
            )}
            {canAct && hasMenu && (
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                aria-label="Actions du message"
                aria-expanded={menuOpen}
                className="p-0.5 rounded hover:bg-black/10"
              >
                <MoreHorizontal size={14} />
              </button>
            )}
          </div>
        </div>

        {reactions.length > 0 && !isDeleted && (
          <div className={`flex flex-wrap gap-1 mt-1 ${isMe ? "justify-end" : "justify-start"}`}>
            {reactions.map((r) => (
              <button
                key={r.emoji}
                type="button"
                disabled={!canAct || !onReact}
                onClick={() => onReact?.(message, r.emoji)}
                className={`text-xs px-2 py-0.5 rounded-full border ${
                  r.mine ? "border-[var(--baaro-accent)] bg-[var(--baaro-accent)]/20 text-[var(--baaro-text-primary)]" : "border-white/15 bg-white/5 text-[var(--baaro-text-primary)]"
                }`}
                aria-label={`${r.emoji} ${r.count}`}
              >
                {r.emoji}
                {r.count > 1 ? ` ${r.count}` : ""}
              </button>
            ))}
          </div>
        )}

        {(menuOpen || copied) && canAct && (
          <div className={`flex flex-col gap-1 mt-1 text-xs ${isMe ? "items-end" : "items-start"}`}>
            {onReact && menuOpen && (
              <div className="flex flex-wrap gap-0.5 px-2 py-1 rounded-2xl bg-white/10 max-w-[260px]">
                {CHAT_REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      onReact(message, emoji);
                      setMenuOpen(false);
                    }}
                    className="text-lg leading-none p-1 rounded-full hover:bg-white/10"
                    aria-label={`Réagir ${emoji}`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}
            <div className="flex flex-wrap gap-1">
              {onReply && (
                <button
                  type="button"
                  onClick={() => {
                    onReply(message);
                    setMenuOpen(false);
                  }}
                  className={pill}
                >
                  <Reply size={12} /> Répondre
                </button>
              )}
              {canCopy && (
                <button type="button" onClick={copyText} className={pill}>
                  <Copy size={12} /> {copied ? "Copié" : "Copier"}
                </button>
              )}
              {onStar && (
                <button
                  type="button"
                  onClick={() => {
                    onStar(message);
                    setMenuOpen(false);
                  }}
                  className={pill}
                >
                  <Star size={12} fill={starred ? "currentColor" : "none"} /> {starred ? "Retirer favori" : "Favori"}
                </button>
              )}
              {onPin && (
                <button
                  type="button"
                  onClick={() => {
                    onPin(message);
                    setMenuOpen(false);
                  }}
                  className={pill}
                >
                  <Pin size={12} /> {pinned ? "Désépingler" : "Épingler"}
                </button>
              )}
              {isMe && onDelete && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onDelete(message);
                  }}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-full" style={{ background: "var(--baaro-danger-glow)", color: "var(--baaro-danger)" }}
                >
                  <Trash2 size={12} /> Supprimer
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
