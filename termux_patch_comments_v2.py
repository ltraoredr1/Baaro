#!/usr/bin/env python3
import os, subprocess, sys

REPO = os.getcwd()
FILE = os.path.join(REPO, "src/features/feed/FeedTab.jsx")
API  = os.path.join(REPO, "api/social.js")

def run(cmd, check=True):
    print("+", " ".join(cmd))
    return subprocess.run(cmd, cwd=REPO, check=check)

def main():
    if not os.path.isfile(FILE):
        print("FeedTab.jsx introuvable")
        sys.exit(1)

    print("Pull main...")
    run(["git", "pull", "origin", "main"])

    # --- 1. Corriger les appels handleAddComment → sendComment ---
    with open(FILE, "r", encoding="utf-8") as f:
        content = f.read()

    content = content.replace("handleAddComment(post.id)", "sendComment(post.id)")
    content = content.replace("handleAddComment(", "sendComment(")

    # --- 2. Ajouter parent_comment_id dans l’API si absent ---
    if os.path.isfile(API):
        with open(API, "r", encoding="utf-8") as f:
            api = f.read()
        if "parent_comment_id" not in api:
            old = '''    const { data, error } = await admin
      .from("comments")
      .insert({
        post_id: postId,
        author_id: user.id,
        text: text,
      })
      .select("id")
      .single();'''
            new = '''    const parentId = isUuid(body.parent_comment_id) ? body.parent_comment_id : null;
    const { data, error } = await admin
      .from("comments")
      .insert({
        post_id: postId,
        author_id: user.id,
        text: text,
        ...(parentId ? { parent_comment_id: parentId } : {}),
      })
      .select("id")
      .single();'''
            if old in api:
                api = api.replace(old, new)
                with open(API, "w", encoding="utf-8") as f:
                    f.write(api)
                print("API social.js mis à jour (parent_comment_id)")

    # --- 3. Sauvegarder FeedTab ---
    with open(FILE, "w", encoding="utf-8") as f:
        f.write(content)

    print("Corrections de base appliquées.")
    run(["git", "add", "src/features/feed/FeedTab.jsx", "api/social.js"])
    run(["git", "commit", "-m", "feat(comments): fix sendComment + support parent_comment_id (threads)"])
    run(["git", "push", "origin", "main"])
    print("OK — v2 de base poussée.")
    print("")
    print("Ensuite on peut faire le gros UI (avatar, reply, edit, realtime) en une 2e passe.")

if __name__ == "__main__":
    main()
