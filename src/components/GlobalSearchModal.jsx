import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useGlobalSearch } from '../hooks/useGlobalSearch.js';
import { COLORS } from '../theme.js';
import { supabase } from '../supabaseClient.js';
import {
  countResults,
  flattenResults,
  formatCount,
  isSearchable,
  loadRecents,
  normalizeQuery,
  pushRecent,
  saveRecents,
  splitHighlight,
  SECTION_ORDER,
} from '../lib/searchUtils.js';

const LISTBOX_ID = 'baaro-global-search-listbox';
const optionId = (idx) => `${LISTBOX_ID}-option-${idx}`;

// Libellé + onglet de destination de chaque section.
const SECTIONS = {
  users: { label: 'Personnes', tab: null },
  groups: { label: 'Communautés', tab: 'community' },
  posts: { label: 'Publications', tab: 'feed' },
  videos: { label: 'Vidéos', tab: 'videos' },
  shops: { label: 'Boutiques', tab: 'shop' },
  debates: { label: 'Débats', tab: 'debates' },
  hashtags: { label: 'Hashtags', tab: 'videos' },
};

// Types au singulier attendus par `onSelectResult` (MainShell).
const RESULT_TYPE = {
  users: 'user',
  groups: 'group',
  posts: 'post',
  videos: 'video',
  shops: 'shop',
  debates: 'debate',
  hashtags: 'hashtag',
};

const itemKey =(type, data) => (type === 'hashtags' ? data.tag : data.id);

function getStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null; // accès au stockage refusé (mode privé, politique du navigateur…)
  }
}

