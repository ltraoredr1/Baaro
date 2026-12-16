import { useEffect, useState } from 'react';
import { MessageCircle, X } from 'lucide-react';
import { supabase } from '../../../supabaseClient.js';

/** Réponses reçues sur sa propre story (la RLS réserve la lecture à l'auteur). */
export function StoryReplies({ storyId, onPause, onOpenProfile }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState({ loading: true, error: false, rows: [], total: 0 });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    (async () => {
      const { data, error, count } = await supabase
        .from('story_replies')
        .select('id, sender_id, body, audio_url, audio_seconds, created_at', { count: 'exact' })
        .eq('story_id', storyId)
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      const ids = [...new Set((data || []).map((row) => row.sender_id))];
      let profiles = [];
      if (ids.length) {
        const result = await supabase.from('profiles').select('id, display_name, handle').in('id', ids);
        profiles = result.data || [];
      }
      const byId = new Map(profiles.map((profile) => [profile.id, profile]));
      if (alive) {
        setState({
          loading: false,
          error: false,
          total: count ?? (data || []).length,
          rows: (data || []).map((row) => ({ ...row, profile: byId.get(row.sender_id) })),
        });
      }
    })().catch((error) => {
      console.error('[story-replies]', error);
      if (alive) setState({ loading: false, error: true, rows: [], total: 0 });
    });
    return () => { alive = false; };
  }, [storyId, attempt]);

  // Changer de story ou fermer ne doit pas laisser la lecture en pause.
  useEffect(() => () => onPause?.(false), [onPause]);

  const toggle = (next) => {
    setOpen(next);
    onPause?.(next);
    if (next) setAttempt((value) => value + 1);
  };

  const stop = (event) => event.stopPropagation();

  return (
    <div onMouseUp={stop} onTouchEnd={stop}>
      <button
        type="button"
        onClick={() => toggle(!open)}
        aria-expanded={open}
        className="flex items-center gap-2 rounded-full bg-white/10 border border-white/20 px-3 py-1.5 text-sm text-white"
      >
        <MessageCircle size={15} /> Réponses ({state.total})
      </button>
      {open && (
        <div className="mt-2 max-h-56 overflow-y-auto overscroll-contain rounded-2xl bg-black/85 border border-white/15 p-3 space-y-2 text-white">
          <button type="button" onClick={() => toggle(false)} aria-label="Fermer les réponses" className="float-right text-white/70">
            <X size={16} />
          </button>
          {state.loading && <p className="text-xs text-white/60">Chargement…</p>}
          {state.error && (
            <button type="button" onClick={() => setAttempt((value) => value + 1)} className="text-xs underline">
              Chargement impossible. Réessayer
            </button>
          )}
          {!state.loading && !state.error && state.rows.length === 0 && (
            <p className="text-xs text-white/60">Aucune réponse pour le moment.</p>
          )}
          {state.rows.map((row) => (
            <div key={row.id} className="text-sm">
              <button type="button" onClick={() => onOpenProfile?.(row.sender_id)} className="text-xs font-bold text-amber-300">
                {row.profile?.handle ? `@${String(row.profile.handle).replace(/^@/, '')}` : row.profile?.display_name || 'Membre'}
              </button>
              {row.body && <p className="whitespace-pre-wrap break-words">{row.body}</p>}
              {row.audio_url && (
                <audio src={row.audio_url} controls preload="none" className="mt-1 h-9 max-w-full" aria-label="Réponse vocale" />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
