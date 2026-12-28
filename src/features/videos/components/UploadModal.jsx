import { userError } from "../../../lib/userError.js";
import { useEffect, useRef, useState } from "react";
import { Leaf, X, BarChart3, ShoppingBag, Plus } from "lucide-react";
import { supabase } from "../../../supabaseClient.js";
import { COLORS } from "../../../theme.js";
import CameraOverlay from "./CameraOverlay.jsx";
import { STITCH_LENGTHS, STITCH_SECONDS } from "../utils/stitchRenderer.js";
import CreatorPanel from "./CreatorPanel.jsx";
import SoundPicker from "./SoundPicker.jsx";
import UploadPreview from "./UploadPreview.jsx";
import { generateAIEditPlan } from "../../../lib/geminiAI.js";

// Fenêtre « Nouvelle vidéo » : médias, titre, description, son, publication.
// compression : { compressing, progress, cancel, abort } (useVideoCompression)
export default function UploadModal({
  creator,
  soundPicker,
  camera,
  compression,
  filter = null,
  compressUploads = false,
  onCompressChange,
  studioFeatures = [],
}) {
  const {
    showUpload,
    setShowUpload,
    selectedFile,
    selectedFiles = [],
    uploadTitle,
    setUploadTitle,
    uploadDescription,
    setUploadDescription,
    allowDownload = false,
    setAllowDownload,
    pendingPoll,
    setPendingPoll,
    pendingProductIds,
    setPendingProductIds,
    uploading,
    uploadProgress,
    bakedAudio,
    fileInputRef,
    handleFileSelected,
    handleUpload,
    resetUpload,
    seriesMode = "none",
    setSeriesMode,
    seriesTitle = "",
    setSeriesTitle,
    seriesId = "",
    setSeriesId,
    mySeries = [],
    collab = null,
  } = creator;

  const [showPollForm, setShowPollForm] = useState(false);
  const [sourceSeconds, setSourceSeconds] = useState(0);
  const studioPollAutoOpened = useRef(false);
  const [showProductForm, setShowProductForm] = useState(false);
  const [pollQuestion, setPollQuestion] = useState("");
  const [pollOptions, setPollOptions] = useState(["", ""]);
  const [ownProducts, setOwnProducts] = useState([]);
  const [productsLoading, setProductsLoading] = useState(false);
  const [aiPlanLoading, setAiPlanLoading] = useState(false);
  const [aiPlan, setAiPlan] = useState(null);
  const [aiPlanError, setAiPlanError] = useState("");

  const runAiPlan = async () => {
    if (aiPlanLoading) return;

    const prompt = [
      uploadTitle.trim(),
      uploadDescription.trim(),
      "Propose un montage vidéo engageant pour BAARO, un hook fort, des titres et des idées de couverture."
    ].filter(Boolean).join("\n");

    setAiPlanLoading(true);
    setAiPlanError("");
    setAiPlan(null);

    try {
      const plan = await generateAIEditPlan(prompt, "");
      if (!plan || typeof plan !== "object" || plan.raw) {
        throw new Error("Le moteur IA n'a pas retourné un plan exploitable.");
      }
      setAiPlan(plan);
    } catch (error) {
      setAiPlanError(userError(error, "Impossible de générer le plan IA."));
    } finally {
      setAiPlanLoading(false);
    }
  };


  useEffect(() => {
    if (!showUpload) {
      studioPollAutoOpened.current = false;
      // Rien ne doit rester pour la publication suivante.
      setShowPollForm(false);
      setShowProductForm(false);
      setPollQuestion("");
      setPollOptions(["", ""]);
      setAiPlan(null);
      setAiPlanError("");
      return;
    }

    if (
      studioFeatures.includes("poll") &&
      !studioPollAutoOpened.current
    ) {
      studioPollAutoOpened.current = true;
      setShowPollForm(true);
      setShowProductForm(false);
    }
  }, [showUpload, studioFeatures]);

  useEffect(() => {
    if (!showPollForm) return;
    if (pendingPoll) {
      setPollQuestion(pendingPoll.question || "");
      setPollOptions(
        Array.isArray(pendingPoll.options) && pendingPoll.options.length
          ? pendingPoll.options
          : ["", ""],
      );
    }
  }, [showPollForm, pendingPoll]);

  useEffect(() => {
    if (!showProductForm) return;
    let active = true;
    (async () => {
      setProductsLoading(true);
      const { data: { user } } = await supabase.auth.getUser();
      if (!user?.id || !active) { setProductsLoading(false); return; }
      const { data } = await supabase
        .from("shop_products")
        .select("id,name,price,currency,stock,type,is_available,shops(owner_id,name,is_active)")
        .eq("is_available", true)
        .order("created_at", { ascending: false })
        .limit(40);
      if (!active) return;
      setOwnProducts((data || []).filter((p) => p.shops?.owner_id === user.id));
      setProductsLoading(false);
    })();
    return () => { active = false; };
  }, [showProductForm]);

  const savePollDraft = () => {
    const opts = pollOptions.map((x) => x.trim()).filter(Boolean);
    if (!pollQuestion.trim() || opts.length < 2) {
      setPendingPoll(null);
      setShowPollForm(false);
      return;
    }
    setPendingPoll({ question: pollQuestion.trim(), options: opts.slice(0, 4) });
    setShowPollForm(false);
  };

  const clearPoll = () => {
    setPendingPoll(null);
    setPollQuestion("");
    setPollOptions(["", ""]);
    setShowPollForm(false);
  };

  const toggleProduct = (id) => {
    setPendingProductIds((cur) => {
      if (cur.includes(id)) return cur.filter((x) => x !== id);
      if (cur.length >= 3) return cur;
      return [...cur, id];
    });
  };
  const { cameraOpen, closeCamera } = camera;

  if (!showUpload) return null;

  const compressing = !!compression?.compressing;
  const busy = uploading || compressing;

  const handleClose = () => {
    if (uploading) return;

    // Fermer pendant l'optimisation : on abandonne aussi le fichier.
    compression?.abort?.();
    filter?.reset();
    closeCamera();
    setShowUpload(false);
    resetUpload();
  };

  return (
    <div className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      {cameraOpen && <CameraOverlay camera={camera} filter={filter} />}
      <div className="w-full max-w-xl max-h-[92dvh] overflow-y-auto bg-zinc-950 rounded-t-3xl sm:rounded-3xl border border-white/10">
        <div className="sticky top-0 z-10 flex items-center justify-between p-4 bg-zinc-950/95 backdrop-blur border-b border-white/10">
          <div>
            <h3 className="font-black text-lg">Nouvelle vidéo</h3>
            <p className="text-[11px] text-white/60">
              Publie ton contenu sur BAARO
            </p>
          </div>
          <button
            type="button"
            aria-label="Fermer"
            onClick={handleClose}
            className="h-9 w-9 rounded-full bg-white/10 flex items-center justify-center"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-4 space-y-4">
          {compressing && (
            <div className="rounded-2xl border border-emerald-400/30 bg-emerald-400/[0.06] p-3">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-bold text-emerald-300">
                  <Leaf size={14} /> Optimisation de la vidéo…
                </span>
                <span>{compression.progress}%</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full bg-emerald-400 transition-all duration-300"
                  style={{ width: `${compression.progress}%` }}
                />
              </div>
              <div className="mt-2 flex items-center justify-between gap-3">
                <p className="text-[12px] text-white/45">
                  Gardez l'application ouverte. Plus léger = envoi plus rapide
                  et moins de data pour les personnes qui vous suivent.
                </p>
                <button
                  type="button"
                  onClick={compression.cancel}
                  className="shrink-0 rounded-full bg-white/10 px-3 py-1.5 text-[12px] font-bold"
                >
                  Ignorer
                </button>
              </div>
            </div>
          )}

          {collab?.mode && (collab.mode === "duo" || collab.mode === "stitch") && (
            <div className="flex items-center gap-3 rounded-2xl border border-violet-300/20 bg-violet-400/[0.08] p-3">
              {collab.sourceUrl ? (
                <video crossOrigin="anonymous" onLoadedMetadata={(e) => setSourceSeconds(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)} src={collab.sourceUrl} poster={collab.sourceThumb || undefined} muted playsInline preload="metadata" className="h-16 w-16 shrink-0 rounded-xl object-cover" />
              ) : (
                <div className="h-16 w-16 shrink-0 rounded-xl bg-white/10" />
              )}
              <div className="min-w-0">
                <p className="text-xs font-black text-violet-200">{collab.mode === "duo" ? "Duo" : "Stitch"} avec cette vidéo</p>
                <p className="mt-1 truncate text-[12px] text-white/60">{collab.sourceTitle || "Vidéo source"}</p>
              </div>
            </div>
          )}

          {collab?.mode === "stitch" && (() => {
            const startMs = collab.stitchStartMs || 0;
            const length = Math.round(((collab.stitchEndMs || STITCH_SECONDS * 1000) - startMs) / 1000);
            const setRange = (start, seconds) =>
              creator.setStitchRange?.(start * 1000, (start + seconds) * 1000);
            const locked = uploading || creator.previewProgress != null;
            const maxStart = Math.max(0, Math.floor(sourceSeconds - length));
            return (
              <div className="space-y-2 rounded-2xl border border-cyan-300/20 bg-cyan-400/[0.06] p-3">
                <p className="text-xs text-cyan-200">
                  Extrait source : {Math.round(startMs / 1000)} à {Math.round(startMs / 1000) + length} secondes
                </p>
                <div className="flex gap-2">
                  {STITCH_LENGTHS.map((seconds) => (
                    <button
                      key={seconds}
                      type="button"
                      disabled={locked}
                      aria-pressed={seconds === length}
                      onClick={() => {
                        const limit = sourceSeconds ? Math.max(0, Math.floor(sourceSeconds - seconds)) : 0;
                        setRange(Math.min(Math.round(startMs / 1000), limit), seconds);
                      }}
                      className={`flex-1 rounded-full py-1.5 text-xs font-bold ${seconds === length ? "bg-cyan-300 text-black" : "bg-white/10"}`}
                    >
                      {seconds} s
                    </button>
                  ))}
                </div>
                {maxStart > 0 && (
                  <input
                    type="range"
                    min="0"
                    max={maxStart}
                    step="1"
                    value={Math.round(startMs / 1000)}
                    disabled={locked}
                    aria-label="Début de l'extrait"
                    onChange={(e) => setRange(Number(e.target.value), length)}
                    className="w-full accent-cyan-300"
                  />
                )}
                <input
                  value={collab.stitchTitle || ""}
                  maxLength={40}
                  disabled={locked}
                  onChange={(e) => creator.setStitchTitle?.(e.target.value)}
                  placeholder="Titre de ta suite (facultatif)"
                  className="w-full rounded-xl bg-white/10 px-3 py-2 text-sm outline-none"
                />
                {creator.stitchPreviewUrl && (
                  <video src={creator.stitchPreviewUrl} controls playsInline className="max-h-[50dvh] w-full rounded-xl bg-black" />
                )}
                {selectedFiles.length === 1 && !uploading && (
                  creator.previewProgress != null ? (
                    <button type="button" onClick={creator.cancelPreview} className="w-full rounded-2xl bg-white/10 py-2.5 text-sm font-bold">
                      Montage… {creator.previewProgress}% · Annuler
                    </button>
                  ) : (
                    <button type="button" onClick={creator.previewStitch} className="w-full rounded-2xl bg-white/10 py-2.5 text-sm font-bold">
                      {creator.stitchPreviewUrl ? "Refaire l’aperçu" : "Voir le montage avant de publier"}
                    </button>
                  )
                )}
              </div>
            );
          })()}

          {!selectedFile ? (
            <CreatorPanel
              creator={creator}
              camera={camera}
              filter={filter}
              soundUrl={soundPicker.selectedSound?.audio_url || null}
              onPreview={soundPicker.stopSoundPreview}
            />
          ) : (
            <UploadPreview creator={creator} soundPicker={soundPicker} filter={filter} />
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="video/*"
            multiple
            className="hidden"
            onChange={(event) => {
              handleFileSelected(event.target.files);
              // permet de re-choisir les mêmes fichiers après une annulation
              event.target.value = "";
            }}
          />

          {onCompressChange && (
            <div className="flex items-center justify-between gap-3 rounded-2xl bg-white/[0.04] px-4 py-3">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-bold">
                  <Leaf size={14} className="text-emerald-400" />
                  Alléger la vidéo avant l'envoi
                </div>
                <div className="text-[12px] text-white/60">
                  Fichiers de plus de 8 Mo : jusqu'à 75 s sur mobile et 120 s sur ordinateur. Si l'appareil ne le permet pas, l'original est conservé.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={compressUploads}
                aria-label="Alléger la vidéo avant l'envoi"
                disabled={busy}
                onClick={() => onCompressChange(!compressUploads)}
                className={`relative h-6 w-11 shrink-0 rounded-full transition disabled:opacity-50 ${
                  compressUploads ? "bg-yellow-400" : "bg-white/15"
                }`}
              >
                <span
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
                    compressUploads ? "left-[22px]" : "left-0.5"
                  }`}
                />
              </button>
            </div>
          )}

          <input
            value={uploadTitle}
            onChange={(event) => setUploadTitle(event.target.value)}
            placeholder="Titre de la vidéo"
            maxLength={120}
            className="w-full rounded-2xl bg-white/10 px-4 py-3 outline-none text-sm"
          />

          <textarea
            value={uploadDescription}
            onChange={(event) => setUploadDescription(event.target.value)}
            placeholder="Description…"
            rows={3}
            maxLength={500}
            className="w-full rounded-2xl bg-white/10 px-4 py-3 outline-none text-sm resize-none"
          />


          <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3">
            <div className="min-w-0">
              <div className="text-sm font-bold">Autoriser le téléchargement</div>
              <p className="mt-1 text-xs text-white/55">
                Les autres membres pourront enregistrer cette vidéo avec la signature BAARO.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={!!allowDownload}
              disabled={busy}
              onClick={() => setAllowDownload?.(!allowDownload)}
              className={`relative h-6 w-11 shrink-0 rounded-full transition disabled:opacity-50 ${
                allowDownload ? "bg-yellow-400" : "bg-white/15"
              }`}
            >
              <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
                allowDownload ? "left-[22px]" : "left-0.5"
              }`} />
            </button>
          </div>

          {[
            ["Autoriser le Stitch", creator.allowRemix, creator.setAllowRemix],
            ["Autoriser le Duo", creator.allowDuet, creator.setAllowDuet],
          ].map(([label, checked, set]) => (
            <label key={label} className="flex items-center justify-between gap-3 rounded-2xl bg-white/[0.04] px-4 py-3 text-sm">
              <span>{label}</span>
              <input type="checkbox" checked={checked !== false} disabled={uploading} onChange={(e) => set?.(e.target.checked)} className="h-5 w-5 accent-yellow-400" />
            </label>
          ))}

          {/* La story ne porte pas de piste son séparée : musique intégrée ou aucune. */}
          {selectedFiles.length === 1 && (bakedAudio || !soundPicker.selectedSound) && (
            <label className="flex items-center justify-between gap-3 rounded-2xl bg-white/[0.04] px-4 py-3 text-sm">
              <span>Mettre aussi en story (24 h, visible par tous)</span>
              <input
                type="checkbox"
                checked={!!creator.shareToStory}
                disabled={busy}
                onChange={(event) => creator.setShareToStory(event.target.checked)}
                className="h-5 w-5 shrink-0"
              />
            </label>
          )}

          {studioFeatures.includes("ai") && (
            <section className="space-y-3 rounded-2xl border border-violet-400/25 bg-violet-400/[0.06] p-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-black text-violet-200">BAARO AI Cut</div>
                  <p className="text-[12px] text-white/50">
                    Génère un plan de montage, un hook et des idées de couverture.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={aiPlanLoading || busy}
                  onClick={runAiPlan}
                  className="shrink-0 rounded-xl bg-violet-400 px-3 py-2 text-xs font-black text-black disabled:opacity-50"
                >
                  {aiPlanLoading ? "Analyse…" : "Générer le plan"}
                </button>
              </div>

              {aiPlanError && (
                <p role="alert" className="text-xs text-red-300">{aiPlanError}</p>
              )}

              {aiPlan && (
                <div className="space-y-3 text-xs">
                  {aiPlan.hook && (
                    <div>
                      <div className="mb-1 font-bold text-violet-200">Hook proposé</div>
                      <p className="text-white/80">{aiPlan.hook}</p>
                    </div>
                  )}

                  {!!aiPlan.title_variants?.length && (
                    <div>
                      <div className="mb-2 font-bold text-violet-200">Titres proposés</div>
                      <div className="space-y-2">
                        {aiPlan.title_variants.map((title, index) => (
                          <button
                            key={`${index}-${title}`}
                            type="button"
                            onClick={() => setUploadTitle(String(title).slice(0, 120))}
                            className="w-full rounded-xl border border-white/10 bg-white/5 p-2 text-left text-white/80"
                          >
                            {title}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {!!aiPlan.thumbnail_ideas?.length && (
                    <div>
                      <div className="mb-1 font-bold text-violet-200">Idées de couverture</div>
                      <ul className="list-disc space-y-1 pl-5 text-white/70">
                        {aiPlan.thumbnail_ideas.map((idea, index) => (
                          <li key={index}>{idea}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {!!aiPlan.cuts?.length && (
                    <div>
                      <div className="mb-1 font-bold text-violet-200">Coupes suggérées</div>
                      {aiPlan.cuts.map((cut, index) => (
                        <p key={index} className="text-white/70">
                          {Math.round(Number(cut.start_ms) / 1000)}s – {Math.round(Number(cut.end_ms) / 1000)}s : {cut.reason}
                        </p>
                      ))}
                    </div>
                  )}
                  <p className="text-[11px] text-white/60">
                    Suggestions IA uniquement : rien n'est modifié dans ta vidéo sans ton action.
                  </p>
                </div>
              )}
            </section>
          )}

          {/* Série : publier en parties (Partie 1, 2, 3…) */}
          {setSeriesMode && (
            <div className="rounded-2xl bg-white/5 p-3 space-y-2">
              <p className="text-xs font-bold text-white/80">Série (parties)</p>
              <div className="flex flex-wrap gap-2">
                {[
                  ["none", "Aucune"],
                  ["new", "Nouvelle série"],
                  ...(mySeries.length ? [["existing", "Ajouter à une série"]] : []),
                ].map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setSeriesMode(mode)}
                    className={`rounded-full border px-3 py-2 text-xs font-bold ${
                      seriesMode === mode
                        ? "border-white bg-white text-black"
                        : "border-white/20 text-white/80"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {seriesMode === "new" && (
                <input
                  value={seriesTitle}
                  onChange={(event) => setSeriesTitle(event.target.value)}
                  placeholder="Nom de la série"
                  maxLength={80}
                  className="w-full rounded-2xl bg-white/10 px-4 py-3 outline-none text-sm"
                />
              )}
              {seriesMode === "existing" && (
                <select
                  value={seriesId}
                  onChange={(event) => setSeriesId(event.target.value)}
                  className="w-full rounded-2xl bg-white/10 px-4 py-3 outline-none text-sm"
                >
                  <option value="" className="text-black">Choisir une série…</option>
                  {mySeries.map((row) => (
                    <option key={row.id} value={row.id} className="text-black">
                      {row.title}
                    </option>
                  ))}
                </select>
              )}
              {seriesMode !== "none" && selectedFiles.length > 1 && (
                <p className="text-[12px] text-white/60">
                  Tes {selectedFiles.length} vidéos seront publiées comme parties successives.
                </p>
              )}
            </div>
          )}

          {/* Sondage & produit à la publication */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => { setShowPollForm((v) => !v); setShowProductForm(false); }}
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-2 text-xs font-bold ${
                pendingPoll || showPollForm
                  ? "border-yellow-400/50 bg-yellow-400/15 text-yellow-200"
                  : "border-white/15 bg-white/5 text-white/80"
              }`}
            >
              <BarChart3 size={14} /> {pendingPoll ? "Sondage prêt" : "Créer un sondage"}
            </button>
            <button
              type="button"
              onClick={() => { setShowProductForm((v) => !v); setShowPollForm(false); }}
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-2 text-xs font-bold ${
                (pendingProductIds?.length || showProductForm)
                  ? "border-emerald-400/50 bg-emerald-400/15 text-emerald-200"
                  : "border-white/15 bg-white/5 text-white/80"
              }`}
            >
              <ShoppingBag size={14} />{" "}
              {pendingProductIds?.length
                ? `${pendingProductIds.length} produit(s)`
                : "Ajouter un produit"}
            </button>
          </div>

          {showPollForm && (
            <div className="space-y-2 rounded-2xl border border-yellow-400/25 bg-yellow-400/[0.06] p-3">
              <input
                value={pollQuestion}
                onChange={(e) => setPollQuestion(e.target.value)}
                maxLength={240}
                placeholder="Pose ta question…"
                className="w-full rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-sm outline-none"
              />
              {pollOptions.map((v, i) => (
                <input
                  key={i}
                  value={v}
                  maxLength={80}
                  onChange={(e) =>
                    setPollOptions((old) => old.map((x, j) => (j === i ? e.target.value : x)))
                  }
                  placeholder={`Choix ${i + 1}`}
                  className="w-full rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-sm outline-none"
                />
              ))}
              {pollOptions.length < 4 && (
                <button
                  type="button"
                  onClick={() => setPollOptions((x) => [...x, ""])}
                  className="flex items-center gap-1 text-xs text-yellow-200"
                >
                  <Plus size={14} /> Ajouter un choix
                </button>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={savePollDraft}
                  className="flex-1 rounded-xl bg-yellow-400 px-3 py-2 text-sm font-black text-black"
                >
                  Enregistrer le sondage
                </button>
                <button
                  type="button"
                  onClick={clearPoll}
                  className="rounded-xl bg-white/10 px-3 py-2 text-sm font-bold"
                >
                  Effacer
                </button>
              </div>
            </div>
          )}

          {showProductForm && (
            <div className="space-y-2 rounded-2xl border border-emerald-400/25 bg-emerald-400/[0.06] p-3">
              {productsLoading ? (
                <p className="text-xs text-white/50">Chargement de tes produits…</p>
              ) : ownProducts.length === 0 ? (
                <p className="text-xs text-white/50">
                  Aucun produit disponible. Crée-en un dans Shop d’abord.
                </p>
              ) : (
                <div className="max-h-40 space-y-1 overflow-y-auto">
                  {ownProducts.map((p) => {
                    const selected = pendingProductIds?.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => toggleProduct(p.id)}
                        className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-xs ${
                          selected
                            ? "border-emerald-400/50 bg-emerald-400/15"
                            : "border-white/10 bg-white/5"
                        }`}
                      >
                        <span className="font-bold">{p.name}</span>
                        <span className="text-white/60">
                          {p.price} {p.currency || ""}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
              <p className="text-[12px] text-white/60">Max 3 produits. Ils seront liés après publication.</p>
              <button
                type="button"
                onClick={() => setShowProductForm(false)}
                className="w-full rounded-xl bg-white/10 px-3 py-2 text-sm font-bold"
              >
                OK
              </button>
            </div>
          )}

          {bakedAudio ? (
            <p className="rounded-2xl bg-white/5 px-4 py-3 text-xs text-white/60">
              Le son est déjà dans la vidéo. Pour le changer, touche « Modifier ».
            </p>
          ) : (
            <fieldset disabled={creator.generating || creator.voice.recording} className="min-w-0 space-y-4 disabled:opacity-40">
              <SoundPicker
                soundPicker={soundPicker}
                hasFile={!!selectedFile}
                bakedAudio={bakedAudio}
              />
            </fieldset>
          )}

          {uploading && (
            <div>
              <div className="flex justify-between text-xs mb-2">
                <span>{creator.stitching ? "Montage du Stitch…" : creator.filterRendering ? "Application du filtre…" : "Publication…"}</span>
                <span>{uploadProgress}%</span>
              </div>
              <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full transition-all duration-300"
                  style={{
                    width: `${uploadProgress}%`,
                    background: COLORS.gold,
                  }}
                />
              </div>
              {typeof creator.cancelUpload === "function" && (
                <button
                  type="button"
                  onClick={creator.cancelUpload}
                  className="mt-3 w-full py-2.5 rounded-xl text-sm font-semibold bg-white/10"
                >
                  Annuler l’envoi
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            disabled={busy || !selectedFile}
            onClick={handleUpload}
            className="w-full py-3.5 rounded-2xl font-black disabled:opacity-40 !bg-baaro-gold" style={{ color: "#000" }}
          >
            {uploading
              ? `Publication… ${uploadProgress}%`
              : compressing
              ? "Optimisation en cours…"
              : selectedFiles?.length > 1
              ? `Publier ${selectedFiles.length} vidéos`
              : filter?.anyActive && !creator.generated && !selectedFile?._filterBaked
              ? "Appliquer le filtre et publier"
              : "Publier la vidéo"}
          </button>
        </div>
      </div>
    </div>
  );
}
