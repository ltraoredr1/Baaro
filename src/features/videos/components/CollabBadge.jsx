import { Clapperboard, GitBranch, MessageCircleReply, Split } from "lucide-react";

/**
 * Badge collab sur une VideoCard (Stitch / Duo / Reply).
 */
export default function CollabBadge({ video }) {
  if (!video) return null;

  const mode = video.collab_mode;
  if (!mode) return null;

  const map = {
    stitch: {
      label: "STITCH",
      icon: GitBranch,
      className: "text-cyan-300 border-cyan-400/30 bg-cyan-400/10",
    },
    duo: {
      label: "DUO",
      icon: Split,
      className: "text-violet-300 border-violet-400/30 bg-violet-400/10",
    },
    reply: {
      label: "RÉPONSE",
      icon: MessageCircleReply,
      className: "text-amber-300 border-amber-400/30 bg-amber-400/10",
    },
  };

  const cfg = map[mode] || {
    label: mode.toUpperCase(),
    icon: Clapperboard,
    className: "text-white/70 border-white/20 bg-black/20",
  };
  const Icon = cfg.icon;
  const sourceId = video.source_video_id || video.reply_to_video_id;

  // Ouvre la vidéo d'origine par le même chemin qu'un lien partagé.
  const openSource = () => {
    const url = new URL(window.location.href);
    url.searchParams.set("video", String(sourceId));
    window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
    window.dispatchEvent(new CustomEvent("baaro:open-shared-link", { detail: { search: url.search } }));
  };

  return (
    <button
      type="button"
      disabled={!sourceId}
      aria-label={sourceId ? `${cfg.label} : voir la vidéo d'origine` : cfg.label}
      onClick={(e) => {
        e.stopPropagation();
        openSource();
      }}
      // Sous la mention REPOST quand les deux sont présentes.
      className={`absolute ${video.is_repost ? "top-40" : "top-28"} left-4 z-20 px-3 py-1.5 rounded-full border text-[11px] font-black flex items-center gap-1.5 ${cfg.className}`}
    >
      <Icon size={12} />
      {cfg.label}
      {sourceId && <span className="font-bold opacity-80">· Voir la source</span>}
    </button>
  );
}
