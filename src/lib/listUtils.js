// Recherche tolérante : ignore accents, majuscules et le "@" des pseudos.
export const fold = (text) =>
  String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function matches(query, ...fields) {
  const q = fold(query).trim().replace(/^@/, "");
  return !q || fold(fields.filter(Boolean).join(" ")).includes(q);
}
