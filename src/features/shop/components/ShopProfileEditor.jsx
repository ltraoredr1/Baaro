import { userError } from "../../../lib/userError.js";
import { useCallback, useEffect, useState } from "react";
import { COLORS } from "../../../theme.js";
import { supabase } from "../../../supabaseClient.js";
import ImageUpload from "../../../components/ImageUpload.jsx";
import { ConfirmDialog } from "../../../components/ConfirmDialog.jsx";
import { useToast } from "../../../components/ToastContext.jsx";

// Date à partir de laquelle un nouveau changement est permis (null = maintenant)
function nextChange(last, months) {
  if (!last) return null;
  const date = new Date(last);
  date.setMonth(date.getMonth() + months);
  return date > new Date() ? date.toLocaleDateString("fr-FR") : null;
}

export default function ShopProfileEditor({ shopId, user_id }) {
  const { showToast } = useToast();
  const [shop, setShop] = useState(null);
  const [name, setName] = useState("");
  const [logo, setLogo] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("shops").select("name, logo_url, name_changed_at, logo_changed_at").eq("id", shopId).single();
    if (error) { console.error(error); return; }
    setShop(data);
    setName(data.name || "");
    setLogo(data.logo_url || "");
  }, [shopId]);

  useEffect(() => { load(); }, [load]);

  if (!shop) return null;

  const nameDate = nextChange(shop.name_changed_at, 12);
  const logoDate = nextChange(shop.logo_changed_at, 6);
  const changes = {};
  if (!nameDate && name.trim() && name.trim() !== shop.name) changes.name = name.trim();
  if (!logoDate && logo && logo !== shop.logo_url) changes.logo_url = logo;
  const hasChanges = Object.keys(changes).length > 0;

  const save = async () => {
    setConfirm(false);
    setSaving(true);
    try {
      const { error } = await supabase.from("shops").update(changes).eq("id", shopId);
      if (error) throw error;
      showToast("Boutique mise à jour", "success");
      await load();
    } catch (err) {
      const known = { NAME_CHANGE_TOO_SOON: "Le nom ne peut changer qu'une fois par an", LOGO_CHANGE_TOO_SOON: "La photo ne peut changer que tous les 6 mois" };
      showToast(known[err.message] || userError(err, "Erreur de mise à jour"), "error");
    } finally { setSaving(false); }
  };

  return (
    <details className="rounded-xl border p-3" style={{ background: COLORS.surface2, borderColor: COLORS.border }}>
      <summary className="cursor-pointer text-sm font-bold" style={{ color: COLORS.ivory }}>Nom et photo de la boutique</summary>
      <div className="mt-3 flex flex-col gap-3">
        <div>
          <p className="mb-2 text-xs" style={{ color: COLORS.muted }}>{logoDate ? `Photo modifiable à partir du ${logoDate}` : "Photo : un changement tous les 6 mois"}</p>
          {logoDate
            ? shop.logo_url && <img src={shop.logo_url} alt="" className="h-20 w-20 rounded-lg object-cover" />
            : <ImageUpload user_id={user_id} folder="shops" value={logo} onChange={setLogo} label="Photo" compact />}
        </div>
        <div>
          <p className="mb-2 text-xs" style={{ color: COLORS.muted }}>{nameDate ? `Nom modifiable à partir du ${nameDate}` : "Nom : un changement par an"}</p>
          <input type="text" value={name} maxLength={80} disabled={Boolean(nameDate)} onChange={(e) => setName(e.target.value)} aria-label="Nom de la boutique" className="w-full rounded-xl border px-3 py-2 text-sm outline-none disabled:opacity-50" style={{ background: COLORS.surface, borderColor: COLORS.border, color: COLORS.ivory }} />
        </div>
        <button type="button" disabled={!hasChanges || saving} onClick={() => setConfirm(true)} className="rounded-xl py-2.5 text-sm font-bold disabled:opacity-50" style={{ background: COLORS.gold, color: COLORS.bg }}>{saving ? "Enregistrement…" : "Enregistrer"}</button>
      </div>
      <ConfirmDialog open={confirm} title="Confirmer le changement ?" message="Vous devrez attendre avant de pouvoir le modifier à nouveau (photo : 6 mois, nom : 1 an)." confirmLabel="Confirmer" cancelLabel="Annuler" onConfirm={save} onCancel={() => setConfirm(false)} />
    </details>
  );
}
