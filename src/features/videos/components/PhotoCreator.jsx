import { ChevronLeft, ChevronRight, Plus, X } from "lucide-react";
import { MAX_PHOTOS } from "../constants.js";

// Onglet « Photos » : diaporama converti en vidéo.
export default function PhotoCreator({ creator }) {
  const {
    photoInputRef,
    handlePhotosSelected,
    photoFiles,
    removePhoto,
    movePhoto,
    cancelGenerate,
    photoSeconds,
    setPhotoSeconds,
    handleGenerate,
    generating,
    generateProgress,
  } = creator;

  return (
    <div className="space-y-3">
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(event) => {
          handlePhotosSelected(event.target.files);
          event.target.value = "";
        }}
      />
      <button
        type="button"
        onClick={() => photoInputRef.current?.click()}
        disabled={generating || photoFiles.length >= MAX_PHOTOS}
        className="disabled:opacity-40 w-full rounded-2xl border border-dashed border-white/20 bg-white/[0.04] py-8 flex flex-col items-center gap-2"
      >
        <Plus size={22} />
        <span className="text-sm font-bold">
          Ajouter des photos ({photoFiles.length}/{MAX_PHOTOS})
        </span>
      </button>

      {photoFiles.length > 0 && (
        <div className="grid grid-cols-4 gap-2">
          {photoFiles.map((item, index) => (
            <div
              key={item.id}
              className="relative aspect-square rounded-xl overflow-hidden bg-zinc-800"
            >
              <img
                src={item.url}
                alt=""
                className="h-full w-full object-cover"
              />
              <span className="absolute left-1 top-1 rounded-full bg-black/70 px-1.5 text-[11px] font-bold">
                {index + 1}
              </span>
              <div className="absolute inset-x-0 bottom-0 flex justify-between bg-black/60">
                <button
                  type="button"
                  onClick={() => movePhoto(item.id, -1)}
                  disabled={generating || index === 0}
                  className="flex h-7 w-1/2 items-center justify-center disabled:opacity-25"
                  aria-label="Avancer la photo"
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => movePhoto(item.id, 1)}
                  disabled={generating || index === photoFiles.length - 1}
                  className="flex h-7 w-1/2 items-center justify-center disabled:opacity-25"
                  aria-label="Reculer la photo"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
              <button
                type="button"
                disabled={generating}
                onClick={() => removePhoto(item.id)}
                className="absolute top-1 right-1 h-6 w-6 rounded-full bg-black/70 flex items-center justify-center"
                aria-label="Retirer la photo"
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="flex items-center justify-between rounded-2xl bg-white/10 px-4 py-3 text-sm">
        <span>
          Durée par photo
          {photoFiles.length > 0 && ` · total ${photoFiles.length * photoSeconds} s`}
        </span>
        <select
          value={photoSeconds}
          disabled={generating}
          onChange={(event) => setPhotoSeconds(Number(event.target.value))}
          className="bg-transparent outline-none font-bold"
        >
          {[2, 3, 5].map((n) => (
            <option key={n} value={n} className="text-black">
              {n} s
            </option>
          ))}
        </select>
      </div>

      <button
        onClick={handleGenerate}
        disabled={generating || !photoFiles.length}
        className="w-full py-3.5 rounded-2xl font-black disabled:opacity-40 !bg-baaro-gold" style={{ color: "#000" }}
      >
        {generating
          ? `Création… ${Math.round(generateProgress * 100)}%`
          : "Créer la vidéo"}
      </button>
      {generating && (
        <button type="button" onClick={cancelGenerate} className="w-full rounded-2xl bg-white/10 py-2.5 text-sm font-bold">
          Annuler
        </button>
      )}
      <p className="text-[11px] text-white/60 text-center">
        Choisis ta musique ci-dessous, puis crée. Reste sur cet écran pendant la
        création.
      </p>
    </div>
  );
}
