import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, BriefcaseBusiness, Plus, RefreshCw, Save, Users, X } from "lucide-react";
import { supabase } from "../../supabaseClient.js";
import { COLORS } from "../../theme.js";
import { useTranslation } from "react-i18next";

const TYPES = [
  ["full_time", "Temps plein"], ["part_time", "Temps partiel"],
  ["contract", "Contrat"], ["temporary", "Temporaire"],
  ["internship", "Stage"], ["freelance", "Freelance"],
];
const WORK = [["onsite", "Sur site"], ["remote", "Télétravail"], ["hybrid", "Hybride"]];
const STATUSES = [
  ["pending", "À examiner"], ["reviewing", "En examen"],
  ["shortlisted", "Présélectionné"], ["rejected", "Refusé"], ["hired", "Recruté"],
];
const EMPTY = {
  title: "", company_name: "", description: "", location: "",
  employment_type: "full_time", workplace_type: "onsite",
  seniority: "any", salary_min: "", salary_max: "",
  salary_currency: "XOF", skills: "", application_deadline: "",
};

function dateValue(value) {
  if (!value) return "";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("fr-FR");
}

export default function RecruiterTab({ user_id, onBack }) {
  const { t: tr } = useTranslation();
  const C = COLORS;
  const [jobs, setJobs] = useState([]);
  const [applications, setApplications] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [editing, setEditing] = useState(null);
  const [selected, setSelected] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);

  const field = "w-full rounded-xl border px-3 py-3 text-sm outline-none";
  const fieldStyle = { background: C.surface2, borderColor: C.border, color: C.ivory };

  const load = useCallback(async () => {
    if (!user_id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setNotice("");
    try {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError || auth?.user?.id !== user_id) throw new Error("SESSION_CHANGED");

      const { data: ownJobs, error } = await supabase
        .from("job_listings")
        .select("id,owner_id,title,description,company_name,location,remote,skills,status,created_at,expires_at,employment_type,workplace_type,seniority,salary_min,salary_max,salary_currency,application_deadline")
        .eq("owner_id", user_id)
        .order("created_at", { ascending: false })
        .limit(100);

      if (error) throw error;
      const rows = ownJobs || [];
      setJobs(rows);

      if (rows.length) {
        const { data, error: appError } = await supabase
          .from("job_applications")
          .select("id,job_listing_id,applicant_id,cover_letter,resume_snapshot,status,created_at,updated_at")
          .in("job_listing_id", rows.map(job => job.id))
          .order("created_at", { ascending: false })
          .limit(500);
        if (appError) throw appError;
        setApplications(data || []);
      } else {
        setApplications([]);
      }
    } catch {
      setNotice("Impossible de charger l’espace recruteur. Vérifie ta connexion.");
    } finally {
      setLoading(false);
    }
  }, [user_id]);

  useEffect(() => {
    let active = true;
    load().catch(() => {});
    return () => { active = false; };
  }, [load, refresh]);

  const selectedJob = jobs.find(job => job.id === selected);
  const selectedApplications = useMemo(
    () => applications.filter(app => app.job_listing_id === selected),
    [applications, selected]
  );

  function startEdit(job = null) {
    setEditing(job?.id || "new");
    setForm(job ? {
      title: job.title || "",
      company_name: job.company_name || "",
      description: job.description || "",
      location: job.location || "",
      employment_type: job.employment_type || "full_time",
      workplace_type: job.workplace_type || (job.remote ? "remote" : "onsite"),
      seniority: job.seniority || "any",
      salary_min: job.salary_min ?? "",
      salary_max: job.salary_max ?? "",
      salary_currency: job.salary_currency || "XOF",
      skills: Array.isArray(job.skills) ? job.skills.join(", ") : "",
      application_deadline: job.application_deadline ? new Date(job.application_deadline).toISOString().slice(0, 10) : "",
    } : EMPTY);
    setNotice("");
  }

  async function saveJob(event) {
    event.preventDefault();
    if (saving || !user_id) return;
    const title = form.title.trim();
    const description = form.description.trim();
    const company = form.company_name.trim();
    const location = form.location.trim();
    const skills = [...new Set(form.skills.split(",").map(s => s.trim()).filter(Boolean))].slice(0, 50);
    const min = form.salary_min === "" ? null : Number(form.salary_min);
    const max = form.salary_max === "" ? null : Number(form.salary_max);

    if (!title || title.length > 160 || description.length > 12000 ||
        company.length > 160 || location.length > 160 ||
        (min !== null && (!Number.isFinite(min) || min < 0)) ||
        (max !== null && (!Number.isFinite(max) || max < 0)) ||
        (min !== null && max !== null && max < min)) {
      setNotice("Vérifie les champs et les montants de rémunération.");
      return;
    }

    setSaving(true);
    setNotice("");
    try {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError || auth?.user?.id !== user_id) throw new Error("SESSION_CHANGED");

      const payload = {
        title, description, company_name: company || null,
        location: location || null,
        employment_type: form.employment_type,
        workplace_type: form.workplace_type,
        remote: form.workplace_type === "remote",
        seniority: form.seniority,
        salary_min: min, salary_max: max,
        salary_currency: (form.salary_currency || "XOF").toUpperCase(),
        skills,
        application_deadline: form.application_deadline
          ? new Date(`${form.application_deadline}T23:59:59`).toISOString()
          : null,
      };

      let result;
      if (editing === "new") {
        result = await supabase.from("job_listings")
          .insert({ ...payload, owner_id: user_id, status: "open" })
          .select("id").single();
      } else {
        result = await supabase.from("job_listings")
          .update(payload)
          .eq("id", editing)
          .eq("owner_id", user_id)
          .select("id").single();
      }
      if (result.error) throw result.error;
      if (!result.data) throw new Error("NOT_SAVED");

      setEditing(null);
      setForm(EMPTY);
      setNotice("Offre enregistrée.");
      setRefresh(v => v + 1);
    } catch {
      setNotice("Enregistrement impossible. Vérifie les champs et réessaie.");
    } finally {
      setSaving(false);
    }
  }

  async function changeJobStatus(job, status) {
    if (!job || saving) return;
    setSaving(true);
    setNotice("");
    try {
      const { data: auth } = await supabase.auth.getUser();
      if (auth?.user?.id !== user_id) throw new Error("SESSION_CHANGED");
      const { data, error } = await supabase.from("job_listings")
        .update({ status })
        .eq("id", job.id)
        .eq("owner_id", user_id)
        .select("id").single();
      if (error || !data) throw error || new Error("NOT_UPDATED");
      setNotice(status === "open" ? "Offre réouverte." : "Offre clôturée.");
      setRefresh(v => v + 1);
    } catch {
      setNotice("Impossible de modifier cette offre.");
    } finally {
      setSaving(false);
    }
  }

  async function changeApplicationStatus(app, status) {
    if (!app || saving) return;
    setSaving(true);
    setNotice("");
    try {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError || auth?.user?.id !== user_id) throw new Error("SESSION_CHANGED");
      const { error } = await supabase.rpc("set_job_application_status", {
        p_application_id: app.id,
        p_status: status,
      });
      if (error) throw error;
      setApplications(current => current.map(item =>
        item.id === app.id ? { ...item, status } : item
      ));
      setNotice("Statut de la candidature mis à jour.");
    } catch {
      setNotice("Modification du statut impossible.");
    } finally {
      setSaving(false);
    }
  }

  const buttonStyle = { background: C.gold, color: "#17130B" };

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
            <h1 className="text-2xl font-black" style={{ color: C.ivory }}>Espace recruteur</h1>
          </div>
        </div>
        <p className="text-sm" style={{ color: C.muted }}>
          Publie tes offres et gère les candidatures reçues.
        </p>
      </header>

      {notice && <p role="status" aria-live="polite" className="rounded-xl border p-3 text-sm"
        style={{ borderColor: C.border, color: C.gold }}>{notice}</p>}

      {editing !== null ? (
        <form onSubmit={saveJob} className="space-y-3 rounded-2xl border p-4"
          style={{ background: C.surface, borderColor: C.border }}>
          <div className="flex items-center justify-between">
            <h2 className="font-bold" style={{ color: C.ivory }}>
              {editing === "new" ? "Publier une offre" : "Modifier l’offre"}
            </h2>
            <button type="button" onClick={() => setEditing(null)} aria-label="Fermer"
              style={{ color: C.muted }}><X/></button>
          </div>
          <label className="block space-y-1 text-sm" style={{ color: C.ivory }}>
            Intitulé du poste *
            <input required maxLength={160} className={field} style={fieldStyle}
              value={form.title} onChange={e => setForm(v => ({ ...v, title: e.target.value }))}/>
          </label>
          <label className="block space-y-1 text-sm" style={{ color: C.ivory }}>
            Entreprise
            <input maxLength={160} className={field} style={fieldStyle}
              value={form.company_name} onChange={e => setForm(v => ({ ...v, company_name: e.target.value }))}/>
          </label>
          <label className="block space-y-1 text-sm" style={{ color: C.ivory }}>
            Description *
            <textarea required maxLength={12000} rows={6} className={field} style={fieldStyle}
              value={form.description} onChange={e => setForm(v => ({ ...v, description: e.target.value }))}/>
          </label>
          <label className="block space-y-1 text-sm" style={{ color: C.ivory }}>
            Ville / pays
            <input maxLength={160} className={field} style={fieldStyle}
              value={form.location} onChange={e => setForm(v => ({ ...v, location: e.target.value }))}/>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm" style={{ color: C.ivory }}>
              Type de contrat
              <select className={field} style={fieldStyle} value={form.employment_type}
                onChange={e => setForm(v => ({ ...v, employment_type: e.target.value }))}>
                {TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-sm" style={{ color: C.ivory }}>
              Mode de travail
              <select className={field} style={fieldStyle} value={form.workplace_type}
                onChange={e => setForm(v => ({ ...v, workplace_type: e.target.value }))}>
                {WORK.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-sm" style={{ color: C.ivory }}>
              Niveau
              <select className={field} style={fieldStyle} value={form.seniority}
                onChange={e => setForm(v => ({ ...v, seniority: e.target.value }))}>
                {[["any","Tous niveaux"],["entry","Débutant"],["junior","Junior"],["mid","Intermédiaire"],["senior","Senior"],["lead","Responsable"],["executive","Direction"]].map(([v,l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-sm" style={{ color: C.ivory }}>
              Date limite
              <input type="date" min={new Date().toISOString().slice(0,10)} className={field}
                style={fieldStyle} value={form.application_deadline}
                onChange={e => setForm(v => ({ ...v, application_deadline: e.target.value }))}/>
            </label>
            <label className="space-y-1 text-sm" style={{ color: C.ivory }}>
              Salaire minimum
              <input type="number" min="0" step="0.01" className={field} style={fieldStyle}
                value={form.salary_min} onChange={e => setForm(v => ({ ...v, salary_min: e.target.value }))}/>
            </label>
            <label className="space-y-1 text-sm" style={{ color: C.ivory }}>
              Salaire maximum
              <input type="number" min="0" step="0.01" className={field} style={fieldStyle}
                value={form.salary_max} onChange={e => setForm(v => ({ ...v, salary_max: e.target.value }))}/>
            </label>
            <label className="space-y-1 text-sm" style={{ color: C.ivory }}>
              Devise (code ISO)
              <input maxLength={3} minLength={3} className={field} style={fieldStyle}
                value={form.salary_currency} onChange={e => setForm(v => ({ ...v, salary_currency: e.target.value.toUpperCase() }))}/>
            </label>
          </div>
          <label className="block space-y-1 text-sm" style={{ color: C.ivory }}>
            Compétences recherchées (séparées par des virgules)
            <input maxLength={2000} className={field} style={fieldStyle}
              value={form.skills} onChange={e => setForm(v => ({ ...v, skills: e.target.value }))}/>
          </label>
          <button disabled={saving} className="flex w-full items-center justify-center gap-2 rounded-xl p-3 font-bold disabled:opacity-50"
            style={buttonStyle}><Save size={17}/>{saving ? "Enregistrement…" : "Enregistrer l’offre"}</button>
        </form>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => startEdit()}
              className="inline-flex items-center gap-2 rounded-xl px-4 py-3 text-sm font-bold"
              style={buttonStyle}><Plus size={17}/> Publier une offre</button>
            <button type="button" onClick={() => setRefresh(v => v + 1)}
              className="inline-flex items-center gap-2 rounded-xl border px-4 py-3 text-sm"
              style={{ borderColor: C.border, color: C.ivory }}><RefreshCw size={16}/> Actualiser</button>
          </div>

          {loading ? <p className="p-6 text-center text-sm" style={{ color: C.muted }}>Chargement…</p> :
            jobs.length === 0 ? (
              <div className="rounded-2xl border p-6 text-center" style={{ borderColor: C.border }}>
                <BriefcaseBusiness size={30} className="mx-auto mb-2" style={{ color: C.muted }}/>
                <p className="font-semibold" style={{ color: C.ivory }}>Aucune offre publiée</p>
                <p className="mt-1 text-sm" style={{ color: C.muted }}>Publie ta première offre pour recevoir des candidatures.</p>
              </div>
            ) : jobs.map(job => (
              <article key={job.id} className="space-y-3 rounded-2xl border p-4"
                style={{ background: C.surface, borderColor: C.border }}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-bold" style={{ color: C.ivory }}>{job.title}</h3>
                    <p className="mt-1 text-xs" style={{ color: C.muted }}>
                      {job.company_name || "Entreprise"} · {dateValue(job.created_at)}
                    </p>
                  </div>
                  <span className="rounded-full border px-3 py-1 text-xs"
                    style={{ borderColor: C.border, color: job.status === "open" ? C.gold : C.muted }}>
                    {job.status === "open" ? "Ouverte" : job.status === "filled" ? "Pourvue" : "Clôturée"}
                  </span>
                </div>
                <p className="text-sm" style={{ color: C.muted }}>
                  {applications.filter(a => a.job_listing_id === job.id).length} candidature(s)
                  {job.application_deadline ? ` · Date limite : ${dateValue(job.application_deadline)}` : ""}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => { setSelected(job.id); setEditing(null); }}
                    className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm"
                    style={{ borderColor: C.border, color: C.ivory }}><Users size={15}/> Candidatures</button>
                  <button type="button" onClick={() => startEdit(job)}
                    className="rounded-lg border px-3 py-2 text-sm"
                    style={{ borderColor: C.border, color: C.gold }}>Modifier</button>
                  <button type="button" disabled={saving} onClick={() => changeJobStatus(job, job.status === "open" ? "closed" : "open")}
                    className="rounded-lg border px-3 py-2 text-sm disabled:opacity-50"
                    style={{ borderColor: C.border, color: C.muted }}>
                    {job.status === "open" ? "Clôturer" : "Réouvrir"}
                  </button>
                </div>
                {selected === job.id && (
                  <section className="space-y-3 border-t pt-3" style={{ borderColor: C.border }}>
                    <div className="flex items-center justify-between">
                      <h4 className="font-bold" style={{ color: C.ivory }}>Candidatures reçues</h4>
                      <button aria-label={tr('ui.fermer')} title={tr('ui.fermer')} type="button" onClick={() => setSelected("")} style={{ color: C.muted }}><X size={18}/></button>
                    </div>
                    {selectedApplications.length === 0 ? (
                      <p className="text-sm" style={{ color: C.muted }}>Aucune candidature pour cette offre.</p>
                    ) : selectedApplications.map(app => {
                      const cv = app.resume_snapshot || {};
                      return (
                        <div key={app.id} className="space-y-2 rounded-xl border p-3"
                          style={{ borderColor: C.border }}>
                          <div className="flex flex-wrap justify-between gap-2">
                            <div>
                              <p className="font-semibold text-sm" style={{ color: C.ivory }}>
                                {cv.headline || "Profil professionnel"}
                              </p>
                              <p className="text-xs" style={{ color: C.muted }}>
                                Candidature du {dateValue(app.created_at)}
                              </p>
                            </div>
                            <span className="text-xs" style={{ color: C.gold }}>
                              {STATUSES.find(([v]) => v === app.status)?.[1] || app.status}
                            </span>
                          </div>
                          {cv.summary && <p className="text-sm whitespace-pre-wrap" style={{ color: C.ivory }}>{cv.summary}</p>}
                          {cv.location && <p className="text-xs" style={{ color: C.muted }}>Localisation : {cv.location}</p>}
                          {Array.isArray(cv.skills) && cv.skills.length > 0 &&
                            <p className="text-xs" style={{ color: C.muted }}>Compétences : {cv.skills.join(", ")}</p>}
                          {Array.isArray(cv.experience) && cv.experience.length > 0 &&
                            <div className="text-xs space-y-1" style={{ color: C.muted }}>
                              <p className="font-semibold">Expérience</p>
                              {cv.experience.slice(0, 8).map((item, i) =>
                                <p key={i}>{typeof item === "string" ? item : [item.title, item.role, item.company, item.organization].filter(Boolean).join(" · ") || "Expérience"}</p>)}
                            </div>}
                          {Array.isArray(cv.education) && cv.education.length > 0 &&
                            <div className="text-xs space-y-1" style={{ color: C.muted }}>
                              <p className="font-semibold">Formation</p>
                              {cv.education.slice(0, 8).map((item, i) =>
                                <p key={i}>{typeof item === "string" ? item : [item.degree, item.school, item.institution, item.field].filter(Boolean).join(" · ") || "Formation"}</p>)}
                            </div>}
                          {Array.isArray(cv.certifications) && cv.certifications.length > 0 &&
                            <p className="text-xs" style={{ color: C.muted }}>Certifications : {cv.certifications.map(x => typeof x === "string" ? x : x.name || x.title || "Certification").join(", ")}</p>}
                          {cv.portfolio_url && /^https?:\/\//i.test(cv.portfolio_url) &&
                            <a href={cv.portfolio_url} target="_blank" rel="noopener noreferrer"
                              className="inline-block text-xs underline" style={{ color: C.gold }}>Voir le portfolio</a>}
                          {app.cover_letter && <p className="text-sm whitespace-pre-wrap" style={{ color: C.ivory }}>{app.cover_letter}</p>}
                          <label className="block space-y-1 text-xs" style={{ color: C.muted }}>
                            Statut de la candidature
                            <select disabled={saving || app.status === "withdrawn"}
                              className={field} style={fieldStyle} value={app.status}
                              onChange={e => changeApplicationStatus(app, e.target.value)}>
                              {STATUSES.map(([v,l]) => <option key={v} value={v}>{l}</option>)}
                              {app.status === "withdrawn" && <option value="withdrawn">Retirée</option>}
                            </select>
                          </label>
                        </div>
                      );
                    })}
                  </section>
                )}
              </article>
            ))}
        </>
      )}
    </main>
  );
}
