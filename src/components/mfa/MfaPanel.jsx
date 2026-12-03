import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { supabase } from "../../supabaseClient.js";
import { checkCode, listKeys } from "../../lib/mfa.js";
import { MFA_TEXT } from "../../content/mfaContent.js";
import { CodeInput } from "./CodeInput.jsx";

const primary = "w-full min-h-14 rounded-2xl bg-teal-400 text-slate-950 font-extrabold disabled:opacity-50";
const secondary = "w-full min-h-12 rounded-2xl border border-slate-600 font-bold disabled:opacity-50";

/** Activer / retirer la double protection. Rien n'est actif tant que le code n'est pas validé. */
export function MfaPanel() {
  const { i18n } = useTranslation();
  const lang = String(i18n.language || "fr").split("-")[0];
  const c = MFA_TEXT[lang] || MFA_TEXT.fr;
  const [keys, setKeys] = useState(null);
  const [setup, setSetup] = useState(null);
  const [removing, setRemoving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setKeys((await listKeys()).verified);
    } catch {
      setError(c.fail);
    }
  }, [c.fail]);

  useEffect(() => { void load(); }, [load]);

  const reset = () => { setSetup(null); setRemoving(false); setSaved(false); setCode(""); setError(""); };

  const run = async (task, message) => {
    setBusy(true);
    setError("");
    try {
      await task();
    } catch {
      setError(message);
    } finally {
      setBusy(false);
    }
  };

  const start = () => run(async () => {
    const { unfinished } = await listKeys();
    for (const f of unfinished) await supabase.auth.mfa.unenroll({ factorId: f.id });
    const { data, error: err } = await supabase.auth.mfa.enroll({
      factorType: "totp",
      issuer: "BAARO",
      friendlyName: `baaro-${Date.now()}`,
    });
    if (err) throw err;
    setSetup(data);
  }, c.fail);

  const confirm = () => run(async () => {
    await checkCode([{ id: setup.id }], code);
    reset();
    await load();
  }, c.wrong);

  const remove = () => run(async () => {
    await checkCode(keys, code);
    for (const f of keys) {
      const { error: err } = await supabase.auth.mfa.unenroll({ factorId: f.id });
      if (err) throw err;
    }
    await supabase.auth.refreshSession();
    reset();
    await load();
  }, c.wrong);

  if (!keys) return <p className="text-sm">{error || "…"}</p>;

  return (
    <div className="space-y-3 text-base" dir={lang === "ar" ? "rtl" : "ltr"}>
      {setup ? (
        <>
          <p>{c.scan}</p>
          <a href={setup.totp.uri} className={`${primary} flex items-center justify-center`}>{c.open}</a>
          <p className="text-sm">{c.qr}</p>
          <img src={setup.totp.qr_code} alt="QR" className="mx-auto w-48 h-48 bg-white p-2 rounded-xl" />
          <p>{c.save}</p>
          <p dir="ltr" className="font-mono text-lg break-all select-all text-center">{setup.totp.secret}</p>
          <button type="button" className={secondary} onClick={() => navigator.clipboard?.writeText(setup.totp.secret)}>{c.copy}</button>
          <label className="flex items-center gap-3 min-h-12">
            <input type="checkbox" className="w-6 h-6" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
            <span>{c.saved}</span>
          </label>
          <p>{c.type}</p>
          <CodeInput value={code} onChange={setCode} />
          <button type="button" className={primary} disabled={busy || !saved || code.length !== 6} onClick={confirm}>{c.ok}</button>
          <button type="button" className={secondary} disabled={busy} onClick={() => run(async () => {
            await supabase.auth.mfa.unenroll({ factorId: setup.id });
            reset();
          }, c.fail)}>{c.cancel}</button>
        </>
      ) : removing ? (
        <>
          <p>{c.offAsk}</p>
          <CodeInput value={code} onChange={setCode} />
          <button type="button" className={primary} disabled={busy || code.length !== 6} onClick={remove}>{c.off}</button>
          <button type="button" className={secondary} onClick={reset}>{c.cancel}</button>
        </>
      ) : keys.length ? (
        <>
          <p className="font-bold">{c.on} ({keys.length})</p>
          {keys.length < 2 && <button type="button" className={secondary} disabled={busy} onClick={start}>{c.add}</button>}
          <button type="button" className={secondary} onClick={() => setRemoving(true)}>{c.off}</button>
        </>
      ) : (
        <>
          <p>{c.before}</p>
          <button type="button" className={primary} disabled={busy} onClick={start}>{c.start}</button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
