import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Plus, X, Image as ImageIcon, Camera, Video, HelpCircle, ShoppingBag,
  Sticker, Music, CalendarClock, Mic,
} from 'lucide-react';
import { COLORS as C } from '../../../theme.js';
import { MediaCarousel } from '../../../components/MediaCarousel.jsx';
import { PollComposer } from '../../../components/PollComposer.jsx';
import ProductCard from '../../../components/ProductCard.jsx';
import RichTextComposer from '../../../components/RichTextComposer.jsx';
import { ProductPicker } from './ProductPicker.jsx';
import { BackgroundPicker } from './BackgroundPicker.jsx';
import { ScheduleField } from './ScheduleField.jsx';
import { DraftBanner } from './DraftBanner.jsx';
import { StickerComposer } from './StickerComposer.jsx';
import StoryAudioPicker from './StoryAudioPicker.jsx';
import { StoryVoiceRecorder } from './StoryVoiceRecorder.jsx';
import { AudiencePicker } from './AudiencePicker.jsx';

const GOLD = C.gold;
const ACTIVE_BG = C.goldGlow;

const tileBase =
  'relative flex flex-col items-center justify-center gap-1 rounded-xl border py-2 text-[12px] font-medium cursor-pointer select-none transition-all hover:bg-white/5 active:scale-95';

/** Petite tuile d'outil (bouton ou label pour les champs fichier). */
function Tile({ icon: Icon, label, active = false, badge = 0, onClick, as = 'button', children }) {
  const Comp = as;
  return (
    <Comp
      {...(as === 'button' ? { type: 'button', onClick } : {})}
      className={tileBase}
      style={{
        borderColor: active ? GOLD : C.border,
        background: active ? ACTIVE_BG : 'transparent',
        color: active ? GOLD : C.ivory,
      }}
    >
      <Icon size={18} />
      <span>{label}</span>
      {badge > 0 && (
        <span
          className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 rounded-full text-[11px] font-bold flex items-center justify-center"
          style={{ background: GOLD, color: C.bg }}
        >
          {badge}
        </span>
      )}
      {children}
    </Comp>
  );
}

/** Hauteur masquée par le clavier du téléphone, pour garder le bouton Publier visible. */
function useKeyboardInset() {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!vv) return undefined;
    const update = () => setInset(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);
  return inset;
}

