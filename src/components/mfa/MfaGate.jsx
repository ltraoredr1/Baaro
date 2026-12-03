import { useCallback, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { supabase } from "../../supabaseClient.js";
import { checkCode, isWaitingForKey, listKeys, needsSecondKey } from "../../lib/mfa.js";
import { MFA_TEXT } from "../../content/mfaContent.js";
import { CodeInput } from "./CodeInput.jsx";

const SUPPORT_EMAIL = import.meta.env.VITE_SUPPORT_EMAIL;
// Ces pages restent lisibles même sans code.
const OPEN_PATHS = ["/help", "/privacy", "/terms", "/community-guidelines", "/cookies"];

export function MfaGate() {
  const { pathname } = useLocation();
  const { i18n } = useTranslation();
  const lang = String(i18n.language || "fr").split("-")[0];
  const c = MFA_TEXT[lang] || MFA_TEXT.fr;
  const [factors, setFactors] = useState(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      if (!(await needsSecondKey())) return setFactors(null);
      const { verified } = await listKeys();
      setFactors(verified.length ? verified : null);
    } catch {
      setFactors(null);
    }
  }, []);

  useEffect(() => {
    void refresh();
    // setTimeout : ne pas appeler Supabase à l'intérieur de ce rappel (blocage).
    const { data } = supabase.auth.onAuthStateChange(() => setTimeout(refresh, 0));
    return () => data.subscription.unsubscribe();
  }, [refresh]);

  if (!factors || OPEN_PATHS.includes(pathname)) return null;

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await checkCode(factors, code);
      setCode("");
      setFactors(null);
      // Recharge les données refusées avant le code (sauf si une connexion est en cours).
      if (!isWaitingForKey()) window.location.reload();
    } catch {
      setError(c.wrong);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" dir={lang === "ar" ? "rtl" : "ltr"}
      className="fixed inset-0 z-[9999] overflow-y-auto bg-slate-950 text-slate-100 p-6">
      <form onSubmit={submit} className="max-w-sm mx-auto mt-10 space-y-4 text-center">
        <div className="text-6xl" aria-hidden="true">🔐</div>
        <h1 className="text-2xl font-bold">{c.title}</h1>
        <p>{c.ask}</p>
        <CodeInput value={code} onChange={setCode} />
        {error && <p role="alert">{error}</p>}
        <button type="submit" disabled={busy || code.length !== 6}
          className="w-full min-h-14 rounded-2xl bg-teal-400 text-slate-950 font-extrabold text-lg disabled:opacity-50">
          {c.ok}
        </button>
        <p className="text-sm pt-4">{c.lost}</p>
        {SUPPORT_EMAIL && (
          <a className="block underline break-all" href={`mailto:${SUPPORT_EMAIL}?subject=BAARO%20-%202FA`}>{SUPPORT_EMAIL}</a>
        )}
        <a className="block min-h-12 py-3 underline" href="/help">{c.help}</a>
        <button type="button" className="min-h-12 underline" onClick={() => supabase.auth.signOut({ scope: "local" })}>
          {c.out}
        </button>
      </form>
    </div>
  );
}
