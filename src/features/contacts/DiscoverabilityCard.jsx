import React, { useCallback, useEffect, useState } from "react";
import { friendError } from "../friends/errors.js";
import { Loader2 } from "lucide-react";
import { COLORS } from "../../theme.js";
import { useToast } from "../../components/ToastContext.jsx";

const field = { background: COLORS.surface, borderColor: COLORS.border, color: COLORS.ivory };
const button = { background: COLORS.surface, color: COLORS.gold, border: `1px solid ${COLORS.border}` };
const inputClass = "w-full px-3 py-2.5 rounded-[12px] text-[13px] outline-none border";
const buttonClass = "w-full py-2.5 rounded-[12px] font-black text-[13px] disabled:opacity-60 flex items-center justify-center gap-1.5";

export default function DiscoverabilityCard({
  registerMyIdentifiers,
  unregisterMyIdentifiers,
  loadMyDiscoverability,
  sendPhoneCode,
  confirmPhoneCode,
}) {
  const { showToast } = useToast();
  const [status, setStatus] = useState(null);
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setStatus(await loadMyDiscoverability());
    } catch (e) {
      console.error("[DiscoverabilityCard]", e);
    }
  }, [loadMyDiscoverability]);

  useEffect(() => { load(); }, [load]);

  const run = async (action) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch (e) {
      showToast(friendError(e), "error");
    } finally {
      try {
        await load();
      } finally {
        setBusy(false);
      }
    }
  };

  const enable = async () => {
    const result = await registerMyIdentifiers();
    if (!result.phone && !result.email) throw new Error("Aucun numéro ni e-mail vérifié");
    showToast("Vos contacts peuvent vous trouver.", "success");
  };

  const sendCode = () => run(async () => {
    const value = phone.replace(/[^\d+]/g, "").replace(/^00/, "+");
    if (!/^\+\d{8,15}$/.test(value)) throw new Error("Numéro au format +223XXXXXXXX");
    await sendPhoneCode(value);
    setSentTo(value);
  });

  const confirm = () => run(async () => {
    await confirmPhoneCode(sentTo, code.trim());
    setSentTo("");
    setCode("");
    setPhone("");
    await enable();
  });

  const visible = status?.phone || status?.email;

  return (
    <div className="p-3 rounded-[14px] border-2 space-y-2" style={{ background: COLORS.surface2, borderColor: COLORS.border }}>
      <p className="text-[12px]" style={{ color: COLORS.ivory }}>
        {visible
          ? `Trouvable par : ${[status.phone && "téléphone", status.email && "e-mail"].filter(Boolean).join(" et ")}`
          : "Vous n'êtes pas trouvable par vos contacts."}
      </p>

      <button type="button" disabled={busy} onClick={() => run(enable)} className={buttonClass} style={button}>
        {busy && <Loader2 size={14} className="animate-spin" />}
        {visible ? "Actualiser" : "Me rendre trouvable"}
      </button>

      {visible && (
        <button type="button" disabled={busy} onClick={() => run(unregisterMyIdentifiers)} className={buttonClass} style={{ ...button, color: COLORS.muted }}>
          Ne plus être trouvable
        </button>
      )}

      {status && !status.verifiedPhone && (
        sentTo ? (
          <>
            <input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" placeholder={`Code reçu au ${sentTo}`} className={inputClass} style={field} />
            <button type="button" disabled={busy || !code.trim()} onClick={confirm} className={buttonClass} style={button}>
              Valider le code
            </button>
            <button type="button" disabled={busy} onClick={() => { setSentTo(""); setCode(""); }} className="w-full text-[12px]" style={{ color: COLORS.muted }}>
              Changer de numéro
            </button>
          </>
        ) : (
          <>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" autoComplete="tel" placeholder="Ajouter mon numéro (+223…)" className={inputClass} style={field} />
            <button type="button" disabled={busy || !phone.trim()} onClick={sendCode} className={buttonClass} style={button}>
              Recevoir un code par SMS
            </button>
          </>
        )
      )}

      <p className="text-[10.5px]" style={{ color: COLORS.muted }}>
        Seuls le numéro et l'e-mail vérifiés de votre compte sont utilisés. Ils ne sont jamais montrés aux autres.
      </p>
    </div>
  );
}
