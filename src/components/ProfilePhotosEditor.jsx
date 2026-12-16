/**
 * Édition photo de profil + couverture
 * Identité : user_id = auth.users.id = profiles.id (jamais handle / email)
 * Place : src/components/ProfilePhotosEditor.jsx
 *
 * Usage : <ProfilePhotosEditor user_id={id} profile={profile} onUpdated={fn} />
 * onUpdated reçoit le patch appliqué (par exemple { avatar_url }).
 */
import { userError } from "../lib/userError.js";
import { useRef, useState, useEffect } from "react";
import { Camera, ImagePlus, Loader2, Trash2 } from "lucide-react";
import { COLORS } from "../theme.js";
import { supabase } from "../supabaseClient.js";
import { uploadProfileMedia } from "../lib/profileMedia.js";
import { isProfileUserId } from "../lib/profileValidation.js";
import { useToast } from "./ToastContext.jsx";
import { LazyImage } from "./LazyMedia.jsx";

export default function ProfilePhotosEditor({ user_id, profile, onUpdated }) {
  const { showToast } = useToast();
  const avatarRef = useRef(null);
  const coverRef = useRef(null);
  const [avatarUrl, setAvatarUrl] = useState(profile?.avatar_url || null);
  const [coverUrl, setCoverUrl] = useState(profile?.cover_url || null);
  const [busy, setBusy] = useState(null); // 'avatar' | 'cover' | null

  // Resync si l'éditeur est réutilisé pour un autre compte ou profil.
  useEffect(() => {
    setAvatarUrl(profile?.avatar_url || null);
    setCoverUrl(profile?.cover_url || null);
  }, [user_id, profile?.id, profile?.avatar_url, profile?.cover_url]);

  async function assertOwner() {
    if (!isProfileUserId(user_id)) {
      throw new Error("Identité invalide : auth.users.id requis");
    }
    const { data, error } = await supabase.auth.getUser();
    if (error || data.user?.id !== user_id) {
      throw new Error("SESSION_CHANGED");
    }
  }

  async function persist(patch) {
    await assertOwner();
    const { data, error } = await supabase
      .from("profiles")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", user_id)
      .select("id");
    if (error) throw error;
    if (!data || data.length === 0) throw new Error("Profil introuvable");
    onUpdated?.(patch);
  }

  async function onPick(kind, file) {
    if (!file) return;
    if (busy) return;
    if (!isProfileUserId(user_id)) {
      showToast?.("Connexion requise", "error");
      return;
    }
    const previous = kind === "avatar" ? avatarUrl : coverUrl;
    setBusy(kind);
    try {
      await assertOwner();
      const url = await uploadProfileMedia(file, { user_id, kind });
      await assertOwner();
      if (kind === "avatar") {
        setAvatarUrl(url);
        await persist({ avatar_url: url });
      } else {
        setCoverUrl(url);
        await persist({ cover_url: url });
      }
      showToast?.(
        kind === "avatar"
          ? "Photo de profil mise à jour"
          : "Couverture mise à jour",
        "success"
      );
    } catch (e) {
      console.error("[BAARO] upload profile media", e);
      // Enregistrement échoué : on revient à l'ancienne image
      if (kind === "avatar") setAvatarUrl(previous);
      else setCoverUrl(previous);
      showToast?.(userError(e, "Échec de l'envoi"), "error");
    } finally {
      setBusy(null);
    }
  }

  async function clear(kind) {
    if (busy || !isProfileUserId(user_id)) return;
    const previous = kind === "avatar" ? avatarUrl : coverUrl;
    setBusy(kind);
    try {
      await assertOwner();
      if (kind === "avatar") {
        setAvatarUrl(null);
        await persist({ avatar_url: null });
      } else {
        setCoverUrl(null);
        await persist({ cover_url: null });
      }
      showToast?.("Image retirée", "success");
    } catch (e) {
      if (kind === "avatar") setAvatarUrl(previous);
      else setCoverUrl(previous);
      showToast?.(userError(e, "Erreur"), "error");
    } finally {
      setBusy(null);
    }
  }

  const initial = (profile?.display_name || profile?.handle || "?").charAt(0).toUpperCase();

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs font-semibold !text-baaro-muted" >
        Photos de profil
      </p>

      {/* ── Couverture ── */}
      <div
        className="relative w-full h-28 rounded-2xl overflow-hidden border !border-baaro-border !bg-baaro-surface2"
      >
        {coverUrl ? (
          <LazyImage
            src={coverUrl}
            alt="Couverture"
            className="w-full h-full object-cover"
          />
        ) : (
          <div
            className="w-full h-full flex items-center justify-center"
            style={{ background: `linear-gradient(135deg, ${COLORS.surface2}, ${COLORS.surface})` }}
          >
            <ImagePlus size={28} className="!text-baaro-muted" />
          </div>
        )}

        <div className="absolute inset-0 flex items-end justify-end gap-2 p-2">
          <button
            type="button"
            disabled={!!busy}
            onClick={() => coverRef.current?.click()}
            className="text-[12px] font-bold px-3 py-1.5 rounded-lg border flex items-center gap-1"
            style={{
              borderColor: COLORS.borderGold,
              color: COLORS.gold,
              background: "rgba(0,0,0,0.45)",
            }}
          >
            {busy === "cover" ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <Camera size={12} />
            )}
            Couverture
          </button>
          {coverUrl && (
            <button
              type="button"
              disabled={!!busy}
              onClick={() => clear("cover")}
              className="text-[12px] px-2 py-1.5 rounded-lg border flex items-center gap-1"
              style={{
                borderColor: COLORS.border,
                color: COLORS.muted,
                background: "rgba(0,0,0,0.45)",
              }}
              aria-label="Retirer la couverture"
            >
              <Trash2 size={12} />
            </button>
          )}
        </div>

        <input
          ref={coverRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) onPick("cover", f);
          }}
        />
      </div>

      {/* ── Avatar ── */}
      <div className="flex items-center gap-4">
        <div
          className="relative w-20 h-20 rounded-full overflow-hidden border-2 shrink-0 !border-baaro-border-gold !bg-baaro-surface2"
        >
          {avatarUrl ? (
            <LazyImage
              src={avatarUrl}
              alt="Photo de profil"
              className="w-full h-full object-cover"
            />
          ) : (
            <div
              className="w-full h-full flex items-center justify-center text-2xl font-bold !text-baaro-gold"
            >
              {initial}
            </div>
          )}
          {busy === "avatar" && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/50">
              <Loader2 size={20} className="animate-spin !text-baaro-gold" />
            </div>
          )}
        </div>

        <div className="flex flex-col gap-1.5 min-w-0">
          <button
            type="button"
            disabled={!!busy}
            onClick={() => avatarRef.current?.click()}
            className="text-[12px] font-bold px-3 py-1.5 rounded-lg border self-start flex items-center gap-1.5 !border-baaro-border-gold !text-baaro-gold"
          >
            <Camera size={12} />
            Photo de profil
          </button>
          {avatarUrl && (
            <button
              type="button"
              disabled={!!busy}
              onClick={() => clear("avatar")}
              className="text-[12px] self-start flex items-center gap-1 !text-baaro-muted"
            >
              <Trash2 size={12} />
              Retirer
            </button>
          )}
          <p className="text-[11px] !text-baaro-muted" >
            JPEG, PNG, WebP, GIF · max 5 Mo
          </p>
        </div>

        <input
          ref={avatarRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) onPick("avatar", f);
          }}
        />
      </div>
    </div>
  );
}
