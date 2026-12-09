import { useMemo, useState } from "react";
import { BookOpen, Search, Sparkles, ChevronDown, ChevronUp } from "lucide-react";

const CONTENTS = [
  { id: "teranga", category: "Culture", title: "La teranga : l’art de recevoir", readTime: "2 min", intro: "En Afrique de l’Ouest, l’hospitalité est souvent bien plus qu’une politesse : c’est une manière de vivre ensemble.", body: "La teranga est un mot wolof souvent associé à l’hospitalité sénégalaise. Il évoque l’accueil, le partage et l’attention portée à l’invité. Dans de nombreuses communautés ouest-africaines, on accueille autour d’un repas, on prend le temps de demander des nouvelles et l’on veille à ce que personne ne se sente oublié. Les pratiques changent selon les familles et les régions, mais une idée revient : faire une place à l’autre. Et toi, quelle tradition d’accueil existe dans ta famille ?", prompt: "Raconte une belle expérience d’hospitalité que tu as vécue." },
  { id: "bogolan", category: "Culture", title: "Le bogolan, un tissu qui raconte", readTime: "2 min", intro: "Des motifs, des matières naturelles et un savoir-faire transmis : le bogolan porte une histoire visuelle.", body: "Le bogolan est un textile traditionnel du Mali, particulièrement associé à des techniques de teinture utilisant des boues fermentées et des préparations végétales. Le coton est travaillé, teint et décoré de motifs qui peuvent varier selon les artisans et les usages. Aujourd’hui, des créateurs le réinterprètent dans des vêtements, accessoires et objets contemporains. Derrière chaque pièce, il y a du temps, de la précision et une identité artistique. Les motifs ne sont pas tous universels : leur sens dépend des traditions et des personnes qui les créent.", prompt: "Montre un objet ou un vêtement inspiré du bogolan." },
  { id: "niger", category: "Découverte", title: "Le fleuve Niger, un lien vital", readTime: "2 min", intro: "Le fleuve traverse plusieurs pays et soutient des activités essentielles pour des millions de personnes.", body: "Le Niger est l’un des grands fleuves d’Afrique. Il traverse notamment la Guinée, le Mali, le Niger et le Nigeria avant de rejoindre l’océan Atlantique par un vaste delta. Au Mali, il accompagne des villes, des villages, des zones agricoles, la pêche et le transport. Son rythme saisonnier transforme les paysages et influence la vie quotidienne. Comme beaucoup de cours d’eau, il fait face à des pressions liées au climat, à la pollution et aux usages humains. Le protéger, c’est aussi préserver les activités et les écosystèmes qui en dépendent.", prompt: "Quelle est ta plus belle image ou ton meilleur souvenir du fleuve Niger ?" },
  { id: "attieke", category: "Cuisine", title: "L’attiéké : le manioc à la fête", readTime: "2 min", intro: "Granuleux, léger et apprécié avec plusieurs accompagnements, l’attiéké est un incontournable de la cuisine ivoirienne.", body: "L’attiéké est une semoule de manioc fermenté originaire de Côte d’Ivoire. Sa préparation traditionnelle demande plusieurs étapes : le manioc est préparé, fermenté, pressé puis cuit à la vapeur. Il est souvent servi avec du poisson, des oignons, des tomates et une sauce relevée. Il existe différentes habitudes de préparation et de dégustation selon les régions et les familles. Comme beaucoup de plats populaires, il voyage aussi : on le retrouve aujourd’hui dans des restaurants et des foyers bien au-delà de son lieu d’origine.", prompt: "Avec quoi préfères-tu manger l’attiéké ?" },
  { id: "gingembre", category: "Cuisine", title: "Une boisson fraîche au gingembre", readTime: "1 min", intro: "Une boisson maison simple, parfumée et appréciée bien fraîche.", body: "Pour une boisson au gingembre, lave et râpe un morceau de gingembre frais, puis laisse-le infuser dans de l’eau chaude ou mixe-le avec de l’eau. Filtre soigneusement, ajoute du jus de citron et sucre selon ton goût. Laisse refroidir au réfrigérateur et sers avec des glaçons. Tu peux ajuster l’intensité en mettant plus ou moins de gingembre. Prépare une petite quantité au départ pour trouver le dosage qui te plaît et conserve-la au frais.", prompt: "Quel ingrédient ajoutes-tu dans ta boisson maison ?" },
  { id: "poulet", category: "Cuisine", title: "Le poulet braisé, chacun sa marinade", readTime: "2 min", intro: "Ail, citron, oignon, piment ou épices : la marinade fait souvent toute la différence.", body: "Le poulet braisé se retrouve dans de nombreuses cuisines africaines, avec des recettes qui changent d’une ville à l’autre. Une base possible : ail écrasé, oignon, citron, un peu d’huile, poivre et épices au choix. Laisse mariner au réfrigérateur, puis fais cuire complètement le poulet sur le gril ou au four en le retournant régulièrement. Évite de réutiliser une marinade ayant touché la viande crue, sauf si elle est portée à ébullition. Accompagne de légumes, d’une salade ou d’une sauce.", prompt: "Quel est ton secret pour un bon poulet braisé ?" },
  { id: "football", category: "Sport", title: "Le football, une passion collective", readTime: "2 min", intro: "Dans les quartiers comme dans les grands stades, le football rassemble et fait naître des souvenirs.", body: "Un ballon, quelques joueurs et un espace libre peuvent suffire pour lancer une partie. Le football est populaire parce qu’il est accessible et qu’il se partage facilement. Les compétitions internationales donnent aussi une visibilité aux talents africains, tandis que les clubs locaux font vivre les passions au quotidien. Au-delà du résultat, le sport peut transmettre l’esprit d’équipe, la discipline et le respect de l’adversaire. Encourager son équipe, c’est encore mieux quand on sait reconnaître le mérite de l’autre.", prompt: "Quel match ou quel joueur t’a le plus marqué ?" },
  { id: "basket", category: "Sport", title: "Le basket africain prend de l’élan", readTime: "2 min", intro: "Clubs, académies et compétitions contribuent à développer le basketball sur le continent.", body: "Le basketball gagne en visibilité dans de nombreux pays africains. Des clubs, des écoles et des académies forment des jeunes joueurs et joueuses, tandis que des compétitions continentales renforcent les échanges. La progression passe aussi par des terrains accessibles, des entraîneurs formés et des opportunités pour les filles comme pour les garçons. Pour débuter, les fondamentaux restent essentiels : dribble contrôlé, passes, déplacements et travail collectif.", prompt: "Tu préfères le basket ou le football ? Pourquoi ?" },
  { id: "eau", category: "Savoirs", title: "Trois gestes pour économiser l’eau", readTime: "1 min", intro: "De petites habitudes quotidiennes peuvent réduire le gaspillage.", body: "Fermer le robinet pendant le brossage des dents, réparer rapidement une fuite et réutiliser l’eau de rinçage adaptée pour nettoyer une cour ou arroser certaines plantes sont des gestes simples. À la maison, surveiller les réservoirs et éviter de laisser couler l’eau inutilement aide aussi. Les solutions dépendent des conditions locales et de la qualité de l’eau disponible. L’objectif n’est pas de culpabiliser, mais de faire attention à une ressource précieuse.", prompt: "Quel geste d’économie d’eau pratiques-tu déjà ?" },
  { id: "telephone", category: "Savoirs", title: "Protéger son téléphone en quelques gestes", readTime: "2 min", intro: "Un écran verrouillé et des mises à jour régulières réduisent plusieurs risques courants.", body: "Utilise un code de verrouillage difficile à deviner et active, si possible, la biométrie. Installe les mises à jour du système et des applications depuis les boutiques officielles. Méfie-toi des liens inattendus reçus par message et ne communique jamais un code de validation à quelqu’un qui te le demande. Active la sauvegarde de tes photos et documents importants. Enfin, vérifie les autorisations des applications et retire celles qui ne sont pas nécessaires.", prompt: "Quel conseil ajouterais-tu pour protéger son téléphone ?" },
  { id: "rire", category: "Humour", title: "Le réseau disparaît au mauvais moment", readTime: "1 min", intro: "Tu envoies juste un petit message… et soudain, ton téléphone devient un expert en silence.", body: "Tu écris : « J’arrive dans cinq minutes. » Le message reste sur une seule coche. Tu lèves le téléphone vers le ciel, tu changes de pièce, tu sors dans la cour… Rien. Tu redémarres les données mobiles, tu actives puis désactives le mode avion. Toujours rien. Et quand le réseau revient enfin, dix notifications arrivent en même temps, y compris celle qui dit : « Tu es où ? »", prompt: "Raconte ta situation la plus drôle avec le réseau." },
  { id: "reunion", category: "Humour", title: "La réunion qui devait durer dix minutes", readTime: "1 min", intro: "Tout le monde était d’accord pour faire vite. Puis quelqu’un a dit : « J’ai juste une petite remarque… »", body: "La réunion commence à l’heure. Le responsable annonce : « On va être rapides aujourd’hui. » Premier point : quinze minutes. Deuxième point : débat. Troisième point : on revient au premier point. Quelqu’un demande si une autre réunion est prévue pour terminer celle-ci. À la fin, tout le monde a une nouvelle tâche et personne ne sait qui devait envoyer le compte rendu.", prompt: "Quelle phrase annonce toujours une réunion interminable chez toi ?" },
  { id: "lecture", category: "Savoirs", title: "Lire dix minutes par jour", readTime: "1 min", intro: "Une petite routine régulière peut aider à enrichir son vocabulaire et sa curiosité.", body: "Choisis un sujet qui t’intéresse : sport, histoire, entrepreneuriat, cuisine ou technologie. Lis quelques pages ou un court article chaque jour. Note une idée nouvelle et essaie de l’expliquer avec tes propres mots. Tu peux aussi partager une question avec un ami pour prolonger la découverte. Le plus important est de choisir un rythme réaliste et un contenu fiable, plutôt que de chercher à tout lire d’un coup.", prompt: "Quel sujet aimerais-tu mieux connaître cette semaine ?" },
  { id: "artisanat", category: "Culture", title: "L’artisanat, une économie de savoir-faire", readTime: "2 min", intro: "Poterie, cuir, textile, vannerie et travail du métal : les métiers manuels portent des compétences précieuses.", body: "Les artisans transforment des matières en objets utiles ou décoratifs grâce à des techniques apprises, adaptées et transmises. Ces métiers participent à l’économie locale et racontent souvent l’histoire d’un territoire. Acheter auprès d’un artisan, commander une pièce ou recommander son travail peut contribuer à faire connaître son activité. La qualité, le temps de fabrication et l’origine des matériaux méritent d’être valorisés.", prompt: "Quel métier artisanal de ta région mérite d’être davantage connu ?" },
  { id: "baobab", category: "Découverte", title: "Le baobab, un arbre remarquable", readTime: "2 min", intro: "Sa silhouette imposante est devenue l’un des paysages emblématiques de plusieurs régions africaines.", body: "Le baobab africain est connu pour son tronc massif et sa longévité. Selon les régions, différentes parties de l’arbre sont utilisées dans les traditions alimentaires ou artisanales. Ses fruits contiennent une pulpe acidulée qui peut être consommée après préparation. Comme tout arbre, il dépend de son environnement et peut être affecté par les changements climatiques et les pressions locales. Le baobab rappelle l’importance de préserver les arbres et les connaissances liées à leur usage.", prompt: "As-tu déjà goûté le fruit du baobab ?" },
  { id: "entreprendre", category: "Savoirs", title: "Tester une idée avant de lancer son activité", readTime: "2 min", intro: "Avant d’investir beaucoup, parle à de futurs clients et vérifie qu’un besoin existe.", body: "Décris ton idée en une phrase : quel problème résous-tu et pour qui ? Ensuite, échange avec quelques personnes qui pourraient être intéressées. Demande comment elles gèrent ce problème aujourd’hui, ce qui leur manque et combien elles seraient prêtes à payer. Propose une petite version de ton produit ou service pour recueillir des retours concrets. Note les coûts, le temps nécessaire et les difficultés. Une idée devient plus solide quand elle est confrontée à la réalité.", prompt: "Quelle petite activité aimerais-tu tester ?" },
  { id: "musique", category: "Culture", title: "La musique, mémoire et transmission", readTime: "2 min", intro: "Les rythmes et les instruments accompagnent les fêtes, les récits et les moments importants.", body: "À travers l’Afrique, les traditions musicales sont nombreuses et très diverses. Les instruments, les langues, les rythmes et les fonctions de la musique varient selon les communautés. Certaines chansons accompagnent les cérémonies, d’autres racontent des événements, célèbrent une personne ou transmettent une mémoire collective. Les artistes contemporains mélangent parfois des influences locales et internationales pour créer de nouveaux sons. Écouter ces musiques, c’est aussi découvrir des histoires et des façons de voir le monde.", prompt: "Quelle chanson te rappelle ton enfance ou ta région ?" },
  { id: "expression", category: "Humour", title: "Quand on dit « je suis juste derrière »", readTime: "1 min", intro: "Une expression parfois très optimiste sur la distance réelle.", body: "Tu demandes : « Tu es où ? » La réponse arrive immédiatement : « Je suis juste derrière. » Tu regardes derrière toi. Personne. Tu attends deux minutes. Toujours personne. Tu rappelles : « Tu es à quel niveau ? » Réponse : « Je quitte la maison. » Finalement, « juste derrière » était une destination, pas une position.", prompt: "Quelle expression locale te fait toujours rire ?" }
];

