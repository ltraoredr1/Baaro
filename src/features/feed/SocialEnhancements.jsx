import { userError } from "../../lib/userError.js";
import { postShareUrl } from "../../lib/shareLinks.js";
import { useCallback, useEffect, useMemo, useRef, useState, memo } from "react";
import { Bookmark, Check, Share2, UserPlus, X, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";
import { Capacitor } from "@capacitor/core";
import { COLORS } from "../../theme.js";
import { supabase } from "../../supabaseClient.js";
import { API_BASE } from "../../config.js";
import { callSocial } from "../../lib/notifyInteraction.js";
import { useToast } from "../../components/ToastContext.jsx";
import TranslatedText from "../../components/TranslatedText.jsx";
import { checkRateLimit, rateLimitMessage } from "../../lib/rateLimit.js";
import { isTransientOfflineError, runOrEnqueue } from "../../lib/offlineActions.js";
import { recordFeedEvent } from "../../lib/feedEvents.js";
import { cacheSavedPublication, removeCachedPublication } from "../../lib/offlineContentCache.js";
import { friendError } from "../friends/errors.js";
import { emitRelationChange, useRelationChange } from "../friends/relationEvents.js";

function isValidAuthUserId(value) {
  if (typeof value !== "string" || !value.trim()) return false;

  if (
    value.startsWith("@") ||
    (value.includes("@") && value.includes("."))
  ) {
    return false;
  }

  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value
  );
}

const REACTIONS = [
  { id: "like", label: "♥", title: "J’aime" },
];

/* =========================================================
   0. ABONNEMENT : lecture fraîche + application idempotente
   ---------------------------------------------------------
   Avant : chaque publication gardait SA copie de « suis-je abonné ? ».
   Après un abonnement depuis une publication, les autres publications
   du même auteur affichaient encore « Suivre » ; un clic appelait alors
   toggle_follow (qui BASCULE) et annulait l'abonnement, ou le refaisait
   avec une nouvelle notification.
   Maintenant : l'état vient de FeedTab (partagé par tout le fil) et,
   au clic, on relit l'état réel en base avant de décider quoi faire.
   ========================================================= */

// Comptes dont une action d'abonnement est en cours (évite deux clics simultanés
// depuis deux publications du même auteur).
const followInFlight = new Set();

async function readFollowState(followerId, targetId) {
  const { data, error } = await supabase
    .from("follows")
    .select("status,is_friend")
    .eq("follower_id", followerId)
    .eq("followed_id", targetId)
    .maybeSingle();

  if (error) throw error;

  return {
    following: Boolean(data && (!data.status || data.status === "accepted")),
    locked: Boolean(data?.is_friend || data?.status === "pending"),
    pending: data?.status === "pending",
  };
}

/**
 * Met la relation dans l'état voulu, sans jamais « inverser » par erreur.
 * @returns {{ changed: boolean, following: boolean }}
 */
async function applyFollow(followerId, targetId, wantFollow) {
  const { following: current, locked, pending } = await readFollowState(followerId, targetId);

  // Déjà dans l'état voulu : on ne touche à rien (pas de bascule, pas de notification).
  if (current === wantFollow || (pending && wantFollow)) return { changed: false, following: current };
  if (locked) throw new Error("FRIEND_RELATION_EXISTS");

  const { data, error } = await supabase.rpc("toggle_follow", {
    p_target: targetId,
  });

  if (!error) {
    emitRelationChange();
    const next = typeof data === "boolean" ? data : wantFollow;
    return { changed: next !== current, following: next };
  }

  if (error?.message === "SOCIAL_RATE_LIMIT" || isTransientOfflineError(error)) throw error;

  throw error;
}

// Une seule requête « polls » pour toutes les cartes montées ensemble.
let pollQueue = new Map();

function fetchPollForPost(postId) {
  return new Promise((resolve, reject) => {
    if (!pollQueue.size) queueMicrotask(flushPollQueue);
    pollQueue.set(postId, [...(pollQueue.get(postId) || []), { resolve, reject }]);
  });
}

