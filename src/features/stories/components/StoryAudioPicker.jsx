import { useCallback, useEffect, useRef } from 'react';
import SoundPicker from '../../videos/components/SoundPicker.jsx';
import { useSoundPicker } from '../../videos/hooks/useSoundPicker.js';
import { useSounds } from '../../videos/hooks/useSounds.js';
import { MAX_AUDIO_BYTES } from '../constants.js';

/** Réutilise les mêmes bibliothèques et sources sonores que le créateur vidéo. */
export default function StoryAudioPicker({ selectedAudio, onSelectAudio }) {
  const { sounds } = useSounds();
  const publishSelection = useCallback((sound) => {
    // Un fichier personnel n’a pas de crédit d’artiste connu par défaut.
    onSelectAudio(sound?.file ? { ...sound, artist: '' } : sound);
  }, [onSelectAudio]);
  const picker = useSoundPicker(sounds, {
    onSelectSound: publishSelection,
    maxFileBytes: MAX_AUDIO_BYTES,
  });
  const previousAudioRef = useRef(selectedAudio);

  useEffect(() => {
    picker.setSelectedSound(selectedAudio || null);
  }, [selectedAudio, picker.setSelectedSound]);

  useEffect(() => {
    const previous = previousAudioRef.current;
    if (previous?.file && previous !== selectedAudio && previous.audio_url?.startsWith('blob:')) {
      URL.revokeObjectURL(previous.audio_url);
    }
    previousAudioRef.current = selectedAudio;
  }, [selectedAudio]);

  useEffect(() => () => {
    const previous = previousAudioRef.current;
    if (previous?.file && previous.audio_url?.startsWith('blob:')) {
      URL.revokeObjectURL(previous.audio_url);
    }
  }, []);

  return <SoundPicker soundPicker={picker} hasFile={false} bakedAudio={false} />;
}
