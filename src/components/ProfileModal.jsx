import CreatorSubscribeButton from "../features/economy/CreatorSubscribeButton.jsx";
import { useEffect, useState } from "react";
import {
  X,
  User,
  MapPin,
  Calendar,
  MessageCircle,
  Loader2,
  Edit3,
  Ban,
} from "lucide-react";

import { useProfile, useProfileStats } from "../hooks/useProfile.js";
import ProfileContactLinksView from "./ProfileContactLinksView.jsx";
import ProfileContactsLinks from "./ProfileContactsLinks.jsx";
import ProfilePhotosEditor from "./ProfilePhotosEditor.jsx";
import ProfilePostsGallery from "./ProfilePostsGallery.jsx";
import FollowButton from "../features/friends/FollowButton.jsx";
import { useToast } from "./ToastContext.jsx";
import { COLORS } from "../theme.js";
import InlineTranslate from "./InlineTranslate.jsx";
import FriendRequestButton from "../features/friends/FriendRequestButton.jsx";
import { blockUser } from "../lib/blocks.js";
import { emitRelationChange } from "../features/friends/relationEvents.js";
import { friendError } from "../features/friends/errors.js";

function formatDate(value) {
  if (!value) return null;
  try {
    return new Intl.DateTimeFormat("fr-FR", {
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(new Date(value));
  } catch {
    return null;
  }
}

function getInitials(profile) {
  const name = profile?.display_name?.trim() || profile?.handle?.trim() || "Membre";
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

export function ProfileModal({
  id,
  currentId,
  onClose,
  onNavigateToMessages,
  onOpenSettings,
  onOpenPublications,
  readOnly = false,
}) {
  const authorId = id;
  const currentUserId = currentId;

  const { showToast } = useToast();
  // Message affiché dans la fenêtre (remplace les alert() de débogage)
  const [notice, setNotice] = useState(null); // { type: "ok" | "error", text }
  const [failedAvatarUrl, setFailedAvatarUrl] = useState(null);

  const { profile, contacts, links, socials, loading, reload } = useProfile(authorId, showToast);
  const stats = useProfileStats(authorId);

  // Le message disparaît tout seul
  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!authorId) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === "Escape") onClose?.();
    };
    document.addEventListener("keydown", handleKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [authorId, onClose]);

  if (!authorId) return null;

  const isOwnProfile = currentUserId === authorId;
  const initials = getInitials(profile);
  const avatarBroken = !!profile?.avatar_url && failedAvatarUrl === profile.avatar_url;

  const handleMessage = () => {
    onClose?.();
    if (onNavigateToMessages) {
      onNavigateToMessages();
      return;
    }
    showToast?.("Messagerie ouverte", "info");
  };

  const handleBlock = async () => {
    if (!window.confirm("Bloquer cette personne ? Le lien d’amitié et le suivi seront supprimés.")) return;
    const result = await blockUser(authorId);
    if (!result.ok) {
      setNotice({ type: "error", text: friendError(result.error) });
      return;
    }
    emitRelationChange();
    setNotice({ type: "ok", text: "Personne bloquée. Débloquez-la dans les réglages." });
  };

  const handleBackdropClick = (event) => {
    if (event.target === event.currentTarget) onClose?.();
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/70 backdrop-blur-sm p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Profil utilisateur"
      onMouseDown={handleBackdropClick}
    >
      <div
        className="relative w-full sm:max-w-xl max-h-[92dvh] sm:max-h-[94dvh] overflow-hidden rounded-t-3xl sm:rounded-3xl border shadow-2xl"
        style={{
          background: COLORS.background || "#0B1220",
          borderColor: COLORS.border,
          color: COLORS.ivory,
        }}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer le profil"
          className="absolute right-3 top-3 z-20 flex h-10 w-10 items-center justify-center rounded-full border backdrop-blur-md transition hover:scale-105"
          style={{
            background: "rgba(0,0,0,.45)",
            borderColor: "rgba(255,255,255,.15)",
            color: COLORS.ivory,
          }}
        >
          <X size={20} />
        </button>

        {notice && (
          <div
            className="absolute left-3 right-16 top-3 z-20 rounded-xl px-3 py-2 text-xs font-semibold"
            role="status"
            style={{
              background: notice.type === "ok" ? "rgba(16,185,129,.2)" : "rgba(239,68,68,.2)",
              color: notice.type === "ok" ? "#6ee7b7" : "var(--baaro-danger-softer)",
              border: "1px solid rgba(255,255,255,.1)",
            }}
          >
            {notice.text}
          </div>
        )}

        {loading ? (
          <div className="flex min-h-[420px] items-center justify-center">
            <div className="flex flex-col items-center gap-3">
              <Loader2 size={32} className="animate-spin" style={{ color: COLORS.gold }} />
              <span className="text-sm" style={{ color: COLORS.muted }}>Chargement du profil…</span>
            </div>
          </div>
        ) : (
          <div className="max-h-[92dvh] sm:max-h-[94dvh] overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">
            <div
              className="relative h-32 sm:h-44 overflow-hidden"
              style={{ background: "linear-gradient(135deg, #151D2E 0%, #202B43 50%, #0B1220 100%)" }}
            >
              {profile?.cover_url && (
                <img
                  src={profile.cover_url}
                  alt=""
                  className="h-full w-full object-cover"
                  loading="lazy"
                  onError={(event) => { event.currentTarget.style.display = "none"; }}
                />
              )}
              <div
                className="absolute inset-0"
                style={{ background: "linear-gradient(to top, rgba(11,18,32,.85), transparent 70%)" }}
              />
            </div>

            <div className="relative min-w-0 px-4 pb-5 sm:px-6">
              <div className="-mt-12 mb-3 flex flex-col gap-3 sm:-mt-14 sm:flex-row sm:items-end sm:justify-between">
                <div
                  className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-full border-4 shadow-xl sm:h-28 sm:w-28"
                  style={{ background: COLORS.surface, borderColor: COLORS.background || "#0B1220" }}
                >
                  {profile?.avatar_url && !avatarBroken ? (
                    <img
                      src={profile.avatar_url}
                      alt={profile?.display_name || "Photo de profil"}
                      className="h-full w-full object-cover"
                      loading="lazy"
                      onError={() => setFailedAvatarUrl(profile.avatar_url)}
                    />
                  ) : (
                    <span className="text-2xl font-bold sm:text-3xl" style={{ color: COLORS.gold }}>{initials}</span>
                  )}
                </div>

                <div className="flex w-full flex-wrap items-center justify-start gap-2 pb-1 sm:w-auto sm:justify-end">
                  {!readOnly && isOwnProfile && onOpenSettings && (
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="flex h-11 items-center gap-2 rounded-full border px-3 text-sm font-semibold transition hover:scale-[1.02] sm:px-4"
                      style={{ background: COLORS.surface, borderColor: COLORS.borderGold, color: COLORS.gold }}
                    >
                      <Edit3 size={16} />
                      <span>Modifier</span>
                    </button>
                  )}

                  {!readOnly && !isOwnProfile && (
                    <>
                      <FollowButton targetId={authorId} />
                      <FriendRequestButton targetId={authorId} />
                      <button
                        type="button"
                        onClick={handleMessage}
                        className="flex h-11 items-center gap-2 rounded-full border px-3 text-sm font-semibold transition hover:scale-[1.02] sm:px-4"
                        style={{ background: COLORS.surface, borderColor: COLORS.border, color: COLORS.ivory }}
                      >
                        <MessageCircle size={16} />
                        <span>Message</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleBlock}
                        aria-label="Bloquer"
                        title="Bloquer"
                        className="flex h-11 w-11 items-center justify-center rounded-full border"
                        style={{ background: COLORS.surface, borderColor: COLORS.border, color: "var(--baaro-danger)" }}
                      >
                        <Ban size={16} />
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <h2 className="min-w-0 break-words text-xl font-bold leading-tight sm:text-2xl">{profile?.display_name || "Nouveau membre"}</h2>
                  {profile?.flag && <span className="text-xl" title="Pays">{profile.flag}</span>}
                </div>
                <p className="mt-1 break-all text-sm" style={{ color: COLORS.muted }}>
                  {profile?.handle ? (profile.handle.startsWith("@") ? profile.handle : `@${profile.handle}`) : "@membre"}
                </p>
              </div>

              {!isOwnProfile && !readOnly && <CreatorSubscribeButton creatorId={authorId} />}

              {profile?.bio && (
                <InlineTranslate
                  text={profile.bio}
                  as="p"
                  className="mt-4"
                  style={{ color: COLORS.ivory }}
                />
              )}

              <div className="mt-4 flex min-w-0 flex-wrap gap-2">
                {profile?.location && (
                  <div className="flex min-w-0 max-w-full items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs" style={{ borderColor: COLORS.border, background: COLORS.surface, color: COLORS.muted }}>
                    <MapPin size={14} />
                    <span className="min-w-0 break-words">{profile.location}</span>
                  </div>
                )}
                {profile?.created_at && (
                  <div className="flex min-w-0 max-w-full items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs" style={{ borderColor: COLORS.border, background: COLORS.surface, color: COLORS.muted }}>
                    <Calendar size={14} />
                    <span className="min-w-0 break-words">Membre depuis {formatDate(profile.created_at)}</span>
                  </div>
                )}
              </div>

              <div className="mt-5 grid grid-cols-3 overflow-hidden rounded-2xl border sm:grid-cols-5" style={{ borderColor: COLORS.border, background: COLORS.surface }}>
                <button
                  type="button"
                  onClick={() => onOpenPublications?.(authorId)}
                  disabled={!stats.posts}
                  aria-label={`Voir les ${stats.posts} publications`}
                  className="flex flex-col items-center px-1 py-3 sm:px-2 sm:py-4 disabled:cursor-default enabled:hover:bg-white/5"
                >
                  <strong className="text-base sm:text-lg">{stats.posts}</strong>
                  <span className="text-center text-[12px] leading-tight sm:text-xs" style={{ color: COLORS.muted }}>Publications</span>
                </button>
                <div className="flex flex-col items-center px-1 py-3 sm:border-l sm:px-2 sm:py-4" style={{ borderColor: COLORS.border }}>
                  <strong className="text-base sm:text-lg">{stats.likes}</strong>
                  <span className="text-center text-[12px] leading-tight sm:text-xs" style={{ color: COLORS.muted }}>Likes</span>
                </div>
                <div className="flex flex-col items-center px-1 py-3 sm:border-x sm:px-2 sm:py-4" style={{ borderColor: COLORS.border }}>
                  <strong className="text-base sm:text-lg">{stats.followers}</strong>
                  <span className="text-center text-[12px] leading-tight sm:text-xs" style={{ color: COLORS.muted }}>Abonnés</span>
                </div>
                <div className="flex flex-col items-center px-1 py-3 sm:px-2 sm:py-4">
                  <strong className="text-base sm:text-lg">{stats.following}</strong>
                  <span className="text-center text-[12px] leading-tight sm:text-xs" style={{ color: COLORS.muted }}>Comptes suivis</span>
                </div>
                <div className="flex flex-col items-center px-1 py-3 sm:border-l sm:px-2 sm:py-4" style={{ borderColor: COLORS.border }}>
                  <strong className="text-base sm:text-lg">{stats.friends}</strong>
                  <span className="text-center text-[12px] leading-tight sm:text-xs" style={{ color: COLORS.muted }}>Amis</span>
                </div>
              </div>

              <div className="mt-5">
                <ProfileContactLinksView contacts={contacts} links={links} socials={socials} />
              </div>

              <ProfilePostsGallery authorId={authorId} />

              {isOwnProfile && !readOnly && (
                <div className="mt-5 space-y-4">
                  <div className="rounded-2xl border p-4" style={{ borderColor: COLORS.border, background: COLORS.surface }}>
                    <p className="text-xs font-bold uppercase tracking-widest mb-3" style={{ color: COLORS.gold }}>
                      Photos de profil
                    </p>
                    <ProfilePhotosEditor
                      user_id={currentUserId}
                      profile={profile}
                      onUpdated={() => reload?.()}
                    />
                  </div>
                  <div className="rounded-2xl border p-4" style={{ borderColor: COLORS.border, background: COLORS.surface }}>
                    <p className="text-xs font-bold uppercase tracking-widest mb-3" style={{ color: COLORS.gold }}>
                      Contacts & réseaux
                    </p>
                    <ProfileContactsLinks user_id={currentUserId} />
                  </div>
                </div>
              )}

              {!profile?.bio && !profile?.location && contacts.phones.length === 0 && contacts.emails.length === 0 && links.length === 0 && socials.length === 0 && (
                <div className="mt-5 rounded-2xl border p-5 text-center" style={{ borderColor: COLORS.border, background: COLORS.surface }}>
                  <User size={24} className="mx-auto mb-2" style={{ color: COLORS.muted }} />
                  <p className="text-sm" style={{ color: COLORS.muted }}>Ce membre n'a pas encore ajouté d'informations publiques supplémentaires.</p>
                </div>
              )}

              <div className="mt-5 flex justify-center pb-2">
                <button type="button" onClick={reload} className="text-xs transition hover:underline" style={{ color: COLORS.muted }}>
                  Actualiser le profil
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default ProfileModal;
