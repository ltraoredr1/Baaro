import { useCallback, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { useStories } from "../stories/hooks/useStories.js";
import { useStoryViewer } from "../stories/hooks/useStoryViewer.js";
import { StoryViewer } from "../stories/components/StoryViewer.jsx";
import { COLORS } from "../../theme.js";

export function StoriesRail({ id, onOpenProfile }) {
  const setError = useCallback(() => {}, []);
  const data = useStories(id, setError);
  const stories = useMemo(() => data.stories || [], [data.stories]);
  const viewer = useStoryViewer(stories);
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? stories : stories.slice(0, 8);
  if (!id && !stories.length) return null;
  return <section className="stories-rail glass-card rounded-2xl border p-3" aria-label="Stories">
    <div className="mb-2 flex items-center justify-between"><strong className="text-sm" style={{ color: COLORS.ivory }}>Stories</strong>{stories.length > 8 && <button type="button" onClick={() => setExpanded((value) => !value)} className="text-xs font-bold" style={{ color: COLORS.gold }}>{expanded ? "Réduire" : "Tout voir"}</button>}</div>
    <div className="no-scrollbar flex gap-3 overflow-x-auto pb-1">
      {id && <button type="button" className="stories-rail-item shrink-0" onClick={() => window.dispatchEvent(new CustomEvent("baaro:open-create-story"))}><span className="stories-rail-ring stories-rail-create"><Plus size={19} /></span><span>Votre story</span></button>}
      {visible.map((story, index) => <button type="button" key={story.id} className="stories-rail-item shrink-0" onClick={() => viewer.open(index)}>{story.media_url ? (story.media_type === "video" ? <video src={story.media_url} className="stories-rail-ring object-cover" muted playsInline autoPlay loop preload="metadata" aria-label="Aperçu vidéo de la story" /> : <img src={story.media_url} alt="" className="stories-rail-ring object-cover" />) : <span className="stories-rail-ring stories-rail-text">{story.caption?.slice(0, 1) || "✦"}</span>}<span>{story.author_id === id ? "Vous" : (story.profiles?.display_name || "Membre").slice(0, 12)}</span></button>)}
    </div>
    <StoryViewer stories={stories} userId={id} viewer={viewer} counts={{}} readOnly onOpenProfile={onOpenProfile} />
  </section>;
}
export default StoriesRail;
