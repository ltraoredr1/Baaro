import { useEffect, useState } from "react";
import { X, Eye, Heart, Repeat2 } from "lucide-react";
import { supabase } from "../supabaseClient.js";
import { COLORS } from "../theme.js";
import { useTranslation } from "react-i18next";

// Messages d'erreur des fonctions Supabase, en français
function friendlyError(error) {
  const text = String(error?.message || "");
  if (text.includes("AUTH_REQUIRED")) return "Connecte-toi pour voir cette liste.";
  if (text.includes("ACCESS_DENIED")) return "Accès réservé au propriétaire.";
  return text || "Impossible de charger la liste.";
}

const RPCS = {
  storyViews: "get_story_viewers",
  storyLikes: "get_story_reactors",
  videoViews: "get_video_viewers",
  videoLikes: "get_video_likers",
  postViews: "get_post_viewers",
  postLikes: "get_post_likers",
};

export function EngagementList({ type, targetId, ownerId, viewerId, onClose }) {
  const { t: tr } = useTranslation();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    if (!targetId || !ownerId || ownerId !== viewerId) {
      setLoading(false);
      setError("Accès réservé au propriétaire");
      return undefined;
    }
    (async () => {
      setLoading(true);
      setError("");

      // Reposts : lecture directe de post_reposts (pas de RPC dédiée)
      if (type === "postReposts") {
        const { data, error: repostError } = await supabase
          .from("post_reposts")
          .select(
            "user_id, created_at, profiles:user_id (display_name, handle, flag, avatar_url)"
          )
          .eq("post_id", targetId)
          .order("created_at", { ascending: false });
        if (!active) return;
        if (repostError) {
          setError(friendlyError(repostError));
        } else {
          setRows(
            (data || []).map((r) => ({
              user_id: r.user_id,
              created_at: r.created_at,
              ...(r.profiles || {}),
            }))
          );
        }
        setLoading(false);
        return;
      }

      const rpc = RPCS[type];
      if (!rpc) {
        setError("Type inconnu");
        setLoading(false);
        return;
      }
      const argName = type.startsWith("story")
        ? "p_story_id"
        : type.startsWith("video")
        ? "p_video_id"
        : "p_post_id";
      const { data, error: rpcError } = await supabase.rpc(rpc, { [argName]: targetId });
      if (!active) return;
      if (rpcError) setError(friendlyError(rpcError));
      else setRows(data || []);
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [type, targetId, ownerId, viewerId]);

  const isViews = type.toLowerCase().includes("views");
  const isReposts = type === "postReposts";
  const title = isViews
    ? "Personnes qui ont vu"
    : isReposts
    ? "Personnes qui ont republié"
    : "Personnes qui ont aimé";

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/70 backdrop-blur-sm flex items-center justify-center p-3"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md max-h-[78dvh] rounded-3xl border overflow-hidden"
        className="!bg-baaro-surface !border-baaro-border-gold !text-baaro-ivory"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between px-4 py-4 border-b"
          className="!border-baaro-border"
        >
          <div className="flex items-center gap-2 font-black">
            <span
              className="h-9 w-9 rounded-full flex items-center justify-center"
              className="!bg-baaro-surface2"
            >
              {isViews ? <Eye size={17} /> : isReposts ? <Repeat2 size={17} /> : <Heart size={17} />}
            </span>
            {title}
          </div>
          <button aria-label={tr('ui.fermer')} title={tr('ui.fermer')}
            onClick={onClose}
            className="h-9 w-9 rounded-full flex items-center justify-center hover:bg-white/10"
          >
            <X size={18} />
          </button>
        </div>
        <div className="overflow-y-auto p-3 space-y-2">
          {loading && (
            <p className="text-sm p-4 !text-baaro-muted" >
              Chargement…
            </p>
          )}
          {!loading && error && <p className="text-sm p-4 text-red-300">{error}</p>}
          {!loading && !error && !rows.length && (
            <p className="text-sm p-4 !text-baaro-muted" >
              Aucune personne pour le moment.
            </p>
          )}
          {!loading &&
            !error &&
            rows.map((row) => (
              <div
                key={`${row.viewer_id || row.user_id}-${
                  row.viewed_at || row.created_at || row.reaction || "x"
                }`}
                className="flex items-center gap-3 rounded-2xl border p-2.5"
                className="!border-baaro-border !bg-baaro-surface2"
              >
                <div
                  className="h-10 w-10 rounded-full overflow-hidden border flex items-center justify-center shrink-0"
                  className="!border-baaro-border-gold"
                >
                  {row.avatar_url ? (
                    <img src={row.avatar_url} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="!text-baaro-gold">{row.display_name?.charAt(0) || "?"}</span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-sm truncate">
                    {row.display_name || "Membre BAARO"}
                  </div>
                  <div className="text-[12px] truncate !text-baaro-muted" >
                    @{String(row.handle || "membre").replace(/^@/, "")}
                  </div>
                </div>
                {row.flag && <span>{row.flag}</span>}
                {row.reaction && <span className="text-lg">{row.reaction}</span>}
                {(row.viewed_at || row.created_at) && (
                  <span className="text-[11px] shrink-0 !text-baaro-muted" >
                    {new Date(row.viewed_at || row.created_at).toLocaleString("fr-FR", {
                      day: "2-digit",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                )}
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}
