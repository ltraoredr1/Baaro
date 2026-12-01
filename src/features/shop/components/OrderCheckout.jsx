import { userError } from "../../../lib/userError.js";
import { useState } from "react";
import { ArrowLeft, Loader2, MapPin, Truck } from "lucide-react";
import { COLORS } from "../../../theme.js";
import { createOrder, cancelOrder, clearCartItems } from "../../../services/shopApi.js";
import { createPayment, getAvailableProviders } from "../../../lib/paymentProvider.js";
import { useToast } from "../../../components/ToastContext.jsx";
import InlineTranslate from "../../../components/InlineTranslate.jsx";

export default function OrderCheckout({ shop, items, id, step = 1, steps = 1, onBack, onDone }) {
  const { showToast } = useToast();
  const [method, setMethod] = useState("pickup");
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState("cash");

  const total = items.reduce((sum, x) => sum + x.unitPrice * x.quantity, 0);
  const currency = items[0]?.currency || shop?.currency || "XOF";

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (method === "delivery" && !address.trim()) {
      showToast("Veuillez entrer une adresse de livraison", "error");
      return;
    }

    setLoading(true);
    try {
      let paymentUrl = null;

      if (paymentMethod !== "cash") {
        const providers = getAvailableProviders(shop.country || "ML");
        const provider = providers.find(p => p.id === paymentMethod);

        if (!provider) {
          throw new Error("Moyen de paiement indisponible pour ce pays. Veuillez choisir le paiement à la livraison.");
        }

        // 1. Créer la commande d'abord
        const order = await createOrder({
          shopId: shop.id,
          buyerId: id,
          items,
          method,
          notes: notes.trim(),
          dropoffAddress: method === "delivery" ? address.trim() : null
        });

        // 2. Initialiser le paiement avec les 3 champs ajoutés pour le backend
        const paymentRef = `order_${order.order_id}_${Date.now()}`;
        let paymentData;
        try {
        paymentData = await createPayment({
          provider: provider.id,
          shopId: shop.id,
          paymentRef,
          amount: total,
          currency,
          channel: provider.channels?.[0],
          user_id: id,         // ✅ Ajouté : pour que le backend sache qui paie
          orderId: order.order_id,   // ✅ Ajouté : pour lier explicitement la transaction à la commande
          country: shop.country // ✅ Ajouté : pour aider le provider à valider le numéro de téléphone
        });

        if (!paymentData?.payment_url) {
          throw new Error("Le prestataire de paiement n'a pas généré d'URL. Contactez le support.");
        }
        } catch (payErr) {
          // Libère le stock réservé : le panier est conservé pour réessayer
          await cancelOrder(order.order_id, "Échec d'initialisation du paiement").catch((e) => console.error(e));
          throw payErr;
        }

        paymentUrl = paymentData.payment_url;
      } else {
        // Paiement cash : on crée la commande normalement
        await createOrder({
          shopId: shop.id,
          buyerId: id,
          items,
          method,
          notes: notes.trim(),
          dropoffAddress: method === "delivery" ? address.trim() : null
        });
      }

      // 3. Vider le panier des articles commandés
      try {
        const productIds = items.map((i) => i.productId).filter(Boolean);
        await clearCartItems(id, productIds);
      } catch (clearErr) {
        console.error("Impossible de vider le panier:", clearErr);
      }

      // 4. Gestion de la redirection ou du succès
      if (paymentUrl) {
        showToast("Redirection vers le paiement sécurisé...", "info");
        window.location.href = paymentUrl;
      } else {
        showToast("Commande passée avec succès !", "success");
        onDone();
      }
    } catch (err) {
      console.error(err);
      const known = { OUT_OF_STOCK: "Stock insuffisant pour un article", PRODUCT_UNAVAILABLE: "Un article n'est plus disponible", SHOP_UNAVAILABLE: "Cette boutique n'est pas disponible", MIXED_CURRENCY: "Devises différentes dans la commande", TOO_MANY_PENDING_ORDERS: "Tu as déjà 5 commandes en attente de paiement. Paie-les ou annule-les d'abord." };
      showToast(known[err.message] || userError(err, "Erreur lors de la commande"), "error");
    } finally {
      setLoading(false);
    }
  };

  const providers = getAvailableProviders(shop?.country || "ML");

  return (
    <div className="flex flex-col gap-4 pb-24">
      <button onClick={onBack} className="flex items-center gap-2 text-sm font-semibold w-fit" style={{ color: COLORS.ivory }}><ArrowLeft size={16} /> Retour au panier</button>
      <h2 className="text-xl font-bold" style={{ color: COLORS.ivory }}>Finaliser la commande</h2>
      <p className="text-sm font-bold" style={{ color: COLORS.gold }}>{shop.name}{steps > 1 ? ` — commande ${step} sur ${steps}` : ""}</p>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="rounded-xl border p-4 space-y-3" style={{ background: COLORS.surface2, borderColor: COLORS.border }}>
          <h3 className="text-sm font-bold" style={{ color: COLORS.ivory }}>Récapitulatif</h3>
          {items.map((item, idx) => (
            <div key={idx} className="flex justify-between text-sm">
              <div className="flex-1 min-w-0" style={{ color: COLORS.muted }}><span>{item.quantity}x </span><InlineTranslate text={item.name} /></div>
              <span style={{ color: COLORS.ivory }}>{(item.unitPrice * item.quantity).toLocaleString()} {currency}</span>
            </div>
          ))}
          <div className="border-t pt-3 mt-3 flex justify-between font-bold" style={{ borderColor: COLORS.border }}>
            <span style={{ color: COLORS.ivory }}>Total</span>
            <span style={{ color: COLORS.gold }}>{total.toLocaleString()} {currency}</span>
          </div>
        </div>

        <div className="rounded-xl border p-4 space-y-3" style={{ background: COLORS.surface2, borderColor: COLORS.border }}>
          <h3 className="text-sm font-bold" style={{ color: COLORS.ivory }}>Mode de réception</h3>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setMethod("pickup")} className="p-3 rounded-xl border text-sm font-bold flex flex-col items-center gap-2" style={{ background: method === "pickup" ? `${COLORS.gold}22` : COLORS.surface, borderColor: method === "pickup" ? COLORS.gold : COLORS.border, color: method === "pickup" ? COLORS.gold : COLORS.muted }}><MapPin size={20} /> Retrait en boutique</button>
            <button type="button" onClick={() => setMethod("delivery")} className="p-3 rounded-xl border text-sm font-bold flex flex-col items-center gap-2" style={{ background: method === "delivery" ? `${COLORS.gold}22` : COLORS.surface, borderColor: method === "delivery" ? COLORS.gold : COLORS.border, color: method === "delivery" ? COLORS.gold : COLORS.muted }}><Truck size={20} /> Livraison</button>
          </div>
          {method === "delivery" && (
            <textarea placeholder="Adresse complète de livraison..." value={address} onChange={(e) => setAddress(e.target.value)} rows={3} className="w-full rounded-xl border px-3 py-2 text-sm outline-none resize-none" style={{ background: COLORS.surface, borderColor: COLORS.border, color: COLORS.ivory }} required />
          )}
        </div>

        <div className="rounded-xl border p-4 space-y-3" style={{ background: COLORS.surface2, borderColor: COLORS.border }}>
          <h3 className="text-sm font-bold" style={{ color: COLORS.ivory }}>Mode de paiement</h3>
          <div className="space-y-2">
            <button type="button" onClick={() => setPaymentMethod("cash")} className="w-full text-left p-3 rounded-xl border text-sm font-bold" style={{ background: paymentMethod === "cash" ? `${COLORS.gold}22` : COLORS.surface, borderColor: paymentMethod === "cash" ? COLORS.gold : COLORS.border, color: paymentMethod === "cash" ? COLORS.gold : COLORS.muted }}>💵 Paiement à la livraison</button>
            {providers.map(p => (
              <button key={p.id} type="button" onClick={() => setPaymentMethod(p.id)} className="w-full text-left p-3 rounded-xl border text-sm font-bold" style={{ background: paymentMethod === p.id ? `${COLORS.gold}22` : COLORS.surface, borderColor: paymentMethod === p.id ? COLORS.gold : COLORS.border, color: paymentMethod === p.id ? COLORS.gold : COLORS.muted }}>{p.label}</button>
            ))}
          </div>
        </div>

        <div>
          <label className="text-xs font-bold mb-1 block" style={{ color: COLORS.muted }}>Notes pour le vendeur (optionnel)</label>
          <textarea placeholder="Ex: Appeler avant d'arriver..." value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className="w-full rounded-xl border px-3 py-2 text-sm outline-none resize-none" style={{ background: COLORS.surface2, borderColor: COLORS.border, color: COLORS.ivory }} />
        </div>
        <button type="submit" disabled={loading} className="w-full py-3.5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-50" style={{ background: COLORS.gold, color: COLORS.bg }}>
          {loading ? <Loader2 size={16} className="animate-spin" /> : "Confirmer la commande"}
        </button>
      </form>
    </div>
  );
}
