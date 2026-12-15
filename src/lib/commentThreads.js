/**
 * Range les commentaires en fils imbriqués.
 * Les réponses dont le parent n'est pas chargé restent visibles à la racine.
 * Les cycles ou doublons éventuels ne peuvent pas faire disparaître une ligne.
 */
export function orderThreads(list = [], { sort = "recent" } = {}) {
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

  const compareDate = (a, b) =>
    String(a.created_at || "").localeCompare(String(b.created_at || ""));
  for (const replies of children.values()) replies.sort(compareDate);

  const threads = [];
  const seen = new Set();

  const addThread = (root) => {
    const thread = [];
    const visit = (item, depth, parent, path) => {
      if (!item?.id || seen.has(item.id) || path.has(item.id)) return;
      seen.add(item.id);
      const nextPath = new Set(path);
      nextPath.add(item.id);
      thread.push({ ...item, depth, parent: parent || null });
      for (const child of children.get(item.id) || []) {
        visit(child, depth + 1, item, nextPath);
      }
    };

    visit(root, 0, null, new Set());
    if (thread.length) threads.push(thread);
  };

  roots.forEach(addThread);
  // Récupère aussi les lignes isolées par des données cycliques.
  list.forEach((item) => {
    if (!seen.has(item.id)) addThread(item);
  });

  const likes = (thread) => Number(thread[0].likes_count) || 0;
  const pinned = (thread) => (thread[0].is_pinned ? 1 : 0);
  return threads
    .map((thread, index) => ({ thread, index }))
    .sort((a, b) =>
      pinned(b.thread) - pinned(a.thread) ||
      (sort === "top" ? likes(b.thread) - likes(a.thread) : 0) ||
      a.index - b.index)
    .flatMap(({ thread }) => thread);
}
