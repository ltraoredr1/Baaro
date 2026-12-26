import { useEffect, useRef, useState } from "react";
import { getBestAudioMime } from "../../../lib/chatMedia.js";

export const MAX_VOICE_SECONDS = 120;

// Enregistrement d'un vocal : start → stop → clip { blob, url, seconds }.
export function useVoiceRecorder({ onError } = {}) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [clip, setClip] = useState(null);
  const recorderRef = useRef(null);
  const timerRef = useRef(null);
  const requestRef = useRef(0);
  const startingRef = useRef(false);

  const release = () => {
    clearInterval(timerRef.current);
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder?.state === "recording") recorder.stop();
  };

  // Fermeture de la feuille : on coupe le micro et on jette l'enregistrement.
  useEffect(() => () => {
    requestRef.current += 1;
    release();
  }, []);

  useEffect(() => () => {
    if (clip?.url) URL.revokeObjectURL(clip.url);
  }, [clip]);

  const stop = () => {
    clearInterval(timerRef.current);
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    setRecording(false);
  };

  const start = async () => {
    if (startingRef.current || recorderRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      onError?.("L'enregistrement vocal n'est pas disponible sur cet appareil.");
      return;
    }
    startingRef.current = true;
    const request = ++requestRef.current;
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (request !== requestRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const mime = getBestAudioMime();
      const options = MediaRecorder.isTypeSupported(mime) ? { mimeType: mime } : undefined;
      const recorder = new MediaRecorder(stream, options);
      const chunks = [];
      const startedAt = Date.now();
      const micro = stream;
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onstop = () => {
        micro.getTracks().forEach((track) => track.stop());
        if (recorderRef.current === recorder) recorderRef.current = null;
        if (request !== requestRef.current) return;
        const type = (recorder.mimeType || mime).split(";")[0];
        const blob = new Blob(chunks, { type });
        if (!blob.size) {
          onError?.("Aucun son n'a été enregistré.");
          return;
        }
        const length = Math.round((Date.now() - startedAt) / 1000);
        setClip({
          blob,
          url: URL.createObjectURL(blob),
          seconds: Math.min(MAX_VOICE_SECONDS, Math.max(1, length)),
        });
      };
      recorder.start(500);
      recorderRef.current = recorder;
      setClip(null);
      setSeconds(0);
      setRecording(true);
      timerRef.current = setInterval(() => {
        const elapsed = Math.floor((Date.now() - startedAt) / 1000);
        setSeconds(elapsed);
        if (elapsed >= MAX_VOICE_SECONDS) stop();
      }, 500);
    } catch (error) {
      console.error("[voice-comment]", error);
      stream?.getTracks().forEach((track) => track.stop());
      onError?.("Impossible d'accéder au micro. Vérifie l'autorisation.");
    } finally {
      startingRef.current = false;
    }
  };

  const discard = () => {
    requestRef.current += 1;
    release();
    setRecording(false);
    setClip(null);
    setSeconds(0);
  };

  // Voix reprise d'un brouillon : ignorée si un enregistrement est déjà en cours.
  const restore = (blob, length) => {
    if (recorderRef.current || startingRef.current) return;
    setClip({ blob, url: URL.createObjectURL(blob), seconds: length });
  };

  return { recording, seconds, clip, start, stop, discard, restore };
}
