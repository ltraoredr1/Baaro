import { userError } from "../lib/userError.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { groupNotifications } from "../lib/groupNotifications.js";
import { supabase, acceptFriendRequest, rejectFriendRequest } from "../supabaseClient";
import { useToast } from "./ToastContext.jsx";
import { notificationTargetUrl, openNotificationUrl } from "../lib/openNotificationTarget.js";

/** auth.users.id (UUID) uniquement */
function isValidAuthUserId(value) {
  if (!value || typeof value !== "string") return false;
  if (value.startsWith("@") || (value.includes("@") && value.includes("."))) {
    return false;
  }

  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value,
  );
}

const COLORS = {
  ivory: "#F5F0E6",
  gold: "#D4AF37",
  muted: "#A9A39A",
  panel: "#151515",
  border: "#2A2A2A",
};

/** Le compteur de l'en-tête se recalcule (Realtime ne filtre pas les suppressions). */
const notifyCountChanged = () =>
  window.dispatchEvent(new CustomEvent("baaro:notifications-changed"));

/** Nom visible : nom complet, puis pseudo, puis valeur de secours. */
function actorLabel(profile) {
  if (!profile) return "Quelqu'un";

  const displayName = String(profile.display_name || "").trim();
  if (displayName) return displayName;

  const username = String(profile.username || profile.handle || "").trim();

  if (username) {
    return username.startsWith("@") ? username : `@${username}`;
  }

  return "Quelqu'un";
}

/** Messages adaptés aux types de notifications BAARO. */
function messageForNotification(notification, profile) {
  const label = actorLabel(profile);

  switch (String(notification.type || "").toLowerCase()) {
    case "new_post":
      return `${label} a publié`;

    case "follow":
      return `${label} a commencé à vous suivre`;

    case "friend_request":
      return `${label} vous a envoyé une demande d'ami`;

    case "friend_accepted":
      return `${label} a accepté votre demande d'ami`;

    case "like":
    case "reaction":
      return `${label} a aimé votre publication`;

    case "repost":
    case "post_repost":
      return `${label} a républié votre publication`;

    case "comment":
      return `${label} a commenté votre publication`;

    case "share":
    case "post_share":
      return `${label} a partagé votre publication`;

    case "video_like":
      return `${label} a aimé votre vidéo`;

    case "video_share":
      return `${label} a partagé votre vidéo`;

    case "video_repost":
      return `${label} a reposté votre vidéo`;

    case "comment_reply":
    case "video_comment_reply":
      return `${label} a répondu à votre commentaire`;

    case "comment_like":
    case "video_comment_like":
      return `${label} a aimé votre commentaire`;

    case "comment_mention":
    case "video_comment_mention":
      return `${label} vous a mentionné dans un commentaire`;

    case "video_comment":
      return `${label} a commenté votre vidéo`;

    case "story_reaction":
      return `${label} a réagi à votre story`;

    case "story_share":
      return `${label} a partagé votre story`;

    case "mention":
      return `${label} vous a mentionné`;

    case "new_live":
      return `${label} a démarré un live`;

    case "new_debate":
      return `${label} a démarré un débat`;

    case "message":
      return notification.message || `${label} vous a envoyé un message`;

    case "missed_call":
      return `${label} vous a appelé (appel manqué)`;

    case "incoming_call":
      return notification.message || `${label} vous appelle`;

    default:
      return notification.message || "Nouvelle notification";
  }
}

async function attachActorProfiles(notifications) {
  const items = notifications || [];

  const actorIds = [
    ...new Set(items.map((item) => item.actor_id).filter(Boolean)),
  ];

  if (actorIds.length === 0) {
    return items.map((item) => ({
      ...item,
      message: messageForNotification(item, null),
    }));
  }

  const { data: profiles, error } = await supabase
    .from("profiles")
    .select("id, display_name, handle, avatar_url")
    .in("id", actorIds);

  if (error) {
    console.error("Erreur chargement profils des notifications:", error);

    return items.map((item) => ({
      ...item,
      message: messageForNotification(item, null),
    }));
  }

  const profilesById = new Map(
    (profiles || []).map((profile) => [profile.id, profile]),
  );

  return items.map((item) => {
    const actor = profilesById.get(item.actor_id) || null;

    return {
      ...item,
      actor,
      message: messageForNotification(item, actor),
      actorName: actorLabel(actor),
    };
  });
}

