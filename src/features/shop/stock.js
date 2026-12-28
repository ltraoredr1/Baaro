// Stock limité uniquement pour les produits physiques avec un stock renseigné.
export const maxQuantity = (p) =>
  p?.type === "produit" && p.stock != null ? Math.max(0, Math.min(100, Number(p.stock))) : 100;
export const isSoldOut = (p) => maxQuantity(p) <= 0;
