import { useMemo } from "react";
import { supabase } from "../supabaseClient.js";
import { splitMentions } from "../lib/mentionText.js";

/** Texte d'un commentaire : les @pseudo sont cliquables et ouvrent le profil. */
export default function CommentText({ text, onOpenProfile, className = "" }) {
  const parts = useMemo(() => splitMentions(text), [text]);

  const openMention = async (handle) => {
    if (!onOpenProfile) return;
    const { data } = await supabase.from("profiles").select("id").eq("handle", `@${handle}`).maybeSingle();
    if (data?.id) onOpenProfile(data.id);
  };

  return (
    <p className={`whitespace-pre-wrap break-words ${className}`}>
      {parts.map((part, index) =>
        part.type === "mention" && onOpenProfile ? (
          <button key={index} type="button" onClick={() => openMention(part.handle)} className="font-bold text-amber-300">
            {part.value}
          </button>
        ) : (
          <span key={index}>{part.value}</span>
        ),
      )}
    </p>
  );
}
