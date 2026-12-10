import KycForm from "./KycForm.jsx";
import { userError } from "../../lib/userError.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../../supabaseClient.js";
import { formatAmount } from "../../lib/paymentProvider.js";
import { Banknote, BarChart3, Gift, Megaphone, ShoppingBag, Sparkles, WalletCards, ArrowUpRight, Clock3, ShieldCheck, TrendingUp, TrendingDown, RefreshCw } from "lucide-react";
import { MonetizationPanel } from "./MonetizationPanel.jsx";

const SOURCES = { ads: ["Publicité", Megaphone], tips: ["Pourboires", Gift], subscriptions: ["Abonnements", Sparkles], marketplace: ["Ventes", ShoppingBag], campaigns: ["Campagnes et billets", BarChart3], referrals: ["Parrainage", ArrowUpRight], bonus: ["Bonus BAARO", Banknote] };
const PAYOUT_STATUS = { requested: "Demandé", processing: "En cours", unknown: "En vérification", paid: "Payé", failed: "Échoué", cancelled: "Annulé · fonds restitués" };
const PAYOUT_COLOR = { paid: "text-emerald-300", cancelled: "text-white/45", failed: "text-red-300" };
const EMPTY_PAYOUT = { amount: "", method: "mobile_money", phone: "", prefix: "223" };
const money = (v, c) => formatAmount(Number(v || 0) / 100, c || "XOF");
const digits = (v) => String(v || "").replace(/\D/g, "");
const newKey = () => (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, "");

function failureLabel(reason) {
  const r = String(reason || "");
  if (!r) return "";
  if (r.startsWith("PROVIDER_REJECTED")) return "Refusé par l’opérateur Mobile Money.";
  if (r === "NEVER_SENT_TO_PROVIDER" || r === "PAYOUT_PROVIDER_FAILURE") return "Transfert non abouti.";
  if (r === "CINETPAY_TRANSFER_NOT_CONFIGURED") return "Service de retrait indisponible.";
  return "";
}

