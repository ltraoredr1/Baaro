import { useEffect, useState } from 'react';
import { AUDIENCES } from '../constants.js';
import { fetchCloseFriendCandidates, setCloseFriend } from '../api/storiesApi.js';

/** Choix de l'audience + gestion de la liste des amis proches. */
export function AudiencePicker({ userId, value, onChange }) {
  const [people, setPeople] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const close = value === 'close_friends';

  useEffect(() => {
    if (!close || !userId) return undefined;
    let alive = true;
    setError('');
    fetchCloseFriendCandidates(userId)
      .then((list) => alive && setPeople(list))
      .catch(() => alive && setError('Liste indisponible.'));
    return () => { alive = false; };
  }, [close, userId, attempt]);

  const toggle = async (person) => {
    setBusy(person.id);
    setError('');
    try {
      await setCloseFriend(userId, person.id, !person.selected);
      setPeople((list) => list.map((p) => (p.id === person.id ? { ...p, selected: !person.selected } : p)));
    } catch {
      setError('Modification impossible, réessaie.');
    } finally {
      setBusy(null);
    }
  };

  const selected = people?.filter((p) => p.selected).length || 0;

  return (
    <div className="space-y-2">
      <div className="flex gap-2" role="group" aria-label="Audience">
        {AUDIENCES.map((a) => (
          <button
            key={a.id}
            type="button"
            aria-pressed={value === a.id}
            onClick={() => onChange(a.id)}
            className={`flex-1 rounded-full border px-2 py-1.5 text-xs font-semibold ${value === a.id ? '!border-baaro-border-gold !text-baaro-gold' : '!border-baaro-border !text-baaro-muted'}`}
          >
            {a.label}
          </button>
        ))}
      </div>
      {close && (
        <div className="max-h-44 overflow-y-auto rounded-xl border p-2 space-y-1 !border-baaro-border">
          {people === null && !error && <p className="text-xs !text-baaro-muted">Chargement…</p>}
          {people?.length === 0 && <p className="text-xs !text-baaro-muted">Aucun abonné à ajouter pour le moment.</p>}
          {people?.length > 0 && <p className="text-xs !text-baaro-muted">{selected} ami(s) proche(s)</p>}
          {people?.map((p) => (
            <label key={p.id} className="flex items-center justify-between gap-2 py-1 text-sm !text-baaro-ivory">
              <span className="truncate">{p.display_name || p.handle || 'Membre'}</span>
              <input type="checkbox" checked={p.selected} disabled={busy === p.id} onChange={() => toggle(p)} />
            </label>
          ))}
          {error && (
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className="text-xs text-red-300 underline">{error}</button>
          )}
        </div>
      )}
    </div>
  );
}
