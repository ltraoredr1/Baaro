import { COLORS as C } from '../../../theme.js';
import { RichTextRenderer } from '../../../components/RichTextRenderer.jsx';
import { AutoTranslate } from '../../../components/TranslatedText.jsx';
import { thumbUrl } from '../../../lib/mediaUrl.js';

export function StoryCard({ story: s, isMine, counts, unseen = false, onOpen }) {
  const hasMedia = s.media_url && s.media_type !== 'text';
  // Le pseudo peut déjà contenir un « @ » en base : on le retire avant d'en afficher un seul
  const handle = String(s.profiles?.handle || '').replace(/^@+/, '').trim();
  return (
    <button
      onClick={onOpen}
      className="text-left rounded-2xl overflow-hidden border min-h-48 p-3 flex flex-col justify-between active:scale-[0.98] transition-all hover:shadow-lg relative group !border-baaro-border !text-baaro-ivory" style={{ background: s.background || C.surface, outline: unseen ? `2px solid ${C.gold}` : 'none' }}
    >
      <div className="z-10">
        <b className="truncate block">{s.profiles?.display_name || 'Membre'}</b>
        {handle && <div className="text-xs opacity-70">@{handle}</div>}
      </div>

      {hasMedia ? (
        // Vignette 4:5 : l'image est affichée en entier (object-contain), sans zoom ni rognage.
        // Le fond flouté de la même image remplit les bandes.
        <div className="relative w-full aspect-[4/5] rounded-lg my-2 overflow-hidden bg-black/40">
          {s.media_type === 'video' ? (
            <div className="absolute inset-0 flex items-center justify-center bg-black text-3xl" aria-label="Vidéo">
              ▶
            </div>
          ) : (
            <img
              src={thumbUrl(s.media_url)}
              alt="story"
              loading="lazy"
              decoding="async"
              fetchPriority="low"
              className="absolute inset-0 w-full h-full object-contain"
            />
          )}
        </div>
      ) : (
        <div className="text-sm line-clamp-4 my-auto">
          <AutoTranslate text={s.caption} showToggle={false}>
            {(txt) => <RichTextRenderer content={txt} />}
          </AutoTranslate>
        </div>
      )}

      {s.visibility && s.visibility !== 'public' && (
        <div className="text-[11px] !text-baaro-gold">{s.visibility === 'close_friends' ? '★ Amis proches' : 'Abonnés'}</div>
      )}
      {s.product?.name && (
        <div className="my-1 px-2 py-1 rounded border text-[12px] truncate" style={{ background: C.goldGlow, borderColor: C.borderGold, color: C.gold }}>🛍️ {s.product.name}</div>
      )}
      {s.poll?.question && (
        <div className="my-1 px-2 py-1 rounded border text-[12px] truncate" style={{ background: C.tealGlow, borderColor: C.borderTeal, color: C.teal }}>📊 {s.poll.question}</div>
      )}

      <div className="text-[11px] opacity-60 flex items-center justify-between gap-2 z-10">
        <span>{new Date(s.publish_at || s.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
        {isMine && <span>👁 {counts ? counts.views : '—'} · ❤️ {counts ? counts.likes : '—'}</span>}
      </div>
    </button>
  );
}
