// Connaissance de BAARO partagée par le Guide et l'Assistant IA.
// Les identifiants doivent rester ceux de GUIDE_TAB_IDS (guideContent.js).

export const BAARO_SCREENS = {
  feed: "Fil : publications, sondages et médias de la communauté",
  stories: "Stories : contenus courts à partager",
  videos: "Vidéos : vidéos plein écran (la navigation se réaffiche avec « ☰ Menus »)",
  messages: "Chat : messagerie privée chiffrée de bout en bout, appels ; réservée aux comptes (pas aux invités)",
  debates: "Débats : lancer ou rejoindre un live, l'IA peut co-animer",
  shop: "Shop : acheter et vendre des produits, avis acheteurs",
  community: "Communauté : groupes, salons texte et vocaux, modération",
  economy: "Revenus : suivi des gains (pourboires, abonnements, ventes, publicité, parrainage) et retraits soumis à des contrôles de sécurité",
  discover: "Découvrir : explorer publications, lives et profils",
  companies: "Entreprises : pages d'entreprise, avis, gestion",
  offline: "Hors-ligne (P2P) : discuter sans Internet avec des téléphones Android proches (Bluetooth / Wi-Fi), via l'application Android",
  assistant: "Assistant IA : idées de posts et de stories, sujets de débat ; mode Griot (Fa-Baaro)",
  innovation: "Innovation : laboratoire de nouvelles fonctions à tester",
  settings: "Réglages : langue, thème, notifications, confidentialité, création de compte, relancer l'introduction",
};

// Bloc ajouté au prompt de l'Assistant. Seul l'identifiant d'un écran connu
// est repris du client : aucun texte libre n'entre dans le prompt par ici.
export function assistantKnowledge(context) {
  const screens = Object.entries(BAARO_SCREENS)
    .map(([id, desc]) => `- ${id} -> ${desc}`)
    .join("\n");
  const tab = String(context?.current_tab || "");

  let block =
    "\n\nÉcrans de BAARO (identifiant -> description ; la liste peut être incomplète) :\n" +
    screens +
    "\n\nCe que tu peux faire : répondre en texte. Tu ne peux ni créer d'image ou de vidéo, ni publier, envoyer, acheter, retirer de l'argent ou modifier un réglage. Ne dis jamais que tu l'as fait : explique comment la personne peut le faire." +
    "\nTu ne vois pas l'écran de la personne ni ses publications ou messages. Pour résumer ou répondre à un contenu absent de la conversation, demande-lui de le coller.";

  if (Object.prototype.hasOwnProperty.call(BAARO_SCREENS, tab) && tab !== "assistant") {
    block += `\nÉcran actuellement ouvert : ${tab} (${BAARO_SCREENS[tab]}).`;
  }

  // Les anciennes versions de l'application afficheraient les marqueurs en clair.
  if (context?.nav_buttons === true) {
    block +=
      "\nQuand un écran aide vraiment, termine par une ligne contenant jusqu'à 3 marqueurs [[go:identifiant]] (identifiants ci-dessus uniquement). Ils deviennent des boutons « Aller à… ».";
  }

  return block;
}

// Mémoire écrite par la personne : une seule ligne, bornée, citée comme donnée.
export function memoryLine(value) {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim().slice(0, 500);
  if (!text) return null;
  return `Préférences et informations déclarées par la personne. La demande actuelle et les règles de sécurité restent prioritaires. : ${JSON.stringify(text)}`;
}
