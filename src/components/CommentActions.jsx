import { useState } from "react";
import { Flag, Heart } from "lucide-react";
import { supabase } from "../supabaseClient.js";
import { useToast } from "./ToastContext.jsx";

const REASONS = ["Spam ou arnaque", "Harcèlement ou haine", "Contenu inapproprié", "Fausse information", "Autre"];

/** J'aime et signalement d'un commentaire (publication ou vidéo). */
export default function CommentActions({ kind, comment, userId, likes }) {
  const { showToast } = useToast();
  const [choosing, setChoosing] = useState(false);
  const [sending, setSending] = useState(false);
  const liked = likes.isLiked(comment);
  const count = likes.countOf(comment);

  const report = async (reason) => {
    if (sending) return;
    setSending(true);
    const { error } = await supabase.from("comment_reports").insert({
      [kind === "video" ? "video_comment_id" : "comment_id"]: comment.id,
      reporter_id: userId,
      reason,
    });
    setSending(false);
    if (error && error.code !== "23505") {
      showToast("Signalement impossible. Réessaie.", "error");
      return;
    }
    setChoosing(false);
    showToast(error ? "Tu as déjà signalé ce commentaire." : "Signalement envoyé.", "success");
  };

  return (
    <>
      <button
        type="button"
        onClick={() => likes.toggle(comment)}
        aria-pressed={liked}
        aria-label={liked ? "Retirer mon j'aime" : "J'aime ce commentaire"}
        className={`inline-flex items-center gap-1 text-[11px] font-bold ${liked ? "text-red-400" : "opacity-60 hover:opacity-100"}`}
      >
        <Heart size={13} fill={liked ? "currentColor" : "none"} />
        {count > 0 && <span>{count}</span>}
      </button>
      {userId && comment.author_id !== userId && (
        <button
          type="button"
          onClick={() => setChoosing((value) => !value)}
          aria-expanded={choosing}
          aria-label="Signaler le commentaire"
          className="inline-flex items-center opacity-50 hover:opacity-100"
        >
          <Flag size={12} />
        </button>
      )}
      {choosing && (
        <div className="basis-full flex flex-wrap gap-1.5" role="group" aria-label="Motif du signalement">
          {REASONS.map((reason) => (
            <button
              key={reason}
              type="button"
              disabled={sending}
              onClick={() => report(reason)}
              className="rounded-full border border-white/20 bg-white/5 px-2.5 py-1 text-[11px] disabled:opacity-50"
            >
              {reason}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
