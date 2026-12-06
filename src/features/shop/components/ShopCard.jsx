import { BadgeCheck } from "lucide-react";
import { COLORS } from "../../../theme.js";

export default function ShopCard({ shop, hasPromo = false, onSelect }) {
  return (
    <button type="button" onClick={() => onSelect?.(shop)} className="relative rounded-xl border p-3 text-left" style={{ background: COLORS.surface2, borderColor: COLORS.border }}>
      {shop.logo_url && <img src={shop.logo_url} alt="" loading="lazy" className="mb-2 h-28 w-full rounded-lg object-cover" />}
      {hasPromo && <span className="absolute top-2 right-2 rounded bg-red-500 px-2 py-0.5 text-[11px] font-black text-white">PROMO</span>}
      <b className="flex items-center gap-1" style={{ color: COLORS.ivory }}>{shop.name}{shop.is_verified && <BadgeCheck size={14} style={{ color: COLORS.teal }} aria-label="Boutique vérifiée" />}</b>
      <div className="mt-1 text-xs" style={{ color: COLORS.muted }}>{[shop.category, shop.city, shop.country].filter(Boolean).join(" · ")}</div>
    </button>
  );
}
