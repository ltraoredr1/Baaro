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
