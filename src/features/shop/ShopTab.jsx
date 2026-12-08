import BillingStatus from "../economy/BillingStatus.jsx";
import { userError } from "../../lib/userError.js";
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { Store, PlusCircle, Package, ClipboardList, Loader2, ShoppingCart, Shield } from "lucide-react";
import { COLORS } from "../../theme.js";
import { supabase } from "../../supabaseClient.js";
import { LocalShopDirectory, ShopProductManager } from "./ShopFeature.jsx";
import ShopRegistrationForm from "./ShopRegistrationForm.jsx";
import ShopDetail from "./components/ShopDetail.jsx";
import OrdersBuyer from "./components/OrdersBuyer.jsx";
import OrdersSeller from "./components/OrdersSeller.jsx";
import CartDrawer from "./components/CartDrawer.jsx";
import OrderCheckout from "./components/OrderCheckout.jsx";
import ShopAdmin from "./components/ShopAdmin.jsx";
import ShopProfileEditor from "./components/ShopProfileEditor.jsx";
import { countPendingOrders } from "../../services/shopApi.js";
import { useToast } from "../../components/ToastContext.jsx";

export default function ShopTab({ id, openShopId, onShopOpened }) {
  const [mode, setMode] = useState("directory");
  const [myShop, setMyShop] = useState(null);
  const [selectedShopId, setSelectedShopId] = useState(null);
  const [loadingShop, setLoadingShop] = useState(false);
  const [error, setError] = useState(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [checkout, setCheckout] = useState(null); // { queue, index }
  const [pendingCount, setPendingCount] = useState(0);
  const lastCount = useRef(null);
  const { showToast } = useToast();
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    if (!openShopId) return;
    setSelectedShopId(openShopId);
    setMode("detail");
    onShopOpened?.();
  }, [openShopId, onShopOpened]);

  // Vérifier si l'utilisateur est admin
  useEffect(() => {
    async function checkAdmin() {
      if (!id) return;
      const { data: profile } = await supabase
        .from("profiles")
        .select("is_admin")
        .eq("id", id)
        .maybeSingle();
      setIsAdmin(!!profile?.is_admin);
    }
    checkAdmin();
  }, [id]);

  useEffect(() => {
    if (!id) { setMyShop(null); return; }
    let cancelled = false;
    setLoadingShop(true); setError(null);
    (async () => {
      try {
        const { data, error: fetchError } = await supabase
          .from("shops")
          .select("id, name, currency, is_active, country, city")
          .eq("owner_id", id)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (fetchError) throw fetchError;
        if (!cancelled) setMyShop(data || null);
      } catch (err) {
        console.error("Erreur chargement boutique:", err);
        if (!cancelled) setError(userError(err));
      } finally {
        if (!cancelled) setLoadingShop(false);
      }
    })();
    return () => { cancelled = true; };
  }, [id]);

  // Nouvelles commandes vendeur
  useEffect(() => {
    lastCount.current = null;
    setPendingCount(0);
    if (!myShop?.id) return;
    let cancelled = false;
    const refresh = async () => {
      try {
        const count = await countPendingOrders(myShop.id);
        if (cancelled) return;
        if (lastCount.current !== null && count > lastCount.current) showToast("Nouvelle commande reçue", "success");
        lastCount.current = count;
        setPendingCount(count);
      } catch (err) { console.error(err); }
    };
    refresh();
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, 30000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [myShop?.id, mode, showToast]);

  // Ouverture depuis une notification
  useEffect(() => {
    const openFromNotification = () => {
      try {
        if (sessionStorage.getItem("baaro:shop_mode") !== "orders-seller" || !myShop) return;
        sessionStorage.removeItem("baaro:shop_mode");
        setMode("orders-seller");
      } catch {}
    };
    openFromNotification();
    window.addEventListener("baaro:open-shop", openFromNotification);
    return () => window.removeEventListener("baaro:open-shop", openFromNotification);
  }, [myShop]);

  const getButtonStyle = useMemo(() => {
    return (active, activeColor = "gold") => ({
      background: active ? (activeColor === "teal" ? "rgba(45,191,166,0.15)" : "rgba(217,174,82,0.15)") : COLORS.surface2,
      borderColor: active ? (activeColor === "teal" ? COLORS.teal : COLORS.gold) : COLORS.border,
      color: active ? (activeColor === "teal" ? COLORS.teal : COLORS.gold) : COLORS.ivory,
      transition: "all 0.2s ease-in-out",
      opacity: loadingShop ? 0.6 : 1,
      pointerEvents: loadingShop ? "none" : "auto",
    });
  }, [loadingShop]);

  const handleDirectoryClick = useCallback(() => { setMode("directory"); setSelectedShopId(null); }, []);
  const handleDetailBack = useCallback(() => { setSelectedShopId(null); setMode("directory"); }, []);
  const handleShopSelect = useCallback((shop) => { setSelectedShopId(shop.id); setMode("detail"); }, []);

  const handleRegistrationComplete = useCallback((shop) => {
    if (shop?.id) {
      setMyShop(shop);
      setMode("manage");
    } else {
      setMode("directory");
    }
  }, []);

  const handleCheckout = useCallback((queue) => {
    setCheckout({ queue, index: 0 });
    setCartOpen(false);
    setMode("checkout");
  }, []);

  const handleCheckoutBack = useCallback(() => {
    setCheckout(null);
    setMode("directory");
    setCartOpen(true);
  }, []);

  // Après chaque commande, passe automatiquement à la boutique suivante
  const handleCheckoutDone = useCallback(() => {
    if (checkout && checkout.index + 1 < checkout.queue.length) {
      setCheckout({ ...checkout, index: checkout.index + 1 });
      return;
    }
    setCheckout(null);
    setMode("orders-buyer");
  }, [checkout]);

  const renderContent = useMemo(() => {
    if (loadingShop) return <div className="flex items-center justify-center py-12"><Loader2 className="animate-spin" size={32} style={{ color: COLORS.gold }} /><p className="ml-3 text-sm" style={{ color: COLORS.muted }}>Chargement...</p></div>;
    if (error) return <div className="p-4 rounded-xl border" style={{ background: COLORS.surface2, borderColor: "var(--baaro-danger)" }}><p className="text-sm" style={{ color: "var(--baaro-danger)" }}>Erreur: {error}</p></div>;

    switch (mode) {
      case "directory": return <LocalShopDirectory onSelectShop={handleShopSelect} />;
      case "detail": return selectedShopId ? <ShopDetail shopId={selectedShopId} id={id} onBack={handleDetailBack} /> : null;
      case "register": return <ShopRegistrationForm onRegistered={handleRegistrationComplete} />;
      case "manage": return myShop ? <div className="flex flex-col gap-4"><BillingStatus kind="shop" entityId={myShop.id} /><ShopProfileEditor key={myShop.id} shopId={myShop.id} user_id={id} /><ShopProductManager shopId={myShop.id} shopCurrency={myShop.currency} user_id={id} /></div> : <p className="text-sm" style={{ color: COLORS.muted }}>Aucune boutique trouvée. Créez-en une d'abord.</p>;
      case "orders-seller": return myShop ? <OrdersSeller shopId={myShop.id} /> : null;
      case "orders-buyer": return id ? <OrdersBuyer id={id} /> : null;
      case "checkout": {
        const current = checkout?.queue[checkout.index];
        return current ? <OrderCheckout key={current.key} shop={current.shop} items={current.items} id={id} step={checkout.index + 1} steps={checkout.queue.length} onBack={handleCheckoutBack} onDone={handleCheckoutDone} /> : null;
      }
      case "admin": return isAdmin ? <ShopAdmin /> : <p className="text-sm" style={{ color: "var(--baaro-danger)" }}>Accès non autorisé</p>;
      default: return null;
    }
  }, [mode, loadingShop, error, myShop, id, selectedShopId, checkout, isAdmin, handleShopSelect, handleDetailBack, handleRegistrationComplete, handleCheckoutBack, handleCheckoutDone]);

  return (
    <div className="flex flex-col gap-4">
      <nav className="flex flex-wrap gap-2" role="tablist" aria-label="Navigation boutique">
        <button type="button" onClick={handleDirectoryClick} className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border" style={getButtonStyle(mode === "directory" || mode === "detail")} disabled={loadingShop}><Store size={14} /> Annuaire</button>
        <button type="button" onClick={() => setMode("register")} className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border" style={getButtonStyle(mode === "register")} disabled={loadingShop}><PlusCircle size={14} /> Créer ma boutique</button>
        {myShop && (<>
          <button type="button" onClick={() => setMode("manage")} className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border" style={getButtonStyle(mode === "manage", "teal")} disabled={loadingShop}><Package size={14} /> Mes produits</button>
          <button type="button" onClick={() => setMode("orders-seller")} className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border" style={getButtonStyle(mode === "orders-seller", "teal")} disabled={loadingShop}><ClipboardList size={14} /> Commandes reçues{pendingCount > 0 && <span className="ml-1 rounded-full bg-red-500 px-1.5 text-[11px] text-white">{pendingCount}</span>}</button>
        </>)}
        {id && (<>
          <button type="button" onClick={() => setMode("orders-buyer")} className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border" style={getButtonStyle(mode === "orders-buyer")} disabled={loadingShop}>Mes commandes</button>
          <button type="button" onClick={() => setCartOpen(true)} className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border !border-baaro-border-gold !text-baaro-gold"  aria-label="Ouvrir le panier"><ShoppingCart size={14} /> Panier</button>
        </>)}
        {/* 👇 BOUTON ADMIN 👇 */}
        {isAdmin && (
          <button type="button" onClick={() => setMode("admin")} className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border" style={getButtonStyle(mode === "admin", "teal")} disabled={loadingShop}><Shield size={14} /> Admin</button>
        )}
      </nav>
      <main role="tabpanel">{renderContent}</main>
      {id && <CartDrawer isOpen={cartOpen} onClose={() => setCartOpen(false)} id={id} onCheckout={handleCheckout} />}
    </div>
  );
}
