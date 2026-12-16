/**
 * Double protection (code TOTP). Facultative.
 * La barrière est dans l'application : le serveur (RLS / API) ne l'impose pas encore.
 */
import { supabase } from "../supabaseClient.js";

export async function listKeys() {
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) throw error;
  const all = data?.all || [];
  return {
    verified: all.filter((f) => f.factor_type === "totp" && f.status === "verified"),
    unfinished: all.filter((f) => f.factor_type === "totp" && f.status !== "verified"),
  };
}

/**
 * Vérifie la nécessité de la seconde clé.
 * Les erreurs réseau/API remontent à l'appelant : ne jamais désactiver
 * silencieusement une protection MFA en cas d'échec de vérification.
 */
export async function needsSecondKey() {
  const { data, error } =
    await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) throw error;
  if (!data?.currentLevel) throw new Error("MFA_ASSURANCE_LEVEL_UNAVAILABLE");
  if (data.currentLevel === "aal2") return false;

  // Liste fraîche : la protection peut avoir été activée sur un autre appareil.
  return (await listKeys()).verified.length > 0;
}

let waiting = 0;
export const isWaitingForKey = () => waiting > 0;

/** Attend le code avant de continuer. Renvoie true s'il a fallu attendre. */
export async function waitForSecondKey() {
  if (!(await needsSecondKey())) return false;
  waiting += 1;
  try {
    await new Promise((resolve, reject) => {
      const { data } = supabase.auth.onAuthStateChange((event) => {
        if (event !== "MFA_CHALLENGE_VERIFIED" && event !== "SIGNED_OUT") return;
        data.subscription.unsubscribe();
        if (event === "SIGNED_OUT") reject(new Error("Connexion annulée."));
        else setTimeout(resolve, 0);
      });
    });
  } finally {
    // Après la fermeture de l'écran du code, qui lit isWaitingForKey().
    setTimeout(() => { waiting -= 1; }, 500);
  }
  return true;
}

/** Essaie le code sur chaque clé active (cas de deux téléphones). */
export async function checkCode(factors, code) {
  let last = new Error("no factor");
  for (const f of factors) {
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: f.id, code });
    if (!error) return f;
    last = error;
  }
  throw last;
}
