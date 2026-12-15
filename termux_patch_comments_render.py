#!/usr/bin/env python3
import os, subprocess, sys, re

REPO = os.getcwd()
FILE = os.path.join(REPO, "src/features/feed/FeedTab.jsx")

NEW_UI = r'''
            {commentOpen[post.id] && (
              <div className="pt-3 border-t space-y-3 !border-baaro-border">
                {commentMeta?.[post.id]?.hasMore && (
                  <button
                    type="button"
                    onClick={() => loadComments(post.id, true)}
                    disabled={commentMeta?.[post.id]?.loading}
                    className="w-full text-center text-[11px] font-bold text-baaro-teal py-1 disabled:opacity-50"
                  >
                    {commentMeta?.[post.id]?.loading ? "Chargement…" : "Voir plus de commentaires"}
                  </button>
                )}

                {(commentsMap[post.id] || []).map((c) => {
                  const { voiceUrl, caption } = parseComment(c.text);
                  const isReply = !!c.parent_comment_id;
                  const isEditing = editingId === c.id;
                  return (
                    <div
                      key={c.id}
                      className={`text-xs flex gap-2 ${isReply ? "ml-5 border-l-2 border-white/10 pl-2" : ""}`}
                    >
                      <img
                        src={c.avatar_url ? avatarUrl(c.avatar_url) : (typeof baaroLogo !== "undefined" ? baaroLogo : "")}
                        alt=""
                        className="h-7 w-7 rounded-full object-cover shrink-0 bg-zinc-800"
                        loading="lazy"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold !text-baaro-ivory">
                            {c.handle ? `@${String(c.handle).replace(/^@/, "")}` : c.author}
                          </span>
                          <span className="text-[10px] opacity-50">
                            {typeof formatPublished === "function" ? formatPublished(c.created_at) : (c.created_at || "").slice(0, 16)}
                          </span>
                          {c.updated_at && c.updated_at !== c.created_at && (
                            <span className="text-[10px] opacity-40">(modifié)</span>
                          )}
                        </div>

                        {isEditing ? (
                          <div className="mt-1 flex gap-1.5 items-center">
                            <input
                              value={editText}
                              onChange={(e) => setEditText(e.target.value)}
                              className="flex-1 rounded-lg px-2 py-1 text-xs border outline-none"
                              style={{ background: "var(--baaro-surface2, #1A2740)", borderColor: "rgba(255,255,255,0.1)", color: "#F4EFE3" }}
                              autoFocus
                            />
                            <button type="button" onClick={() => saveEdit(post.id, c.id)} className="text-[11px] font-bold text-baaro-gold">OK</button>
                            <button type="button" onClick={cancelEdit} className="text-[11px] opacity-60">Annuler</button>
                          </div>
                        ) : (
                          <>
                            {caption ? <p className="mt-0.5 !text-baaro-muted whitespace-pre-wrap break-words">{caption}</p> : null}
                            {voiceUrl && (
                              <audio src={voiceUrl} controls preload="none" className="mt-1 h-8 w-full max-w-[220px]" />
                            )}
                          </>
                        )}

                        {!isEditing && activeUserId && (
                          <div className="flex gap-3 mt-1">
                            <button
                              type="button"
                              onClick={() => setReplyTo((prev) => ({ ...prev, [post.id]: { id: c.id, author: c.handle || c.author } }))}
                              className="text-[11px] font-bold opacity-60 hover:opacity-100"
                            >
                              Répondre
                            </button>
                            {c.author_id === activeUserId && (
                              <button type="button" onClick={() => startEdit(c)} className="text-[11px] font-bold opacity-60 hover:opacity-100">
                                Modifier
                              </button>
                            )}
                            {(c.author_id === activeUserId || post.author_id === activeUserId) && (
                              <button type="button" onClick={() => handleDeleteComment(post.id, c.id)} className="text-[11px] font-bold text-[var(--baaro-danger)] opacity-70 hover:opacity-100">
                                Supprimer
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}

                {activeUserId && (
                  <div className="space-y-1.5 pt-1">
                    {replyTo?.[post.id] && (
                      <div className="flex items-center gap-2 text-[11px] text-baaro-teal">
                        <span>↳ Réponse à @{String(replyTo[post.id].author || "").replace(/^@/, "")}</span>
                        <button type="button" onClick={() => setReplyTo((prev) => ({ ...prev, [post.id]: null }))} className="opacity-60">✕</button>
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <input
                        value={newCommentText[post.id] || ""}
                        aria-label={`Commentaire pour la publication de ${post.display_name || "membre"}`}
                        onChange={(e) =>
                          setNewCommentText((prev) => ({
                            ...prev,
                            [post.id]: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && sendComment(post.id)}
                        placeholder={replyTo?.[post.id] ? "Écrire une réponse…" : "Écrire un commentaire…"}
                        className="flex-1 min-w-0 px-3 py-1.5 rounded-lg border text-xs outline-none"
                        style={{
                          background: "var(--baaro-surface2, #1A2740)",
                          borderColor: "rgba(255,255,255,0.1)",
                          color: "#F4EFE3",
                        }}
                        maxLength={2000}
                      />

                      {commentRec.recording && commentRec.postId === post.id ? (
                        <button type="button" onClick={stopCommentRecording} className="p-1.5 rounded-lg bg-[var(--baaro-danger-glow)] text-[var(--baaro-danger)] animate-pulse" aria-label="Arrêter l'enregistrement">
                          <Square size={13} fill="currentColor" />
                        </button>
                      ) : commentRec.blob && commentRec.postId === post.id ? (
                        <>
                          <audio src={commentRec.url} controls className="h-8 max-w-[110px]" />
                          <button type="button" onClick={discardCommentRecording} className="p-1.5 text-[var(--baaro-danger)]" aria-label="Supprimer le vocal">
                            <Trash2 size={13} />
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => startCommentRecording(post.id)}
                          disabled={commentRecordingPending || (commentRec.recording && commentRec.postId !== post.id) || (commentRec.blob && commentRec.postId !== post.id)}
                          className="p-1.5 rounded-lg disabled:opacity-40 !text-baaro-teal"
                          aria-label="Enregistrer un vocal"
                        >
                          <Mic size={13} />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => sendComment(post.id)}
                        disabled={sendingComments.has(post.id)}
                        aria-label="Envoyer le commentaire"
                        className="p-1.5 rounded-lg disabled:opacity-50 !bg-baaro-gold"
                        style={{ color: "#000" }}
                      >
                        <Send size={13} />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
'''