/** `composer` = valeur retournée par useStoryComposer. */
export function StoryComposer({ composer: c, userId, products, cart, embedded = false }) {
  const scheduled = c.publishAt !== '';
  const keyboardInset = useKeyboardInset();

  // Musique / programmation : dépliées seulement si demandées ou déjà utilisées
  const [musicOpen, setMusicOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const showMusic = musicOpen || (Boolean(c.audio) && !c.audio?.isVoiceRecording);
  const showSchedule = scheduleOpen || scheduled;

  const body = (
    <div
      className={
        embedded
          ? 'flex flex-col flex-1 min-h-0 overflow-hidden'
          : 'w-full max-w-lg rounded-none sm:rounded-2xl border shadow-xl animate-in fade-in duration-200 flex flex-col h-[100dvh] max-h-[100dvh] sm:h-auto sm:max-h-[min(90dvh,720px)] overflow-hidden'
      }
      style={embedded ? undefined : { background: C.surface, borderColor: C.border }}
    >
      {!embedded && (
        <div className="flex items-center justify-between px-3 py-2.5 border-b !border-baaro-border" >
          <span className="text-sm font-bold" style={{ color: GOLD }}>Nouvelle story</span>
          <button
            onClick={() => c.setIsOpen(false)}
            aria-label="Fermer"
            className="p-1 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Contenu défilant */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3 space-y-3">
        {c.hasDraft && <DraftBanner onRestore={c.restoreDraft} onDiscard={c.discardDraft} />}

        <AudiencePicker userId={userId} value={c.visibility} onChange={c.setVisibility} />

        {/* Texte : outils repliés par défaut (bouton « Outils de texte ») */}
        <RichTextComposer
          value={c.caption}
          onChange={c.setCaption}
          placeholder="Écris quelque chose..."
          maxLength={500}
          rows={2}
          collapsibleTools
          enablePoll={false}
          compact
        />

        {/* Fond (seulement sans média) */}
        {c.mediaItems.length === 0 && <BackgroundPicker value={c.background} onChange={c.setBackground} />}

        {/* Médias */}
        {c.mediaItems.length > 0 && (
          <MediaCarousel
            mediaItems={c.mediaItems}
            selectedIndex={c.selectedMediaIndex}
            onSelectIndex={c.setSelectedMediaIndex}
            onMove={c.moveMedia}
            onRemove={c.removeMedia}
          />
        )}

        {/* Produit choisi */}
        {c.product && (
          <div className="relative border rounded-xl p-2 bg-white/5 !border-baaro-border" >
            <button
              onClick={() => c.setProduct(null)}
              aria-label="Retirer le produit"
              className="absolute top-2 right-2 p-1 rounded-full bg-black/60 text-white z-10"
            >
              <X size={14} />
            </button>
            <ProductCard
              product={c.product}
              quantity={cart.quantities[c.product.id] || 0}
              onAdd={() => cart.add(c.product.id)}
              onRemove={() => cart.remove(c.product.id)}
            />
          </div>
        )}

        {c.showProductPicker && (
          <ProductPicker
            products={products}
            onClose={() => c.setShowProductPicker(false)}
            onPick={(p) => { c.setProduct(p); c.setShowProductPicker(false); }}
          />
        )}

        {c.showStickers && (
          <StickerComposer
            stickers={c.stickers}
            onAdd={c.addSticker}
            onRemove={c.removeSticker}
            onClose={() => c.setShowStickers(false)}
          />
        )}

        {c.showPoll && <PollComposer value={c.pollData} onChange={c.setPollData} onClose={c.closePoll} />}

        {/* Grille d'outils : 4 colonnes, compacte */}
        <div className="grid grid-cols-4 gap-2">
          {/* `capture` ouvre directement l'appareil photo / caméra sur mobile */}
          <Tile as="label" icon={Camera} label="Photo">
            <input type="file" accept="image/jpeg,image/png,image/gif,image/webp,image/avif" capture="environment" onChange={c.addFiles} className="hidden" />
          </Tile>
          <Tile as="label" icon={Video} label="Vidéo">
            <input type="file" accept="video/mp4,video/webm,video/quicktime,video/x-m4v" capture="environment" onChange={c.addFiles} className="hidden" />
          </Tile>
          <Tile as="label" icon={ImageIcon} label="Galerie">
            <input type="file" accept="image/jpeg,image/png,image/gif,image/webp,image/avif,video/mp4,video/webm,video/quicktime,video/x-m4v" multiple onChange={c.addFiles} className="hidden" />
          </Tile>
          <Tile
            icon={Sticker}
            label="Stickers"
            active={c.showStickers || c.stickers.length > 0}
            badge={c.stickers.length}
            onClick={() => c.setShowStickers(!c.showStickers)}
          />
          <Tile
            icon={HelpCircle}
            label="Sondage"
            active={c.showPoll}
            onClick={() => c.setShowPoll(!c.showPoll)}
          />
          <Tile
            icon={ShoppingBag}
            label="Produit"
            active={c.showProductPicker || Boolean(c.product)}
            onClick={() => c.setShowProductPicker(!c.showProductPicker)}
          />
          <Tile
            icon={Music}
            label="Musique"
            active={showMusic}
            onClick={() => setMusicOpen((v) => !v)}
          />
          <Tile
            icon={Mic}
            label="Vocal"
            active={voiceOpen || Boolean(c.audio?.isVoiceRecording)}
            onClick={() => setVoiceOpen((value) => !value)}
          />
          <Tile
            icon={CalendarClock}
            label="Planifier"
            active={showSchedule}
            onClick={() => setScheduleOpen((v) => !v)}
          />
        </div>

        {showMusic && (
          <StoryAudioPicker selectedAudio={c.audio} onSelectAudio={c.setAudio} />
        )}
        {(voiceOpen || c.audio?.isVoiceRecording) && (
          <StoryVoiceRecorder
            file={c.audio?.isVoiceRecording ? c.audio.file : null}
            onRecorded={(file) => c.setAudio({
              file, title: 'Vocal personnel', artist: '',
              license: 'baaro_original', source_url: '', isVoiceRecording: true,
            })}
            onClear={() => c.setAudio(null)}
          />
        )}
        {showSchedule && <ScheduleField value={c.publishAt} onChange={c.setPublishAt} />}
      </div>

      {/* Pied fixe : bouton de publication */}
      <div
        className="sticky bottom-0 z-10 shrink-0 bg-inherit px-3 pt-2.5 border-t !border-baaro-border"
        style={{ paddingBottom: `calc(0.625rem + env(safe-area-inset-bottom) + ${keyboardInset}px)` }}
      >
        <button
          disabled={c.creating || c.isEmpty}
          onClick={c.submit}
          className="w-full py-2.5 rounded-xl text-sm font-bold flex items-center justify-center gap-1.5 disabled:opacity-50 active:scale-[0.98] transition-all shadow-md"
          style={{ background: GOLD, color: C.bg }}
        >
          {c.creating ? (
            c.progress || 'Publication...'
          ) : (
            <>
              <Plus size={16} />
              {scheduled ? 'Programmer la story' : 'Publier la story'}
            </>
          )}
        </button>
      </div>
    </div>
  );
  if (embedded) return body;
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm sm:p-4">
      {body}
    </div>,
    document.body
  );
}
