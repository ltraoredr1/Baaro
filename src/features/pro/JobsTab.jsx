import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, BriefcaseBusiness, MapPin, Search, Send, Clock3, RefreshCw } from "lucide-react";
import { supabase } from "../../supabaseClient.js";
import { COLORS } from "../../theme.js";

const EMPLOYMENT = [
  ["", "Tous les contrats"],
  ["full_time", "Temps plein"],
  ["part_time", "Temps partiel"],
  ["contract", "Contrat"],
  ["temporary", "Temporaire"],
  ["internship", "Stage"],
  ["freelance", "Freelance"],
];

const WORKPLACE = [
  ["", "Tous les modes"],
  ["onsite", "Sur site"],
  ["remote", "Télétravail"],
  ["hybrid", "Hybride"],
];

const CONTRACT_LABELS = Object.fromEntries(EMPLOYMENT.slice(1));
const WORK_LABELS = Object.fromEntries(WORKPLACE.slice(1));

function dateLabel(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });
}

function JobCard({ job, applied, applying, onApply }) {
  const [expanded, setExpanded] = useState(false);
  const C = COLORS;
  const expired = job.application_deadline && new Date(job.application_deadline) <= new Date();

  return (
    <article className="rounded-2xl border p-4 space-y-3"
      style={{ background: C.surface, borderColor: C.border }}>
      <div className="flex items-start gap-3">
        <div className="rounded-xl p-3 shrink-0" style={{ background: C.goldGlow, color: C.gold }}>
          <BriefcaseBusiness size={22}/>
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="font-bold text-base break-words" style={{ color: C.ivory }}>{job.title}</h3>
          <p className="text-sm mt-1" style={{ color: C.gold }}>{job.company_name || "Entreprise"}</p>
          <p className="text-xs mt-2 flex flex-wrap gap-x-3 gap-y-1" style={{ color: C.muted }}>
            {job.location && <span className="inline-flex items-center gap-1"><MapPin size={13}/>{job.location}</span>}
            <span>{job.remote || job.workplace_type === "remote" ? "Télétravail" : WORK_LABELS[job.workplace_type] || "Sur site"}</span>
            <span>{CONTRACT_LABELS[job.employment_type] || "Temps plein"}</span>
          </p>
        </div>
      </div>

      {(job.salary_min != null || job.salary_max != null) && (
        <p className="text-sm font-semibold" style={{ color: C.ivory }}>
          Rémunération : {job.salary_min ?? "—"} – {job.salary_max ?? "—"} {job.salary_currency || "XOF"}
        </p>
      )}

      {job.skills?.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {job.skills.slice(0, 8).map((skill, i) => (
            <span key={`${skill}-${i}`} className="rounded-full border px-2.5 py-1 text-xs"
              style={{ borderColor: C.border, color: C.muted }}>{skill}</span>
          ))}
        </div>
      )}

      {expanded && (
        <div className="border-t pt-3 space-y-3" style={{ borderColor: C.border }}>
          <p className="text-sm whitespace-pre-wrap leading-6" style={{ color: C.ivory }}>
            {job.description || "Aucune description supplémentaire."}
          </p>
          <div className="text-xs space-y-1" style={{ color: C.muted }}>
            {job.seniority && <p>Niveau : {job.seniority}</p>}
            {job.application_deadline && <p>Date limite : {dateLabel(job.application_deadline)}</p>}
            {job.expires_at && <p>Expiration : {dateLabel(job.expires_at)}</p>}
            <p>Publication : {dateLabel(job.created_at)}</p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3"
        style={{ borderColor: C.border }}>
        <button type="button" onClick={() => setExpanded(v => !v)}
          className="text-sm font-semibold" style={{ color: C.gold }}>
          {expanded ? "Réduire" : "Voir les détails"}
        </button>

        <button type="button" disabled={Boolean(applied || applying || expired)}
          onClick={() => onApply(job)}
          className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold disabled:opacity-50"
          style={{ background: C.gold, color: "#17130B" }}>
          <Send size={15}/>
          {applied ? "Candidature envoyée" : expired ? "Candidatures closes" : applying ? "Envoi…" : "Postuler"}
        </button>
      </div>
    </article>
  );
}

export default function JobsTab({ user_id, onBack }) {
  const C = COLORS;
  const [jobs, setJobs] = useState([]);
  const [applications, setApplications] = useState([]);
  const [profile, setProfile] = useState(null);
  const [search, setSearch] = useState("");
  const [contract, setContract] = useState("");
  const [workplace, setWorkplace] = useState("");
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState("");
  const [notice, setNotice] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setNotice("");

    try {
      const { data, error } = await supabase
        .from("job_listings")
        .select("id,owner_id,title,description,company_name,location,remote,skills,status,created_at,expires_at,employment_type,workplace_type,seniority,salary_min,salary_max,salary_currency,application_deadline")
        .eq("status", "open")
        .order("created_at", { ascending: false })
        .limit(100);

      if (error) throw error;

      const now = Date.now();
      setJobs((data || []).filter(job =>
        (!job.expires_at || new Date(job.expires_at).getTime() > now) &&
        (!job.application_deadline || new Date(job.application_deadline).getTime() > now)
      ));

      if (user_id) {
        const [profileResult, applicationResult] = await Promise.all([
          supabase.from("professional_profiles")
            .select("headline,summary,location,skills,experience,education,certifications,portfolio_url")
            .eq("user_id", user_id)
            .maybeSingle(),
          supabase.from("job_applications")
            .select("id,job_listing_id,status")
            .eq("applicant_id", user_id),
        ]);

        if (profileResult.error) throw profileResult.error;
        if (applicationResult.error) throw applicationResult.error;
        setProfile(profileResult.data);
        setApplications(applicationResult.data || []);
      } else {
        setProfile(null);
        setApplications([]);
      }
    } catch {
      setNotice("Impossible de charger les offres. Réessaie dans un instant.");
    } finally {
      setLoading(false);
    }
  }, [user_id]);

  useEffect(() => {
    let active = true;
    load().finally(() => { if (!active) return; });
    return () => { active = false; };
  }, [load, refreshKey]);

  const visibleJobs = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    return jobs.filter(job => {
      const text = [
        job.title, job.company_name, job.description, job.location,
        ...(Array.isArray(job.skills) ? job.skills : []),
      ].filter(Boolean).join(" ").toLocaleLowerCase();

      return (!term || text.includes(term)) &&
        (!contract || job.employment_type === contract) &&
        (!workplace || (workplace === "remote"
          ? job.remote || job.workplace_type === "remote"
          : job.workplace_type === workplace));
    });
  }, [jobs, search, contract, workplace]);

  async function apply(job) {
    if (!user_id) {
      setNotice("Connecte-toi pour postuler à une offre.");
      return;
    }
    if (!profile) {
      setNotice("Crée d'abord ton profil professionnel dans BAARO Pro.");
      return;
    }
    if (applying) return;

    setApplying(job.id);
    setNotice("");

    try {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError || auth?.user?.id !== user_id) {
        throw new Error("SESSION_CHANGED");
      }

      if (job.owner_id === user_id) {
        throw new Error("OWN_JOB");
      }

      const existing = applications.find(a =>
        a.job_listing_id === job.id && a.status !== "withdrawn"
      );
      if (existing) {
        setNotice("Tu as déjà une candidature pour cette offre.");
        return;
      }

      const snapshot = {
        headline: profile.headline || "",
        summary: profile.summary || "",
        location: profile.location || "",
        skills: profile.skills || [],
        experience: profile.experience || [],
        education: profile.education || [],
        certifications: profile.certifications || [],
        portfolio_url: profile.portfolio_url || null,
      };

      const { data, error } = await supabase
        .from("job_applications")
        .insert({
          job_listing_id: job.id,
          applicant_id: user_id,
          resume_snapshot: snapshot,
          cover_letter: "",
        })
        .select("id,job_listing_id,status")
        .single();

      if (error) throw error;
      setApplications(current => [...current, data]);
      setNotice("Candidature envoyée avec succès.");
    } catch (error) {
      setNotice(
        error?.message === "OWN_JOB"
          ? "Tu ne peux pas postuler à ta propre offre."
          : "Candidature impossible. Vérifie ton profil et réessaie."
      );
    } finally {
      setApplying("");
    }
  }

  const fieldStyle = {
    background: C.surface2,
    borderColor: C.border,
    color: C.ivory,
  };
  const fieldClass = "w-full min-w-0 rounded-xl border px-3 py-3 text-sm outline-none";

  return (
    <main className="mx-auto max-w-4xl space-y-4 px-1 pb-28">
      <header className="rounded-3xl border p-5 space-y-3"
        style={{ background: C.surface, borderColor: C.border }}>
        <button type="button" onClick={onBack}
          className="inline-flex items-center gap-2 text-sm font-semibold" style={{ color: C.gold }}>
          <ArrowLeft size={17}/> Retour à BAARO Pro
        </button>
        <div className="flex items-center gap-3">
          <BriefcaseBusiness size={28} style={{ color: C.gold }}/>
          <div>
            <p className="text-xs font-bold tracking-widest" style={{ color: C.gold }}>BAARO PRO</p>
            <h1 className="text-2xl font-black" style={{ color: C.ivory }}>Trouver un emploi</h1>
          </div>
        </div>
        <p className="text-sm leading-6" style={{ color: C.muted }}>
          Découvre les opportunités et postule directement avec ton profil professionnel.
        </p>
      </header>

      <section className="rounded-2xl border p-4 space-y-3"
        style={{ background: C.surface, borderColor: C.border }}>
        <label className="relative block">
          <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: C.muted }}/>
          <input className={`${fieldClass} pl-10`} style={fieldStyle}
            value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Métier, entreprise, compétence, ville…"/>
        </label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <select className={fieldClass} style={fieldStyle} value={contract}
            onChange={e => setContract(e.target.value)}>
            {EMPLOYMENT.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <select className={fieldClass} style={fieldStyle} value={workplace}
            onChange={e => setWorkplace(e.target.value)}>
            {WORKPLACE.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs" style={{ color: C.muted }}>
            {visibleJobs.length} offre(s) disponible(s)
          </p>
          <button type="button" onClick={() => setRefreshKey(v => v + 1)}
            className="inline-flex items-center gap-2 text-sm font-semibold" style={{ color: C.gold }}>
            <RefreshCw size={15}/> Actualiser
          </button>
        </div>
      </section>

      {notice && (
        <p role="status" aria-live="polite" className="rounded-xl border p-3 text-sm"
          style={{ borderColor: C.border, color: C.gold }}>{notice}</p>
      )}

      {!user_id && (
        <p className="rounded-xl border p-3 text-sm" style={{ borderColor: C.border, color: C.muted }}>
          Connecte-toi pour envoyer une candidature.
        </p>
      )}

      {loading ? (
        <p className="p-6 text-center text-sm" style={{ color: C.muted }}>Chargement des offres…</p>
      ) : visibleJobs.length === 0 ? (
        <div className="rounded-2xl border p-6 text-center" style={{ borderColor: C.border }}>
          <BriefcaseBusiness size={30} className="mx-auto mb-3" style={{ color: C.muted }}/>
          <p className="font-semibold" style={{ color: C.ivory }}>Aucune offre trouvée</p>
          <p className="mt-1 text-sm" style={{ color: C.muted }}>
            Essaie d'autres mots-clés ou reviens plus tard.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {visibleJobs.map(job => (
            <JobCard key={job.id} job={job}
              applied={applications.some(a => a.job_listing_id === job.id && a.status !== "withdrawn")}
              applying={applying === job.id}
              onApply={apply}/>
          ))}
        </div>
      )}
    </main>
  );
}
