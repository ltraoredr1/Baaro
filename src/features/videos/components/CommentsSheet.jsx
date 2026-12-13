import { useEffect, useRef, useState } from "react";
import { Camera, Loader2, Play, Send, Trash2, X } from "lucide-react";
import { baaroLogo } from "../constants.js";
import { TranslateButton } from "../../../components/TranslateButton.jsx";
import { avatarUrl } from "../../../lib/mediaUrl.js";
import { formatPublished } from "../utils/format.js";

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
  onSend,
  onClose,
  onRetry,
  onLoadOlder,
  onDelete,
  onOpenProfile,
  onOpenReply,
  onReplyWithVideo,
}) {
  const [translations, setTranslations] = useState({});
  const inputRef = useRef(null);
  const endRef = useRef(null);
  const count = total ?? comments.length;
  const lastId = comments[comments.length - 1]?.id;

  // Afficher les plus récents à l'ouverture et après un envoi.
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [lastId]);

  const mention = (handle) => {
    const tag = `@${handle} `;
    setNewComment((current) => (current.includes(tag) ? current : `${tag}${current}`.slice(0, 2000)));
    inputRef.current?.focus();
  };

  const action = "inline-flex items-center gap-1 text-[12px] font-bold text-white/50 hover:text-amber-300";

  return (
    <div className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-sm flex items-end justify-center" onClick={() => onClose()}>
      <div
        role="dialog"
        aria-label="Commentaires"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-xl max-h-[78dvh] bg-zinc-950 text-white rounded-t-3xl border border-white/10 flex flex-col"
      >
        <div className="flex items-center justify-between px-4 py-4 border-b border-white/10">
          <div>
            <h3 className="font-black">Commentaires</h3>
            <p className="text-[11px] text-white/60">{count} commentaire(s)</p>
          </div>
          <button
            type="button"
            aria-label="Fermer"
            onClick={() => onClose()}
            className="h-9 w-9 rounded-full bg-white/10 flex items-center justify-center"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-4">
          {loadError && (
            <div className="rounded-2xl bg-white/5 p-3 text-center text-sm">
              <p>Impossible de charger les commentaires.</p>
              <button type="button" onClick={onRetry} className="mt-2 rounded-lg bg-white px-3 py-1 font-bold text-black">
                Réessayer
              </button>
            </div>
          )}

          {loading && comments.length === 0 ? (
            <div className="flex justify-center py-12">
              <Loader2 size={22} className="animate-spin text-white/60" />
            </div>
          ) : comments.length === 0 && !loadError ? (
            <div className="py-12 text-center text-white/60 text-sm">Aucun commentaire. Sois le premier !</div>
          ) : (
            <>
              {count > comments.length && (
                <button type="button" disabled={loading} onClick={onLoadOlder} className={`${action} w-full justify-center disabled:opacity-50`}>
                  {loading ? "Chargement…" : "Voir les commentaires précédents"}
                </button>
              )}
              {comments.map((comment) => {
                const handle = comment.profiles?.handle?.replace(/^@/, "") || "membre";
                const canDelete = !!userId && (comment.author_id === userId || videoAuthorId === userId);
                return (
                  <div key={comment.id} className="flex gap-2">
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
                        {comment.author_id === videoAuthorId && (
                          <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-white/10 font-bold">Auteur</span>
                        )}
                        <span className="text-[11px] text-white/40">{formatPublished(comment.created_at)}</span>
                      </div>
                      <p className="text-sm text-white/75 whitespace-pre-wrap break-words">
                        {translations[comment.id] || comment.content}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-3">
                        <button type="button" onClick={() => mention(handle)} className={action}>
                          Répondre
                        </button>
                        {onReplyWithVideo && (
                          <button type="button" onClick={() => onReplyWithVideo(comment)} className={action}>
                            <Camera size={12} /> En vidéo
                          </button>
                        )}
                        {comment.has_video_reply && onOpenReply && (
                          <button type="button" onClick={() => onOpenReply(comment)} className={`${action} !text-amber-300`}>
                            <Play size={12} /> Voir la réponse
                          </button>
                        )}
                        {canDelete && (
                          <button type="button" onClick={() => onDelete?.(comment)} className={action} aria-label="Supprimer le commentaire">
                            <Trash2 size={12} />
                          </button>
                        )}
                        {comment.content?.trim() && (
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
              <div ref={endRef} />
            </>
          )}
        </div>

        <form
          className="p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-white/10 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            onSend();
          }}
        >
          <input
            ref={inputRef}
            value={newComment}
            onChange={(event) => setNewComment(event.target.value)}
            maxLength={2000}
            enterKeyHint="send"
            placeholder={userId ? "Ajouter un commentaire…" : "Connecte-toi pour commenter"}
            className="min-w-0 flex-1 rounded-2xl bg-white/10 px-4 py-3 text-sm text-white outline-none"
          />
          <button
            type="submit"
            disabled={sending || !newComment.trim()}
            aria-label="Envoyer le commentaire"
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
