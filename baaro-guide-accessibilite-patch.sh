#!/data/data/com.termux/files/usr/bin/bash
set -e
cd "$HOME/Baaro"

[ "$(git branch --show-current)" = "main" ] || {
  echo "Erreur : place-toi sur main."
  exit 1
}

python3 - <<'PY'
from pathlib import Path

def edit(path, replacements):
    p = Path(path)
    s = p.read_text()
    before = s
    for old, new in replacements:
        if old in s:
            s = s.replace(old, new, 1)
        elif new not in s:
            raise SystemExit(f"Patch interrompu : contenu inattendu dans {path}")
    if s != before:
        p.write_text(s)
        print("Corrigé :", path)
    else:
        print("Déjà corrigé :", path)

edit("src/features/guide/GuideTour.jsx", [
('''import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Sparkles, X, Volume2, Square } from "lucide-react";
import { COLORS } from "../../theme.js";
import { STEPS, stepText, ui } from "./guideContent.js";''',
'''import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Sparkles, X, Volume2, VolumeX } from "lucide-react";
import { COLORS } from "../../theme.js";
import { speak, stopSpeaking, isSpeaking, onSpeakingChange } from "../../lib/simpleMode.js";
import { STEPS, stepText, ui } from "./guideContent.js";'''),
('''  const [rect, setRect] = useState(null);
  const [speaking, setSpeaking] = useState(false);

  const stopSpeech = () => {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setSpeaking(false);
  };

  const speakStep = () => {
    if (!("speechSynthesis" in window)) return;
    if (speaking) {
      stopSpeech();
      return;
    }
    const utterance = new SpeechSynthesisUtterance(
      [text.title, text.body, text.tip].filter(Boolean).join(". ")
    );
    utterance.lang = String(lang).toLowerCase().startsWith("en") ? "en-US" : "fr-FR";
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    window.speechSynthesis.cancel();
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  };

  useEffect(() => {
    stopSpeech();
    return () => {
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    };
  }, [stepIndex]);''',
'''  const [rect, setRect] = useState(null);
  const [speaking, setSpeaking] = useState(isSpeaking);

  useEffect(() => onSpeakingChange(setSpeaking), []);

  const speakStep = () => {
    if (speaking) {
      stopSpeaking();
      return;
    }
    speak([text.title, text.body, text.tip].filter(Boolean).join(". "), lang);
  };

  useEffect(() => {
    stopSpeaking();
    return () => stopSpeaking();
  }, [stepIndex]);'''),
('''            className="p-1.5 rounded-full hover:bg-white/10 transition"
            className="!text-baaro-muted"''',
'''            className="p-1.5 rounded-full hover:bg-white/10 transition !text-baaro-muted"'''),
('''          className="mt-3 min-h-11 px-4 rounded-xl border inline-flex items-center justify-center gap-2 text-sm font-semibold"
          className="!border-baaro-border-gold !text-baaro-gold"''',
'''          className="mt-3 min-h-11 px-4 rounded-xl border inline-flex items-center justify-center gap-2 text-sm font-semibold !border-baaro-border-gold !text-baaro-gold"'''),
('''          aria-label={speaking ? "Arrêter la lecture" : "Écouter les explications"}
        >
          {speaking ? <Square size={17} /> : <Volume2 size={18} />}
          {speaking ? "Arrêter" : "Écouter"}''',
'''          aria-label={speaking ? "Arrêter la lecture" : "Écouter les explications"}
        >
          {speaking ? <VolumeX size={17} /> : <Volume2 size={18} />}
          {speaking ? "Arrêter" : "Écouter"}'''),
('''            className="flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-semibold border disabled:opacity-30 transition"
            className="!border-baaro-border !text-baaro-ivory"''',
'''            className="flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-semibold border disabled:opacity-30 transition !border-baaro-border !text-baaro-ivory"'''),
('''            className="flex items-center gap-1 font-semibold hover:opacity-80"
            className="!text-baaro-gold"''',
'''            className="flex items-center gap-1 font-semibold hover:opacity-80 !text-baaro-gold"'''),
('''            className="hover:opacity-80 underline underline-offset-2"
            className="!text-baaro-muted"''',
'''            className="hover:opacity-80 underline underline-offset-2 !text-baaro-muted"'''),
])

edit("src/features/guide/GuideHost.jsx", [
('''            className="w-full max-w-md rounded-3xl border shadow-2xl p-5"
            className="!bg-baaro-surface !border-baaro-border-gold"''',
'''            className="w-full max-w-md rounded-3xl border shadow-2xl p-5 !bg-baaro-surface !border-baaro-border-gold"'''),
('''                  className="text-lg font-bold"
                  className="!text-baaro-ivory"''',
'''                  className="text-lg font-bold !text-baaro-ivory"'''),
('''                className="p-1.5 rounded-full hover:bg-white/10 transition"
                className="!text-baaro-muted"''',
'''                className="p-1.5 rounded-full hover:bg-white/10 transition !text-baaro-muted"'''),
])

edit("src/features/guide/guideContent.js", [
(''' * Langues : fr (défaut) et en. Les autres langues retombent sur le français.''',
''' * Langues du contenu intégré : français et anglais. Les autres langues
 * utilisent actuellement le français en secours ; elles ne sont pas traduites ici.'''),
])
PY

git add src/features/guide/GuideTour.jsx src/features/guide/GuideHost.jsx src/features/guide/guideContent.js
if git diff --cached --quiet; then
  echo "Aucune modification : patch déjà appliqué."
  exit 0
fi
git commit -m "fix: fiabiliser le guide vocal et ses styles"
git push origin main
echo "BAARO : correction poussée sur main."