async function flushPollQueue() {
  const batch = pollQueue;
  pollQueue = new Map();
  const ids = [...batch.keys()];
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    let result;
    try {
      result = await supabase.from("polls").select("id,question,post_id").in("post_id", chunk);
    } catch (error) {
      result = { error };
    }
    for (const id of chunk) {
      for (const waiter of batch.get(id)) {
        if (result.error) waiter.reject(result.error);
        else waiter.resolve(result.data?.find((poll) => poll.post_id === id) || null);
      }
    }
  }
}

/* =========================================================
   1. POLL CARD (Sondages)
   ========================================================= */

export const PollCard = memo(function PollCard({ postId, user_id }) {
  const { showToast } = useToast();

  const [poll, setPoll] = useState(null);
  const [rows, setRows] = useState([]);
  const [myVote, setMyVote] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showVoters, setShowVoters] = useState(false);
  const [votersData, setVotersData] = useState([]);
  const [loadingVoters, setLoadingVoters] = useState(false);

  const load = useCallback(async () => {
    if (!postId) {
      setPoll(null);
      setRows([]);
      setMyVote(null);
      return;
    }

    try {
      const pollRow = await fetchPollForPost(postId);

      if (!pollRow) {
        setPoll(null);
        setRows([]);
        setMyVote(null);
        return;
      }

      const [resultsResponse, voteResponse] = await Promise.all([
        supabase
          .from("poll_results")
          .select("option_id,option_text,position,vote_count")
          .eq("poll_id", pollRow.id)
          .order("position"),
        isValidAuthUserId(user_id)
          ? supabase
              .from("poll_votes")
              .select("option_id")
              .eq("poll_id", pollRow.id)
              .eq("user_id", user_id)
              .maybeSingle()
          : Promise.resolve({ data: null, error: null }),
      ]);

      if (resultsResponse.error) throw resultsResponse.error;
      if (voteResponse.error) throw voteResponse.error;

      setPoll(pollRow);
      setRows(resultsResponse.data || []);
      setMyVote(voteResponse.data?.option_id || null);
    } catch (error) {
      console.error("[BAARO] Erreur chargement sondage :", error);
    }
  }, [postId, user_id]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!poll?.id) return undefined;

    const channel = supabase
      .channel(`poll-${poll.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "poll_votes",
          filter: `poll_id=eq.${poll.id}`,
        },
        () => {
          load();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [poll?.id, load]);

  const total = useMemo(
    () => rows.reduce((sum, row) => sum + Number(row.vote_count || 0), 0),
    [rows]
  );

  const vote = async (optionId) => {
    if (!isValidAuthUserId(user_id)) {
      showToast("Connectez-vous pour voter", "info");
      return;
    }

    if (busy || !poll?.id || !optionId) return;

    setBusy(true);

    try {
      const { error } = await supabase.rpc("vote_poll", {
        p_poll_id: poll.id,
        p_option_id: optionId,
      });

      if (error) throw error;

      setMyVote(optionId);
      await load();
      showToast("Vote enregistré !", "success");
    } catch (error) {
      console.error("[BAARO] Erreur vote sondage :", error);

      showToast(
        error?.message === "SOCIAL_RATE_LIMIT"
          ? "Trop d'actions, réessayez."
          : "Vote impossible. Réessayez.",
        "error"
      );
    } finally {
      setBusy(false);
    }
  };

  const openVoters = async () => {
    if (!isValidAuthUserId(user_id)) {
      showToast("Connectez-vous pour voir les votants", "info");
      return;
    }

    if (!poll?.id) return;

    setShowVoters(true);
    setLoadingVoters(true);

    try {
      const { data, error } = await supabase.rpc("get_poll_voters", {
        p_poll_id: poll.id,
      });

      if (error) throw error;

      setVotersData(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error("[BAARO] Erreur chargement votants :", error);

      showToast(
        error?.message === "ACCESS_DENIED"
          ? "Accès refusé"
          : "Impossible de charger les votants",
        "error"
      );

      setShowVoters(false);
    } finally {
      setLoadingVoters(false);
    }
  };

  if (!poll) return null;

  return (
    <>
      <div
        className="rounded-xl border p-3"
        style={{
          borderColor: COLORS.borderTeal,
          background: COLORS.surface,
        }}
      >
        <TranslatedText
          text={poll.question}
          className="font-semibold text-sm mb-3 !text-baaro-ivory"
        />

        <div className="space-y-2">
          {rows.map((row) => {
            const active = myVote === row.option_id;
            const count = Number(row.vote_count || 0);
            const percentage = total
              ? Math.round((count / total) * 100)
              : 0;

            return (
              <button
                key={row.option_id}
                type="button"
                disabled={busy}
                onClick={() => vote(row.option_id)}
                className="relative w-full overflow-hidden rounded-lg border px-3 py-2 text-left text-xs transition disabled:opacity-60 active:scale-[0.98]"
                style={{
                  borderColor: active
                    ? COLORS.borderTeal
                    : COLORS.border,
                  color: COLORS.ivory,
                }}
              >
                <span
                  className="absolute inset-y-0 left-0 opacity-20"
                  style={{
                    width: `${percentage}%`,
                    background: COLORS.teal,
                  }}
                />

                <span className="relative flex items-center justify-between gap-3">
                  <span>
                    {row.option_text}
                    {active ? " ✓" : ""}
                  </span>

                  <span className="font-bold whitespace-nowrap">
                    {percentage}% · {count}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2 mt-2">
          <p
            className="text-[11px] !text-baaro-muted"
          >
            {total} vote{total > 1 ? "s" : ""} · Vous pouvez changer votre vote
          </p>

          {total > 0 && isValidAuthUserId(user_id) && (
            <button
              type="button"
              onClick={openVoters}
              className="text-[11px] font-bold hover:underline transition-colors"
              style={{ color: COLORS.teal }}
            >
              Voir les votants 👥
            </button>
          )}
        </div>
      </div>

      {showVoters && createPortal(
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          onClick={() => setShowVoters(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Liste des votants"
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-md max-h-[80vh] overflow-hidden rounded-2xl border shadow-2xl flex flex-col"
            style={{
              background: COLORS.surface,
              borderColor: COLORS.borderGold,
            }}
          >
            <div
              className="flex items-center justify-between p-4 border-b !border-baaro-border"
            >
              <h3
                className="font-bold text-sm !text-baaro-ivory"
              >
                Qui a voté ?
              </h3>

              <button
                type="button"
                aria-label="Fermer"
                onClick={() => setShowVoters(false)}
                className="p-1 rounded-lg hover:bg-white/5 transition-colors !text-baaro-muted"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {loadingVoters ? (
                <div
                  className="text-center py-8 text-xs !text-baaro-muted"
                >
                  Chargement...
                </div>
              ) : votersData.length === 0 ? (
                <div
                  className="text-center py-8 text-xs !text-baaro-muted"
                >
                  Aucun votant
                </div>
              ) : (
                votersData.map((option) => {
                  const voters = Array.isArray(option.voters)
                    ? option.voters
                    : [];

                  return (
                    <div key={option.option_id}>
                      <div className="flex items-center justify-between mb-2 gap-2">
                        <p
                          className="font-bold text-xs !text-baaro-ivory"
                        >
                          {option.option_text}
                        </p>

                        <span
                          className="text-[11px] whitespace-nowrap !text-baaro-muted"
                        >
                          {voters.length} vote{voters.length > 1 ? "s" : ""}
                        </span>
                      </div>

                      {voters.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {voters.map((voter) => (
                            <div
                              key={voter.id}
                              className="flex items-center gap-2 px-2 py-1 rounded-lg border"
                              style={{
                                borderColor: COLORS.border,
                                background: COLORS.surface2,
                              }}
                            >
                              <div
                                className="w-6 h-6 rounded-full overflow-hidden border flex items-center justify-center text-[11px] font-bold !border-baaro-border-gold"
                              >
                                {voter.avatar_url ? (
                                  <img
                                    src={voter.avatar_url}
                                    alt=""
                                    className="w-full h-full object-cover"
                                    loading="lazy"
                                  />
                                ) : (
                                  <span className="!text-baaro-gold">
                                    {voter.display_name?.charAt(0) || "?"}
                                  </span>
                                )}
                              </div>

                              <span
                                className="text-[11px] !text-baaro-ivory"
                              >
                                {voter.display_name || "Membre"}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p
                          className="text-[11px] italic !text-baaro-muted"
                        >
                          Aucun vote pour cette option
                        </p>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
});

/* =========================================================
   2. SOCIAL POST ENHANCEMENTS (Interactions & Notifications corrigées + Boutons alignés)
   ---------------------------------------------------------
   Props d'abonnement (fournies par FeedTab, source unique pour tout le fil) :
   - isFollowing : true / false, ou null tant que la liste n'est pas chargée
   - onFollowChange(authorId, estAbonné) : met à jour toutes les publications
   ========================================================= */

export const SocialPostEnhancements = memo(
  function SocialPostEnhancements({
    post,
    user_id,
    isFollowing = null,
    interaction = null,
    onFollowChange,
    onLiked,
    onSaved,
    onShared,
    onInteraction,
  }) {
    const { showToast } = useToast();
    const { t } = useTranslation();

    const [reaction, setReaction] = useState(interaction?.reaction || null);
    const [reactionCount, setReactionCount] = useState(interaction?.reactionCount || 0);
    const [saved, setSaved] = useState(Boolean(interaction?.saved));
    const [shareCount, setShareCount] = useState(interaction?.shareCount || 0);
    const [busy, setBusy] = useState(false);
    const [pop, setPop] = useState(false);

    const following = isFollowing === true;

    // Fonction d'envoi de notification vers /api/social (web + application native)
    const sendNotification = async (interactionType, eventId = null) => {
      if (!post?.id || !isValidAuthUserId(user_id)) return;
      try {
        await callSocial("notify_interaction", {
          content_type: "post",
          interaction_type: interactionType,
          target_id: post.id,
          ...(eventId ? { event_id: eventId } : {}),
        });
      } catch (err) {
        console.warn("[post-notification]", err);
      }
    };

    const interactionReaction = interaction?.reaction || null;
    const interactionReactionCount = Number(interaction?.reactionCount) || 0;
    const interactionSaved = Boolean(interaction?.saved);
    const interactionShareCount = Number(interaction?.shareCount) || 0;

    useEffect(() => {
      setReaction(interactionReaction);
      setReactionCount(interactionReactionCount);
      setSaved(interactionSaved);
      setShareCount(interactionShareCount);
    }, [interactionReaction, interactionReactionCount, interactionSaved, interactionShareCount]);

    useEffect(() => {
      if (interactionSaved && isValidAuthUserId(user_id)) {
        void cacheSavedPublication(user_id, post).catch(() => {});
      }
      // Recopie seulement si le contenu change, pas à chaque compteur.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [interactionSaved, post?.id, post?.text, post?.updated_at, user_id]);

    const current = useMemo(
      () => REACTIONS.find((item) => item.id === reaction),
      [reaction]
    );

    const chooseReaction = async (value) => {
      if (!isValidAuthUserId(user_id)) {
        showToast("Connectez-vous pour réagir", "info");
        return;
      }

      if (!post?.id || busy) return;

      const isUnlike = reaction === "like" && value === "like";
      if (!isUnlike) {
        const limit = checkRateLimit("like", { max: 30, windowMs: 60_000 });
        if (!limit.allowed) {
          showToast(rateLimitMessage(limit.retryAfterSec), "error");
          return;
        }
      }

      setBusy(true);
      setPop(true);

      try {
        if (reaction === "like" && value === "like") {
          const result = await runOrEnqueue("unlike_post", { post_id: post.id });
          if (result?.offline) {
            showToast("Retrait du j'aime — sync au retour du réseau", "info");
          }
          setReaction(null);
          setReactionCount((count) => Math.max(0, count - 1));
          onInteraction?.(post.id, { reaction: null }, -1, user_id);
          return;
        }

        const result = await runOrEnqueue("like_post", { post_id: post.id });
        if (result?.offline) {
          showToast("J'aime enregistré — sync au retour du réseau", "info");
        } else {
          void sendNotification("like"); // sans bloquer le bouton
          void recordFeedEvent(post.id, "like");
        }

        setReaction("like");
        setReactionCount((count) => count + 1);
        onLiked?.(post.id);
        onInteraction?.(post.id, { reaction: "like" }, 1, user_id);
      } catch (error) {
        console.error("[BAARO] Erreur enregistrement like :", error);
        showToast("Impossible d’enregistrer la réaction", "error");
      } finally {
        setBusy(false);
        setTimeout(() => setPop(false), 300);
      }
    };

    useEffect(() => {
      if (!post?.id) return undefined;
      const handleDoubleLike = (event) => {
        if (event.detail?.postId !== post.id || reaction === "like") return;
        void chooseReaction("like");
      };
      window.addEventListener("baaro:double-like", handleDoubleLike);
      return () => window.removeEventListener("baaro:double-like", handleDoubleLike);
    }, [post?.id, reaction, chooseReaction]);

    const bookmark = async () => {
      if (!isValidAuthUserId(user_id)) {
        showToast("Connectez-vous pour enregistrer", "info");
        return;
      }

      if (!post?.id || busy) return;

      let collection = null;
      if (!saved) {
        const answer = window.prompt("Classer dans un thème (optionnel)", "");
        if (answer === null) return; // « Annuler » n'enregistre rien
        collection = answer.trim().slice(0, 60) || null;
      }

      setBusy(true);

      try {
        if (saved) {
          const { error } = await supabase
            .from("post_bookmarks")
            .delete()
            .eq("post_id", post.id)
            .eq("user_id", user_id);

          if (error) throw error;

          setSaved(false);
          onInteraction?.(post.id, { saved: false }, 0, user_id);
          void removeCachedPublication(user_id, post.id).catch(() => {});
        } else {
          const { error } = await supabase
            .from("post_bookmarks")
            .upsert(
              { post_id: post.id, user_id, collection },
              { onConflict: "post_id,user_id", ignoreDuplicates: true }
            );

          if (error) throw error;

          setSaved(true);
          onInteraction?.(post.id, { saved: true }, 0, user_id);
          onSaved?.(post.id);
          showToast("Favori enregistré. Préparation de sa copie hors ligne…", "info");
          void cacheSavedPublication(user_id, post)
            .then((result) => {
              if (!result.saved) {
                showToast("Favori conservé, mais la publication dépasse la limite du cache. Augmente la limite dans Hors-ligne.", "info");
              } else if (result.skippedPhotos) {
                showToast(`Publication mise en cache ; ${result.cachedPhotos} photo(s) téléchargée(s), ${result.skippedPhotos} ignorée(s) (réseau, format ou limite).`, "info");
              } else if (!result.cachedPhotos) {
                showToast("Publication enregistrée hors ligne ; aucune photo associée.", "success");
              } else {
                showToast(`Publication et ${result.cachedPhotos} photo(s) enregistrées hors ligne.`, "success");
              }
            })
            .catch((cacheError) => showToast(userError(cacheError, "Favori enregistré, mais le cache hors ligne a échoué."), "info"));
        }
      } catch (error) {
        console.error("[BAARO] Erreur favori :", error);
        showToast("Impossible de modifier le favori", "error");
      } finally {
        setBusy(false);
      }
    };

    const share = async () => {
      if (!post?.id || busy) return;

      if (typeof window === "undefined") {
        showToast("Partage indisponible sur cet appareil", "error");
        return;
      }

      setBusy(true);

      try {
        const shareOrigin = Capacitor.isNativePlatform()
          ? import.meta.env.VITE_PUBLIC_APP_URL || API_BASE || "https://baaro-xi.vercel.app"
          : window.location.origin;
        const shareUrl = postShareUrl(shareOrigin, post.id);
        let channelName = "copy";
        let shared = false;

        if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
          try {
            await navigator.share({
              title: "BAARO",
              text: post?.text?.slice(0, 120) || "Publication BAARO",
              url: shareUrl,
            });

            channelName = "native";
            shared = true;
          } catch (error) {
            if (error?.name === "AbortError") return;

            console.warn("[BAARO] Partage natif indisponible :", error);
          }
        }

        if (!shared) {
          if (
            typeof navigator !== "undefined" &&
            navigator.clipboard &&
            typeof navigator.clipboard.writeText === "function"
          ) {
            await navigator.clipboard.writeText(shareUrl);
            showToast("Lien copié dans le presse-papiers !", "success");
            shared = true;
          } else {
            showToast(
              "Le partage et la copie du lien ne sont pas disponibles dans ce navigateur.",
              "error"
            );
            return;
          }
        }

        if (isValidAuthUserId(user_id)) {
          // Le compteur reflète uniquement les partages réellement enregistrés.
          const { data: share, error } = await supabase
            .from("post_shares")
            .insert({
              post_id: post.id,
              user_id,
              channel: channelName,
            })
            .select("id")
            .single();

          if (error) {
            console.warn("[BAARO] Suivi du partage impossible :", error);
          } else if (share?.id) {
            setShareCount((count) => count + 1);
            onInteraction?.(post.id, { shareCount: shareCount + 1 }, 0, user_id);
            onShared?.(post.id);
            await sendNotification("share", share.id);
          }
        }
      } catch (error) {
        console.error("[BAARO] Erreur partage :", error);
        showToast("Impossible de partager cette publication", "error");
      } finally {
        setBusy(false);
      }
    };

    const follow = async () => {
      if (!isValidAuthUserId(user_id)) {
        showToast("Connectez-vous pour suivre", "info");
        return;
      }

      const target = post?.author_id;

      if (
        !target ||
        user_id === target ||
        busy ||
        isFollowing === null ||
        followInFlight.has(target)
      ) {
        return;
      }

      followInFlight.add(target);
      setBusy(true);

      const wantFollow = !following;

      // Affichage immédiat sur TOUTES les publications de cet auteur.
      onFollowChange?.(target, wantFollow);

      try {
        // Relit l'état réel en base : jamais de bascule à l'aveugle.
        const result = await applyFollow(user_id, target, wantFollow);

        onFollowChange?.(target, result.following);

        if (!result.changed) {
          showToast(
            wantFollow
              ? result.following ? "Vous suivez déjà ce compte" : "Demande d'ami déjà en attente"
              : "Vous ne suiviez déjà plus ce compte",
            "info"
          );
          return;
        }

        showToast(
          result.following
            ? "Vous suivez maintenant ce compte"
            : "Vous ne suivez plus ce compte",
          "success"
        );

        // L'abonnement est notifié par la base (trigger on_follow_created).
      } catch (error) {
        console.error("[BAARO] Erreur abonnement :", error);

        if (isTransientOfflineError(error)) {
          try {
            const queued = await runOrEnqueue(wantFollow ? "follow_user" : "unfollow_user", { followed_id: target });
            if (queued.ok) {
              showToast(queued.queued ? "Suivi enregistré — synchronisation au retour du réseau." : "Suivi mis à jour.", queued.queued ? "info" : "success");
              return;
            }
          } catch (queueError) {
            error = queueError;
          }
        }

        // Retour à l'état d'avant le clic.
        onFollowChange?.(target, isFollowing === true);

        showToast(
          error?.message === "FRIEND_RELATION_EXISTS" ? friendError(error) :
          error?.message === "SOCIAL_RATE_LIMIT"
            ? "Vous suivez trop de comptes d'affilée. Réessayez dans un instant."
            : friendError(error),
          "error"
        );
      } finally {
        followInFlight.delete(target);
        setBusy(false);
      }
    };

    return (
      <div className="flex w-full flex-col gap-2 pt-1 sm:flex-row sm:items-center sm:justify-between">
        {post?.author_id && post.author_id !== user_id && !post.is_shadow ? (
          <button
            type="button"
            onClick={follow}
            disabled={busy || isFollowing === null}
            className="flex items-center justify-center gap-1 px-4 py-2.5 min-h-12 rounded-xl text-sm font-bold border transition-all active:scale-95 disabled:opacity-50"
            style={{
              borderColor: following ? COLORS.borderTeal : COLORS.border,
              color: following ? COLORS.teal : COLORS.muted,
              background: COLORS.surface2,
            }}
          >
            {following ? <Check size={20} /> : <UserPlus size={20} />}
            <span>{following ? t("feed2.followed", "Suivi") : t("feed2.follow", "Suivre")}</span>
          </button>
        ) : (
          <div />
        )}

        <div className="grid w-full grid-cols-3 gap-1.5 sm:w-auto sm:flex sm:items-center sm:gap-2">
          <button
            type="button"
            onClick={() => chooseReaction("like")}
            disabled={busy}
            aria-pressed={reaction === "like"}
            aria-label={reaction === "like" ? t("feed2.unlike", "Retirer mon J’aime") : t("feed2.like", "J’aime")}
            className="flex min-w-0 items-center justify-center gap-1.5 rounded-xl border px-2 py-3 text-sm font-semibold min-h-12 transition-all active:scale-95 disabled:opacity-50 sm:px-3"
            style={{
              borderColor: COLORS.border,
              color: current ? COLORS.ivory : COLORS.muted,
              background: COLORS.surface2,
            }}
          >
            <span
              className={`inline-block transition-transform duration-300 ${
                pop ? "like-explode" : reaction === "like" ? "scale-125" : "scale-100"
              }`}
            >
              {current?.label || "♥"}
            </span>

            <span
              className={`transition-all duration-300 ${
                pop ? "scale-110 font-bold" : reaction === "like" ? "font-bold" : "scale-100"
              }`}
            >
              {reactionCount || t("feed2.like", "J’aime")}
            </span>
          </button>

          <button
            type="button"
            onClick={bookmark}
            disabled={busy}
            aria-label={saved ? t("feed2.unsave", "Retirer des favoris") : t("feed2.save", "Enregistrer")}
            className="flex min-w-0 items-center justify-center gap-1.5 rounded-xl border px-2 py-3 text-sm font-semibold min-h-12 transition-all active:scale-95 disabled:opacity-50 sm:px-3"
            style={{
              borderColor: COLORS.border,
              color: saved ? COLORS.gold : COLORS.muted,
              background: COLORS.surface2,
            }}
          >
            <Bookmark size={20} fill={saved ? "currentColor" : "none"} />
            <span>
              {saved ? t("feed2.saved", "Enregistré") : t("feed2.fav", "Favori")}
            </span>
          </button>

          <button
            type="button"
            onClick={share}
            disabled={busy}
            aria-label={t("feed2.share_post", "Partager cette publication")}
            className="flex min-w-0 items-center justify-center gap-1.5 rounded-xl border px-2 py-3 text-sm font-semibold min-h-12 transition-all active:scale-95 disabled:opacity-50 sm:px-3"
            style={{
              borderColor: COLORS.border,
              color: COLORS.muted,
              background: COLORS.surface2,
            }}
          >
            <Share2 size={20} />
            <span>{shareCount > 0 ? shareCount : t("feed2.share", "Partager")}</span>
          </button>
        </div>
      </div>
    );
  }
);

/* =========================================================
   3. SOCIAL SUGGESTIONS (Suggestions de comptes)
   ---------------------------------------------------------
   Props d'abonnement (fournies par FeedTab) :
   - followingIds : Set des comptes déjà suivis (ils disparaissent des suggestions)
   - onFollowChange(authorId, estAbonné)
   ========================================================= */

export const SocialSuggestions = memo(
  function SocialSuggestions({
    user_id,
    onOpenProfile,
    followingIds = null,
    onFollowChange,
  }) {
    const { showToast } = useToast();

    const [items, setItems] = useState([]);
    const [busyId, setBusyId] = useState(null);
    const [followedIds, setFollowedIds] = useState(() => new Set());
    const [suggestionsError, setSuggestionsError] = useState(false);
    const [retrySuggestions, setRetrySuggestions] = useState(0);
    const suggestionsRequestRef = useRef(0);

    useEffect(() => {
      setFollowedIds(new Set());
      setItems([]);
      setSuggestionsError(false);
    }, [user_id]);

    const loadSuggestions = useCallback(async () => {
      const requestId = ++suggestionsRequestRef.current;
      if (!isValidAuthUserId(user_id)) {
        setItems([]);
        setSuggestionsError(false);
        return;
      }

      try {
        const { data, error } = await supabase.rpc("get_social_suggestions", {
          p_limit: 12,
        });

        if (error) throw error;
        if (requestId !== suggestionsRequestRef.current) return;

        setItems(Array.isArray(data) ? data : []);
        setSuggestionsError(false);
      } catch (error) {
        if (requestId !== suggestionsRequestRef.current) return;
        console.error("[BAARO] Erreur chargement suggestions :", error);
        setSuggestionsError(true);
      }
    }, [user_id]);

    useEffect(() => {
      loadSuggestions();
      return () => { suggestionsRequestRef.current += 1; };
    }, [loadSuggestions, retrySuggestions]);
    useRelationChange(loadSuggestions);

    const follow = async (item) => {
      const target = item?.id;

      if (
        !isValidAuthUserId(user_id) ||
        !isValidAuthUserId(target) ||
        target === user_id
      ) {
        return;
      }

      if (busyId || followInFlight.has(target)) return;

      followInFlight.add(target);
      setBusyId(target);

      try {
        // Lecture fraîche + abonnement idempotent (plus de double bascule).
        const result = await applyFollow(user_id, target, true);

        onFollowChange?.(target, result.following);

        // Retirer immédiatement le compte suivi de la liste des suggestions.
        setFollowedIds((current) => new Set(current).add(target));
        showToast(
          result.changed ? "Vous suivez maintenant ce compte" : "Vous suivez déjà ce compte",
          result.changed ? "success" : "info"
        );

      } catch (error) {
        console.error("[BAARO] Erreur suggestion follow :", error);

        showToast(
          error?.message === "SOCIAL_RATE_LIMIT"
            ? "Vous suivez trop de comptes d'affilée. Réessayez dans un instant."
            : friendError(error),
          "error"
        );
      } finally {
        followInFlight.delete(target);
        setBusyId(null);
      }
    };

    // Les comptes déjà suivis (depuis une publication ou ailleurs) ne sont plus proposés.
    const visibleItems = useMemo(
      () =>
        followingIds
          ? items.filter((entry) => !followedIds.has(entry.id) && !followingIds.has(entry.id))
          : items.filter((entry) => !followedIds.has(entry.id)),
      [items, followingIds, followedIds]
    );

    if (!visibleItems.length && !suggestionsError) return null;

    return (
      <section
        className="glass-card rounded-2xl p-4 border !border-baaro-border"
      >
        <div className="flex items-center gap-2 mb-3">
          <Zap size={16} className="!text-baaro-gold" />

          <h3 className="font-bold text-sm !text-baaro-ivory" >
            Comptes à découvrir
          </h3>
        </div>

        {suggestionsError && (
          <div className="flex items-center justify-between gap-3 rounded-xl bg-white/5 p-3">
            <p className="text-xs text-white/70">
              Suggestions temporairement indisponibles.
            </p>
            <button
              type="button"
              onClick={() => setRetrySuggestions((value) => value + 1)}
              className="shrink-0 rounded-lg bg-white/10 px-3 py-2 text-xs font-bold"
            >
              Réessayer
            </button>
          </div>
        )}

        <div className="flex gap-3 overflow-x-auto pb-1">
          {visibleItems.map((item) => (
            <div
              key={item.id}
              className="min-w-[160px] rounded-xl border p-3 transition-all hover:border-amber-400/50"
              style={{
                borderColor: COLORS.border,
                background: COLORS.surface,
              }}
            >
              <button
                type="button"
                onClick={() => onOpenProfile?.(item.id)}
                className="flex items-center gap-2 text-left w-full"
              >
                <div
                  className="w-9 h-9 rounded-full overflow-hidden border flex items-center justify-center shrink-0 !border-baaro-border-gold"
                >
                  {item.avatar_url ? (
                    <img
                      src={item.avatar_url}
                      alt=""
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="!text-baaro-gold">
                      {(item.full_name || item.display_name || "?").charAt(0)}
                    </span>
                  )}
                </div>

                <div className="min-w-0">
                  <p
                    className="font-semibold text-xs truncate !text-baaro-ivory"
                  >
                    {item.full_name || item.display_name || "Membre"}
                  </p>

                  <p
                    className="text-[11px] truncate !text-baaro-muted"
                  >
                    {item.mutual_count > 0
                      ? `${item.mutual_count} ami${item.mutual_count > 1 ? "s" : ""} en commun`
                      : (item.handle || "")}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => follow(item)}
                disabled={busyId !== null || followedIds.has(item.id)}
                className="mt-2 w-full rounded-lg py-1.5 text-[12px] font-bold transition-all active:scale-95 disabled:opacity-50"
                style={
                  followedIds.has(item.id)
                    ? { background: COLORS.surface2, color: COLORS.muted, border: `1px solid ${COLORS.border}` }
                    : { background: COLORS.gold, color: COLORS.bg }
                }
              >
                {busyId === item.id ? "…" : followedIds.has(item.id) ? "Suivi" : "Suivre"}
              </button>
            </div>
          ))}
        </div>
      </section>
    );
  }
);
