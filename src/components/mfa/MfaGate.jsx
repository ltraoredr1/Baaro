import { useCallback, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { supabase } from "../../supabaseClient.js";
import { checkCode, isWaitingForKey, listKeys, needsSecondKey } from "../../lib/mfa.js";
import { MFA_TEXT } from "../../content/mfaContent.js";
import { CodeInput } from "./CodeInput.jsx";

const SUPPORT_EMAIL = import.meta.env.VITE_SUPPORT_EMAIL;
const OPEN_PATHS = ["/help", "/privacy", "/terms", "/community-guidelines", "/cookies"];

export function MfaGate() {
  const { pathname } = useLocation();
  const { i18n } = useTranslation();
  const lang = String(i18n.language || "fr").split("-")[0];
  const c = MFA_TEXT[lang] || MFA_TEXT.fr;
  const [factors, setFactors] = useState(null);
  const [gateState, setGateState] = useState("checking");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setGateState("checking");
    setError("");
    try {
      const { data, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;

      if (!data?.session?.user?.id) {
        setFactors(null);
        setGateState("clear");
        return;
      }

      const required = await needsSecondKey();
      if (!required) {
        setFactors(null);
        setGateState("clear");
        return;
      }

      const { verified } = await listKeys();
      if (!verified.length) {
        throw new Error("MFA_FACTOR_UNAVAILABLE");
      }

      setFactors(verified);
      setGateState("required");
    } catch (err) {
      console.error("[mfa] Vérification de sécurité impossible:", err);
      setFactors(null);
      setGateState("error");
      setError("Impossible de vérifier la double authentification. Réessaie ou reconnecte-toi.");
    }
  }, []);

  useEffect(() => {
    void refresh();
    const { data } = supabase.auth.onAuthStateChange(() => {
      setTimeout(() => { void refresh(); }, 0);
    });
    return () => data.subscription.unsubscribe();
  }, [refresh]);

  if (OPEN_PATHS.includes(pathname)) return null;
  if (gateState === "clear") return null;

  const submit = async (e) => {
    e.preventDefault();
    if (busy || gateState !== "required" || !factors?.length) return;

    setBusy(true);
    setError("");
    try {
      await checkCode(factors, code);
      setCode("");
      setFactors(null);
      setGateState("clear");
      if (!isWaitingForKey()) window.location.reload();
    } catch (err) {
      console.error("[mfa] Code refusé:", err);
      setError(c.wrong);
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    setBusy(true);
    try {
      const { error: signOutError } =
        await supabase.auth.signOut({ scope: "local" });
      if (signOutError) throw signOutError;
      setFactors(null);
      setGateState("clear");
    } catch (err) {
      console.error("[mfa] Déconnexion impossible:", err);
      setError("Déconnexion impossible. Réessaie.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" dir={lang === "ar" ? "rtl" : "ltr"}
      className="fixed inset-0 z-[9999] overflow-y-auto bg-slate-950 text-slate-100 p-6">
      <form onSubmit={submit} className="max-w-sm mx-auto mt-10 space-y-4 text-center">
        <div className="text-6xl" aria-hidden="true">🔐</div>
        <h1 className="text-2xl font-bold">
          {gateState === "required" ? c.title : "Vérification de sécurité"}
        </h1>

        {gateState === "checking" ? (
          <p role="status">Vérification de la sécurité du compte…</p>
        ) : gateState === "error" ? (
          <>
            <p role="alert" className="text-amber-300">{error}</p>
            <button type="button" disabled={busy} onClick={() => void refresh()}
              className="w-full min-h-14 rounded-2xl bg-teal-400 text-slate-950 font-extrabold disabled:opacity-50">
              Réessayer
            </button>
          </>
        ) : (
          <>
            <p>{c.ask}</p>
            <CodeInput value={code} onChange={setCode} />
            {error && <p role="alert">{error}</p>}
            <button type="submit" disabled={busy || code.length !== 6}
              className="w-full min-h-14 rounded-2xl bg-teal-400 text-slate-950 font-extrabold text-lg disabled:opacity-50">
              {busy ? "Vérification…" : c.ok}
            </button>
            <p className="text-sm pt-4">{c.lost}</p>
            {SUPPORT_EMAIL && (
              <a className="block underline break-all"
                href={`mailto:${SUPPORT_EMAIL}?subject=BAARO%20-%202FA`}>
                {SUPPORT_EMAIL}
              </a>
            )}
            <a className="block min-h-12 py-3 underline" href="/help">{c.help}</a>
          </>
        )}

        <button type="button" disabled={busy} className="min-h-12 underline"
          onClick={() => void signOut()}>
          {c.out}
        </button>
      </form>
    </div>
  );
}
