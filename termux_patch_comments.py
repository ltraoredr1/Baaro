#!/usr/bin/env python3
import os, subprocess, sys

REPO = os.getcwd()
FILE = os.path.join(REPO, "src/features/feed/FeedTab.jsx")

NEW_BLOCK = r'''
  const loadComments = async (postId) => {
    if (!postId) return;
    try {
      const { data, error, count } = await supabase
        .from("comments")
        .select(
          "id, text, created_at, author_id, profiles:author_id(display_name, handle, avatar_url)",
          { count: "exact" }
        )
        .eq("post_id", postId)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      const rows = (data || []).reverse().map((c) => ({
        id: c.id,
        text: c.text,
        author: c.profiles?.display_name || c.profiles?.handle || "Membre",
        handle: c.profiles?.handle,
        avatar_url: c.profiles?.avatar_url,
        author_id: c.author_id,
        created_at: c.created_at,
      }));
      setCommentsMap((prev) => ({ ...prev, [postId]: rows }));
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId ? { ...p, comments_count: count ?? rows.length } : p
        )
      );
    } catch (err) {
      handleDbError(err, showToast, "Impossible de charger les commentaires");
    }
  };

  const toggleComments = (postId) => {
    const next = !commentOpen[postId];
    setCommentOpen((prev) => ({ ...prev, [postId]: next }));
    if (next) loadComments(postId);
  };

  const sendComment = async (postId) => {
    if (!activeUserId || sendingCommentsRef.current.has(postId)) return;
    const typed = (newCommentText[postId] || "").trim();
    const audio =
      commentRec.blob && commentRec.postId === postId ? commentRec : null;
    if (!typed && !audio) return;

    sendingCommentsRef.current.add(postId);
    setSendingComments(new Set(sendingCommentsRef.current));

    let uploadedVoicePath = null;
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Session expirée");

      let text = typed;
      if (audio) {
        const up = await uploadExternalMedia(
          new File(
            [audio.blob],
            `vocal.${audio.blob.type?.includes("mp4") ? "m4a" : "webm"}`,
            { type: audio.blob.type || "audio/webm" }
          ),
          { folder: "comments", compress: false, maxBytes: MAX_MEDIA_BYTES }
        );
        uploadedVoicePath = up.path;
        text = typed
          ? `🎤 \( {up.url}\n \){typed}`
          : `🎤 ${up.url}`;
      }

      const res = await fetch(`${API_BASE}/api/social`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          action: "comment",
          post_id: postId,
          text,
        }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || !result.ok || !result.comment_id) {
        if (uploadedVoicePath) void discardUploadedMedia(uploadedVoicePath);
        throw new Error(result.error || "Échec commentaire");
      }

      const newComment = {
        id: result.comment_id,
        text,
        author: "Vous",
        author_id: activeUserId,
        created_at: new Date().toISOString(),
      };
      setCommentsMap((prev) => ({
        ...prev,
        [postId]: [...(prev[postId] || []), newComment],
      }));
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? { ...p, comments_count: Number(p.comments_count || 0) + 1 }
            : p
        )
      );
      setNewCommentText((prev) => ({ ...prev, [postId]: "" }));
      if (audio) discardCommentRecording();
      showPointsReward?.(1, "Commentaire");
    } catch (error) {
      if (uploadedVoicePath) void discardUploadedMedia(uploadedVoicePath);
      handleDbError(error, showToast, "Impossible de commenter");
    } finally {
      sendingCommentsRef.current.delete(postId);
      setSendingComments(new Set(sendingCommentsRef.current));
    }
  };

  const handleDeleteComment = async (postId, commentId) => {
    if (!activeUserId) return;
    if (!window.confirm("Supprimer ce commentaire ?")) return;
    try {
      const { data: removed, error } = await supabase
        .from("comments")
        .delete()
        .eq("id", commentId)
        .eq("post_id", postId)
        .select("id");
      if (error || !removed?.length) throw error || new Error("Non autorisé");
      setCommentsMap((prev) => ({
        ...prev,
        [postId]: (prev[postId] || []).filter((c) => c.id !== commentId),
      }));
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? {
                ...p,
                comments_count: Math.max(
                  0,
                  Number(p.comments_count || 0) - 1
                ),
              }
            : p
        )
      );
      showToast("Commentaire supprimé", "success");
    } catch (error) {
      handleDbError(error, showToast, "Suppression impossible");
    }
  };
'''

def run(cmd, check=True):
    print("+", " ".join(cmd))
    return subprocess.run(cmd, cwd=REPO, check=check)

def main():
    if not os.path.isfile(FILE):
        print("Fichier introuvable:", FILE)
        sys.exit(1)

    print("Pull main...")
    run(["git", "pull", "origin", "main"])

    with open(FILE, "r", encoding="utf-8") as f:
        content = f.read()

    start = content.find("  const loadComments = async (postId) => {")
    end = content.find("  const handlePickFiles = (e) => {")

    if start == -1 or end == -1:
        print("Marqueurs non trouvés. Fichier déjà modifié ?")
        sys.exit(1)

    new_content = content[:start] + NEW_BLOCK + "\n" + content[end:]
    with open(FILE, "w", encoding="utf-8") as f:
        f.write(new_content)

    print("Patch appliqué.")
    run(["git", "add", "src/features/feed/FeedTab.jsx"])
    run(["git", "commit", "-m", "fix(comments): posts via /api/social + select enrichi + vocal propre"])
    run(["git", "push", "origin", "main"])
    print("OK — push sur main terminé.")

if __name__ == "__main__":
    main()
