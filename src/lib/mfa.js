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

/** En cas d'erreur on ne bloque pas : personne ne doit rester dehors à cause d'une panne. */
export async function needsSecondKey() {
  try {
    const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (error) return false;
    return data?.nextLevel === "aal2" && data?.currentLevel !== "aal2";
  } catch {
    return false;
  }
}

/** Attend que la personne ait donné son code (ex. avant de changer le mot de passe). */
export async function waitForSecondKey() {
  if (!(await needsSecondKey())) return;
  await new Promise((resolve, reject) => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event !== "MFA_CHALLENGE_VERIFIED" && event !== "SIGNED_OUT") return;
      data.subscription.unsubscribe();
      if (event === "SIGNED_OUT") reject(new Error("Connexion annulée."));
      else setTimeout(resolve, 0);
    });
  });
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
