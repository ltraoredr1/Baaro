import { useEffect, useRef, useState } from 'react';
import { ViewerHeader } from './ViewerHeader.jsx';
import { ViewerContent } from './ViewerContent.jsx';
import { ViewerActions } from './ViewerActions.jsx';
import { ReplyBar } from './ReplyBar.jsx';
import { QuickReplies } from './QuickReplies.jsx';
import { StoryReplies } from './StoryReplies.jsx';
import { ReactionBar } from './ReactionBar.jsx';

/**
 * Visionneuse plein écran.
 * readOnly = true (highlights) : pas de réactions, réponses, stats ni suppression.
 */
export function StoryViewer({
  stories, userId, viewer, actions, cart, counts,
  readOnly = false, reactionsOnly = false, onOpenEngagement, onOpenInsights, onAddHighlight, onOpenProfile, onOpenProduct, onHideAuthor,
}) {
  const videoRef = useRef(null);
  const audioRef = useRef(null);
  const [audioNeedsTap, setAudioNeedsTap] = useState(false);
  const [videoMuted, setVideoMuted] = useState(true);
  const story = viewer.currentStory;
  const pressedAt = useRef(0);
  const longPress = useRef(false);

  const isControl = (target) => target.closest?.('input, textarea, select, button, a, audio, [contenteditable="true"]');
  const holdStart = (event) => {
    if (isControl(event.target)) return;
    pressedAt.current = Date.now();
    longPress.current = false;
    viewer.setIsPaused(true);
  };
  const holdEnd = (event) => {
    if (isControl(event.target)) return;
    if (pressedAt.current) longPress.current = Date.now() - pressedAt.current > 350;
    pressedAt.current = 0;
    if (document.activeElement?.matches?.('input, textarea, [contenteditable="true"]')) return;
    viewer.setIsPaused(false);
  };
  // Relâcher un appui long ne doit pas changer de story.
  const tap = (go) => () => {
    if (longPress.current) { longPress.current = false; return; }
    go();
  };

  const toggleVideoSound = () => {
    const video = videoRef.current;
    if (!video || !story) return;
    const muted = !video.muted;
    video.muted = muted;
    setVideoMuted(muted);
    if (!muted) video.play().catch(() => {});
  };

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) {
      setAudioNeedsTap(false);
      return;
    }
    if (viewer.isPaused) {
      audio.pause();
    } else {
      audio.play()
        .then(() => setAudioNeedsTap(false))
        .catch(() => setAudioNeedsTap(true));
    }
  }, [story?.id, story?.audio_url, viewer.isPaused]);

  if (!story) return null;
  const isMine = story.author_id === userId;
  const msg = actions?.modalMsg;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 backdrop-blur-md select-none"
      role="dialog"
      aria-modal="true"
      aria-label="Visionneuse de stories"
      onClick={viewer.close}
    >
      <div
        className="relative w-full h-full sm:w-[420px] sm:h-[85vh] sm:rounded-2xl overflow-hidden bg-zinc-950 shadow-2xl flex flex-col justify-between border border-zinc-800/50"
        onClick={(e) => e.stopPropagation()}
        onMouseDown={holdStart}
        onMouseUp={holdEnd}
        onTouchStart={holdStart}
        onTouchEnd={holdEnd}
        onTouchCancel={holdEnd}
      >
        {story.audio_url && (
          <>
            <audio
              ref={audioRef}
              src={story.audio_url}
              loop
              preload="auto"
              onPlay={() => setAudioNeedsTap(false)}
              onError={() => setAudioNeedsTap(true)}
            />
            {audioNeedsTap && (
              <button
                type="button"
                className="absolute right-4 top-20 z-40 rounded-full border border-white/30 bg-black/75 px-3 py-2 text-xs font-semibold text-white"
                onClick={(event) => {
                  event.stopPropagation();
                  audioRef.current?.play()
                    .then(() => setAudioNeedsTap(false))
                    .catch(() => setAudioNeedsTap(true));
                }}
              >
                Activer la musique
              </button>
            )}
          </>
        )}

        <ViewerHeader stories={stories} index={viewer.index} progress={viewer.progress} story={story} videoRef={videoRef} videoMuted={videoMuted} onToggleVideoSound={toggleVideoSound} onClose={viewer.close} />
        {actions?.reactionBurst?.storyId === story.id && (
          <div
            key={actions.reactionBurst.id}
            aria-hidden="true"
            className="absolute inset-0 z-30 flex items-center justify-center pointer-events-none"
          >
            <span className="text-7xl drop-shadow-2xl animate-bounce">
              {actions.reactionBurst.emoji}
            </span>
          </div>
        )}

        <ViewerContent
          story={story}
          userId={userId}
          viewer={viewer}
          cart={cart}
          videoRef={videoRef}
          videoMuted={videoMuted}
          readOnly={readOnly}
          actions={actions}
          onOpenProfile={onOpenProfile}
          onOpenProduct={onOpenProduct}
        />

        <div role="button" tabIndex={0} aria-label="Précédent" className="absolute inset-y-0 left-0 w-1/3 z-20 cursor-pointer" onClick={tap(viewer.previous)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " " || e.key === "ArrowLeft") { e.preventDefault(); viewer.previous(); } }} />
        <div role="button" tabIndex={0} aria-label="Suivant" className="absolute inset-y-0 right-0 w-1/3 z-20 cursor-pointer" onClick={tap(viewer.next)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " " || e.key === "ArrowRight") { e.preventDefault(); viewer.next(); } }} />

        {!readOnly && actions && (
          <div className="absolute bottom-0 inset-x-0 z-30 p-4 pt-10 bg-gradient-to-t from-black/85 via-black/50 to-transparent space-y-2">
            {reactionsOnly ? (
              <ReactionBar
                current={actions.getReaction(story)}
                busy={actions.busy || actions.isReacting?.(story)}
                onReact={(emoji) => actions.react(story, emoji)}
              />
            ) : (
              <>
                {msg && (
                  <div className={`px-3 py-1.5 rounded-lg text-xs ${msg.type === 'error' ? 'bg-red-500/80 text-white' : 'bg-green-500/80 text-white'}`}>
                    {msg.text}
                  </div>
                )}
                {!isMine && (<><QuickReplies story={story} busy={actions.busy} onSend={actions.quickReply} /><ReplyBar key={story.id} story={story} onSend={actions.reply} onPause={viewer.setIsPaused} /></>)}
                {isMine && <StoryReplies key={story.id} storyId={story.id} onPause={viewer.setIsPaused} onOpenProfile={onOpenProfile} />}
                <ViewerActions
                  story={story}
                  isMine={isMine}
                  current={actions.getReaction(story)}
                  busy={actions.busy}
                  reacting={actions.isReacting?.(story)}
                  counts={counts[story.id]}
                  onReact={actions.react}
                  onShare={actions.share}
                  onRemove={actions.remove}
                  onOpenEngagement={(type) => onOpenEngagement(type, story.id)}
                  onOpenInsights={onOpenInsights}
                  onAddHighlight={onAddHighlight}
                  onHideAuthor={onHideAuthor}
                />
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
