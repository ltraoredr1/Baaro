import { useMemo, useState } from "react";
import { Brain, RotateCcw, Trophy } from "lucide-react";

const QUESTIONS = [
  { category: "Géographie", q: "Quelle est la capitale du Mali ?", a: ["Sikasso", "Bamako", "Ségou", "Mopti"], c: 1, fact: "Bamako est la capitale du Mali." },
  { category: "Sciences", q: "Quelle planète est surnommée la planète rouge ?", a: ["Vénus", "Mars", "Jupiter", "Mercure"], c: 1, fact: "Mars doit sa couleur rouge à des oxydes de fer présents à sa surface." },
  { category: "Culture", q: "Quel instrument à cordes est emblématique de la musique mandingue ?", a: ["Kora", "Balafon", "Ngoni", "Dunun"], c: 0, fact: "La kora est un instrument à cordes majeur des traditions mandingues." },
  { category: "Sport", q: "Combien de joueurs une équipe de football aligne-t-elle au début du match ?", a: ["9", "10", "11", "12"], c: 2, fact: "Une équipe aligne 11 joueurs, gardien compris." },
  { category: "Histoire", q: "Tombouctou fut un grand centre intellectuel de quel empire ?", a: ["Empire du Mali", "Empire romain", "Empire aztèque", "Empire mongol"], c: 0, fact: "Tombouctou fut un grand centre intellectuel et commercial de l'Empire du Mali." },
  { category: "Sciences", q: "Quel gaz les plantes absorbent-elles pour la photosynthèse ?", a: ["Oxygène", "Azote", "Dioxyde de carbone", "Hydrogène"], c: 2, fact: "Les plantes utilisent le dioxyde de carbone, l'eau et la lumière." },
  { category: "Géographie", q: "Dans quel pays se trouve Dakar ?", a: ["Gambie", "Sénégal", "Guinée", "Bénin"], c: 1, fact: "Dakar est la capitale du Sénégal." },
  { category: "Nature", q: "Quel est le plus grand mammifère vivant ?", a: ["Éléphant", "Girafe", "Baleine bleue", "Rhinocéros"], c: 2, fact: "La baleine bleue est le plus grand animal connu." },
  { category: "Technologie", q: "Que signifie GPS ?", a: ["Global Positioning System", "General Phone Signal", "Geo Personal Service", "Global Power Source"], c: 0, fact: "GPS signifie Global Positioning System." },
  { category: "Géographie", q: "Quel fleuve traverse Bamako ?", a: ["Le Sénégal", "Le Niger", "Le Nil", "Le Congo"], c: 1, fact: "Le fleuve Niger traverse Bamako." },
  { category: "Sciences", q: "Combien de côtés possède un hexagone ?", a: ["5", "6", "7", "8"], c: 1, fact: "Un hexagone possède six côtés." },
  { category: "Culture", q: "Le djembé traditionnel est principalement fabriqué avec…", a: ["Du bois et une peau", "Du verre", "Du métal", "De la pierre"], c: 0, fact: "Le djembé traditionnel est un tambour en bois recouvert d'une peau tendue." },
  { category: "Géographie", q: "Quel est le plus grand continent par sa superficie ?", a: ["Afrique", "Europe", "Asie", "Amérique du Sud"], c: 2, fact: "L'Asie est le plus vaste continent." },
  { category: "Sciences", q: "À quelle température l'eau bout-elle au niveau de la mer ?", a: ["50 °C", "80 °C", "100 °C", "120 °C"], c: 2, fact: "Au niveau de la mer, l'eau bout autour de 100 °C." },
  { category: "Sport", q: "Combien de minutes dure un match de football réglementaire, hors temps additionnel ?", a: ["60", "80", "90", "100"], c: 2, fact: "Un match standard comporte deux périodes de 45 minutes." },
  { category: "Culture", q: "Quel art oral est associé aux griots d'Afrique de l'Ouest ?", a: ["La transmission des récits et généalogies", "La sculpture sur glace", "L'opéra baroque", "La calligraphie japonaise"], c: 0, fact: "Les griots transmettent notamment récits, généalogies et mémoire collective." },
  { category: "Nature", q: "Comment appelle-t-on un animal qui se nourrit uniquement de végétaux ?", a: ["Carnivore", "Herbivore", "Omnivore", "Insectivore"], c: 1, fact: "Un herbivore se nourrit de végétaux." },
  { category: "Technologie", q: "Quel composant exécute principalement les instructions d'un ordinateur ?", a: ["Écran", "Clavier", "Processeur", "Haut-parleur"], c: 2, fact: "Le processeur exécute les instructions des programmes." },
  { category: "Géographie", q: "Quel océan borde la côte ouest de l'Afrique ?", a: ["Pacifique", "Atlantique", "Arctique", "Indien"], c: 1, fact: "La façade ouest de l'Afrique donne sur l'océan Atlantique." },
  { category: "Sciences", q: "Quelle partie de la plante absorbe principalement l'eau du sol ?", a: ["Fleur", "Feuille", "Racine", "Fruit"], c: 2, fact: "Les racines absorbent l'eau et les sels minéraux du sol." },
  { category: "Sport", q: "Dans quel sport utilise-t-on un panier et un ballon que l'on fait rebondir ?", a: ["Basketball", "Tennis", "Handball", "Volleyball"], c: 0, fact: "Le basketball se joue avec un ballon et des paniers." },
  { category: "Histoire", q: "Quel ensemble est associé à la tradition savante de Tombouctou ?", a: ["Manuscrits de Tombouctou", "Papyrus de Rome", "Codex maya", "Tablettes d'Ur"], c: 0, fact: "Les manuscrits de Tombouctou témoignent d'une longue tradition intellectuelle." },
  { category: "Nature", q: "Quel organe pompe le sang dans le corps humain ?", a: ["Poumon", "Cœur", "Foie", "Rein"], c: 1, fact: "Le cœur propulse le sang dans le système circulatoire." },
  { category: "Culture", q: "Le balafon est un instrument de quelle famille ?", a: ["Percussion", "Vent", "Cordes frottées", "Clavier électronique"], c: 0, fact: "Le balafon est un instrument à lames frappées de la famille des percussions." },
  { category: "Sciences", q: "Quel est le symbole chimique de l'or ?", a: ["Ag", "Au", "Fe", "O"], c: 1, fact: "Le symbole chimique de l'or est Au." },
  { category: "Géographie", q: "Quelle monnaie est utilisée au Mali ?", a: ["Naira", "Cedi", "Franc CFA (UEMOA)", "Dalasi"], c: 2, fact: "Le Mali utilise le franc CFA émis par la BCEAO dans l'UEMOA." },
  { category: "Technologie", q: "Quel appareil sert à mesurer la température ?", a: ["Baromètre", "Thermomètre", "Altimètre", "Compas"], c: 1, fact: "Un thermomètre mesure la température." },
  { category: "Nature", q: "Comment appelle-t-on la transformation de la chenille en papillon ?", a: ["Germination", "Métamorphose", "Érosion", "Pollinisation"], c: 1, fact: "La chenille subit une métamorphose avant de devenir papillon." },
  { category: "Sport", q: "Quelle couleur de carton signifie généralement l'expulsion au football ?", a: ["Jaune", "Vert", "Rouge", "Bleu"], c: 2, fact: "Le carton rouge signifie l'expulsion du joueur." },
  { category: "Histoire", q: "Quelle ville malienne est célèbre pour sa Grande Mosquée en banco ?", a: ["Djenné", "Kayes", "Kidal", "Bougouni"], c: 0, fact: "La Grande Mosquée de Djenné est un monument emblématique en terre crue." },
];