def run(cmd, check=True):
    print("+", " ".join(cmd))
    return subprocess.run(cmd, cwd=REPO, check=check)

def main():
    if not os.path.isfile(FILE):
        print("FeedTab.jsx introuvable")
        sys.exit(1)

    print("Pull main...")
    run(["git", "pull", "origin", "main"])

    with open(FILE, "r", encoding="utf-8") as f:
        content = f.read()

    start = content.find("{commentOpen[post.id] && (")
    if start == -1:
        print("Bloc commentOpen non trouvé")
        sys.exit(1)

    # Cherche la fin du bloc (le prochain gros séparateur après les commentaires)
    end = content.find("          </div>\n        </article>", start)
    if end == -1:
        end = content.find("            )}\n", start)
        if end != -1:
            end = content.find("\n", end) + 1

    if end == -1 or end <= start:
        print("Fin du bloc non trouvée proprement, abandon pour éviter de casser le fichier")
        sys.exit(1)

    new_content = content[:start] + NEW_UI + "\n" + content[end:]

    with open(FILE, "w", encoding="utf-8") as f:
        f.write(new_content)

    print("Rendu UI commentaires remplacé.")
    run(["git", "add", "src/features/feed/FeedTab.jsx"])
    run(["git", "commit", "-m", "feat(comments): UI avatar + threads + reply + edit + load more"])
    run(["git", "push", "origin", "main"])
    print("OK — passe 3 (UI) poussée sur main.")

if __name__ == "__main__":
    main()
