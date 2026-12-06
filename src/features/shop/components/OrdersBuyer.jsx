import { userError } from "../../../lib/userError.js";
import { useState, useEffect } from "react";
import { ConfirmDialog } from "../../../components/ConfirmDialog.jsx";
import { useToast } from "../../../components/ToastContext.jsx";
import { Package, Loader2, Clock, CheckCircle, Truck, AlertCircle } from "lucide-react";
import { COLORS } from "../../../theme.js";
import { fetchBuyerOrders, cancelOrder } from "../../../services/shopApi.js";
import InlineTranslate from "../../../components/InlineTranslate.jsx";

const STATUS_CONFIG = {
  pending: { label: "En attente", icon: Clock, color: "#f59e0b", bg: "rgba(245,158,11,0.15)" },
  confirmed: { label: "Confirmée", icon: CheckCircle, color: "#3b82f6", bg: "rgba(59,130,246,0.15)" },
  shipped: { label: "En livraison", icon: Truck, color: "#8b5cf6", bg: "rgba(139,92,246,0.15)" },
  delivered: { label: "Livrée", icon: CheckCircle, color: "var(--baaro-success)", bg: "rgba(34,197,94,0.15)" },
  cancelled: { label: "Annulée", icon: Package, color: "var(--baaro-danger)", bg: "rgba(239,68,68,0.15)" },
};

export default function OrdersBuyer({ id }) {
  const { showToast } = useToast();
  const [pendingCancel, setPendingCancel] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null); // CORRECTION : État d'erreur

  useEffect(() => { if (id) loadOrders(); }, [id]);

  const loadOrders = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchBuyerOrders(id);
      setOrders(data || []);
    } catch (err) {
      console.error("Erreur commandes:", err);
      setError(userError(err, "Impossible de charger vos commandes"));
    } finally { setLoading(false); }
  };

  const confirmCancel = async () => {
    const orderId = pendingCancel;
    if (!orderId || cancelling) return;
    setPendingCancel(null);
    setCancelling(true);
    try {
      await cancelOrder(orderId, "Annulée par l'acheteur");
      showToast("Commande annulée", "success");
    } catch (err) {
      showToast(err.message === "CANNOT_CANCEL_SHIPPED" ? "Commande déjà expédiée" : userError(err, "Annulation impossible"), "error");
    } finally {
      setCancelling(false);
      await loadOrders();
    }
  };

  const copyCode = async (code) => {
    try { await navigator.clipboard.writeText(code); showToast("Code copié", "success"); }
    catch { showToast("Copie impossible", "error"); }
  };

  if (loading) return <div className="flex justify-center py-12"><Loader2 className="animate-spin" style={{ color: COLORS.gold }} /></div>;
  
  if (error) return (
    <div className="flex flex-col items-center justify-center py-12 gap-3 text-center">
      <AlertCircle size={32} style={{ color: "var(--baaro-danger)" }} />
      <p className="text-sm" style={{ color: "var(--baaro-danger)" }}>{error}</p>
      <button onClick={loadOrders} className="px-4 py-2 rounded-xl text-xs font-bold border transition-all active:scale-95" style={{ borderColor: COLORS.border, color: COLORS.ivory }}>Réessayer</button>
    </div>
  );

  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-sm font-bold mb-2" style={{ color: COLORS.ivory }}>Mes commandes</h3>
      {orders.length === 0 ? (
        <div className="text-center py-12" style={{ color: COLORS.muted }}><Package size={48} className="mx-auto mb-3 opacity-30" /><p>Vous n'avez pas encore de commande</p></div>
      ) : (
        orders.map((order) => {
          const status = STATUS_CONFIG[order.status] || STATUS_CONFIG.pending;
          const StatusIcon = status.icon;
          return (
            <div key={order.id} className="rounded-xl border p-4" style={{ background: COLORS.surface2, borderColor: COLORS.border }}>
              <div className="flex justify-between items-start mb-3">
                <div>
                  <p className="text-xs font-bold" style={{ color: COLORS.muted }}>Commande du {new Date(order.created_at).toLocaleDateString("fr-FR")}</p>
                  <InlineTranslate text={order.shops?.name || "Boutique"} as="p" className="text-sm font-bold mt-1" style={{ color: COLORS.ivory }} />
                </div>
                <span className="flex items-center gap-1 text-[11px] font-bold px-2 py-1 rounded-full" style={{ background: status.bg, color: status.color }}><StatusIcon size={10} /> {status.label}</span>
              </div>
              {order.method === "pickup" && order.pickup_code && !["delivered", "cancelled"].includes(order.status) && (
                <button type="button" onClick={() => copyCode(order.pickup_code)} className="mb-3 w-full rounded-xl border-2 border-dashed py-3 text-center" style={{ borderColor: COLORS.gold, background: "rgba(217,174,82,0.12)" }}>
                  <span className="block text-[11px] font-bold uppercase" style={{ color: COLORS.muted }}>Code de retrait — à montrer au vendeur</span>
                  <span className="block font-mono text-3xl font-black tracking-[0.3em]" style={{ color: COLORS.gold }}>{order.pickup_code}</span>
                  <span className="block text-[11px]" style={{ color: COLORS.muted }}>Toucher pour copier</span>
                </button>
              )}
              <div className="space-y-1 mb-3">
                {order.order_items?.map((item, idx) => (
                  <div key={idx} className="flex justify-between text-xs" style={{ color: COLORS.muted }}>
                    <span>{item.quantity}x <InlineTranslate text={item.name} /></span>
                    <span>{(item.unit_price * item.quantity).toLocaleString()} {item.currency}</span>
                  </div>
                ))}
              </div>
              {order.notes && <InlineTranslate text={order.notes} as="p" className="text-xs mb-2" style={{ color: COLORS.muted }} />}
              <div className="border-t pt-3 flex justify-between items-center" style={{ borderColor: COLORS.border }}>
                <span className="text-xs" style={{ color: COLORS.muted }}>
                  {order.method === "delivery" ? "🚚 Livraison" : "📍 Retrait"}
                </span>
                <span className="text-sm font-black" style={{ color: COLORS.ivory }}>{Number(order.total_amount).toLocaleString()} {order.currency}</span>
              </div>
              {["pending", "confirmed"].includes(order.status) && (
                <button type="button" disabled={cancelling} onClick={() => setPendingCancel(order.id)} className="mt-3 w-full rounded-lg py-2 text-xs font-bold disabled:opacity-50" style={{ background: "rgba(239,68,68,0.15)", color: "var(--baaro-danger)" }}>Annuler la commande</button>
              )}
            </div>
          );
        })
      )}
      <ConfirmDialog open={Boolean(pendingCancel)} title="Annuler cette commande ?" message="Les articles seront remis en stock." confirmLabel="Annuler la commande" cancelLabel="Retour" onConfirm={confirmCancel} onCancel={() => setPendingCancel(null)} />
    </div>
  );
}
