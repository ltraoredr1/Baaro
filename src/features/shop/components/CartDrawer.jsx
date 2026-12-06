import { userError } from "../../../lib/userError.js";
import { useState, useEffect, useCallback } from "react";
import { X, Trash2, Loader2, ShoppingCart, AlertTriangle } from "lucide-react";
import { COLORS } from "../../../theme.js";
import { supabase } from "../../../supabaseClient.js";
import { useToast } from "../../../components/ToastContext.jsx";
import InlineTranslate from "../../../components/InlineTranslate.jsx";

export default function CartDrawer({ isOpen, onClose, id, onCheckout }) {
  const { showToast } = useToast();
  const [cartItems, setCartItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [preparing, setPreparing] = useState(false);
  const [shopNames, setShopNames] = useState({});

  const loadCart = useCallback(async () => {
    if (!id) { setCartItems([]); setLoading(false); return; }
    try {
      const { data: rows, error } = await supabase.from("cart")
        .select("id, item_id, quantity").eq("user_id", id).order("id", { ascending: false });
      if (error) throw error;
      const ids = [...new Set((rows || []).map((r) => r.item_id).filter(Boolean))];
      if (!ids.length) { setCartItems([]); return; }
      
      const { data: products, error: productsError } = await supabase.from("shop_products")
        .select("id, name, price, compare_at_price, currency, stock, images, image_url, is_available, type, shop_id")
        .in("id", ids);
      if (productsError) throw productsError;
      
      const shopIds = [...new Set((products || []).map((p) => p.shop_id))];
      const { data: shops } = await supabase.from("shops").select("id, name").in("id", shopIds);
      setShopNames(Object.fromEntries((shops || []).map((s) => [s.id, s.name])));

      const byId = new Map((products || []).map((p) => [p.id, p]));
      setCartItems((rows || []).map((row) => ({ ...row, product: byId.get(row.item_id) }))
        .filter((row) => row.product && row.product.is_available));
    } catch (err) {
      console.error("Erreur chargement panier:", err);
      showToast(userError(err, "Impossible de charger le panier"), "error");
      setCartItems([]);
    } finally { setLoading(false); }
  }, [id, showToast]);

  useEffect(() => { if (isOpen) loadCart(); }, [isOpen, loadCart]);

  const updateQuantity = async (cartId, product, newQuantity) => {
    const max = product?.type === "service" ? 100 : Number(product?.stock ?? 0);
    if (newQuantity > 0 && product?.type !== "service" && max <= 0) { showToast("Produit en rupture de stock", "error"); return; }
    const safeQuantity = newQuantity <= 0 ? 0 : Math.min(newQuantity, max || 100);
    try {
      if (safeQuantity <= 0) {
        const { error } = await supabase.from("cart").delete().eq("id", cartId).eq("user_id", id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("cart").update({ quantity: safeQuantity }).eq("id", cartId).eq("user_id", id);
        if (error) throw error;
      }
      await loadCart();
    } catch (err) { console.error(err); showToast(userError(err, "Erreur de mise à jour"), "error"); }
  };

  const removeFromCart = async (cartId) => {
    try {
      const { error } = await supabase.from("cart").delete().eq("id", cartId).eq("user_id", id);
      if (error) throw error;
      await loadCart();
      showToast("Article retiré", "success");
    } catch (err) { console.error(err); showToast(userError(err, "Erreur de suppression"), "error"); }
  };

  // Un groupe = une boutique + une devise = une commande
  const groups = Object.values(cartItems.reduce((acc, item) => {
    const key = `${item.product.shop_id}:${item.product.currency}`;
    acc[key] ||= { key, shopId: item.product.shop_id, currency: item.product.currency, rows: [], total: 0, savings: 0 };
    const quantity = Number(item.quantity || 0);
    const price = Number(item.product.price || 0);
    acc[key].rows.push(item);
    acc[key].total += price * quantity;
    acc[key].savings += Math.max(0, Number(item.product.compare_at_price || 0) - price) * quantity;
    return acc;
  }, {}));

  const startCheckout = async (selected) => {
    if (!selected.length || preparing) return;
    setPreparing(true);
    try {
      const { data: shops, error } = await supabase.from("shops").select("id, name, currency, country, city").in("id", selected.map((g) => g.shopId));
      if (error) throw error;
      const queue = selected.map((g) => ({
        key: g.key,
        shop: (shops || []).find((s) => s.id === g.shopId),
        items: g.rows.map((item) => ({
          productId: item.product.id,
          name: item.product.name,
          unitPrice: Number(item.product.price),
          currency: item.product.currency,
          quantity: Number(item.quantity),
        })),
      })).filter((g) => g.shop);
      if (!queue.length) throw new Error("Boutique introuvable pour ces articles");
      onCheckout?.(queue);
    } catch (err) {
      console.error(err);
      showToast(userError(err, "Erreur lors de la préparation de la commande"), "error");
    } finally { setPreparing(false); }
  };

  const shopName = (id) => shopNames[id] || "Boutique";
  const totalItems = cartItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0);

  if (!isOpen) return null;
  return <div className="fixed inset-x-0 top-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] lg:bottom-0 z-50 flex justify-end">
    <div role="presentation" className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
    <div className="relative w-full max-w-md h-full flex flex-col shadow-2xl" style={{ background: COLORS.surface }}>
      <div className="flex items-center justify-between p-4 border-b" style={{ borderColor: COLORS.border }}>
        <h2 className="text-lg font-bold flex items-center gap-2" style={{ color: COLORS.ivory }}><ShoppingCart size={20} style={{ color: COLORS.gold }} /> Mon Panier ({totalItems})</h2>
        <button onClick={onClose} className="p-2 rounded-full hover:bg-white/10" style={{ color: COLORS.muted }}><X size={20} /></button>
      </div>
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {loading ? <div className="flex justify-center py-12"><Loader2 className="animate-spin" style={{ color: COLORS.gold }} /></div> : cartItems.length === 0 ? <div className="text-center py-12" style={{ color: COLORS.muted }}><ShoppingCart size={48} className="mx-auto mb-3 opacity-30" /><p>Votre panier est vide</p></div> : groups.map((group) => <section key={group.key} className="space-y-2">
          <h3 className="text-xs font-bold uppercase" style={{ color: COLORS.muted }}>{shopName(group.shopId)}</h3>
          {group.rows.map((item) => {
          const product = item.product; const imageUrl = product?.images?.[0] || product?.image_url; const max = product?.type === "service" ? 100 : Number(product?.stock ?? 0);
          return <div key={item.id} className="flex gap-3 p-3 rounded-xl border" style={{ background: COLORS.surface2, borderColor: COLORS.border }}>
            <div className="w-16 h-16 rounded-lg overflow-hidden shrink-0" style={{ background: "rgba(255,255,255,0.05)" }}>{imageUrl ? <img src={imageUrl} alt={product.name} className="w-full h-full object-cover" /> : <div className="w-full h-full flex items-center justify-center"><ShoppingCart size={16} style={{ color: COLORS.muted }} /></div>}</div>
            <div className="flex-1 min-w-0"><InlineTranslate text={product.name} as="h4" className="text-sm font-bold" style={{ color: COLORS.ivory }} /><p className="text-xs font-bold mt-1" style={{ color: COLORS.gold }}>{Number(product.price).toLocaleString()} {product.currency}{Number(product.compare_at_price) > Number(product.price) && <span className="ml-2 font-normal line-through" style={{ color: COLORS.muted }}>{Number(product.compare_at_price).toLocaleString()}</span>}</p>
              <div className="flex items-center justify-between mt-2"><div className="flex items-center gap-2 rounded-lg border px-1" style={{ borderColor: COLORS.border }}><button onClick={() => updateQuantity(item.id, product, item.quantity - 1)} className="p-1" style={{ color: COLORS.ivory }}>−</button><span className="text-xs font-bold min-w-[20px] text-center" style={{ color: COLORS.ivory }}>{item.quantity}</span><button onClick={() => updateQuantity(item.id, product, item.quantity + 1)} disabled={product.type !== "service" && item.quantity >= max} className="p-1 disabled:opacity-30" style={{ color: COLORS.ivory }}>+</button></div><button onClick={() => removeFromCart(item.id)} className="p-1.5 rounded-lg hover:bg-red-500/10" style={{ color: "var(--baaro-danger)" }}><Trash2 size={14} /></button></div>
              {product.type !== "service" && max <= 5 && max > 0 && <p className="text-[11px] mt-1 flex items-center gap-1" style={{ color: "#f59e0b" }}><AlertTriangle size={10} /> Plus que {max} en stock</p>}
            </div>
          </div>;
          })}
          <div className="flex items-center justify-between gap-2 rounded-xl border p-3" style={{ borderColor: COLORS.border }}>
            <div>
              <p className="text-sm font-black" style={{ color: COLORS.ivory }}>{group.total.toLocaleString()} {group.currency}</p>
              {group.savings > 0 && <p className="text-[11px] font-bold" style={{ color: "var(--baaro-success)" }}>Économie : {group.savings.toLocaleString()} {group.currency}</p>}
            </div>
            {groups.length > 1 && <button type="button" disabled={preparing} onClick={() => startCheckout([group])} className="rounded-lg border px-3 py-2 text-xs font-bold disabled:opacity-50" style={{ borderColor: COLORS.gold, color: COLORS.gold }}>Commander ici</button>}
          </div>
        </section>)}
      </div>
      {cartItems.length > 0 && <div className="p-4 border-t" style={{ borderColor: COLORS.border }}>
        <button type="button" disabled={preparing} onClick={() => startCheckout(groups)} className="w-full py-3 rounded-xl font-bold text-sm disabled:opacity-50" style={{ background: COLORS.gold, color: COLORS.bg }}>{groups.length > 1 ? `Tout commander (${groups.length} commandes)` : "Passer la commande"}</button>
      </div>}
    </div>
  </div>;
}
