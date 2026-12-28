import { useEffect, useRef, useState } from "react";
import { Camera, Loader2, Mic, Pin, Play, Send, Square, Trash2, X } from "lucide-react";
import { baaroLogo } from "../constants.js";
import { TranslateButton } from "../../../components/TranslateButton.jsx";
import { avatarUrl } from "../../../lib/mediaUrl.js";
import { formatPublished, formatTime } from "../utils/format.js";
import { useVoiceRecorder } from "../hooks/useVoiceRecorder.js";
import { useToast } from "../../../components/ToastContext.jsx";
import { orderThreads } from "../../../lib/commentThreads.js";
import { useCommentLikes } from "../../../lib/useCommentLikes.js";
import CommentActions from "../../../components/CommentActions.jsx";
import CommentText from "../../../components/CommentText.jsx";
import MentionSuggestions from "../../../components/MentionSuggestions.jsx";
import { useTranslation } from "react-i18next";

const VOICE_TEXT = "🎤 Message vocal";

/**
 * Feuille des commentaires d'une vidéo.
 */
export default function CommentsSheet({
  comments,
  total,
  loading = false,
  loadError = false,
  userId = null,
  videoAuthorId = null,
  sending = false,
  newComment,
  setNewComment,
  replyTo = null,
  onReply,
  onSend,
  onClose,
  onRetry,
  onLoadOlder,
  onDelete,
  onEdit,
  onPin,
  sort = "recent",
  onSort,
  hasMore,
  onOpenProfile,
  onOpenReply,
  onReplyWithVideo,
}) {
  const { t: tr } = useTranslation();
  const [translations, setTranslations] = useState({});
  const [editingId, setEditingId] = useState(null);
  const [editText, setEditText] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [revealed, setRevealed] = useState({});
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const count = total ?? comments.length;
  const lastId = comments[comments.length - 1]?.id;
  const { showToast } = useToast();
  const likes = useCommentLikes("video", comments, userId, (message) => showToast(message, "error"));
  const voice = useVoiceRecorder({ onError: (message) => showToast(message, "error") });
  const canSend = !sending && !voice.recording && (!!newComment.trim() || !!voice.clip);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const submit = async () => {
    if (!canSend) return;
    // En cas d'échec, le vocal reste là pour réessayer.
    if (await onSend(voice.clip)) voice.discard();
  };

  // Un seul son à la fois dans la feuille.
  const pauseOthers = (event) => {
    event.currentTarget
      .closest("[role=dialog]")
      ?.querySelectorAll("audio")
      .forEach((audio) => audio !== event.target && audio.pause());
  };

  // Afficher les plus récents à l'ouverture et après un envoi.
  useEffect(() => {
    if (lastId && sort === "recent") listRef.current?.querySelector(`[data-cid="${lastId}"]`)?.scrollIntoView({ block: "nearest" });
  }, [lastId, sort]);

  const startEdit = (comment) => {
    setEditingId(comment.id);
    setEditText(comment.content === VOICE_TEXT ? "" : comment.content || "");
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditText("");
  };

  const saveEdit = async (comment) => {
    if (savingEdit || (!editText.trim() && !comment.audio_url)) return;
    setSavingEdit(true);
    const saved = await onEdit?.(comment, editText);
    setSavingEdit(false);
    if (saved) {
      setTranslations((prev) => ({ ...prev, [comment.id]: null }));
      cancelEdit();
    }
  };

  const handleOf = (comment) => comment?.profiles?.handle?.replace(/^@/, "") || "membre";

  const startReply = (comment) => {
    if (!userId) return showToast("Connecte-toi pour commenter.", "error");
    onReply?.({ id: comment.id, handle: handleOf(comment) });
    return inputRef.current?.focus();
  };

  const action = "inline-flex items-center gap-1 text-[12px] font-bold text-white/50 hover:text-amber-300";

  return (
    <div className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-sm flex items-end justify-center" onClick={() => onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="video-comments-title"
        onClick={(event) => event.stopPropagation()}
        onPlayCapture={pauseOthers}
        className="w-full max-w-xl max-h-[78dvh] bg-zinc-950 text-white rounded-t-3xl border border-white/10 flex flex-col"
      >
        <div className="flex items-center justify-between px-4 py-4 border-b border-white/10">
          <div>
            <h3 id="video-comments-title" className="font-black">{tr('ui.commentaires')}</h3>
            <p className="text-[11px] text-white/60">{count} commentaire(s)</p>
          </div>
          <button
            type="button"
            aria-label={tr('ui.fermer')}
            onClick={() => onClose()}
            className="h-9 w-9 rounded-full bg-white/10 flex items-center justify-center"
          >
            <X size={18} />
          </button>
        </div>

        {onSort && comments.length > 1 && (
          <div className="flex gap-2 border-b border-white/10 px-4 py-2" role="group" aria-label={tr('ui.trier_les_commentaires')}>
            {[["recent", "Récents"], ["top", "Populaires"]].map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={sort === value}
                onClick={() => onSort(value)}
                className={`rounded-full px-3 py-1 text-[12px] font-bold ${sort === value ? "bg-white text-black" : "bg-white/10 text-white/70"}`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        <div ref={listRef} className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-4">
          {loadError && (
            <div className="rounded-2xl bg-white/5 p-3 text-center text-sm">
              <p>{tr('ui.impossible_de_charger_les_commentaires')}</p>
              <button type="button" onClick={onRetry} className="mt-2 rounded-lg bg-white px-3 py-1 font-bold text-black">
                {tr('ui.reessayer')}
              </button>
            </div>
          )}

          {loading && comments.length === 0 ? (
            <div className="flex justify-center py-12">
              <Loader2 size={22} className="animate-spin text-white/60" />
            </div>
          ) : comments.length === 0 && !loadError ? (
            <div className="py-12 text-center text-white/60 text-sm">{tr('ui.aucun_commentaire_sois_le_premier')}</div>
          ) : (
            <>
              {(hasMore ?? count > comments.length) && (
                <button type="button" disabled={loading} onClick={onLoadOlder} className={`${action} w-full justify-center disabled:opacity-50`}>
                  {loading ? tr('ui.chargement') : tr('ui.voir_les_commentaires_precedents')}
                </button>
              )}
              {orderThreads(comments, { sort }).map((comment) => {
                const handle = handleOf(comment);
                const canDelete = !!userId && (comment.author_id === userId || videoAuthorId === userId);
                const canPin = !!onPin && !!userId && videoAuthorId === userId && !comment.depth;
                if (comment.hidden_at && comment.author_id !== userId && !revealed[comment.id]) {
                  return (
                    <div key={comment.id} data-cid={comment.id} className="rounded-xl bg-white/5 px-3 py-2 text-[12px] text-white/50" style={comment.depth ? { marginLeft: `${Math.min(comment.depth, 4) * 12}px` } : undefined}>
                      Commentaire masqué après des signalements.{" "}
                      <button type="button" onClick={() => setRevealed((prev) => ({ ...prev, [comment.id]: true }))} className="font-bold text-amber-300">
                        {tr('ui.afficher')}
                      </button>
                    </div>
                  );
                }
                return (
                  <div key={comment.id} data-cid={comment.id} className={`flex gap-2 ${comment.depth ? "border-l-2 border-white/10 pl-2" : ""}`} style={comment.depth ? { marginLeft: `${Math.min(comment.depth, 4) * 12}px` } : undefined}>
                    <button
                      type="button"
                      aria-label={`Voir le profil de ${handle}`}
                      onClick={() => onOpenProfile?.(comment.author_id)}
                      className="h-8 w-8 rounded-full bg-zinc-800 overflow-hidden shrink-0"
                    >
                      <img
                        src={comment.profiles?.avatar_url ? avatarUrl(comment.profiles.avatar_url) : baaroLogo}
                        alt=""
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    </button>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-black">@{handle}</span>
                        {comment.is_pinned && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-300">
                            <Pin size={11} /> {tr('ui.epingle_2')}
                          </span>
                        )}
                        {comment.author_id === videoAuthorId && (
                          <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-white/10 font-bold">{tr('ui.auteur')}</span>
                        )}
                        <span className="text-[11px] text-white/40">{formatPublished(comment.created_at)}</span>
                        {comment.updated_at && comment.updated_at !== comment.created_at && (
                          <span className="text-[11px] text-white/30">{tr('ui.modifie')}</span>
                        )}
                      </div>
                      {comment.parent && (
                        <p className="text-[11px] text-white/40">↳ Réponse à @{handleOf(comment.parent)}</p>
                      )}
                      {comment.audio_url && (
                        <div className="mt-1 flex items-center gap-2">
                          <audio src={comment.audio_url} controls preload="none" className="h-9 min-w-0 flex-1" />
                          <span className="text-[11px] text-white/50">{formatTime(comment.audio_seconds)}</span>
                        </div>
                      )}
                      {editingId === comment.id ? (
                        <div className="mt-1 flex items-center gap-2">
                          <input
                            value={editText}
                            onChange={(event) => setEditText(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                                event.preventDefault();
                                saveEdit(comment);
                              }
                              if (event.key === "Escape") {
                                event.stopPropagation();
                                cancelEdit();
                              }
                            }}
                            maxLength={2000}
                            autoFocus
                            aria-label={tr('ui.modifier_le_commentaire')}
                            className="min-w-0 flex-1 rounded-xl bg-white/10 px-3 py-2 text-sm text-white outline-none"
                          />
                          <button type="button" disabled={savingEdit} onClick={() => saveEdit(comment)} className="text-[12px] font-bold text-amber-300 disabled:opacity-50">
                            OK
                          </button>
                          <button type="button" onClick={cancelEdit} className="text-[12px] text-white/50">
                            {tr('ui.annuler')}
                          </button>
                        </div>
                      ) : (
                        !(comment.audio_url && comment.content === VOICE_TEXT) && (
                          <CommentText
                            text={translations[comment.id] || comment.content}
                            onOpenProfile={onOpenProfile}
                            className="text-sm text-white/75"
                          />
                        )
                      )}
                      <div className="mt-1.5 flex flex-wrap items-center gap-3">
                        <CommentActions kind="video" comment={comment} userId={userId} likes={likes} />
                        <button type="button" onClick={() => startReply(comment)} className={action}>
                          {tr('ui.repondre')}
                        </button>
                        {onReplyWithVideo && (
                          <button type="button" onClick={() => onReplyWithVideo(comment)} className={action}>
                            <Camera size={12} /> {tr('ui.en_video')}
                          </button>
                        )}
                        {comment.has_video_reply && onOpenReply && (
                          <button type="button" onClick={() => onOpenReply(comment)} className={`${action} !text-amber-300`}>
                            <Play size={12} /> {tr('ui.voir_la_reponse')}
                          </button>
                        )}
                        {onEdit && !!userId && comment.author_id === userId && editingId !== comment.id && (
                          <button type="button" onClick={() => startEdit(comment)} className={action}>
                            {tr('ui.modifier')}
                          </button>
                        )}
                        {canPin && (
                          <button type="button" onClick={() => onPin(comment, !comment.is_pinned)} className={action}>
                            <Pin size={12} /> {comment.is_pinned ? tr('ui.desepingler') : tr('ui.epingler')}
                          </button>
                        )}
                        {canDelete && (
                          <button type="button" onClick={() => onDelete?.(comment)} className={action} aria-label={tr('ui.supprimer_le_commentaire')}>
                            <Trash2 size={12} />
                          </button>
                        )}
                        {comment.content?.trim() && comment.content !== VOICE_TEXT && editingId !== comment.id && (
                          <TranslateButton
                            text={comment.content}
                            preferredLang="fr"
                            quickLangs={["bm", "wo", "fuc", "dyu", "snk"]}
                            isTranslated={!!translations[comment.id]}
                            onTranslated={(translated) => setTranslations((prev) => ({ ...prev, [comment.id]: translated }))}
                            onClear={() => setTranslations((prev) => ({ ...prev, [comment.id]: null }))}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </>
          )}
        </div>

        {(voice.recording || voice.clip) && (
          <div className="flex items-center gap-2 border-t border-white/10 px-3 pt-3">
            {voice.recording ? (
              <>
                <span className="h-2.5 w-2.5 rounded-full bg-red-500 animate-pulse" />
                <span className="flex-1 text-sm font-bold">Enregistrement… {formatTime(voice.seconds)} / 02:00</span>
                <button type="button" onClick={voice.stop} aria-label={tr('ui.arreter_l_enregistrement')} className="h-10 w-10 rounded-full bg-red-500 flex items-center justify-center">
                  <Square size={16} fill="white" />
                </button>
              </>
            ) : (
              <>
                <audio src={voice.clip.url} controls className="h-9 min-w-0 flex-1" />
                <span className="text-[11px] text-white/50">{formatTime(voice.clip.seconds)}</span>
              </>
            )}
            <button type="button" disabled={sending} onClick={voice.discard} aria-label={tr('ui.supprimer_le_vocal')} className="h-10 w-10 shrink-0 rounded-full bg-white/10 flex items-center justify-center disabled:opacity-40">
              <Trash2 size={16} />
            </button>
          </div>
        )}

        {replyTo && (
          <div className="flex items-center justify-between border-t border-white/10 px-4 pt-2 text-[12px] text-amber-300">
            <span>↳ Réponse à @{replyTo.handle}</span>
            <button type="button" onClick={() => onReply?.(null)} aria-label={tr('ui.annuler_la_reponse')} className="p-1">
              <X size={14} />
            </button>
          </div>
        )}

        <div className="px-3 pt-2 empty:hidden">
          <MentionSuggestions value={newComment} onChange={setNewComment} />
        </div>

        <form
          className="p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-white/10 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <button
            type="button"
            disabled={sending || voice.recording}
            onClick={() => (userId ? voice.start() : showToast("Connecte-toi pour commenter.", "error"))}
            aria-label={tr('ui.enregistrer_un_vocal')}
            className="h-12 w-12 shrink-0 rounded-2xl bg-white/10 flex items-center justify-center disabled:opacity-40"
          >
            <Mic size={18} />
          </button>
          <input
            ref={inputRef}
            value={newComment}
            onChange={(event) => setNewComment(event.target.value)}
            maxLength={2000}
            enterKeyHint="send"
            placeholder={!userId ? tr('ui.connecte_toi_pour_commenter') : replyTo ? tr('ui.ecrire_une_reponse') : tr('ui.ajouter_un_commentaire')}
            className="min-w-0 flex-1 rounded-2xl bg-white/10 px-4 py-3 text-sm text-white outline-none"
          />
          <button
            type="submit"
            disabled={!canSend}
            aria-label={tr('ui.envoyer_le_commentaire')}
            className="h-12 w-12 shrink-0 rounded-2xl flex items-center justify-center !bg-baaro-gold disabled:opacity-40"
            style={{ color: "#000" }}
          >
            {sending ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
          </button>
        </form>
      </div>
    </div>
  );
}