export function EconomyTab({ id }) {
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [payout, setPayout] = useState(EMPTY_PAYOUT);
  const [rewards, setRewards] = useState(null);
  const [paymentFeedback, setPaymentFeedback] = useState("");
  // Une clé par tentative : une relance réseau réutilise la même et ne crée pas de second retrait.
  const attemptKey = useRef(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    const [{ data, error }, { data: rewardData }] = await Promise.all([
      supabase.rpc("get_economy_dashboard"),
      supabase.rpc("get_creator_rewards_summary"),
    ]);
    if (!alive.current) return;
    if (error) {
      console.error("[economy]", error);
      setNotice("Le tableau des revenus est temporairement indisponible.");
    } else setDashboard(data || null);
    setRewards(rewardData || null);
    setLoading(false);
  }, [id]);

  useEffect(() => {
    alive.current = true;
    load();
    return () => { alive.current = false; };
  }, [load]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const state = params.get("payment");
    if (!state) return;
    if (state === "success") setPaymentFeedback("Paiement reçu : confirmation en cours.");
    else if (state === "cancelled") setPaymentFeedback("Paiement annulé.");
    else if (state === "return") setPaymentFeedback("Retour du paiement reçu. La confirmation finale arrive après le webhook fournisseur.");
    // Ne pas réafficher le message à chaque rechargement.
    params.delete("payment");
    const qs = params.toString();
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`);
  }, []);

  // Tant qu'un retrait est en vol, rafraîchir pour afficher la confirmation.
  const openPayouts = Number(dashboard?.open_payouts || 0);
  useEffect(() => {
    if (!openPayouts) return undefined;
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, [openPayouts, load]);

  const currency = dashboard?.currency || "XOF";
  const sources = useMemo(() => dashboard?.by_source || [], [dashboard]);
  const available = Number(dashboard?.available_minor || 0);
  const minCashout = Number(dashboard?.min_cashout_minor || 100000);
  const maxWithdrawable = Math.floor(Math.max(available, 0) / 500) * 500;
  const last30 = Number(dashboard?.last_30d_minor || 0);
  const prev30 = Number(dashboard?.prev_30d_minor || 0);
  const trend = prev30 > 0 ? Math.round(((last30 - prev30) / prev30) * 100) : null;
  const kycVerified = Boolean(dashboard?.kyc_verified);
  const payoutBlocked = Boolean(dashboard?.payout_blocked);
  const canWithdraw = kycVerified && !payoutBlocked && openPayouts < 2 && maxWithdrawable >= minCashout;

  async function toggle() {
    const enabled = Boolean(dashboard?.monetization?.enabled);
    if (enabled && !window.confirm("Désactiver la monétisation ? Vous ne percevrez plus de revenus publicitaires.")) return;
    setBusy(true);
    setNotice("");
    const { error } = await supabase.rpc("set_creator_monetization_enabled", { p_enabled: !enabled });
    if (error) setNotice("Impossible de modifier la monétisation maintenant.");
    else await load();
    setBusy(false);
  }

  function updatePayout(patch) {
    attemptKey.current = null; // nouvelle saisie = nouvelle demande
    setPayout((p) => ({ ...p, ...patch }));
  }

  async function request() {
    if (busy) return;
    const amount = Number(String(payout.amount).replace(/\s/g, "").replace(",", "."));
    const amountMinor = Math.round(amount * 100);
    const prefix = digits(payout.prefix);
    const phone = digits(payout.phone);
    if (!Number.isFinite(amount) || amount <= 0) return setNotice("Indiquez un montant de retrait valide.");
    if (amountMinor % 500 !== 0) return setNotice("Le montant doit être un multiple de 5.");
    if (amountMinor < minCashout) return setNotice(`Minimum de retrait : ${money(minCashout, currency)}.`);
    if (amountMinor > available) return setNotice("Solde disponible insuffisant.");
    if (!/^\d{1,4}$/.test(prefix)) return setNotice("Indicatif pays invalide.");
    if (!/^\d{6,15}$/.test(phone)) return setNotice("Indiquez un numéro Mobile Money valide.");
    if (!window.confirm(`Retirer ${money(amountMinor, currency)} vers +${prefix} ${phone} ?`)) return;

    setBusy(true);
    setNotice("");
    attemptKey.current = attemptKey.current || newKey();
    try {
      const session = (await supabase.auth.getSession()).data?.session;
      if (!session?.access_token) throw new Error("Session requise.");
      const base = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");
      const res = await fetch(`${base}/api/payouts`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}`, "Idempotency-Key": attemptKey.current },
        body: JSON.stringify({ amount, method: payout.method, idempotency_key: attemptKey.current, destination: { prefix, phone } }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        // Refus définitif : la prochaine tentative est une nouvelle demande.
        if (res.status < 500) attemptKey.current = null;
        throw new Error(d?.error || "Retrait impossible.");
      }
      attemptKey.current = null;
      setNotice(
        d.message ||
          (d.status === "processing"
            ? "Retrait placé en traitement. Le fournisseur confirmera le paiement automatiquement."
            : "Demande de retrait enregistrée.")
      );
      setPayout((p) => ({ ...EMPTY_PAYOUT, prefix: p.prefix }));
      await load();
    } catch (error) {
      setNotice(userError(error, "Retrait impossible pour le moment. Si le problème persiste, réessayez : aucun double retrait ne sera créé."));
    } finally {
      setBusy(false);
    }
  }

  if (!id) return <div className="rounded-2xl border border-white/10 bg-white/[.03] p-6 text-sm text-white/60">Connectez-vous pour accéder à vos revenus.</div>;

  const withdrawHint = payoutBlocked
    ? "Retraits suspendus pour vérification. Contactez BAARO."
    : !kycVerified
      ? "Envoyez d’abord votre dossier d’identité."
      : openPayouts >= 2
        ? "Retraits en cours : attendez leur confirmation."
        : maxWithdrawable < minCashout
          ? `Il vous manque ${money(minCashout - Math.max(available, 0), currency)} pour atteindre le minimum.`
          : "Identité vérifiée. Le numéro est transmis au fournisseur de payout sécurisé.";

  return (
    <section className="space-y-5 pb-8">
      <MonetizationPanel />

      <div className="rounded-2xl border border-amber-300/15 bg-amber-300/[.04] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-bold uppercase tracking-[.16em] text-amber-300">BAARO Creator Rewards</div>
            <div className="mt-1 text-lg font-black text-white">{Number(rewards?.points || 0).toLocaleString("fr-FR")} points</div>
            <p className="text-xs text-white/45">Points de performance non monétaires : ils ne sont ni encaissables ni transférables.</p>
          </div>
          <div className="text-right">
            <div className="text-xs text-white/60">Niveau</div>
            <div className="font-bold text-amber-200">{rewards?.tier || "starter"}</div>
            {rewards?.next_tier !== "max" && (
              <div className="text-[12px] text-white/35">Prochain : {rewards?.next_tier || "rising"} · {Number(rewards?.next_threshold || 5000).toLocaleString("fr-FR")} pts</div>
            )}
          </div>
        </div>
      </div>

      <header className="rounded-3xl border border-emerald-300/15 bg-gradient-to-br from-emerald-300/[.10] via-white/[.03] to-transparent p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[.18em] text-emerald-300">BAARO Economy</p>
            <h1 className="mt-1 text-2xl font-black text-white">Créez de la valeur. Gagnez ensemble.</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-white/55">Vos revenus sont calculés côté serveur et conservés dans un registre auditable. Le navigateur ne peut pas modifier votre solde.</p>
          </div>
          <div className="min-w-[180px] rounded-2xl border border-white/10 bg-black/20 p-4">
            <div className="flex items-center justify-between gap-2 text-xs text-white/45">
              <span>Disponible</span>
              <button type="button" onClick={load} disabled={loading} aria-label="Actualiser" className="rounded p-1 hover:bg-white/10 disabled:opacity-40"><RefreshCw size={13} className={loading ? "animate-spin" : ""} /></button>
            </div>
            <div className={`mt-1 text-2xl font-black ${available < 0 ? "text-red-300" : "text-white"}`}>{money(available, currency)}</div>
            {available < 0 && <p className="mt-1 text-[11px] text-red-200/80">Solde négatif après remboursement : compensé par vos prochains revenus.</p>}
            <div className="mt-1 text-xs text-white/60">En attente : {money(dashboard?.pending_minor, currency)}</div>
          </div>
        </div>
      </header>

      {paymentFeedback && <div className="rounded-xl border border-sky-300/20 bg-sky-300/5 px-3 py-2 text-xs text-sky-100">{paymentFeedback}</div>}
      {notice && <div role="status" className="rounded-xl border border-amber-300/20 bg-amber-300/5 px-3 py-2 text-xs text-amber-100">{notice}</div>}

      <div className="grid gap-3 grid-cols-2 sm:grid-cols-4">
        <div className="rounded-2xl border border-white/10 bg-white/[.025] p-4">
          <div className="text-xs text-white/45">30 derniers jours</div>
          <div className="mt-1 text-lg font-bold text-white">{money(last30, currency)}</div>
          {trend !== null && (
            <div className={`mt-1 flex items-center gap-1 text-[12px] ${trend >= 0 ? "text-emerald-300" : "text-red-300"}`}>
              {trend >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}{trend >= 0 ? "+" : ""}{trend} %
            </div>
          )}
        </div>
        {[["Cumul gagné", dashboard?.lifetime_minor], ["Retrait en cours", dashboard?.payout_hold_minor], ["Déjà retiré", dashboard?.paid_out_minor]].map(([l, v]) => (
          <div key={l} className="rounded-2xl border border-white/10 bg-white/[.025] p-4">
            <div className="text-xs text-white/45">{l}</div>
            <div className="mt-1 text-lg font-bold text-white">{money(v, currency)}</div>
          </div>
        ))}
      </div>

      {!!dashboard?.held?.length && (
        <div className="rounded-xl border border-white/10 bg-white/[.025] px-3 py-2 text-xs text-white/55">
          Revenus en devise étrangère en attente de conversion : {dashboard.held.map((h) => money(h.amount_minor, h.currency)).join(" · ")}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1.3fr_.7fr]">
        <div className="rounded-2xl border border-white/10 bg-white/[.025] p-4">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-bold text-white">D'où viennent vos revenus ?</h2>
              <p className="text-xs text-white/60">Montants nets de la part BAARO et des remboursements.</p>
            </div>
            <BarChart3 size={18} className="text-emerald-300" />
          </div>
          <div className="space-y-2">
            {!sources.length && <p className="text-sm text-white/60">Publiez, vendez ou développez votre audience pour commencer.</p>}
            {sources.map((r) => {
              const [l, I] = SOURCES[r.source] || [r.source, Banknote];
              const total = sources.reduce((s, x) => s + Math.max(Number(x.net_minor), 0), 0) || 1;
              const pct = Math.max(0, Math.round((Number(r.net_minor) / total) * 100));
              return (
                <div key={r.source} className="rounded-xl bg-white/[.025] p-3">
                  <div className="flex items-center gap-3">
                    <span className="rounded-lg bg-emerald-300/10 p-2 text-emerald-300"><I size={16} /></span>
                    <span className="flex-1 text-sm text-white/75">{l}</span>
                    <span className="font-semibold text-white">{money(r.net_minor, currency)}</span>
                  </div>
                  <div className="mt-2 h-1 overflow-hidden rounded bg-white/5"><div className="h-full bg-emerald-300/60" style={{ width: `${pct}%` }} /></div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="space-y-4">
          <div className="rounded-2xl border border-white/10 bg-white/[.025] p-4">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 text-emerald-300" size={20} />
              <div>
                <h2 className="font-bold text-white">Monétisation créateur</h2>
                <p className="mt-1 text-xs leading-5 text-white/45">Éligibilité aux revenus publicitaires, pourboires, abonnements et campagnes. Les taux restent contrôlés par BAARO.</p>
              </div>
            </div>
            <button type="button" onClick={toggle} disabled={busy || !dashboard} className="mt-4 w-full rounded-xl bg-white/10 px-4 py-2.5 text-sm font-bold text-white hover:bg-white/15 disabled:opacity-50">
              {dashboard?.monetization?.enabled ? "Désactiver" : "Activer la monétisation"}
            </button>
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/[.025] p-4">
            <div className="flex items-center gap-2"><WalletCards size={18} className="text-emerald-300" /><h2 className="font-bold text-white">Retirer mes revenus</h2></div>
            <p className="mt-1 text-xs text-white/60">Minimum : {money(minCashout, currency)} · multiples de 5 {currency}.</p>
            <div className="mt-3 flex gap-2">
              <input value={payout.amount} onChange={(e) => updatePayout({ amount: e.target.value })} inputMode="decimal" placeholder={`Montant (${currency})`} className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/20 px-3 py-2.5 text-sm text-white outline-none" />
              <button type="button" onClick={() => updatePayout({ amount: String(maxWithdrawable / 100) })} disabled={maxWithdrawable < minCashout} className="rounded-xl border border-white/10 px-3 text-xs font-bold text-white/70 disabled:opacity-40">Max</button>
            </div>
            <select value={payout.method} onChange={(e) => updatePayout({ method: e.target.value })} className="mt-2 w-full rounded-xl border border-white/10 bg-black/20 px-3 py-2.5 text-sm text-white">
              <option value="mobile_money">Mobile Money</option>
            </select>
            <div className="mt-2 grid grid-cols-[80px_1fr] gap-2">
              <input value={payout.prefix} onChange={(e) => updatePayout({ prefix: e.target.value })} inputMode="numeric" maxLength={4} placeholder="223" aria-label="Indicatif" className="rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-white" />
              <input value={payout.phone} onChange={(e) => updatePayout({ phone: e.target.value })} inputMode="tel" placeholder="Numéro Mobile Money" className="rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-white" />
            </div>
            <p className="mt-2 text-[11px] leading-4 text-white/35">{withdrawHint}</p>
            <button type="button" onClick={request} disabled={busy || !canWithdraw} className="mt-2 w-full rounded-xl bg-emerald-400 px-4 py-2.5 text-sm font-black text-black disabled:opacity-50">
              {busy ? "Traitement…" : "Demander le paiement"}
            </button>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-white/10 bg-white/[.025] p-4">
        <div className="flex items-center gap-2"><Clock3 size={17} className="text-white/50" /><h2 className="font-bold text-white">Derniers revenus</h2></div>
        <div className="mt-3 space-y-2">
          {(dashboard?.recent || []).map((r) => {
            const value = Number(r.net_minor);
            return (
              <div key={r.id} className="flex items-center gap-3 rounded-xl border border-white/5 p-3">
                <div className="flex-1">
                  <div className="text-sm font-medium text-white">{SOURCES[r.source]?.[0] || r.source}{r.reversal || value < 0 ? " · remboursement" : ""}</div>
                  <div className="text-[12px] text-white/35">{new Date(r.created_at).toLocaleString()}</div>
                </div>
                <div className={`text-sm font-bold ${value < 0 ? "text-red-300" : "text-emerald-300"}`}>{value > 0 ? "+" : ""}{money(value, currency)}</div>
              </div>
            );
          })}
          {!(dashboard?.recent || []).length && <p className="text-sm text-white/35">{loading ? "Chargement…" : "Aucune opération pour le moment."}</p>}
        </div>
      </div>

      {!!dashboard?.payouts?.length && (
        <div className="rounded-2xl border border-white/10 bg-white/[.025] p-4">
          <h2 className="font-bold text-white">Mes retraits</h2>
          <div className="mt-3 space-y-2">
            {dashboard.payouts.map((p) => (
              <div key={p.id} className="flex items-center gap-3 rounded-xl border border-white/5 p-3">
                <div className="flex-1">
                  <div className={`text-sm font-medium ${PAYOUT_COLOR[p.status] || "text-white"}`}>{PAYOUT_STATUS[p.status] || p.status}</div>
                  <div className="text-[12px] text-white/35">{new Date(p.created_at).toLocaleString()}</div>
                  {failureLabel(p.failure_reason) && <div className="text-[12px] text-white/45">{failureLabel(p.failure_reason)}</div>}
                </div>
                <div className="text-sm font-bold text-white">{money(p.amount_minor, currency)}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {!kycVerified && dashboard && <KycForm onChange={load} />}
    </section>
  );
}