function SearchIcon({ style }) {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" style={style}>
      <circle cx="8.5" cy="8.5" r="6" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <line x1="13.2" y1="13.2" x2="18" y2="18" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function XIcon({ size = 14, style }) {
  return (
    <svg viewBox="0 0 20 20" width={size} height={size} aria-hidden="true" style={style}>
      <line x1="4" y1="4" x2="16" y2="16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <line x1="16" y1="4" x2="4" y2="16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function VerifiedBadge() {
  return (
    <svg viewBox="0 0 20 20" width="13" height="13" aria-label="Compte vérifié" role="img" style={{ flexShrink: 0 }}>
      <path
        d="M10 1.5l2.1 1.9 2.8-.4 1 2.6 2.6 1-.4 2.8 1.9 2.1-1.9 2.1.4 2.8-2.6 1-1 2.6-2.8-.4L10 18.5l-2.1-1.9-2.8.4-1-2.6-2.6-1 .4-2.8L0 8.9l1.9-2.1-.4-2.8 2.6-1 1-2.6 2.8.4L10 1.5z"
        fill={COLORS.gold}
      />
      <path d="M6.2 10l2.2 2.2 5-5" fill="none" stroke={COLORS.bg} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Surligne les occurrences de la requête dans un texte. */
function Highlight({ text, query }) {
  const parts = splitHighlight(text, query);
  return (
    <>
      {parts.map((part, i) =>
        part.match ? (
          <mark key={i} className="!text-baaro-gold" style={{ background: 'transparent', fontWeight: 700 }}>
            {part.text}
          </mark>
        ) : (
          <span key={i}>{part.text}</span>
        )
      )}
    </>
  );
}

function Thumb({ src, fallback, round = true, size = 36 }) {
  return (
    <span
      className={`flex flex-shrink-0 items-center justify-center overflow-hidden text-lg !bg-baaro-surface2 ${round ? 'rounded-full' : 'rounded-lg'}`}
      style={{ width: size, height: size }}
    >
      {src ? (
        <img src={src} alt="" loading="lazy" className="h-full w-full object-cover" />
      ) : (
        <span aria-hidden="true">{fallback}</span>
      )}
    </span>
  );
}

/** Contenu d'une ligne de résultat selon son type. */
function ResultRow({ type, data, query }) {
  switch (type) {
    case 'users':
      return (
        <>
          <Thumb src={data.avatar_url} fallback={data.flag || '🌍'} />
          <span className="flex min-w-0 flex-col overflow-hidden">
            <span className="flex items-center gap-1 truncate text-sm font-semibold !text-baaro-ivory" >
              <Highlight text={data.display_name} query={query} />
              {data.is_verified && <VerifiedBadge />}
            </span>
            <span className="truncate text-xs !text-baaro-muted" >
              <Highlight text={data.handle} query={query} />
            </span>
          </span>
        </>
      );
    case 'groups':
      return (
        <>
          <Thumb src={data.avatar_url} fallback="🌍" round={false} />
          <span className="min-w-0">
            <b className="block truncate text-sm !text-baaro-ivory" >
              <Highlight text={data.name} query={query} />
            </b>
            {data.description && (
              <span className="block truncate text-xs !text-baaro-muted" >
                <Highlight text={data.description} query={query} />
              </span>
            )}
          </span>
        </>
      );
    case 'posts':
      return (
        <span className="flex min-w-0 flex-col">
          <span className="line-clamp-2 text-sm !text-baaro-ivory" >
            {data.text ? <Highlight text={data.text} query={query} /> : 'Publication média'}
          </span>
          {(data.author_name || data.author_handle) && (
            <span className="truncate text-xs !text-baaro-muted" >
              {data.author_name || data.author_handle}
            </span>
          )}
        </span>
      );
    case 'videos':
      return (
        <>
          <Thumb src={data.thumbnail_url} fallback="🎬" round={false} size={44} />
          <span className="flex min-w-0 flex-col overflow-hidden">
            <span className="truncate text-sm font-semibold !text-baaro-ivory" >
              <Highlight text={data.title} query={query} />
            </span>
            {data.match_excerpt && (
              <span className="line-clamp-2 text-xs !text-baaro-muted">
                <Highlight text={data.match_excerpt} query={query} />
              </span>
            )}
            <span className="truncate text-xs !text-baaro-muted" >
              {[data.author_name, `${formatCount(data.views)} ${Number(data.views) === 1 ? "vue" : "vues"}`].filter(Boolean).join(' · ')}
            </span>
          </span>
        </>
      );
    case 'shops':
      return (
        <>
          <Thumb src={data.logo_url} fallback="🛍️" round={false} />
          <span className="flex min-w-0 flex-col overflow-hidden">
            <span className="truncate text-sm font-semibold !text-baaro-ivory" >
              <Highlight text={data.name} query={query} />
            </span>
            {data.match_excerpt && (
              <span className="line-clamp-2 text-xs !text-baaro-muted">
                <Highlight text={data.match_excerpt} query={query} />
              </span>
            )}
            <span className="truncate text-xs !text-baaro-muted" >
              {[data.category, data.city, data.country].filter(Boolean).join(' · ')}
            </span>
          </span>
        </>
      );
    case 'debates':
      return (
        <>
          <span className="ml-1 mr-2 h-2 w-2 flex-shrink-0 rounded-full !bg-baaro-teal" />
          <span className="flex min-w-0 flex-col overflow-hidden">
            <span className="truncate text-sm font-semibold !text-baaro-ivory" >
              <Highlight text={data.title} query={query} />
            </span>
            {data.topic && (
              <span className="truncate text-xs !text-baaro-muted" >
                <Highlight text={data.topic} query={query} />
              </span>
            )}
          </span>
        </>
      );
    case 'hashtags':
      return (
        <>
          <span className="text-sm font-semibold !text-baaro-gold" >
            #<Highlight text={data.tag} query={query} />
          </span>
          <span className="text-xs !text-baaro-muted" >
            {data.count} vidéo{data.count > 1 ? 's' : ''}
          </span>
        </>
      );
    default:
      return null;
  }
}

function GlobalSearchModal({ isOpen, onClose, onSelectUser, onSelectTab, onSelectResult, onSelectShop, delay = 300 }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [activeIndex, setActiveIndex] = useState(-1);
  const [selectedUser, setSelectedUser] = useState(null);
  const [selectedStats, setSelectedStats] = useState(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [recents, setRecents] = useState([]);
  const inputRef = useRef(null);
  const dialogRef = useRef(null);

  const showResults = isSearchable(query);
  // Vue filtrée sur une seule section : on demande plus de lignes (20 au lieu de 8).
  const { results, loading, error, retry } = useGlobalSearch(query, delay, filter === 'all' ? 8 : 20);

  // Un filtre sans résultat retombe sur « Tout » plutôt que d'afficher une page vide.
  const effectiveFilter = filter === 'all' || results[filter]?.length ? filter : 'all';
  const flatItems = useMemo(() => flattenResults(results, effectiveFilter), [results, effectiveFilter]);
  const total = countResults(results);

  // Index de départ de chaque section dans la liste aplatie (pur : pas de compteur mutable au rendu).
  const sectionOffsets = useMemo(() => {
    const offsets = {};
    let cursor = 0;
    for (const key of SECTION_ORDER) {
      if (effectiveFilter !== 'all' && effectiveFilter !== key) continue;
      offsets[key] = cursor;
      cursor += results[key]?.length || 0;
    }
    return offsets;
  }, [results, effectiveFilter]);

  // Ouverture : verrouille le scroll, charge l'historique, rend le focus à la fermeture.
  useEffect(() => {
    if (!isOpen) return undefined;
    const previouslyFocused = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    setRecents(loadRecents(getStorage()));
    inputRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      if (previouslyFocused instanceof HTMLElement) previouslyFocused.focus();
    };
  }, [isOpen]);

  // Fermeture : repart d'un état propre à la prochaine ouverture.
  useEffect(() => {
    if (isOpen) return;
    setQuery('');
    setFilter('all');
    setSelectedUser(null);
    setActiveIndex(-1);
  }, [isOpen]);

  useEffect(() => {
    setActiveIndex(-1);
  }, [results, effectiveFilter]);

  // Garde l'option active visible pendant la navigation clavier.
  useEffect(() => {
    if (activeIndex < 0) return;
    document.getElementById(optionId(activeIndex))?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  // Statistiques du profil sélectionné.
  useEffect(() => {
    let cancelled = false;
    setSelectedStats(null);
    if (!selectedUser?.id) {
      setStatsLoading(false);
      return undefined;
    }
    setStatsLoading(true);
    (async () => {
      const { data, error: statsError } = await supabase.rpc('get_profile_stats', {
        p_user_id: selectedUser.id,
      });
      if (cancelled) return;
      setSelectedStats(statsError ? null : Array.isArray(data) ? data[0] : data);
      setStatsLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedUser?.id]);

  const rememberQuery = useCallback((value) => {
    setRecents((current) => {
      const next = pushRecent(current, value);
      if (next !== current) saveRecents(getStorage(), next);
      return next;
    });
  }, []);

  const clearRecents = () => {
    setRecents([]);
    saveRecents(getStorage(), []);
  };

  const selectItem = useCallback(
    (item) => {
      if (!item) return;
      rememberQuery(query);
      if (item.type === 'users') {
        setSelectedUser(item.data);
        return;
      }
      onClose?.();
      if (item.type === 'shops') {
        onSelectShop?.(item.data);
      } else if (item.type === 'videos' && onSelectResult) {
        onSelectResult({ type: RESULT_TYPE[item.type], data: item.data });
      } else if (onSelectResult) {
        // Contrat de MainShell : type au singulier (post, group, debate, hashtag).
        onSelectResult({ type: RESULT_TYPE[item.type], data: item.data });
      } else {
        onSelectTab?.(SECTIONS[item.type]?.tab);
      }
    },
    [onSelectShop, onSelectTab, onSelectResult, onClose, query, rememberQuery]
  );

  function handleKeyDown(event) {
    if (!showResults || loading || flatItems.length === 0) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((i) => (i + 1) % flatItems.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((i) => (i <= 0 ? flatItems.length - 1 : i - 1));
    } else if (event.key === 'Home' && activeIndex >= 0) {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === 'End' && activeIndex >= 0) {
      event.preventDefault();
      setActiveIndex(flatItems.length - 1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      selectItem(flatItems[activeIndex] ?? flatItems[0]);
    }
  }

  // Piège le focus dans le dialogue (aria-modal ne le fait pas à lui seul).
  function handleDialogKeyDown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose?.();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(
      dialogRef.current?.querySelectorAll('button:not([disabled]):not([tabindex="-1"]), input:not([disabled])') || []
    );
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  if (!isOpen) return null;

  const trimmed = normalizeQuery(query);
  const chips = [
    { key: 'all', label: 'Tout', count: total },
    ...SECTION_ORDER.filter((key) => results[key]?.length).map((key) => ({
      key,
      label: SECTIONS[key].label,
      count: results[key].length,
    })),
  ];

  const statusText = !showResults
    ? ''
    : loading
      ? 'Recherche en cours'
      : error
        ? 'Recherche indisponible'
        : total === 0
          ? 'Aucun résultat'
          : `${total} résultat${total > 1 ? 's' : ''}`;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-center px-4 pt-[12vh]"
      style={{ backgroundColor: 'rgba(11, 18, 32, 0.7)', backdropFilter: 'blur(4px)' }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Recherche globale"
        onKeyDown={handleDialogKeyDown}
        className="flex w-full max-w-5xl flex-col overflow-hidden rounded-2xl"
        style={{
          backgroundColor: COLORS.surface,
          border: `1px solid ${COLORS.border}`,
          boxShadow: '0 24px 60px rgba(0,0,0,0.5)',
          maxHeight: '70vh',
        }}
      >
        {/* En-tête */}
        <div className="flex items-center gap-3 px-4 py-3" style={{ borderBottom: `1px solid ${COLORS.border}` }}>
          <SearchIcon className="!text-baaro-muted" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded={showResults && !loading && flatItems.length > 0}
            aria-busy={loading}
            aria-haspopup="listbox"
            aria-controls={showResults && !loading && flatItems.length > 0 ? LISTBOX_ID : undefined}
            aria-activedescendant={activeIndex >= 0 && !loading ? optionId(activeIndex) : undefined}
            aria-label="Rechercher"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
            maxLength={80}
            className="flex-1 bg-transparent text-[0.95rem] outline-none !text-baaro-ivory"
            placeholder="Personnes, publications, vidéos, boutiques, communautés, débats, mots-clés…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
          />
          {loading && (
            <span
              className="h-4 w-4 animate-spin rounded-full border-2 !border-baaro-border motion-reduce:animate-none motion-reduce:opacity-70"
              style={{ borderTopColor: COLORS.gold }}
              aria-hidden="true"
            />
          )}
          {!loading && query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              aria-label="Effacer la recherche"
              className="rounded-full p-1 !text-baaro-muted"
            >
              <XIcon size={14} />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la recherche"
            className="ml-1 rounded-full p-1 !text-baaro-muted"
          >
            <XIcon size={16} />
          </button>
        </div>

        {/* Filtres par type */}
        {showResults && !loading && !error && chips.length > 2 && (
          <div
            className="flex gap-2 overflow-x-auto px-4 py-2"
            style={{ borderBottom: `1px solid ${COLORS.border}` }}
            role="group"
            aria-label="Filtrer par type"
          >
            {chips.map((chip) => {
              const active = effectiveFilter === chip.key;
              return (
                <button
                  key={chip.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(chip.key)}
                  className="flex-shrink-0 rounded-full border px-3 py-1 text-xs font-semibold"
                  style={{
                    borderColor: active ? COLORS.borderGold : COLORS.border,
                    color: active ? COLORS.gold : COLORS.muted,
                    backgroundColor: active ? COLORS.goldGlow : 'transparent',
                  }}
                >
                  {chip.label} · {chip.count}
                </button>
              );
            })}
          </div>
        )}

        <p className="sr-only" role="status" aria-live="polite">
          {statusText}
        </p>

        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[minmax(0,1fr)_320px]">
          {/* Résultats */}
          <div className="overflow-y-auto px-2 py-2">
            {!showResults && recents.length === 0 && (
              <p className="px-3 py-6 text-center text-sm !text-baaro-muted" >
                Tapez au moins 2 caractères pour lancer la recherche.
              </p>
            )}

            {!showResults && recents.length > 0 && (
              <div>
                <div className="flex items-center justify-between px-3 pb-1 pt-2">
                  <p className="text-xs !text-baaro-muted-light" >
                    Recherches récentes
                  </p>
                  <button type="button" onClick={clearRecents} className="text-xs !text-baaro-muted" >
                    Effacer
                  </button>
                </div>
                {recents.map((recent) => (
                  <button
                    key={recent}
                    type="button"
                    onClick={() => {
                      setQuery(recent);
                      inputRef.current?.focus();
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left"
                  >
                    <SearchIcon className="!text-baaro-muted" />
                    <span className="truncate text-sm !text-baaro-ivory" >
                      {recent}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {showResults && error && (
              <div className="px-3 py-4 text-sm !text-baaro-muted" >
                <p>{error}</p>
                <button
                  type="button"
                  onClick={retry}
                  className="mt-2 rounded-xl border px-3 py-1 text-xs font-semibold !border-baaro-border-gold !text-baaro-gold"
                >
                  Réessayer
                </button>
              </div>
            )}

            {showResults && !error && !loading && total === 0 && (
              <p className="px-3 py-4 text-sm !text-baaro-muted" >
                Aucun résultat pour « {trimmed} ». Vérifiez l'orthographe ou essayez un mot plus court.
              </p>
            )}

            {showResults && !loading && !error && flatItems.length > 0 && (
              <div role="listbox" id={LISTBOX_ID} aria-label="Résultats de recherche">
                {SECTION_ORDER.filter((key) => sectionOffsets[key] !== undefined && results[key]?.length).map((key) => (
                  <div key={key} role="group" aria-labelledby={`${LISTBOX_ID}-${key}`} className="pt-1">
                    <p id={`${LISTBOX_ID}-${key}`} className="px-3 pb-1 pt-2 text-xs !text-baaro-muted-light" >
                      {SECTIONS[key].label}
                    </p>
                    {results[key].map((data, i) => {
                      const idx = sectionOffsets[key] + i;
                      const active = activeIndex === idx;
                      const glow = key === 'debates' ? COLORS.tealGlow : COLORS.goldGlow;
                      return (
                        <button
                          key={itemKey(key, data)}
                          id={optionId(idx)}
                          role="option"
                          aria-selected={active}
                          tabIndex={-1}
                          type="button"
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => selectItem({ type: key, data })}
                          className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left"
                          style={{ backgroundColor: active ? glow : 'transparent' }}
                        >
                          <ResultRow type={key} data={data} query={trimmed} />
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Panneau profil */}
          <aside
            className="flex max-h-[45vh] flex-col overflow-y-auto border-t p-4 md:max-h-none md:border-l md:border-t-0 !border-baaro-border !bg-baaro-surface2"
          >
            {!selectedUser ? (
              <div className="m-auto text-center text-sm !text-baaro-muted" >
                Sélectionnez une personne pour afficher son profil ici.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <div
                    className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-full !bg-baaro-surface"
                  >
                    {selectedUser.avatar_url ? (
                      <img src={selectedUser.avatar_url} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <span className="text-2xl">{selectedUser.flag || '🌍'}</span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1 truncate font-bold !text-baaro-ivory" >
                      {selectedUser.display_name}
                      {selectedUser.is_verified && <VerifiedBadge />}
                    </div>
                    <div className="truncate text-xs !text-baaro-muted" >
                      {selectedUser.handle}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-center">
                  {[
                    ['followers', 'Abonnés'],
                    ['following', 'Comptes suivis'],
                    ['friends', 'Amis'],
                    ['posts', 'Publications'],
                    ['likes', 'Likes'],
                  ].map(([key, label]) => (
                    <div
                      key={key}
                      className="rounded-xl border p-2 !border-baaro-border !bg-baaro-surface"
                    >
                      <div className="font-bold !text-baaro-ivory" >
                        {statsLoading ? '…' : selectedStats ? Number(selectedStats[key] || 0).toLocaleString() : '–'}
                      </div>
                      <div className="text-[11px] !text-baaro-muted" >
                        {label}
                      </div>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onSelectUser?.(selectedUser.id);
                    onClose?.();
                  }}
                  className="w-full rounded-xl border py-2 text-sm font-bold !border-baaro-border-gold !text-baaro-gold !bg-baaro-surface"
                >
                  Ouvrir le profil
                </button>
                <p className="text-[11px] leading-relaxed !text-baaro-muted" >
                  Lecture seule depuis la recherche. La modification du profil se fait uniquement dans Réglages.
                </p>
              </div>
            )}
          </aside>
        </div>

        <div className="flex items-center gap-4 px-4 py-2 text-xs" style={{ borderTop: `1px solid ${COLORS.border}`, color: COLORS.muted }}>
          <span>↑↓ naviguer</span>
          <span>↵ sélectionner</span>
          <span>Échap fermer</span>
        </div>
      </div>
    </div>
  );
}

export { GlobalSearchModal };
export default GlobalSearchModal;