export function NotificationDrawer({ user_id, isOpen, onClose }) {
  const { showToast } = useToast();
  const [notifs, setNotifs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [limit, setLimit] = useState(30);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [friendBusyId, setFriendBusyId] = useState(null);
  /** Timer de debounce pour les événements Realtime (évite N reloads en rafale). */
  const realtimeTimerRef = useRef(null);
  const REALTIME_DEBOUNCE_MS = 400;

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!isValidAuthUserId(user_id)) {
      setNotifs([]);
      setError(null);
      setLoading(false);
      return;
    }

    if (!silent) setLoading(true);
    setError(null);

    try {
      let query = supabase
        .from("notifications")
        .select(
          "notification_id, user_id, actor_id, type, message, source_id, read, read_at, created_at, preview",
        )
        .eq("user_id", user_id)
        .order("created_at", { ascending: false })
        .limit(limit);
      if (unreadOnly) query = query.eq("read", false);
      const { data, error: fetchError } = await query;

      if (fetchError) throw fetchError;

      const unique = [];
      const seen = new Set();
      for (const item of data || []) {
        if (!item?.notification_id || seen.has(item.notification_id)) continue;
        seen.add(item.notification_id);
        unique.push(item);
      }
      const enriched = await attachActorProfiles(unique);
      setNotifs(enriched);
      setHasMore(enriched.length === limit);
    } catch (err) {
      console.error("Erreur chargement notifications:", err);
      setError(userError(err, "Erreur inconnue"));
      if (!silent) setNotifs([]);
    } finally {
      setLoading(false);
    }
  }, [user_id, limit, unreadOnly]);

  useEffect(() => {
    if (!isOpen || !isValidAuthUserId(user_id)) return;
    load({ silent: limit > 30 });
  }, [isOpen, user_id, load, limit]);

  // Debounce Realtime : regroupe les événements rapprochés (live, likes en rafale)
  // pour éviter un reload complet du drawer à chaque INSERT/UPDATE.
  useEffect(() => {
    if (!isOpen || !isValidAuthUserId(user_id)) return;

    const scheduleReload = () => {
      if (realtimeTimerRef.current) {
        clearTimeout(realtimeTimerRef.current);
      }
      realtimeTimerRef.current = setTimeout(() => {
        realtimeTimerRef.current = null;
        load({ silent: true });
      }, REALTIME_DEBOUNCE_MS);
    };

    const channel = supabase
      .channel(`notif-drawer-${user_id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${user_id}`,
        },
        scheduleReload,
      )
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR") {
          console.error("Erreur Realtime notifications");
        }
      });

    return () => {
      if (realtimeTimerRef.current) {
        clearTimeout(realtimeTimerRef.current);
        realtimeTimerRef.current = null;
      }
      supabase.removeChannel(channel);
    };
  }, [isOpen, user_id, load]);

  // Bloque le défilement de la page et permet de fermer avec Échap.
  useEffect(() => {
    if (!isOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (event) => {
      if (event.key === "Escape") onClose?.();
    };

    window.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen, onClose]);

  const unreadCount = useMemo(
    () => notifs.filter((notification) => !notification.read).length,
    [notifs],
  );

  const groups = useMemo(() => groupNotifications(notifs), [notifs]);

  const markAsRead = async (ids) => {
    if (!ids?.length || !user_id) return;

    const now = new Date().toISOString();

    setNotifs((previous) =>
      previous.map((notification) =>
        ids.includes(notification.notification_id)
          ? { ...notification, read: true, read_at: now }
          : notification,
      ),
    );

    const { error: updateError } = await supabase
      .from("notifications")
      .update({ read: true, read_at: now })
      .in("notification_id", ids)
      .eq("user_id", user_id);

    if (updateError) {
      console.error("Erreur marquage notification:", updateError);
      load();
    }
    notifyCountChanged();
  };

  const markAllAsRead = async () => {
    if (!user_id) return;

    const now = new Date().toISOString();

    setNotifs((previous) =>
      previous.map((notification) => ({
        ...notification,
        read: true,
        read_at: notification.read_at || now,
      })),
    );

    const { error: updateError } = await supabase
      .from("notifications")
      .update({ read: true, read_at: now })
      .eq("user_id", user_id)
      .eq("read", false);

    if (updateError) {
      console.error("Erreur marquage toutes notifications:", updateError);
      load();
    }
    notifyCountChanged();
  };

  const deleteNotification = async (ids) => {
    if (!ids?.length || !user_id) return;

    const previous = notifs;

    setNotifs((items) =>
      items.filter(
        (notification) => !ids.includes(notification.notification_id),
      ),
    );

    const { error: deleteError } = await supabase
      .from("notifications")
      .delete()
      .in("notification_id", ids)
      .eq("user_id", user_id);

    if (deleteError) {
      console.error("Erreur suppression notification:", deleteError);
      setNotifs(previous);
    }
    notifyCountChanged();
  };

  const deleteAllNotifications = async () => {
    if (!user_id || notifs.length === 0) return;
    if (!window.confirm("Supprimer toutes les notifications ?")) return;

    const previous = notifs;
    setNotifs([]);

    const { error: deleteError } = await supabase
      .from("notifications")
      .delete()
      .eq("user_id", user_id);

    if (deleteError) {
      console.error("Erreur suppression toutes notifications:", deleteError);
      setNotifs(previous);
    }
    notifyCountChanged();
  };

  const formatDate = (value) => {
    if (!value) return "";

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";

    return date.toLocaleString("fr-FR", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  const respondFriendRequest = async (notification, accept) => {
    const actorId = notification?.actor_id;
    if (!actorId || !user_id || friendBusyId) return;

    setFriendBusyId(notification.notification_id);
    try {
      const { data: row, error: lookupError } = await supabase
        .from("follows")
        .select("id")
        .eq("follower_id", actorId)
        .eq("followed_id", user_id)
        .eq("is_friend", true)
        .eq("status", "pending")
        .maybeSingle();

      if (lookupError) throw lookupError;
      if (!row?.id) {
        showToast("Demande introuvable ou déjà traitée", "info");
        void deleteNotification(notification.ids);
        return;
      }

      const result = accept
        ? await acceptFriendRequest(row.id)
        : await rejectFriendRequest(row.id);

      if (result?.error) throw result.error;

      showToast(accept ? "Demande acceptée" : "Demande refusée", "success");
      void markAsRead(notification.ids);
      void deleteNotification(notification.ids);
    } catch (err) {
      console.error("[notif] friend respond", err);
      showToast("Action impossible pour le moment", "error");
    } finally {
      setFriendBusyId(null);
    }
  };

  const openNotification = async (notification) => {
    if (!notification) return;
    if (!notification.read) {
      void markAsRead(notification.ids);
    }

    const url = notificationTargetUrl(notification);
    if (url && openNotificationUrl(url)) onClose?.();
  };

  if (!isOpen) return null;

  return (
    <div role="presentation" className="fixed inset-0 z-[100]" onClick={onClose}>
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />

      <aside
        className="absolute right-0 top-0 flex h-full w-full max-w-md flex-col overflow-hidden shadow-2xl animate-in slide-in-from-right duration-200"
        style={{
          backgroundColor: COLORS.panel,
          borderLeft: `1px solid ${COLORS.border}`,
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <div
          className="flex items-center justify-between px-4 py-4"
          style={{ borderBottom: `1px solid ${COLORS.border}` }}
        >
          <div>
            <div
              className="text-base font-bold"
              className="!text-baaro-ivory"
            >
              Notifications
            </div>

            {unreadCount > 0 && (
              <div className="mt-1 text-xs !text-baaro-muted" >
                {unreadCount} non lue{unreadCount > 1 ? "s" : ""}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3 py-2 text-lg hover:bg-white/5"
            className="!text-baaro-ivory"
            aria-label="Fermer"
          >
            ×
          </button>
        </div>

        <div
          className="flex items-center justify-between gap-2 px-4 py-3"
          style={{ borderBottom: `1px solid ${COLORS.border}` }}
        >
          <button
            type="button"
            onClick={markAllAsRead}
            disabled={notifs.length === 0}
            className="text-xs hover:underline disabled:opacity-40"
            className="!text-baaro-gold"
          >
            Tout marquer comme lu
          </button>

          <button
            type="button"
            onClick={() => { setUnreadOnly((v) => !v); setLimit(30); }}
            aria-pressed={unreadOnly}
            className="text-xs hover:underline"
            style={{ color: unreadOnly ? COLORS.gold : COLORS.muted }}
          >
            {unreadOnly ? "Voir tout" : "Non lues"}
          </button>

          <button
            type="button"
            onClick={deleteAllNotifications}
            disabled={notifs.length === 0}
            className="text-xs hover:underline disabled:opacity-40"
            className="!text-baaro-muted"
          >
            Tout supprimer
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {loading && (
            <div
              className="px-4 py-8 text-center text-sm"
              className="!text-baaro-muted"
            >
              Chargement…
            </div>
          )}

          {!loading && error && (
            <div className="px-4 py-8 text-center">
              <div className="text-sm" style={{ color: "var(--baaro-danger-soft)" }}>
                Impossible de charger les notifications.
              </div>

              <button
                type="button"
                onClick={() => load()}
                className="mt-3 rounded-lg border px-3 py-2 text-xs"
                style={{
                  color: COLORS.ivory,
                  borderColor: COLORS.border,
                }}
              >
                Réessayer
              </button>
            </div>
          )}

          {!loading && !error && notifs.length === 0 && (
            <div
              className="px-4 py-12 text-center text-sm"
              className="!text-baaro-muted"
            >
              Aucune notification.
            </div>
          )}

          {!loading && !error && notifs.length > 0 && (
            <div>
              {groups.map((notification) => {
                const unread = !notification.read;

                return (
                  <div
                    key={notification.notification_id}
                    className="relative flex gap-3 px-4 py-4 hover:bg-white/[0.02]"
                    style={{
                      backgroundColor: unread
                        ? "rgba(212,175,55,0.06)"
                        : "transparent",
                      borderBottom: `1px solid ${COLORS.border}`,
                    }}
                  >
                    <div className="pt-1">
                      <span
                        className="block h-2.5 w-2.5 rounded-full"
                        style={{
                          backgroundColor: unread
                            ? COLORS.gold
                            : "transparent",
                        }}
                      />
                    </div>

                    {notification.actor && (
                      <img
                        src={
                          notification.actor.avatar_url ||
                          `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(notification.actorName || "A")}`
                        }
                        alt=""
                        className="h-10 w-10 shrink-0 rounded-full object-cover"
                        style={{ border: `1px solid ${COLORS.border}` }}
                      />
                    )}

                    <button
                      type="button"
                      onClick={() => openNotification(notification)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div
                        className="text-sm leading-snug"
                        style={{
                          color: COLORS.ivory,
                          fontWeight: unread ? 600 : 400,
                        }}
                      >
                        {notification.actorName &&
                        notification.message?.startsWith(notification.actorName) ? (
                          <>
                            <span className="!text-baaro-gold" style={{ fontWeight: 700 }}>
                              {notification.actorName}
                            </span>
                            {notification.message.slice(notification.actorName.length)}
                          </>
                        ) : (
                          notification.message || "Nouvelle notification"
                        )}
                      </div>

                      {notification.preview && (
                        <div
                          className="mt-1 line-clamp-2 rounded-md px-2 py-1 text-xs"
                          style={{
                            color: COLORS.muted,
                            background: "rgba(255,255,255,0.04)",
                            borderLeft: `2px solid ${COLORS.gold}`,
                          }}
                        >
                          « {notification.preview} »
                        </div>
                      )}

                      <div
                        className="mt-1 text-xs"
                        className="!text-baaro-muted"
                      >
                        {formatDate(notification.created_at)}
                      </div>
                    </button>

                    {String(notification.type || "").toLowerCase() === "friend_request" && (
                      <div className="flex shrink-0 flex-col gap-1">
                        <button
                          type="button"
                          disabled={friendBusyId === notification.notification_id}
                          onClick={(e) => {
                            e.stopPropagation();
                            void respondFriendRequest(notification, true);
                          }}
                          className="rounded-lg px-2 py-1 text-[11px] font-bold disabled:opacity-50"
                          style={{ background: COLORS.gold, color: COLORS.panel }}
                        >
                          Accepter
                        </button>
                        <button
                          type="button"
                          disabled={friendBusyId === notification.notification_id}
                          onClick={(e) => {
                            e.stopPropagation();
                            void respondFriendRequest(notification, false);
                          }}
                          className="rounded-lg border px-2 py-1 text-[11px] font-bold disabled:opacity-50"
                          style={{ borderColor: COLORS.border, color: COLORS.muted }}
                        >
                          Refuser
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        deleteNotification(notification.ids)
                      }
                      className="shrink-0 rounded p-1 text-sm hover:bg-white/10"
                      className="!text-baaro-muted"
                      aria-label="Supprimer la notification"
                    >
                      ×
                    </button>
                  </div>
                );
              })}
              {hasMore && (
                <button
                  type="button"
                  onClick={() => setLimit((v) => v + 30)}
                  className="w-full py-3 text-xs hover:underline"
                  className="!text-baaro-gold"
                >
                  Voir plus
                </button>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

export default NotificationDrawer;
