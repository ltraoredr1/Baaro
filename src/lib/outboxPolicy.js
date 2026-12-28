// Politique de renvoi de la boîte d'envoi (sans dépendance, testable).

// Refus que le serveur répétera toujours : RLS, référence disparue, contrainte, longueur.
const PERMANENT_CODES = new Set(["42501", "23503", "23514", "22001"]);

export function isPermanentRefusal(error) {
  return PERMANENT_CODES.has(String(error?.code || ""));
}

// Envoie dans l'ordre. Un refus définitif ne bloque pas les messages suivants ;
// toute autre erreur arrête la file pour réessayer plus tard.
export async function drainOutbox(items, send) {
  let sent = 0;
  for (const item of items) {
    try {
      await send(item);
      sent += 1;
    } catch (error) {
      if (!isPermanentRefusal(error)) break;
    }
  }
  return sent;
}
