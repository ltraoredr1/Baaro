import { useEffect, useRef, useState } from 'react';
import { Mic, Square, Trash2 } from 'lucide-react';

const MAX_RECORDING_MS = 120_000;

export function StoryVoiceRecorder({ file, onRecorded, onClear, onRecordingChange }) {
  const [recording, setRecording] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const startedAtRef = useRef(0);
  const timeoutRef = useRef(null);

  useEffect(() => {
    if (!file) { setPreviewUrl(''); return undefined; }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const release = () => {
    if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    timeoutRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    recorderRef.current = null;
    setRecording(false);
    setStarting(false);
    onRecordingChange?.(false);
  };

  useEffect(() => () => {
    try { if (recorderRef.current?.state === 'recording') recorderRef.current.stop(); } catch {}
    streamRef.current?.getTracks().forEach((track) => track.stop());
    if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
  }, []);

  const stop = () => {
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
  };

  const start = async () => {
    if (starting || recording || file) return;
    setStarting(true);
    setError('');
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        throw new Error('L’enregistrement vocal n’est pas disponible sur cet appareil.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const formats = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'];
      const mime = formats.find((type) => MediaRecorder.isTypeSupported?.(type));
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      startedAtRef.current = Date.now();
      recorder.ondataavailable = (event) => {
        if (event.data?.size) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        setError('Erreur pendant l’enregistrement vocal.');
        release();
      };
      recorder.onstop = () => {
        const seconds = Math.max(1, Math.min(120, Math.round((Date.now() - startedAtRef.current) / 1000)));
        const type = recorder.mimeType || chunksRef.current[0]?.type || 'audio/webm';
        const ext = type.includes('mp4') ? 'm4a' : 'webm';
        const blob = new Blob(chunksRef.current, { type });
        if (blob.size) {
          onRecorded?.(new File([blob], 'baaro-voice-' + Date.now() + '.' + ext, {
            type, lastModified: Date.now(),
          }), seconds);
        } else {
          setError('Aucun son enregistré. Réessaie.');
        }
        release();
      };
      recorder.start(250);
      setRecording(true);
      setStarting(false);
      onRecordingChange?.(true);
      timeoutRef.current = window.setTimeout(stop, MAX_RECORDING_MS);
    } catch (cause) {
      release();
      setError(cause?.message || 'Impossible d’accéder au microphone. Vérifie son autorisation.');
    }
  };

  return (
    <div className="rounded-xl border border-white/15 bg-black/20 p-3 space-y-2"
      onClick={(event) => event.stopPropagation()}
      onTouchStart={(event) => event.stopPropagation()}
      onTouchEnd={(event) => event.stopPropagation()}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-white">Message vocal · 2 minutes maximum</span>
        {!file && !recording && (
          <button type="button" onClick={start} disabled={starting}
            className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-200 disabled:opacity-50">
            <Mic size={14} /> {starting ? 'Ouverture du micro…' : 'Enregistrer'}
          </button>
        )}
        {recording && (
          <button type="button" onClick={stop}
            className="inline-flex items-center gap-1.5 rounded-full bg-rose-500 px-3 py-2 text-xs font-semibold text-white animate-pulse">
            <Square size={13} fill="currentColor" /> Terminer
          </button>
        )}
      </div>
      {recording && <p className="text-xs text-rose-200">Enregistrement en cours…</p>}
      {file && previewUrl && (
        <div className="flex items-center gap-2">
          <audio src={previewUrl} controls preload="metadata" className="h-9 min-w-0 flex-1" />
          <button type="button" onClick={onClear} aria-label="Supprimer le vocal" className="rounded-lg p-2 text-rose-300">
            <Trash2 size={16} />
          </button>
        </div>
      )}
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    </div>
  );
}
