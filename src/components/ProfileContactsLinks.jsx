import { userError } from "../lib/userError.js";
import { useEffect, useRef, useState } from "react";
import {
  Globe,
  Plus,
  Trash2,
  Facebook,
  Youtube,
  Instagram,
  Linkedin,
  MessageCircle,
  Save,
} from "lucide-react";
import { supabase } from "../supabaseClient.js";
import { COLORS } from "../theme.js";
import { useToast } from "./ToastContext.jsx";
import {
  isProfileUserId,
  isValidProfilePhone,
  normalizeProfileWebUrl,
} from "../lib/profileValidation.js";

const SOCIALS = [
  ["facebook", "Facebook", Facebook],
  ["youtube", "YouTube", Youtube],
  ["tiktok", "TikTok", MessageCircle],
  ["bigo", "Bigo", MessageCircle],
  ["instagram", "Instagram", Instagram],
  ["x", "X", MessageCircle],
  ["linkedin", "LinkedIn", Linkedin],
  ["whatsapp", "WhatsApp", MessageCircle],
  ["telegram", "Telegram", MessageCircle],
  ["snapchat", "Snapchat", MessageCircle],
];

export default function ProfileContactsLinks({ user_id }) {
  const { showToast } = useToast();
  const [phones, setPhones] = useState([]);
  const [emails, setEmails] = useState([]);
  const [links, setLinks] = useState([]);
  const [socials, setSocials] = useState([]);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const loadVersion = useRef(0);

  const load = async () => {
    const version = ++loadVersion.current;
    const isCurrent = () => loadVersion.current === version;
    if (!isProfileUserId(user_id)) {
      setPhones([]);
      setEmails([]);
      setLinks([]);
      setSocials([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setPhones([]);
    setEmails([]);
    setLinks([]);
    setSocials([]);
    try {
      const [c, l, s] = await Promise.all([
        supabase.from("profile_contacts").select("*").eq("user_id", user_id).order("position"),
        supabase.from("profile_links").select("*").eq("user_id", user_id).order("position"),
        supabase.from("profile_social_links").select("*").eq("user_id", user_id).order("platform"),
      ]);
      if (c.error) throw c.error;
      if (l.error) throw l.error;
      if (s.error) throw s.error;
      if (!isCurrent()) return;
      setPhones((c.data || []).filter((x) => x.contact_type === "phone"));
      setEmails((c.data || []).filter((x) => x.contact_type === "email"));
      setLinks(l.data || []);
      setSocials(s.data || []);
    } catch (e) {
      if (!isCurrent()) return;
      console.error("[BAARO] profile contacts load", e);
      showToast?.("Impossible de charger les coordonnées", "error");
    } finally {
      if (isCurrent()) setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    return () => { loadVersion.current += 1; };
  }, [user_id]);

  const addContact = (type) => {
    const setter = type === "phone" ? setPhones : setEmails;
    const current = type === "phone" ? phones : emails;
    if (current.length >= 3) {
      showToast?.(`Maximum de 3 ${type === "phone" ? "numéros" : "e-mails"}`, "error");
      return;
    }
    setter([...current, {
      id: `new-${type}-${Date.now()}`,
      contact_type: type,
      value: "",
      label: "",
      position: current.length + 1,
      is_primary: current.length === 0,
    }]);
  };

  const save = async () => {
    if (!isProfileUserId(user_id) || saving) return;
    setSaving(true);
    try {
      if (phones.length > 3 || emails.length > 3) {
        throw new Error("Maximum de 3 numéros et 3 e-mails.");
      }

      const contactRows = [
        ...phones.map((x, i) => ({ ...x, contact_type: "phone", position: i + 1, is_primary: i === 0 })),
        ...emails.map((x, i) => ({ ...x, contact_type: "email", position: i + 1, is_primary: i === 0 })),
      ].map(({ id, ...x }) => ({
        ...x,
        ...(id && !String(id).startsWith("new-") ? { id } : {}),
        user_id: user_id,
        value: x.value.trim(),
        label: x.label?.trim() || "",
      }));

      if (contactRows.some((x) => !x.value)) throw new Error("Tous les contacts ajoutés doivent être remplis.");
      if (phones.some((x) => !isValidProfilePhone(x.value))) {
        throw new Error("Un numéro de téléphone n'est pas valide.");
      }
      if (emails.some((x) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.value.trim()))) {
        throw new Error("Un e-mail n'est pas valide.");
      }

      const linkRows = links.map((x, i) => ({
        ...(x.id && !String(x.id).startsWith("new-") ? { id: x.id } : {}),
        user_id: user_id,
        link_type: x.link_type || "link",
        label: x.label?.trim() || "Lien",
        url: normalizeProfileWebUrl(x.url) || "",
        position: i + 1,
      }));
      if (linkRows.some((x) => !x.url)) throw new Error("Un lien n'est pas valide.");

      const socialRows = socials.map((x) => ({
        ...(x.id && !String(x.id).startsWith("new-") ? { id: x.id } : {}),
        user_id: user_id,
        platform: x.platform,
        username: x.username?.trim() || "",
        url: normalizeProfileWebUrl(x.url) || "",
        position: 1,
      }));
      if (socialRows.some((x) => !x.url)) throw new Error("Un réseau social contient un lien invalide.");

      const previousRows = {
        profile_contacts: [...phones, ...emails],
        profile_links: links,
        profile_social_links: socials,
      };
      const nextRows = {
        profile_contacts: contactRows,
        profile_links: linkRows,
        profile_social_links: socialRows,
      };
      const tables = Object.keys(nextRows);

      // D'abord enregistrer toutes les lignes valides. En cas d'échec, les
      // anciennes lignes restent en place et l'utilisateur peut réessayer.
      const writes = await Promise.all(tables.map((table) => {
        const rows = nextRows[table];
        return rows.length
          ? supabase.from(table).upsert(rows, { onConflict: "id" })
          : Promise.resolve({ error: null });
      }));
      const writeError = writes.find((result) => result.error)?.error;
      if (writeError) throw writeError;

      // Ne retirer que les anciennes lignes réellement supprimées dans l'éditeur.
      const removals = await Promise.all(tables.map((table) => {
        const keptIds = new Set(nextRows[table].map((row) => row.id).filter(Boolean));
        const removedIds = previousRows[table]
          .map((row) => row.id)
          .filter((id) => id && !String(id).startsWith("new-") && !keptIds.has(id));
        return removedIds.length
          ? supabase.from(table).delete().eq("user_id", user_id).in("id", removedIds)
          : Promise.resolve({ error: null });
      }));
      const removeError = removals.find((result) => result.error)?.error;
      if (removeError) throw removeError;

      showToast?.("Coordonnées et réseaux enregistrés", "success");
      await load();
    } catch (e) {
      showToast?.(userError(e, "Impossible d'enregistrer"), "error");
    } finally {
      setSaving(false);
    }
  };

  const inputStyle = {
    background: COLORS.surface,
    borderColor: COLORS.border,
    color: COLORS.ivory,
  };

  const ContactRows = ({ type, rows, setRows }) => (
    <div className="flex flex-col gap-2">
      {rows.map((row, i) => (
        <div key={row.id} className="grid grid-cols-[1fr_auto] gap-2">
          <div className="grid grid-cols-2 gap-2">
            <input
              value={row.value}
              onChange={(e) => setRows(rows.map((x) => x.id === row.id ? { ...x, value: e.target.value } : x))}
              placeholder={type === "phone" ? "Numéro de téléphone" : "E-mail"}
              type={type === "email" ? "email" : "tel"}
              className="rounded-xl border px-3 py-2 text-sm outline-none"
              style={inputStyle}
            />
            <input
              value={row.label || ""}
              onChange={(e) => setRows(rows.map((x) => x.id === row.id ? { ...x, label: e.target.value } : x))}
              placeholder={i === 0 ? "Principal" : "Personnel / Travail"}
              className="rounded-xl border px-3 py-2 text-sm outline-none"
              style={inputStyle}
            />
          </div>
          <button type="button" aria-label={`Supprimer ${type === "phone" ? "ce numéro" : "cet e-mail"}`} onClick={() => setRows(rows.filter((x) => x.id !== row.id))}
            className="p-2 rounded-xl border" style={{ borderColor: COLORS.border, color: COLORS.muted }}>
            <Trash2 size={16} />
          </button>
        </div>
      ))}
      <button type="button" onClick={() => addContact(type)}
        className="self-start flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold"
        style={{ borderColor: COLORS.borderGold, color: COLORS.gold }}>
        <Plus size={14} /> Ajouter {type === "phone" ? "un numéro" : "un e-mail"}
      </button>
    </div>
  );


  if (!isProfileUserId(user_id)) return null;
  if (loading) return <div className="text-sm" style={{ color: COLORS.muted }}>Chargement...</div>;

  return (
    <div className="flex flex-col gap-5">
      <fieldset disabled={saving} className="contents">
      <section className="rounded-2xl border p-4" style={{ borderColor: COLORS.border }}>
        <h3 className="font-bold mb-3" style={{ color: COLORS.ivory }}>Téléphones</h3>
        <ContactRows type="phone" rows={phones} setRows={setPhones} />
      </section>

      <section className="rounded-2xl border p-4" style={{ borderColor: COLORS.border }}>
        <h3 className="font-bold mb-3" style={{ color: COLORS.ivory }}>E-mails</h3>
        <ContactRows type="email" rows={emails} setRows={setEmails} />
      </section>

      <section className="rounded-2xl border p-4" style={{ borderColor: COLORS.border }}>
        <h3 className="font-bold mb-3" style={{ color: COLORS.ivory }}>Site Web et liens</h3>
        {links.map((row) => (
          <div key={row.id} className="grid grid-cols-[auto_1fr_1fr_auto] gap-2 mb-2">
            <Globe size={18} className="mt-2" style={{ color: COLORS.gold }} />
            <input value={row.label} onChange={(e) => setLinks(links.map(x => x.id === row.id ? {...x,label:e.target.value} : x))}
              placeholder="Nom" className="rounded-xl border px-3 py-2 text-sm" style={inputStyle} />
            <input value={row.url} onChange={(e) => setLinks(links.map(x => x.id === row.id ? {...x,url:e.target.value} : x))}
              placeholder="https://..." className="rounded-xl border px-3 py-2 text-sm" style={inputStyle} />
            <button type="button" onClick={() => setLinks(links.filter(x => x.id !== row.id))} className="p-2" style={{color:COLORS.muted}}><Trash2 size={16}/></button>
          </div>
        ))}
        <button type="button" onClick={() => setLinks([...links, { id:`new-link-${Date.now()}`, link_type:"link", label:"Site Web", url:"", position:links.length+1 }])}
          className="flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold" style={{borderColor:COLORS.borderGold,color:COLORS.gold}}>
          <Plus size={14}/> Ajouter un lien
        </button>
      </section>

      <section className="rounded-2xl border p-4" style={{ borderColor: COLORS.border }}>
        <h3 className="font-bold mb-3" style={{ color: COLORS.ivory }}>Réseaux sociaux</h3>
        <div className="grid sm:grid-cols-2 gap-2">
          {SOCIALS.map(([key, label, Icon]) => {
            const row = socials.find(x => x.platform === key);
            return (
              <div key={key} className="rounded-xl border p-3" style={{borderColor:COLORS.border}}>
                <div className="flex items-center justify-between mb-2">
                  <span className="flex items-center gap-2 text-sm font-semibold" style={{color:COLORS.ivory}}><Icon size={16}/> {label}</span>
                  {row && <button type="button" onClick={() => setSocials(socials.filter(x=>x.platform!==key))} style={{color:COLORS.muted}}><Trash2 size={15}/></button>}
                </div>
                {row ? (
                  <div className="flex flex-col gap-2">
                    <input value={row.username || ""} onChange={(e)=>setSocials(socials.map(x=>x.platform===key?{...x,username:e.target.value}:x))}
                      placeholder="@identifiant" className="rounded-xl border px-3 py-2 text-sm" style={inputStyle}/>
                    <input value={row.url || ""} onChange={(e)=>setSocials(socials.map(x=>x.platform===key?{...x,url:e.target.value}:x))}
                      placeholder="Lien du profil" className="rounded-xl border px-3 py-2 text-sm" style={inputStyle}/>
                  </div>
                ) : (
                  <button type="button" onClick={()=>setSocials([...socials,{id:`new-social-${key}`,platform:key,username:"",url:"",position:1}])}
                    className="w-full py-2 rounded-xl border text-xs" style={{borderColor:COLORS.border,color:COLORS.ivory}}>Connecter</button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <button type="button" disabled={saving} onClick={save}
        className="flex items-center justify-center gap-2 py-3 rounded-xl font-bold"
        style={{background:COLORS.gold,color:COLORS.bg,opacity:saving?.6:1}}>
        <Save size={17}/> {saving ? "Enregistrement..." : "Enregistrer"}
      </button>
      </fieldset>
    </div>
  );
}
