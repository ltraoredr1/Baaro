import { useCallback, useEffect, useState } from "react";
import { BriefcaseBusiness, GraduationCap, MapPin, Save, ShieldCheck, Sparkles } from "lucide-react";
import { supabase } from "../../supabaseClient.js";
import { COLORS } from "../../theme.js";
import JobsTab from "./JobsTab.jsx";
import RecruiterTab from "./RecruiterTab.jsx";

const EMPTY = {
  headline: "",
  summary: "",
  location: "",
  skills: "",
  open_to_work: false,
  visibility: "connections",
};

export default function BaaroProTab({ user_id }) {
  const [profile, setProfile] = useState(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [showJobs, setShowJobs] = useState(false);
  const [showRecruiter, setShowRecruiter] = useState(false);

  const load = useCallback(async () => {
    if (!user_id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setNotice("");
    try {
      const { data, error } = await supabase
        .from("professional_profiles")
        .select("headline,summary,location,skills,open_to_work,visibility")
        .eq("user_id", user_id)
        .maybeSingle();

      if (error) throw error;
      setProfile({
        ...EMPTY,
        ...(data || {}),
        skills: Array.isArray(data?.skills) ? data.skills.join(", ") : "",
      });
    } catch {
      setNotice("Impossible de charger le profil professionnel.");
    } finally {
      setLoading(false);
    }
  }, [user_id]);

  useEffect(() => {
    let active = true;
    (async () => {
      if (!user_id) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const { data, error } = await supabase
          .from("professional_profiles")
          .select("headline,summary,location,skills,open_to_work,visibility")
          .eq("user_id", user_id)
          .maybeSingle();
        if (error) throw error;
        if (!active) return;
        setProfile({
          ...EMPTY,
          ...(data || {}),
          skills: Array.isArray(data?.skills) ? data.skills.join(", ") : "",
        });
        setNotice("");
      } catch {
        if (active) setNotice("Impossible de charger le profil professionnel.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [user_id]);

  function update(field, value) {
    setProfile(current => ({ ...current, [field]: value }));
  }

  async function save(event) {
    event.preventDefault();
    if (!user_id || saving) return;

    const headline = profile.headline.trim();
    const summary = profile.summary.trim();
    const location = profile.location.trim();
    const skills = [...new Set(
      profile.skills.split(",").map(item => item.trim()).filter(Boolean)
    )].slice(0, 50);

    if (headline.length > 160 || summary.length > 5000) {
      setNotice("Titre ou présentation trop long.");
      return;
    }

    setSaving(true);
    setNotice("");
    try {
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (authError || authData?.user?.id !== user_id) {
        throw new Error("SESSION_CHANGED");
      }

      const { error } = await supabase
        .from("professional_profiles")
        .upsert({
          user_id,
          headline,
          summary,
          location: location || null,
          skills,
          open_to_work: Boolean(profile.open_to_work),
          visibility: profile.visibility,
          updated_at: new Date().toISOString(),
        }, { onConflict: "user_id" });

      if (error) throw error;
      setNotice("Profil professionnel enregistré.");
    } catch {
      setNotice("Enregistrement impossible. Vérifie ta connexion et réessaie.");
    } finally {
      setSaving(false);
    }
  }

  if (showJobs) return <JobsTab user_id={user_id} onBack={() => setShowJobs(false)} />;
  if (showRecruiter) return <RecruiterTab user_id={user_id} onBack={() => setShowRecruiter(false)} />;

  const fieldClass = "w-full rounded-xl border px-3 py-3 text-sm outline-none";
  const fieldStyle = {
    background: COLORS.surface2,
    borderColor: COLORS.border,
    color: COLORS.ivory,
  };

  return (
    <main className="mx-auto max-w-4xl space-y-5 px-1 pb-28">
      <button type="button" onClick={() => setShowJobs(true)}
        className="flex w-full items-center justify-between gap-3 rounded-2xl border p-4 text-left"
        style={{ background: COLORS.surface, borderColor: COLORS.border }}>
        <span>
          <span className="block font-bold" style={{ color: COLORS.ivory }}>Découvrir les offres d’emploi</span>
          <span className="mt-1 block text-xs" style={{ color: COLORS.muted }}>Rechercher un poste et envoyer une candidature</span>
        </span>
        <BriefcaseBusiness size={22} style={{ color: COLORS.gold }}/>
      </button>
      <button type="button" onClick={() => setShowRecruiter(true)}
        className="flex w-full items-center justify-between gap-3 rounded-2xl border p-4 text-left"
        style={{ background: COLORS.surface, borderColor: COLORS.border }}>
        <span>
          <span className="block font-bold" style={{ color: COLORS.ivory }}>Espace recruteur</span>
          <span className="mt-1 block text-xs" style={{ color: COLORS.muted }}>Publier des offres et gérer les candidatures</span>
        </span>
        <BriefcaseBusiness size={22} style={{ color: COLORS.gold }}/>
      </button>
      <header className="overflow-hidden rounded-3xl border p-5 sm:p-7"
        style={{ background: `linear-gradient(135deg, ${COLORS.surface}, ${COLORS.background})`, borderColor: COLORS.border }}>
        <div className="flex items-center gap-3">
          <div className="rounded-2xl p-3" style={{ background: COLORS.goldGlow, color: COLORS.gold }}>
            <BriefcaseBusiness size={27} />
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-widest" style={{ color: COLORS.gold }}>BAARO PRO</p>
            <h1 className="text-2xl font-black" style={{ color: COLORS.ivory }}>Votre avenir professionnel</h1>
          </div>
        </div>
        <p className="mt-4 max-w-2xl text-sm leading-6" style={{ color: COLORS.muted }}>
          Présentez vos compétences, votre expérience et vos ambitions. Développez votre réseau et préparez-vous aux opportunités professionnelles.
        </p>
        <div className="mt-5 flex flex-wrap gap-2 text-xs">
          <span className="inline-flex items-center gap-1 rounded-full border px-3 py-2" style={{ borderColor: COLORS.border, color: COLORS.ivory }}>
            <ShieldCheck size={14}/> Confidentialité contrôlée
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border px-3 py-2" style={{ borderColor: COLORS.border, color: COLORS.ivory }}>
            <Sparkles size={14}/> Profil professionnel
          </span>
        </div>
      </header>

      {!user_id ? (
        <div className="rounded-2xl border p-5 text-sm" style={{ borderColor: COLORS.border, color: COLORS.muted }}>
          Connectez-vous pour créer votre profil professionnel.
        </div>
      ) : loading ? (
        <div role="status" className="rounded-2xl border p-5 text-sm" style={{ borderColor: COLORS.border, color: COLORS.muted }}>
          Chargement du profil professionnel…
        </div>
      ) : (
        <form onSubmit={save} className="space-y-4 rounded-3xl border p-4 sm:p-6" style={{ background: COLORS.surface, borderColor: COLORS.border }}>
          <div>
            <h2 className="text-lg font-bold" style={{ color: COLORS.ivory }}>Mon profil professionnel</h2>
            <p className="mt-1 text-xs" style={{ color: COLORS.muted }}>Ces informations sont distinctes de votre profil social.</p>
          </div>

          <label className="block space-y-2">
            <span className="text-sm font-semibold" style={{ color: COLORS.ivory }}>Titre professionnel</span>
            <input className={fieldClass} style={fieldStyle} maxLength={160} value={profile.headline}
              onChange={e => update("headline", e.target.value)} placeholder="Ex. Développeur web | Entrepreneur | Comptable"/>
          </label>

          <label className="block space-y-2">
            <span className="text-sm font-semibold" style={{ color: COLORS.ivory }}>Présentation</span>
            <textarea className={`${fieldClass} min-h-32 resize-y`} style={fieldStyle} maxLength={5000}
              value={profile.summary} onChange={e => update("summary", e.target.value)}
              placeholder="Présentez votre parcours, vos réalisations et vos objectifs…"/>
          </label>

          <label className="block space-y-2">
            <span className="flex items-center gap-2 text-sm font-semibold" style={{ color: COLORS.ivory }}><MapPin size={15}/> Localisation</span>
            <input className={fieldClass} style={fieldStyle} maxLength={120} value={profile.location || ""}
              onChange={e => update("location", e.target.value)} placeholder="Ville, pays"/>
          </label>

          <label className="block space-y-2">
            <span className="flex items-center gap-2 text-sm font-semibold" style={{ color: COLORS.ivory }}><GraduationCap size={15}/> Compétences</span>
            <input className={fieldClass} style={fieldStyle} maxLength={2000} value={profile.skills}
              onChange={e => update("skills", e.target.value)} placeholder="Gestion, marketing, React, comptabilité…"/>
            <span className="text-xs" style={{ color: COLORS.muted }}>Séparez les compétences par des virgules (50 maximum).</span>
          </label>

          <label className="flex items-center gap-3 rounded-xl border p-3" style={{ borderColor: COLORS.border }}>
            <input type="checkbox" checked={Boolean(profile.open_to_work)}
              onChange={e => update("open_to_work", e.target.checked)} className="h-5 w-5 accent-emerald-500"/>
            <span className="text-sm" style={{ color: COLORS.ivory }}>Je suis ouvert aux opportunités professionnelles.</span>
          </label>

          <label className="block space-y-2">
            <span className="text-sm font-semibold" style={{ color: COLORS.ivory }}>Visibilité du profil professionnel</span>
            <select className={fieldClass} style={fieldStyle} value={profile.visibility}
              onChange={e => update("visibility", e.target.value)}>
              <option value="public">Public</option>
              <option value="connections">Mes relations acceptées</option>
              <option value="private">Privé</option>
            </select>
          </label>

          {notice && <p role="status" aria-live="polite" className="rounded-xl border p-3 text-sm"
            style={{ borderColor: COLORS.border, color: COLORS.gold }}>{notice}</p>}

          <button type="submit" disabled={saving}
            className="flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 font-bold disabled:opacity-50"
            style={{ background: COLORS.gold, color: "#17130B" }}>
            <Save size={17}/>{saving ? "Enregistrement…" : "Enregistrer mon profil"}
          </button>
        </form>
      )}

      <section className="rounded-2xl border p-4" style={{ borderColor: COLORS.border }}>
        <h2 className="font-bold" style={{ color: COLORS.ivory }}>Les prochains espaces BAARO Pro</h2>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {[
            ["Emploi", "Offres, recherche et candidatures."],
            ["Recrutement", "Publier une offre et gérer les candidats."],
            ["Portfolio", "Présenter vos réalisations et certifications."],
            ["Réseau professionnel", "Découvrir des profils et développer vos relations."],
          ].map(([title, description]) => (
            <div key={title} className="rounded-xl border p-3" style={{ borderColor: COLORS.border }}>
              <p className="text-sm font-semibold" style={{ color: COLORS.ivory }}>{title}</p>
              <p className="mt-1 text-xs" style={{ color: COLORS.muted }}>{description}</p>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
