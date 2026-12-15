/**
 * Range une liste chronologique en fils : chaque commentaire racine est suivi
 * de ses réponses. Un seul niveau d'indentation à l'écran (depth 0 ou 1).
 * Une réponse dont le parent n'est pas chargé reste affichée à la racine.
 */
export function orderThreads(list = []) {
  const byId = new Map(list.map((item) => [item.id, item]));
  const children = new Map();
  const roots = [];

  for (const item of list) {
    const parentId = item.parent_comment_id;
    if (parentId && parentId !== item.id && byId.has(parentId)) {
      if (!children.has(parentId)) children.set(parentId, []);
      children.get(parentId).push(item);
    } else {
      roots.push(item);
    }
  }

  const seen = new Set();
  const collect = (item, bucket) => {
    if (seen.has(item.id)) return;
    seen.add(item.id);
    bucket.push(item);
    for (const child of children.get(item.id) || []) collect(child, bucket);
  };

  const out = [];
  const addThread = (root) => {
    const thread = [];
    collect(root, thread);
    if (!thread.length) return;
    const [first, ...replies] = thread;
    out.push({ ...first, depth: 0, parent: null });
    replies
      .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
      .forEach((reply) =>
        out.push({ ...reply, depth: 1, parent: byId.get(reply.parent_comment_id) || null }),
      );
  };

  roots.forEach(addThread);
  list.forEach(addThread); // données cycliques : rien ne disparaît
  return out;
}
