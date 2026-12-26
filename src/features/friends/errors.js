const MESSAGES = {
  NOT_AUTHENTICATED: "Reconnectez-vous.",
  CONTACTS_PERMISSION_DENIED: "Autorisez l'accès aux contacts dans les réglages du téléphone.",
  USER_BLOCKED: "Action impossible : un blocage existe entre vous.",
  CANNOT_FRIEND_SELF: "Vous ne pouvez pas vous ajouter vous-même.",
  INVALID_TARGET: "Personne introuvable.",
  FRIEND_REQUEST_NOT_FOUND: "Cette demande n'existe plus.",
  FRIEND_RELATION_EXISTS: "Retirez d'abord l'amitié ou la demande en cours.",
  SOCIAL_RATE_LIMIT: "Trop d'actions d'affilée, réessayez dans un instant.",
  RELATION_ALREADY_EXISTS: "Une relation existe déjà.",
  ACCESS_DENIED: "Accès refusé.",
  "Failed to fetch": "Pas de connexion. Vérifiez votre réseau.",
  NetworkError: "Pas de connexion. Vérifiez votre réseau.",
  "Load failed": "Pas de connexion. Vérifiez votre réseau.",
  TOO_MANY_PENDING_REQUESTS: "Trop de demandes en attente. Annulez-en avant d'en envoyer.",
  TOO_MANY_FRIEND_REQUESTS: "Vous avez envoyé trop de demandes récemment. Réessayez dans une heure.",
};

export function friendError(error) {
  const raw = String(error?.message || error || "");
  const code = Object.keys(MESSAGES).find((key) => raw.includes(key));
  // Jamais de message technique à l'écran : le détail reste dans la console
  if (!code) console.error("[amis]", error);
  return code ? MESSAGES[code] : "Une erreur est survenue. Réessayez.";
}
