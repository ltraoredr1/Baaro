/** Regroupe les stories du fil par auteur, en gardant l’ordre de priorité reçu. */
export function groupStoriesByAuthor(stories = []) {
  const groups = new Map();

  for (const story of Array.isArray(stories) ? stories : []) {
    if (!story?.id) continue;
    const authorKey = story.author_id || `story:${story.id}`;
    let group = groups.get(authorKey);
    if (!group) {
      group = { authorId: story.author_id || null, stories: [] };
      groups.set(authorKey, group);
    }
    group.stories.push(story);
  }

  let startIndex = 0;
  return [...groups.values()].map((group) => {
    const result = {
      ...group,
      preview: group.stories[0],
      startIndex,
    };
    startIndex += group.stories.length;
    return result;
  });
}

export function flattenStoryGroups(groups = []) {
  return groups.flatMap((group) => group.stories);
}

/** Ordre de lecture : auteur par auteur, du plus ancien au plus récent. */
export function orderForViewing(groups = []) {
  const time = (s) => Date.parse(s.publish_at || s.created_at || 0) || 0;
  let startIndex = 0;
  return groups.map((group) => {
    const stories = [...group.stories].sort((a, b) => time(a) - time(b));
    const result = { ...group, stories, startIndex };
    startIndex += stories.length;
    return result;
  });
}

/** Index de la première story non vue de l'auteur (sinon sa première). */
export function firstUnseenIndex(group, seen) {
  const offset = group.stories.findIndex((s) => !seen?.has(s.id));
  return group.startIndex + Math.max(0, offset);
}
