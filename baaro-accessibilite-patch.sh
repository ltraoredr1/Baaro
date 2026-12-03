#!/data/data/com.termux/files/usr/bin/bash
set -e
cd "$HOME/Baaro"
[ "$(git branch --show-current)" = "main" ] || { echo "Erreur : passe sur main."; exit 1; }

python3 - <<'PY'
from pathlib import Path

def replace_once(file, old, new):
    p = Path(file)
    s = p.read_text()
    if new in s:
        print("Déjà appliqué :", file)
        return
    if old not in s:
        raise SystemExit("Arrêt : contenu inattendu dans " + file)
    p.write_text(s.replace(old, new, 1))
    print("Modifié :", file)

f = "src/features/guide/GuideTour.jsx"
replace_once(f,
'import { ChevronLeft, ChevronRight, Sparkles, X } from "lucide-react";',
'import { ChevronLeft, ChevronRight, Sparkles, X, Volume2, Square } from "lucide-react";')

replace_once(f,
'  const [rect, setRect] = useState(null);',
'''  const [rect, setRect] = useState(null);
  const [speaking, setSpeaking] = useState(false);

  const speakStep = () => {
    if (!("speechSynthesis" in window)) return;
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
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
    setSpeaking(false);
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    return () => {
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    };
  }, [stepIndex]);''')

replace_once(f,
'''        <p className="text-sm mt-1.5 leading-relaxed" style={{ color: COLORS.mutedLight }}>
          {text.body}
        </p>''',
'''        <p className="text-sm mt-1.5 leading-relaxed" style={{ color: COLORS.mutedLight }}>
          {text.body}
        </p>
        <button
          type="button"
          onClick={speakStep}
          className="mt-3 min-h-11 px-4 rounded-xl border inline-flex items-center justify-center gap-2 text-sm font-semibold"
          style={{ borderColor: COLORS.borderGold, color: COLORS.gold }}
          aria-label={speaking ? "Arrêter la lecture" : "Écouter les explications"}
        >
          {speaking ? <Square size={17} /> : <Volume2 size={18} />}
          {speaking ? "Arrêter" : "Écouter"}
        </button>''')

f = "src/features/guide/guideContent.js"
replacements = [
('Tu peux quitter à tout moment et reprendre avec le bouton « ? ».',
 'Tu peux quitter à tout moment. Pour retrouver le guide, ouvre le bouton rond de l’assistant.'),
('You can quit anytime and resume with the “?” button.',
 'You can quit anytime. Tap the round assistant button to reopen the guide.'),
('Le bouton « ? » relance la visite ou ouvre le Guide IA.',
 'Ouvre le bouton rond de l’assistant pour retrouver le guide.'),
('The “?” button restarts the tour or opens the AI Guide.',
 'Tap the round assistant button to reopen the guide.'),
('Je me débrouille. Le bouton « ? » reste disponible.',
 'Je me débrouille. Je pourrai retrouver le guide avec le bouton de l’assistant.'),
("I'll figure it out. The “?” button stays available.",
 "I'll figure it out. I can reopen the guide with the assistant button.")
]
for old, new in replacements:
    s = Path(f).read_text()
    if old in s:
        Path(f).write_text(s.replace(old, new, 1))

f = "src/components/Navigation.jsx"
p = Path(f)
s = p.read_text()
s = s.replace(
 'className={`flex flex-col items-center gap-1 px-2 py-1.5 rounded-xl transition-all duration-300 ${',
 'className={`flex min-h-14 min-w-11 flex-col items-center justify-center gap-1 px-1.5 py-1 rounded-xl transition-all duration-300 ${',
 1)
s = s.replace(
 'className={`flex flex-col items-center gap-1 px-2 py-1.5 rounded-xl transition-all duration-300 cursor-pointer ${',
 'className={`flex min-h-14 min-w-11 flex-col items-center justify-center gap-1 px-1.5 py-1 rounded-xl transition-all duration-300 cursor-pointer ${',
 1)
s = s.replace('text-[9px] sm:text-[10px] font-semibold tracking-tight',
              'text-[11px] font-semibold tracking-tight')
p.write_text(s)
print("Corrections accessibilité appliquées.")
PY

git add src/features/guide/GuideTour.jsx src/features/guide/guideContent.js src/components/Navigation.jsx
if git diff --cached --quiet; then
  echo "Aucun changement à committer : patch déjà appliqué."
  exit 0
fi
git commit -m "feat: rendre le guide BAARO plus accessible"
git push origin main
