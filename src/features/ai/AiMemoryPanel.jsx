import { useState } from "react";
import { Brain } from "lucide-react";
import { AI_MEMORY_MAX } from "./aiHistoryStorage.js";

export function AiMemoryPanel({ memory, onSave }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(memory);

  const toggle = () => {
    if (!open) setDraft(memory);
    setOpen(!open);
  };
  const save = (value) => {
    if (onSave(value)) {
      setDraft(value.trim());
      setOpen(false);
    }
  };

  return (
    <div className="rounded-2xl border !border-baaro-border !bg-baaro-surface">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="w-full flex items-center gap-2 px-3 py-2 text-xs font-semibold !text-baaro-ivory"
      >
        <Brain size={14} className="!text-baaro-gold" />
        Ma mémoire IA
        <span className="ml-auto !text-baaro-muted">{memory ? "Active" : "Vide"}</span>
      </button>

      {open && (
        <div className="px-3 pb-3 space-y-2">
          <p className="text-[11px] !text-baaro-muted">
            Écris ce que l'assistant doit savoir sur toi (métier, centres d'intérêt, style de réponse).
            Ce texte reste sur cet appareil, part vers le fournisseur d'IA avec tes messages et
            s'efface à la déconnexion. N'y mets ni mot de passe ni code.
          </p>
          <textarea
            rows={3}
            value={draft}
            maxLength={AI_MEMORY_MAX}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Ex. : Je vends des tissus à Bamako. Réponds court."
            aria-label="Ma mémoire IA"
            className="w-full px-3 py-2 rounded-xl border text-sm outline-none resize-none !border-baaro-border !bg-baaro-surface2 !text-baaro-ivory"
          />
          <div className="flex justify-end gap-2">
            {memory && (
              <button
                type="button"
                onClick={() => save("")}
                className="px-3 py-1.5 rounded-lg border text-xs !border-baaro-border !text-baaro-muted"
              >
                Effacer
              </button>
            )}
            <button
              type="button"
              onClick={() => save(draft)}
              className="px-3 py-1.5 rounded-lg text-xs font-bold !bg-baaro-gold !text-baaro-bg"
            >
              Enregistrer
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default AiMemoryPanel;
