import { useState } from 'react';
import { Send } from 'lucide-react';
import { StoryVoiceRecorder } from './StoryVoiceRecorder.jsx';

export function ReplyBar({ story, onSend, onPause }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [voiceFile, setVoiceFile] = useState(null);
  const [voiceSeconds, setVoiceSeconds] = useState(0);

  const submit = async () => {
    const t = text.trim();
    if ((!t && !voiceFile) || sending) return;
    setSending(true);
    try {
      const ok = await onSend(story, t, voiceFile, voiceSeconds);
      if (ok) {
        setText('');
        setVoiceFile(null);
        setVoiceSeconds(0);
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
      <input
        value={text}
        aria-label="Envoyer un message en réponse à la story"
        onChange={(e) => setText(e.target.value)}
        onFocus={() => onPause(true)}
        onBlur={() => onPause(false)}
        onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
        maxLength={500}
        placeholder="Envoyer un message…"
        className="flex-1 min-w-0 px-4 py-2 rounded-full text-sm text-white placeholder-white/50 bg-white/10 border border-white/25 backdrop-blur-md outline-none focus:border-white/60"
      />
      <button
        onClick={submit}
        disabled={sending || (!text.trim() && !voiceFile)}
        aria-label="Envoyer"
        className="p-2.5 rounded-full bg-white/15 text-white border border-white/25 disabled:opacity-40"
      >
        <Send size={16} />
      </button>
      </div>
      <StoryVoiceRecorder
        file={voiceFile}
        onRecorded={(file, seconds) => { setVoiceFile(file); setVoiceSeconds(seconds); onPause(true); }}
        onClear={() => { setVoiceFile(null); setVoiceSeconds(0); }}
        onRecordingChange={(active) => onPause(active)}
      />
    </div>
  );
}
