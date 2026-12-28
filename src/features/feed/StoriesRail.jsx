import { useCallback, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Plus } from "lucide-react";
import { useStories } from "../stories/hooks/useStories.js";
import { useStoryViewer } from "../stories/hooks/useStoryViewer.js";
import { useStoryActions } from "../stories/hooks/useStoryActions.js";
import { recordStoryView } from "../stories/api/storiesApi.js";
import { StoryViewer } from "../stories/components/StoryViewer.jsx";
import { COLORS } from "../../theme.js";
import { firstUnseenIndex, flattenStoryGroups, groupStoriesByAuthor, orderForViewing } from "./storyRailUtils.js";

const VISIBLE_AUTHOR_LIMIT = 8;

function storyAuthorLabel(story, userId) {
  if (userId && story.author_id === userId) return "Vous";
  const profile = story.profiles || {};
  return String(profile.display_name || profile.handle || "Membre").slice(0, 12);
}

export function StoriesRail({ id, onOpenProfile }) {
  const [error, setError] = useState("");
  const setStoryError = useCallback((message) => setError(message || ""), []);
  const activeUserIdRef = useRef(id);
  activeUserIdRef.current = id;
  const data = useStories(id, setStoryError);
  const stories = data.stories || [];
  const groups = useMemo(() => orderForViewing(groupStoriesByAuthor(stories)), [stories]);
  const viewerStories = useMemo(() => flattenStoryGroups(groups), [groups]);
  const viewer = useStoryViewer(viewerStories, async (story) => {
    if (id && story?.id && story.author_id !== id) {
      const recorded = await recordStoryView(story.id, id);
      if (recorded && activeUserIdRef.current === id) data.markSeen(story.id);
    }
  });
  const actions = useStoryActions({
    userId: id,
    toggleReaction: data.toggleReaction,
    removeStory: data.removeStory,
    getMyReaction: (story) => data.myReactions?.get(story.id) ?? null,
  });
  const [expanded, setExpanded] = useState(false);
  const visibleGroups = expanded ? groups : groups.slice(0, VISIBLE_AUTHOR_LIMIT);

  if (!id && !stories.length && !data.loading) return null;

  return (
    <section
      className="stories-rail glass-card rounded-2xl border p-3"
      aria-label="Stories"
    >
      <div className="mb-2 flex items-center justify-between">
        <strong className="text-sm" style={{ color: COLORS.ivory }}>Stories</strong>
        {groups.length > VISIBLE_AUTHOR_LIMIT && (
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            className="text-xs font-bold"
            style={{ color: COLORS.gold }}
            aria-expanded={expanded}
          >
            {expanded ? "Réduire" : "Tout voir"}
          </button>
        )}
      </div>

      {data.loading && !stories.length && (
        <p role="status" className="py-2 text-xs" style={{ color: COLORS.muted }}>
          Chargement des stories…
        </p>
      )}

      {error && (
        <div className="flex items-center justify-between gap-2 py-2" role="alert">
          <span className="text-xs" style={{ color: COLORS.muted }}>
            Stories indisponibles pour le moment.
          </span>
          <button
            type="button"
            onClick={() => {
              setError("");
              data.reload(true);
            }}
            className="text-xs font-bold"
            style={{ color: COLORS.gold }}
          >
            Réessayer
          </button>
        </div>
      )}

      <div className="no-scrollbar flex gap-3 overflow-x-auto pb-1">
        {id && (
          <button
            type="button"
            className="stories-rail-item shrink-0"
            onClick={() => window.dispatchEvent(new CustomEvent("baaro:open-create-story"))}
            aria-label="Créer votre story"
          >
            <span className="stories-rail-ring stories-rail-create"><Plus size={19} /></span>
            <span>Votre story</span>
          </button>
        )}

        {visibleGroups.map((group) => {
          const story = group.preview;
          const unseen = story.author_id !== id && group.stories.some((s) => !data.seenIds.has(s.id));
          const ring = { outline: `2px solid ${unseen ? COLORS.gold : "transparent"}`, outlineOffset: "2px" };
          const label = storyAuthorLabel(story, id);
          const authorStories = group.stories.length;
          return (
            <button
              type="button"
              key={group.authorId || story.id}
              className="stories-rail-item shrink-0"
              onClick={() => viewer.open(firstUnseenIndex(group, data.seenIds))}
              aria-label={`Ouvrir les stories de ${label}${authorStories > 1 ? `, ${authorStories} stories` : ""}`}
            >
              <span className="rounded-full" style={ring}>
              {story.media_url ? (
                story.media_type === "video" ? (
                  <video
                    src={story.media_url}
                    className="stories-rail-ring object-cover"
                    muted
                    playsInline
                    preload="metadata"
                    aria-hidden="true"
                  />
                ) : (
                  <img src={story.media_url} alt="" loading="lazy" decoding="async" className="stories-rail-ring object-cover" />
                )
              ) : (
                <span className="stories-rail-ring stories-rail-text">
                  {story.caption?.slice(0, 1) || "✦"}
                </span>
              )}
              </span>
              <span>{label}</span>
              {authorStories > 1 && <span className="sr-only">{authorStories} stories</span>}
            </button>
          );
        })}
      </div>

      {createPortal(
        <StoryViewer
          stories={viewerStories}
          userId={id}
          viewer={viewer}
          counts={data.counts}
          actions={actions}
          reactionsOnly
          onOpenProfile={onOpenProfile}
        />,
        document.body
      )}
    </section>
  );
}

export default StoriesRail;