function getDailyQuestions() {
  const now = new Date();
  const start = new Date(now.getFullYear(), 0, 0);
  const day = Math.floor((now - start) / 86400000);
  const startIndex = (day * 5) % QUESTIONS.length;
  return Array.from({ length: 5 }, (_, index) => QUESTIONS[(startIndex + index) % QUESTIONS.length]);
}

export default function DailyQuiz() {
  const questions = useMemo(getDailyQuestions, []);
  const [step, setStep] = useState(0);
  const [selected, setSelected] = useState(null);
  const [score, setScore] = useState(0);
  const [finished, setFinished] = useState(false);
  const current = questions[step];

  const answer = (index) => {
    if (selected !== null) return;
    setSelected(index);
    if (index === current.c) setScore((value) => value + 1);
  };
  const next = () => {
    if (step === questions.length - 1) setFinished(true);
    else { setStep((value) => value + 1); setSelected(null); }
  };
  const restart = () => { setStep(0); setSelected(null); setScore(0); setFinished(false); };

  return (
    <article className="rounded-2xl border border-amber-400/20 bg-gradient-to-br from-amber-500/15 to-orange-500/5 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-amber-300">
          <Brain size={18} />
          <span className="text-xs font-black uppercase tracking-wider">Quiz du jour</span>
        </div>
        <span className="text-[10px] text-white/55">5 questions</span>
      </div>
      {!finished ? (
        <>
          <div className="flex items-center justify-between text-[11px] text-white/60">
            <span>{current.category}</span><span>Question {step + 1}/5</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-black/20">
            <div className="h-full rounded-full bg-amber-300 transition-all" style={{ width: `${((step + 1) / 5) * 100}%` }} />
          </div>
          <p className="text-sm font-bold text-white">{current.q}</p>
          <div className="grid grid-cols-2 gap-2">
            {current.a.map((answerText, index) => {
              const correct = index === current.c;
              const chosen = selected === index;
              const answered = selected !== null;
              return (
                <button key={answerText} type="button" disabled={answered} onClick={() => answer(index)}
                  className={`min-h-10 rounded-xl border px-2 py-2 text-xs font-semibold text-left ${
                    answered && correct ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-200"
                    : chosen ? "border-rose-400/60 bg-rose-500/20 text-rose-200"
                    : "border-white/10 bg-black/10 text-white/85 hover:bg-white/10"
                  }`}>{answerText}</button>
              );
            })}
          </div>
          {selected !== null && (
            <div className="space-y-2">
              <p className="text-xs text-white/75" role="status">
                {selected === current.c ? "Bonne réponse ! " : "Pas cette fois. "}{current.fact}
              </p>
              <button type="button" onClick={next}
                className="w-full min-h-10 rounded-xl bg-amber-300/20 px-3 py-2 text-xs font-bold text-amber-100 hover:bg-amber-300/30">
                {step === 4 ? "Voir mon résultat" : "Question suivante"}
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="py-2 text-center space-y-3">
          <Trophy size={30} className="mx-auto text-amber-300" />
          <p className="text-lg font-black text-white">{score}/5 bonnes réponses</p>
          <p className="text-xs text-white/65">
            {score === 5 ? "Excellent ! Un sans-faute." : score >= 3 ? "Bien joué ! Continue à apprendre." : "Continue à jouer, tu progresseras."}
          </p>
          <button type="button" onClick={restart}
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-amber-300/20 px-4 py-2 text-xs font-bold text-amber-100">
            <RotateCcw size={14} /> Rejouer
          </button>
        </div>
      )}
    </article>
  );
}