const CATEGORIES = ["Tout", "Culture", "Histoires", "Humour", "Cuisine", "Sport", "Savoirs", "Découverte"];

export default function BAAROContentLibrary() {
  const [category, setCategory] = useState("Tout");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState(null);

  const visible = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("fr");
    return CONTENTS.filter((item) => {
      const categoryMatch = category === "Tout"
        || item.category === category
        || (category === "Histoires" && ["Culture", "Humour"].includes(item.category));
      const textMatch = !query
        || [item.title, item.intro, item.body, item.category].join(" ").toLocaleLowerCase("fr").includes(query);
      return categoryMatch && textMatch;
    });
  }, [category, search]);

  return (
    <section className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.025] p-3 sm:p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-400/10 text-amber-300">
            <BookOpen size={19} />
          </div>
          <div>
            <h3 className="text-sm font-black text-white">La bibliothèque BAARO</h3>
            <p className="text-[11px] text-white/50">Des idées à lire, découvrir et partager</p>
          </div>
        </div>
        <span className="rounded-full bg-white/5 px-2.5 py-1 text-[10px] font-bold text-white/60">{visible.length} contenus</span>
      </div>

      <div className="relative">
        <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/40" />
        <input type="search" value={search} onChange={(event) => setSearch(event.target.value)}
          placeholder="Rechercher un sujet..." aria-label="Rechercher dans la bibliothèque"
          className="h-10 w-full rounded-xl border border-white/10 bg-black/20 pl-9 pr-3 text-sm text-white outline-none placeholder:text-white/35 focus:border-amber-300/40" />
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none" aria-label="Catégories de contenus">
        {CATEGORIES.map((item) => (
          <button key={item} type="button" onClick={() => { setCategory(item); setExpanded(null); }}
            aria-pressed={category === item}
            className={`shrink-0 rounded-full border px-3 py-1.5 text-[11px] font-bold transition-colors ${category === item ? "border-amber-300/40 bg-amber-300/15 text-amber-200" : "border-white/10 bg-white/[0.03] text-white/60 hover:bg-white/10"}`}>
            {item}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/10 px-4 py-7 text-center">
          <Search size={20} className="mx-auto mb-2 text-white/30" />
          <p className="text-sm font-semibold text-white/70">Aucun contenu trouvé</p>
          <p className="mt-1 text-xs text-white/40">Essaie un autre mot ou une autre catégorie.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {visible.map((item) => {
            const isOpen = expanded === item.id;
            return (
              <article key={item.id} className="rounded-xl border border-white/[0.08] bg-black/15 p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="rounded-full bg-amber-300/10 px-2 py-1 text-[10px] font-bold text-amber-200">{item.category}</span>
                  <span className="text-[10px] text-white/35">{item.readTime} de lecture</span>
                </div>
                <h4 className="text-sm font-extrabold leading-snug text-white">{item.title}</h4>
                <p className="mt-1.5 text-xs leading-relaxed text-white/60">{item.intro}</p>
                {isOpen && (
                  <div className="mt-3 border-t border-white/10 pt-3">
                    <p className="whitespace-pre-line text-xs leading-[1.75] text-white/80">{item.body}</p>
                    <div className="mt-3 rounded-lg bg-amber-300/[0.07] p-3">
                      <div className="mb-1 flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wide text-amber-200">
                        <Sparkles size={12} /> À toi la parole
                      </div>
                      <p className="text-xs leading-relaxed text-white/75">{item.prompt}</p>
                    </div>
                  </div>
                )}
                <button type="button" onClick={() => setExpanded(isOpen ? null : item.id)}
                  aria-expanded={isOpen}
                  className="mt-3 flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-white/[0.06] px-3 py-2 text-xs font-bold text-white/80 hover:bg-white/10">
                  {isOpen ? "Réduire" : "Lire le contenu"}
                  {isOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>
              </article>
            );
          })}
        </div>
      )}
      <p className="text-center text-[10px] text-white/35">Sélection éditoriale de départ · De nouveaux contenus pourront être publiés régulièrement.</p>
    </section>
  );
}
