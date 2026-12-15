#!/usr/bin/env python3
import os, subprocess, sys, re

REPO = os.getcwd()
FILE = os.path.join(REPO, "src/features/feed/FeedTab.jsx")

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

    # === 1. Ajouter les états manquants juste après les états commentaires existants ===
    if "const [replyTo, setReplyTo]" not in content:
        # On cherche un ancre stable
        anchor = "const [newCommentText, setNewCommentText] = useState({});"
        if anchor in content:
            extra = '''
  const [replyTo, setReplyTo] = useState({});
  const [editingId, setEditingId] = useState(null);
  const [editText, setEditText] = useState("");
  const [commentMeta, setCommentMeta] = useState({});
  const commentsChannelRef = useRef({});
'''
            content = content.replace(anchor, anchor + extra)
            print("États reply/edit/meta ajoutés")

    # === 2. Améliorer loadComments (pagination + meta) ===
    old_load = re.search(
        r"const loadComments = async \(postId\) => \{.*?\n  \};",
        content,
        re.DOTALL
    )
    if old_load:
        new_load = '''const loadComments = async (postId, older = false) => {
    if (!postId) return;
    setCommentMeta((prev) => ({ ...prev, [postId]: { ...(prev[postId] || {}), loading: true } }));
    try {
      const currentLen = (commentsMap[postId] || []).length;
      const limit = older ? currentLen + 40 : 40;
      const { data, error, count } = await supabase
        .from("comments")
        .select(
          "id, text, created_at, updated_at, parent_comment_id, author_id, profiles:author_id(display_name, handle, avatar_url)",
          { count: "exact" }
        )
        .eq("post_id", postId)
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) throw error;
      const rows = (data || []).reverse().map((c) => ({
        id: c.id,
        text: c.text,
        author: c.profiles?.display_name || c.profiles?.handle || "Membre",
        handle: c.profiles?.handle,
        avatar_url: c.profiles?.avatar_url,
        author_id: c.author_id,
        created_at: c.created_at,
        updated_at: c.updated_at,
        parent_comment_id: c.parent_comment_id || null,
      }));
      setCommentsMap((prev) => ({ ...prev, [postId]: rows }));
      setCommentMeta((prev) => ({
        ...prev,
        [postId]: { total: count ?? rows.length, hasMore: (count || 0) > rows.length, loading: false },
      }));
      setPosts((prev) =>
        prev.map((p) => (p.id === postId ? { ...p, comments_count: count ?? rows.length } : p))
      );
    } catch (err) {
      handleDbError(err, showToast, "Impossible de charger les commentaires");
      setCommentMeta((prev) => ({ ...prev, [postId]: { ...(prev[postId] || {}), loading: false } }));
    }
  };'''
        content = content[:old_load.start()] + new_load + content[old_load.end():]
        print("loadComments amélioré")

    # === 3. Améliorer toggleComments (realtime) ===
    old_toggle = re.search(
        r"const toggleComments = \(postId\) => \{.*?\n  \};",
        content,
        re.DOTALL
    )
    if old_toggle:
        new_toggle = '''const toggleComments = (postId) => {
    const next = !commentOpen[postId];
    setCommentOpen((prev) => ({ ...prev, [postId]: next }));
    if (next) {
      loadComments(postId);
      if (!commentsChannelRef.current[postId]) {
        const ch = supabase
          .channel(`comments:${postId}`)
          .on("postgres_changes", { event: "*", schema: "public", table: "comments", filter: `post_id=eq.${postId}` }, () => loadComments(postId))
          .subscribe();
        commentsChannelRef.current[postId] = ch;
      }
    }
  };'''
        content = content[:old_toggle.start()] + new_toggle + content[old_toggle.end():]
        print("toggleComments + realtime ajouté")

    # === 4. Améliorer sendComment (support reply) ===
    if "body.parent_comment_id" not in content and "parent_comment_id = replyTo" not in content:
        content = content.replace(
            'body: JSON.stringify({\n          action: "comment",\n          post_id: postId,\n          text,\n        }),',
            '''body: JSON.stringify({
          action: "comment",
          post_id: postId,
          text,
          ...(replyTo[postId]?.id ? { parent_comment_id: replyTo[postId].id } : {}),
        }),'''
        )
        # nettoyer reply après envoi
        content = content.replace(
            'setNewCommentText((prev) => ({ ...prev, [postId]: "" }));',
            '''setNewCommentText((prev) => ({ ...prev, [postId]: "" }));
      setReplyTo((prev) => ({ ...prev, [postId]: null }));'''
        )
        print("sendComment support reply ajouté")

    # === 5. Ajouter fonctions edit ===
    if "const startEdit = " not in content:
        edit_funcs = '''
  const startEdit = (c) => {
    setEditingId(c.id);
    setEditText((c.text || "").replace(/^🎤 https?:\\/\\/\\S+\\n?/, ""));
  };
  const cancelEdit = () => { setEditingId(null); setEditText(""); };
  const saveEdit = async (postId, commentId) => {
    const text = editText.trim();
    if (!text) return;
    try {
      const { error } = await supabase.from("comments").update({ text, updated_at: new Date().toISOString() }).eq("id", commentId).eq("author_id", activeUserId);
      if (error) throw error;
      setEditingId(null); setEditText("");
      await loadComments(postId);
      showToast("Commentaire modifié", "success");
    } catch (error) {
      handleDbError(error, showToast, "Modification impossible");
    }
  };
'''
        # Insérer avant handleDeleteComment
        pos = content.find("  const handleDeleteComment = async")
        if pos != -1:
            content = content[:pos] + edit_funcs + content[pos:]
            print("Fonctions edit ajoutées")

    with open(FILE, "w", encoding="utf-8") as f:
        f.write(content)

    print("Logique UI prête.")
    run(["git", "add", "src/features/feed/FeedTab.jsx"])
    run(["git", "commit", "-m", "feat(comments): load more + realtime + reply + edit"])
    run(["git", "push", "origin", "main"])
    print("OK — passe 2 logique poussée.")
    print("Prochaine étape : rendu UI (avatar + boutons reply/edit) si tu veux.")

if __name__ == "__main__":
    main()
