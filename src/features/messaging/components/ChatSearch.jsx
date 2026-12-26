/**
 * Recherche dans la discussion ouverte.
 * Les messages sont chiffrés : la recherche se fait sur l'appareil, parmi les messages chargés.
 */
import { useMemo, useState } from "react";
import { ChevronDown, ChevronUp, Loader2, Search, X } from "lucide-react";
import { fold } from "../../../lib/listUtils.js";

const searchable = (m) => {
  if (!m.id || m.deleted_at || m.expired || m.decryptFailed) return "";
  if (m.type && m.type !== "text") return m.file_name || "";
  // « [Message chiffré — clés non prêtes] » n'est pas un vrai texte
  if (String(m.plaintext || "").startsWith("[Message chiffré")) return "";
  return m.plaintext || "";
};

const show = (messageId) => {
  const el = document.getElementById(`msg-${messageId}`);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.animate?.(
    [{ backgroundColor: "rgba(217,174,82,0.35)" }, { backgroundColor: "transparent" }],
    { duration: 1800 }
  );
};

export function ChatSearch({ messages, hasMore, loadingOlder, onLoadOlder, onClose, C }) {
  const [query, setQuery] = useState("");
  const [currentId, setCurrentId] = useState(null);

  const find = (value) => {
    const q = fold(value).trim();
    if (q.length < 2) return [];
    // Du plus récent au plus ancien
    return messages.filter((m) => fold(searchable(m)).includes(q)).map((m) => m.id).reverse();
  };
  const results = useMemo(() => find(query), [messages, query]);
  const index = Math.max(0, results.indexOf(currentId));

  const go = (messageId) => {
    if (!messageId) return;
    setCurrentId(messageId);
    show(messageId);
  };

  const ready = query.trim().length >= 2;
  const arrow = "p-2 rounded-full disabled:opacity-30";

  return (
    <div className="px-3 py-2 border-b" style={{ borderColor: C.border, background: C.surface }}>
      <div className="flex items-center gap-1">
        <Search size={15} className="flex-shrink-0" style={{ color: C.muted }} />
        <input
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            go(find(e.target.value)[0]);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") go(results[(index + 1) % results.length]);
            if (e.key === "Escape") onClose();
          }}
          placeholder="Rechercher dans la discussion"
          aria-label="Rechercher dans la discussion"
          className="flex-1 min-w-0 px-2 py-1.5 bg-transparent text-sm outline-none"
          style={{ color: C.ivory }}
        />
        {ready && (
          <span className="text-xs flex-shrink-0" style={{ color: C.muted }} aria-live="polite">
            {results.length ? `${index + 1}/${results.length}` : "0"}
          </span>
        )}
        <button
          type="button"
          className={arrow}
          disabled={index >= results.length - 1}
          onClick={() => go(results[index + 1])}
          aria-label="Résultat plus ancien"
          style={{ color: C.ivory }}
        >
          <ChevronUp size={16} />
        </button>
        <button
          type="button"
          className={arrow}
          disabled={index <= 0}
          onClick={() => go(results[index - 1])}
          aria-label="Résultat plus récent"
          style={{ color: C.ivory }}
        >
          <ChevronDown size={16} />
        </button>
        <button type="button" className={arrow} onClick={onClose} aria-label="Fermer la recherche" style={{ color: C.muted }}>
          <X size={16} />
        </button>
      </div>
      {ready && hasMore && (
        <button
          type="button"
          onClick={onLoadOlder}
          disabled={loadingOlder}
          className="flex items-center gap-2 text-xs py-1 disabled:opacity-60"
          style={{ color: C.gold }}
        >
          {loadingOlder && <Loader2 size={13} className="animate-spin" />}
          Chercher dans les messages plus anciens
        </button>
      )}
    </div>
  );
}
