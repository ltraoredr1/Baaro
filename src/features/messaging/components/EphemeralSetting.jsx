/**
 * Messages éphémères : réglage commun aux deux personnes de la discussion.
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../../supabaseClient.js";
import { updateConversationSettings } from "../lib/chatFeatures.js";

export const EPHEMERAL_CHOICES = [
  [0, "Désactivés"],
  [86400, "24 heures"],
  [604800, "7 jours"],
  [2592000, "30 jours"],
];

export const ephemeralLabel = (seconds) =>
  EPHEMERAL_CHOICES.find(([value]) => value === seconds && value > 0)?.[1] || "";

// refreshKey : on relit le réglage quand un message arrive (l'autre a pu le changer)
export function useEphemeral(conversationId, refreshKey) {
  const [state, setState] = useState({ id: null, seconds: 0 });

  useEffect(() => {
    if (!conversationId) return undefined;
    let alive = true;
    supabase
      .from("conversation_settings")
      .select("disappearing_seconds")
      .eq("conversation_id", conversationId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (alive && !error) setState({ id: conversationId, seconds: data?.disappearing_seconds || 0 });
      });
    return () => {
      alive = false;
    };
  }, [conversationId, refreshKey]);

  const save = useCallback(
    async (seconds) => {
      await updateConversationSettings(conversationId, {
        disappearing_seconds: seconds,
        updated_at: new Date().toISOString(),
      });
      setState({ id: conversationId, seconds });
    },
    [conversationId]
  );

  return [state.id === conversationId ? state.seconds : 0, save];
}

export function EphemeralSetting({ seconds, onChange, C }) {
  return (
    <label className="flex items-center justify-between gap-2 rounded-xl bg-white/5 px-2 py-2 mb-2">
      <span className="text-xs" style={{ color: C.muted }}>Messages éphémères</span>
      <select
        value={seconds}
        onChange={(e) => onChange(Number(e.target.value))}
        className="text-xs rounded-lg px-2 py-1 outline-none"
        style={{ background: C.surface, color: C.ivory }}
      >
        {EPHEMERAL_CHOICES.map(([value, label]) => (
          <option key={value} value={value}>{label}</option>
        ))}
      </select>
    </label>
  );
}
