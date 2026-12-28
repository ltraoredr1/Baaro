import { Plus, Minus, ShoppingCart, AlertTriangle, XCircle, CheckCircle2 } from "lucide-react";
import { COLORS } from "../theme.js";
import { useState } from "react";
import TranslateButton from "./TranslateButton.jsx";
import ProductGallery from "./ProductGallery.jsx";
import { useTranslation } from "react-i18next";

export default function ProductCard({ product, quantity = 0, onAdd, onRemove }) {
  const { t: tr } = useTranslation();
  const [translations, setTranslations] = useState({});
  const [galleryOpen, setGalleryOpen] = useState(false);
  const translatedField = (key, value) => {
    if (!value || typeof value !== "string") return null;
    return (
      <div className="space-y-1">
        <TranslateButton
          text={value}
          preferredLang="fr"
          quickLangs={["bm", "wo", "fuc", "dyu", "snk"]}
          isTranslated={!!translations[key]}
          onTranslated={(result) => setTranslations(prev => ({
            ...prev, [key]: result
          }))}
          onClear={() => setTranslations(prev => {
            const next = { ...prev };
            delete next[key];
            return next;
          })}
        />
      </div>
    );
  };
  const hasDiscount = product.compare_at_price && Number(product.compare_at_price) > Number(product.price);
  const discountPercent = hasDiscount 
    ? Math.round((1 - Number(product.price) / Number(product.compare_at_price)) * 100) 
    : 0;

  let stockBadge = null;
  if ((product.type === "produit" || product.type === "physical") && product.stock != null) {
    const stock = Number(product.stock ?? 0);
    const threshold = Number(product.low_stock_threshold ?? 5);
    if (stock === 0) {
      stockBadge = { label: "Rupture", icon: XCircle, color: "var(--baaro-danger)", bg: "rgba(239,68,68,0.15)" };
    } else if (stock <= threshold) {
      stockBadge = { label: `Plus que ${stock}`, icon: AlertTriangle, color: "#f59e0b", bg: "rgba(245,158,11,0.15)" };
    } else {
      stockBadge = { label: "En stock", icon: CheckCircle2, color: "var(--baaro-success)", bg: "rgba(34,197,94,0.15)" };
    }
  }

  const gallery = product.images?.length ? product.images : [product.image_url].filter(Boolean);
  const imageUrl = gallery[0];

  return (
    <div className="rounded-xl border overflow-hidden transition-all hover:shadow-md !bg-baaro-surface2 !border-baaro-border" >
      <div className="flex gap-3 p-3">
        <div className="w-24 h-24 rounded-lg shrink-0 overflow-hidden relative" style={{ background: "rgba(255,255,255,0.05)" }}>
          {imageUrl ? (
            <button type="button" onClick={() => setGalleryOpen(true)} className="block w-full h-full" aria-label={`Voir les photos de ${product.name}`}>
              <img src={imageUrl} alt={product.name} loading="lazy" className="w-full h-full object-cover" />
              {gallery.length > 1 && <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1.5 py-0.5 text-[11px] font-bold text-white">1/{gallery.length}</span>}
            </button>
          ) : (
            <div className="w-full h-full flex items-center justify-center">
              <ShoppingCart size={24} className="!text-baaro-muted" style={{ opacity: 0.5 }} />
            </div>
          )}
          {hasDiscount && (
            <span className="absolute top-1 left-1 text-[11px] font-black px-1.5 py-0.5 rounded bg-red-500 text-white shadow-sm">
              -{discountPercent}%
            </span>
          )}
        </div>

        <div className="flex-1 min-w-0 flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-sm font-bold leading-tight break-words !text-baaro-ivory" >
                {translations.name || product.name}
              </h3>
              {translatedField("name", product.name)}
            </div>
            {product.category && (
              <div>
                <p className="text-[11px] mt-0.5 !text-baaro-muted" >
                  {translations.category || product.category}
                </p>
                {translatedField("category", product.category)}
              </div>
            )}
            {product.description && (
              <div className="mt-2">
                <p className="text-xs leading-relaxed whitespace-pre-wrap !text-baaro-muted" >
                  {translations.description || product.description}
                </p>
                {translatedField("description", product.description)}
              </div>
            )}
            <div className="flex flex-wrap items-baseline gap-2 mt-1">
              <span className="text-base font-black" style={{ color: hasDiscount ? "var(--baaro-danger-soft)" : COLORS.gold }}>{Number(product.price).toLocaleString()} {product.currency}</span>
              {hasDiscount && <span className="text-xs line-through !text-baaro-muted" >{Number(product.compare_at_price).toLocaleString()} {product.currency}</span>}
            </div>
            {hasDiscount && (
              <span className="mt-1 inline-block rounded px-1.5 py-0.5 text-[11px] font-bold" style={{ background: "rgba(34,197,94,0.15)", color: "var(--baaro-success)" }}>
                Promo : vous économisez {(Number(product.compare_at_price) - Number(product.price)).toLocaleString()} {product.currency}
              </span>
            )}
          </div>

          <div className="flex items-end justify-between mt-2">
            <div className="flex flex-col gap-1">
              {stockBadge && (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold px-1.5 py-0.5 rounded w-fit" style={{ background: stockBadge.bg, color: stockBadge.color }}>
                  <stockBadge.icon size={10} /> {stockBadge.label}
                </span>
              )}
              {product.tags?.length > 0 && (
                <div className="flex gap-1 flex-wrap">
                  {product.tags.slice(0, 2).map((tag, i) => (
                    <span key={i} className="text-[11px] px-1.5 py-0.5 rounded" style={{ background: `${COLORS.teal}22`, color: COLORS.teal }}>{tag}</span>
                  ))}
                </div>
              )}
            </div>

            {quantity > 0 ? (
              <div className="flex items-center gap-2 rounded-lg border p-1 !border-baaro-gold" >
                <button aria-label={tr('ui.diminuer_la_quantite')} title={tr('ui.diminuer_la_quantite')} onClick={onRemove} className="p-1 rounded hover:bg-white/10 !text-baaro-gold" ><Minus size={16} /></button>
                <span className="text-sm font-bold min-w-[20px] text-center !text-baaro-ivory" >{quantity}</span>
                <button aria-label={tr('ui.augmenter_la_quantite')} title={tr('ui.augmenter_la_quantite')} onClick={onAdd} className="p-1 rounded hover:bg-white/10 !text-baaro-gold" ><Plus size={16} /></button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onAdd}
                disabled={stockBadge?.label === "Rupture" || !product.is_available}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
                style={{ background: (stockBadge?.label === "Rupture" || !product.is_available) ? COLORS.surface : COLORS.gold, color: (stockBadge?.label === "Rupture" || !product.is_available) ? COLORS.muted : COLORS.bg }}
              >
                <Plus size={14} /> Ajouter
              </button>
            )}
          </div>
        </div>
      </div>
      {galleryOpen && <ProductGallery images={gallery} alt={product.name} onClose={() => setGalleryOpen(false)} />}
    </div>
  );
}
