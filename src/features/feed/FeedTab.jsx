import { userError } from "../../lib/userError.js";
import SponsoredPosts from "../economy/SponsoredPosts.jsx";
import AdSlot from "../economy/AdSlot.jsx";
import { payCheckout } from "../../lib/payCheckout.js";
import { Fragment, useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from "react";
import { useRelationChange } from "../friends/relationEvents.js";
import {
  Bell,
  X,
  Trash2,
  MoreHorizontal,
  Image as ImageIcon,
  Send,
  Sparkles,
  Pencil,
  Flag,
  MessageCircle,
  Quote,
  Eye,
  EyeOff,
  UserX,
  Repeat2,
  Mic,
  Square,
  Shield,
  ChevronLeft,
  ChevronRight,
  Pin,
  Play,
  Pause,
  Volume2,
  Heart,
} from "lucide-react";
import { createPortal } from "react-dom";
import { Capacitor } from "@capacitor/core";
import { TextToSpeech } from "@capacitor-community/text-to-speech";
import { API_BASE } from "@/config.js";

import { COLORS } from "@/theme.js";
import { useToast } from "@/components/ToastContext.jsx";
import { supabase } from "@/supabaseClient.js";
import { handleDbError } from "@/lib/dbErrors.js";
import { discardUploadedMedia, uploadExternalMedia } from "@/lib/externalMedia.js";
import { avatarUrl } from "@/lib/mediaUrl.js";
import { baaroLogo } from "@/features/videos/constants.js";
import { insertStory } from "@/features/stories/api/storiesApi.js";
import { callSocial } from "@/lib/notifyInteraction.js";
import { FEED_REFRESH_EVENT } from "@/lib/feedTabRefresh.jsx";
import { postShareUrl } from "@/lib/shareLinks.js";
import { useCursorFeed } from "@/hooks/useCursorFeed.js";
import { useFeedInteractions } from "@/lib/feedInteractions.js";
import { useFeedHidden } from "@/lib/useFeedHidden.js";
import { recordFeedEvent } from "@/lib/feedEvents.js";
import { getCachedSavedPublications, releaseCachedSavedPublicationUrls, resumeOfflinePhotoDownloads } from "@/lib/offlineContentCache.js";
import { getSecureItem, setSecureItem } from "@/lib/messageOutbox.js";

import { PollCard, SocialPostEnhancements, SocialSuggestions } from "./SocialEnhancements.jsx";
import RichTextComposer from "@/components/RichTextComposer.jsx";
import { RichTextRenderer } from "@/components/RichTextRenderer.jsx";
import { EngagementList } from "@/components/EngagementList.jsx";
import { TipButton } from "@/components/TipButton.jsx";
import { AskAiButton } from "@/components/AskAiButton.jsx";
import { TranslateButton } from "@/components/TranslateButton.jsx";
import { orderThreads } from "@/lib/commentThreads.js";
import { useCommentLikes } from "@/lib/useCommentLikes.js";
import CommentActions from "@/components/CommentActions.jsx";
import CommentText from "@/components/CommentText.jsx";
import MentionSuggestions from "@/components/MentionSuggestions.jsx";
import { ImageTranslateControls } from "@/components/ImageTranslateControls.jsx";
import { VideoTranslateControls } from "@/components/VideoTranslateControls.jsx";
import { GuestBanner } from "@/components/GuestBanner.jsx";
import StoriesRail from "./StoriesRail.jsx";
import VideoSuggestions from "./VideoSuggestions.jsx";
import FeedSearch from "./FeedSearch.jsx";
import PostQueue, { toLocalInput } from "./PostQueue.jsx";
import { FloatingCreateButton } from "@/components/FloatingCreateButton.jsx";
import { LazyImage, LazyVideo } from "@/components/LazyMedia.jsx";
import CreateHub from "@/features/create/CreateHub.jsx";
import { StoryComposer } from "@/features/stories/components/StoryComposer.jsx";
import { useStoryComposer } from "@/features/stories/hooks/useStoryComposer.js";
import { useMyProducts } from "@/features/stories/hooks/useMyProducts.js";
import { useCartQuantities } from "@/features/stories/hooks/useCartQuantities.js";
import { COUNTRIES, PRIORITY_COUNTRIES } from "@/features/settings/constants.ts";
import { useTranslation } from "react-i18next";

const MAX_MEDIA_BYTES = 50 * 1024 * 1024;
const MAX_IMAGE_SOURCE_BYTES = 150 * 1024 * 1024;
const MAX_MEDIA_COUNT = 10;
const STORY_DURATION_MS = 24 * 60 * 60 * 1000;
const COMMENT_MAX_RECORDING_MS = 2 * 60 * 1000;

function postRequestFingerprint(value) {
  const input = JSON.stringify(value);
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b ^ code, 0x85ebca6b);
  }
  return `${(a >>> 0).toString(16)}${(b >>> 0).toString(16)}`;
}

function newPostRequestId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

const VOICE_PREFIX = "[vocal]";
const EMPTY_REC = { postId: null, recording: false, blob: null, url: null };
const COUNTRY_BY_FLAG = new Map(COUNTRIES.map((country) => [country.flag, country]));
const POST_LANGUAGE_OPTIONS = [
  ["fr", "Français"], ["en", "English"], ["bm", "Bamanan (Bambara)"],
  ["wo", "Wolof"], ["ar", "العربية"], ["other", "Autre / non détectée"],
];
const SPEECH_LOCALES = { fr: "fr-FR", en: "en-US", bm: "bm-ML", wo: "wo-SN", ar: "ar" };
let activePostSpeechStop = null;

function detectPostLanguage(value) {
  const text = String(value || "").replace(/https?:\/\/\S+/gi, " ").toLowerCase();
  if (!text.trim()) return "other";
  if (/[\u0600-\u06ff]/u.test(text)) return "ar";
  const normalized = text.normalize("NFC");
  const groups = {
    fr: [/\b(le|la|les|des|une|pour|avec|dans|est|sont|que|qui|pas|sur|nous|vous|mon|ma|merci)\b/giu],
    en: [/\b(the|and|for|with|this|that|you|your|are|was|have|from|not|thanks|hello)\b/giu],
    bm: [/\b(aw ni ce|i ni ce|a ka|n b[’']a|b[ɛe]ɛ|k[ɛe]l[ɛe]|an b[ɛe])\b/giu],
    wo: [/\b(naka nga def|j[ëe]r[ëe]j[ëe]f|sama|d[ëe]gg|na nga|ñu ngi|waaw|déedéet)\b/giu],
  };
  const score = Object.fromEntries(Object.entries(groups).map(([language, patterns]) => [
    language,
    patterns.reduce((sum, pattern) => sum + [...normalized.matchAll(pattern)].length, 0),
  ]));
  const winner = Object.entries(score).sort((a, b) => b[1] - a[1])[0];
  return winner?.[1] > 0 ? winner[0] : "other";
}

function pickCommentRecorderMime() {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported?.(type)) || "";
}

function audioFileExtension(mime) {
  const value = String(mime || "").toLowerCase();
  if (value.includes("ogg")) return "ogg";
  if (value.includes("mp4") || value.includes("m4a")) return "m4a";
  if (value.includes("mpeg") || value.includes("mp3")) return "mp3";
  return "webm";
}

const FEED_TABS = [
  ["foryou", "Pour toi"],
  ["following", "Suivis"],
];

const REPORT_REASONS = [
  "Spam ou arnaque",
  "Harcèlement ou haine",
  "Contenu inapproprié",
  "Fausse information",
  "Autre",
];

function formatDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  const now = new Date();
  const diffInSeconds = Math.floor((now - date) / 1000);

  if (diffInSeconds < 60) return "À l'instant";
  if (diffInSeconds < 3600) return `${Math.floor(diffInSeconds / 60)} min`;
  if (diffInSeconds < 86400) return `${Math.floor(diffInSeconds / 3600)} h`;

  return date.toLocaleDateString("fr-FR", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function detectKind(url, type) {
  const normalizedType = String(type || "").toLowerCase().split("/", 1)[0];
  if (normalizedType === "video" || normalizedType === "audio" || normalizedType === "image") return normalizedType;
  if (/\.(mp4|m4v|mov|webm|3gp|3g2|mkv|avi)(?:$|[?#])/i.test(url || "")) return "video";
  if (/\.(mp3|wav|m4a|aac|ogg|flac)(?:$|[?#])/i.test(url || "")) return "audio";
  return "image";
}

function getPostMedia(post) {
  if (Array.isArray(post.media_urls) && post.media_urls.length > 0) {
    return post.media_urls
      .filter((m) => m?.url)
      .map((m) => ({ ...m, url: m.url, type: detectKind(m.url, m.type) }));
  }
  if (post.media_url) {
    return [{ url: post.media_url, type: detectKind(post.media_url, post.media_type) }];
  }
  return [];
}

function formatPost(post) {
  const shadow = post.is_shadow === true;
  const profile = shadow ? {} : post.profiles || {};
  const rawHandle = profile.handle || "membre";
  const cleanHandle = rawHandle.startsWith("@") ? rawHandle : `@${rawHandle}`;

  return {
    id: post.id,
    author_id: post.author_id,
    audience: post.audience || "public",
    is_shadow: post.is_shadow === true,
    shadow_village: post.shadow_village || "",
    text: post.text,
    media_url: post.media_url,
    media_type: post.media_type,
    media_urls: post.media_urls,
    updated_at: post.updated_at,
    is_pinned: post.is_pinned === true,
    created_at: post.created_at,
    likes_count: post.likes_count || 0,
    likes: post.likes_count || 0,
    reposts_count: post.reposts_count || 0,
    comments_count: post.comments_count || 0,
    views_count: post.views_count || 0,
    display_name: shadow ? "Ombre" : profile.display_name || "Membre BAARO",
    handle: shadow ? post.shadow_village || "" : cleanHandle,
    flag: shadow ? "" : profile.flag || "🌍",
    avatar: profile.avatar_url || "",
  };
}

function hasDraftContent(draft) {
  return Boolean(draft.text?.trim() || draft.mood || draft.isShadow || draft.shadowVillage || draft.pollData?.question);
}

function draftSignature(draft) {
  return JSON.stringify([draft.text || "", draft.mood || "", Boolean(draft.isShadow), draft.shadowVillage || "", draft.pollData || null]);
}

function parseComment(text) {
  const raw = typeof text === "string" ? text : "";
  if (!raw.startsWith(VOICE_PREFIX)) return { voiceUrl: null, caption: raw };
  const [candidate, ...rest] = raw.slice(VOICE_PREFIX.length).split("\n");
  try {
    const voiceUrl = new URL(candidate.trim());
    if (!["http:", "https:"].includes(voiceUrl.protocol)) throw new Error("unsupported audio URL");
    return { voiceUrl: voiceUrl.href, caption: rest.join("\n").trim() };
  } catch {
    return { voiceUrl: null, caption: raw };
  }
}

/** Notification d'interaction (commentaire, etc.) via /api/social */
async function notifyPost(post, userId, interactionType, eventId = null) {
  if (!post?.id || !post?.author_id || !userId || post.author_id === userId) return;
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.access_token) return;

    await fetch(`${API_BASE}/api/social`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({
        action: "notify_interaction",
        content_type: "post",
        interaction_type: interactionType,
        target_id: post.id,
        recipient_id: post.author_id,
        ...(eventId ? { event_id: eventId } : {}),
      }),
    });
  } catch (err) {
    console.warn("[post-notification]", err);
  }
}

/** Crée le sondage (tables polls + poll_options) rattaché à un post */
async function createPollForPost(postId, question, options) {
  const { data: poll, error: pollErr } = await supabase
    .from("polls")
    .insert({ post_id: postId, question })
    .select("id")
    .single();
  if (pollErr) throw pollErr;

  const rows = options.map((text, i) => ({
    poll_id: poll.id,
    option_text: text,
    position: i,
  }));

  const { error: optErr } = await supabase.from("poll_options").insert(rows);
  if (optErr) {
    await supabase.from("polls").delete().eq("id", poll.id);
    throw optErr;
  }
}

/** Viewer plein écran un-à-un (swipe + flèches) */
function MediaViewer({ items, startIndex = 0, onClose }) {
  const { t: tr } = useTranslation();
  const [index, setIndex] = useState(startIndex);
  const videoRef = useRef(null);
  const [scale, setScale] = useState(1);
  const touchStartX = useRef(null);
  const pinchRef = useRef(null);
  const wasPinchingRef = useRef(false);
  const current = items[index];

  const goPrev = useCallback(() => {
    setScale(1);
    setIndex((i) => (i > 0 ? i - 1 : items.length - 1));
  }, [items.length]);

  const goNext = useCallback(() => {
    setScale(1);
    setIndex((i) => (i < items.length - 1 ? i + 1 : 0));
  }, [items.length]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowLeft") goPrev();
      if (e.key === "ArrowRight") goNext();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, goPrev, goNext]);

  useEffect(() => {
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, []);

  const onTouchStart = (e) => {
    if (e.touches.length === 2) {
      const [first, second] = e.touches;
      const distance = Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY);
      pinchRef.current = { distance, scale };
      wasPinchingRef.current = true;
      touchStartX.current = null;
      return;
    }
    touchStartX.current = e.touches[0].clientX;
  };

  const onTouchMove = (e) => {
    if (e.touches.length !== 2 || !pinchRef.current) return;
    e.preventDefault();
    const [first, second] = e.touches;
    const distance = Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY);
    setScale(Math.max(1, Math.min(4, pinchRef.current.scale * distance / pinchRef.current.distance)));
  };

  const onTouchEnd = (e) => {
    if (wasPinchingRef.current) {
      if (e.touches.length < 2) pinchRef.current = null;
      if (e.touches.length === 0) wasPinchingRef.current = false;
      touchStartX.current = null;
      return;
    }
    if (touchStartX.current == null) return;
    if (scale > 1) {
      touchStartX.current = null;
      return;
    }
    const delta = e.changedTouches[0].clientX - touchStartX.current;
    if (Math.abs(delta) > 50) {
      if (delta > 0) goPrev();
      else goNext();
    }
    touchStartX.current = null;
  };

  if (!current) return null;

  return createPortal(
    <div role="presentation" className="fixed inset-0 z-[100] bg-black/95 flex flex-col" onClick={onClose}>
      <div role="presentation" className="flex items-center justify-between p-3 shrink-0" onClick={(e) => e.stopPropagation()}>
        <span className="text-white/80 text-sm font-medium">
          {index + 1} / {items.length}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="p-2 rounded-full bg-white/10 text-white hover:bg-white/20"
          aria-label={tr('ui.fermer')}
        >
          <X size={22} />
        </button>
      </div>

      <div
        className="flex-1 relative flex items-center justify-center min-h-0"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        style={{ touchAction: current.type === "video" ? "pan-y" : "none" }}
      >
        {current.type === "video" ? (
          <>
            <video
              key={current.url}
              ref={videoRef}
              src={current.url}
              controls
              autoPlay
              playsInline
              className="max-w-full max-h-full object-contain"
              style={{ transform: `scale(${scale})`, transition: scale === 1 ? "transform 180ms ease-out" : "none" }}
            />
            <div role="presentation" className="absolute bottom-3 left-3 z-30" onClick={(e) => e.stopPropagation()}>
              <VideoTranslateControls mediaUrl={current.url} videoRef={videoRef} />
            </div>
          </>
        ) : (
          <img
            key={current.url}
            src={current.url}
            alt=""
            className="max-w-full max-h-full object-contain select-none"
            draggable={false}
            style={{ transform: `scale(${scale})`, transition: scale === 1 ? "transform 180ms ease-out" : "none" }}
          />
        )}

        {current.type === "image" && (
          <ImageTranslateControls mediaUrl={current.url} />
        )}

        {items.length > 1 && (
          <>
            <button
              type="button"
              onClick={goPrev}
              className="absolute left-2 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-black/50 text-white hover:bg-black/70 active:scale-95"
              aria-label={tr('ui.precedent')}
            >
              <ChevronLeft size={28} />
            </button>
            <button
              type="button"
              onClick={goNext}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-black/50 text-white hover:bg-black/70 active:scale-95"
              aria-label={tr('ui.suivant')}
            >
              <ChevronRight size={28} />
            </button>
          </>
        )}
      </div>

      {items.length > 1 && (
        <div role="presentation" className="flex justify-center gap-1.5 py-3 shrink-0" onClick={(e) => e.stopPropagation()}>
          {items.map((_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => { setScale(1); setIndex(i); }}
              className={`w-2 h-2 rounded-full transition-colors ${
                i === index ? "bg-white" : "bg-white/30"
              }`}
              aria-label={`Image ${i + 1}`}
            />
          ))}
        </div>
      )}
    </div>,
    document.body
  );
}

function useFeedDialogAccessibility(open, { dialogRef, initialFocusRef, triggerRef, onClose }) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open || typeof document === "undefined") return undefined;
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    const controls = () => [...dialog.querySelectorAll(
      'button:not([disabled]), input:not([disabled]):not([type="radio"]), input[type="radio"]:checked, textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )].filter((element) => element.getAttribute("aria-hidden") !== "true");
    const list = controls();
    (initialFocusRef.current || list[0] || dialog).focus();
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current?.();
        return;
      }
      if (event.key !== "Tab") return;
      const currentControls = controls();
      if (!currentControls.length) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = currentControls[0];
      const last = currentControls[currentControls.length - 1];
      if (!dialog.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (triggerRef.current?.isConnected) triggerRef.current.focus();
      triggerRef.current = null;
    };
  }, [open, dialogRef, initialFocusRef, triggerRef]);
}

async function buildAudioWaveform(blob, bars = 48) {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass || !blob) return null;
  const context = new AudioContextClass();
  try {
    const decoded = await context.decodeAudioData(await blob.arrayBuffer());
    const channel = decoded.getChannelData(0);
    const peaks = Array.from({ length: bars }, (_, index) => {
      const start = Math.floor((index * channel.length) / bars);
      const end = Math.max(start + 1, Math.floor(((index + 1) * channel.length) / bars));
      let peak = 0;
      for (let sample = start; sample < end; sample += 1) {
        peak = Math.max(peak, Math.abs(channel[sample] || 0));
      }
      return Math.round(peak * 1000) / 1000;
    });
    const ceiling = Math.max(...peaks, 0.01);
    return {
      waveform: peaks.map((peak) => Math.max(0.08, peak / ceiling)),
      duration: decoded.duration,
    };
  } finally {
    await context.close().catch(() => {});
  }
}

function PostSpeechButton({ text, showToast }) {
  const { t: tr } = useTranslation();
  const [speaking, setSpeaking] = useState(false);
  const native = Capacitor.isNativePlatform();
  const stop = useCallback(() => {
    if (native) TextToSpeech.stop().catch(() => {});
    if (typeof window !== "undefined" && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    setSpeaking(false);
    if (activePostSpeechStop === stop) activePostSpeechStop = null;
  }, [native]);
  useEffect(() => () => {
    if (activePostSpeechStop === stop) stop();
  }, [stop]);
  const speak = async () => {
    if (speaking) {
      stop();
      return;
    }
    const clean = String(text || "")
      .replace(/```[\s\S]*?```/g, " bloc de code omis ")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/https?:\/\/\S+/gi, " lien ")
      .replace(/[*#_`~]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!clean) return;
    activePostSpeechStop?.();
    setSpeaking(true);
    const lang = SPEECH_LOCALES[detectPostLanguage(clean)] || document.documentElement.lang || navigator.language || "fr-FR";
    if (native) {
      activePostSpeechStop = stop;
      try {
        await TextToSpeech.speak({ text: clean, lang, rate: 1, pitch: 1, volume: 1, category: "playback", queueStrategy: 0 });
        setSpeaking(false);
        if (activePostSpeechStop === stop) activePostSpeechStop = null;
        return;
      } catch {
        // Certains appareils n'ont pas de voix native pour la langue détectée.
      }
    }
    if (typeof window === "undefined" || !window.speechSynthesis || typeof window.SpeechSynthesisUtterance !== "function") {
      setSpeaking(false);
      activePostSpeechStop = null;
      showToast?.("La lecture vocale n'est pas disponible sur cet appareil", "info");
      return;
    }
    const utterance = new window.SpeechSynthesisUtterance(clean);
    utterance.lang = lang;
    utterance.rate = 1;
    utterance.onend = utterance.onerror = () => {
      setSpeaking(false);
      if (activePostSpeechStop === stop) activePostSpeechStop = null;
    };
    activePostSpeechStop = stop;
    window.speechSynthesis.speak(utterance);
  };
  return (
    <button type="button" onClick={speak} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold border transition hover:bg-white/5 !border-baaro-border" style={{ color: speaking ? COLORS.teal : COLORS.muted }} aria-label={speaking ? tr('ui.arreter_la_lecture_du_post') : tr('ui.ecouter_le_texte_du_post')}>
      <Volume2 size={13} /> {speaking ? tr('ui.arreter') : tr('ui.ecouter')}
    </button>
  );
}

function FeedAudioPlayer({ media }) {
  const { t: tr } = useTranslation();
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(Number(media.duration) || 0);
  const [speed, setSpeed] = useState(1);
  const waveform = Array.isArray(media.waveform) ? media.waveform : [];
  const toggle = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) await audio.play().catch(() => {});
    else audio.pause();
  };
  const seek = (event) => {
    if (!audioRef.current || !duration) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    audioRef.current.currentTime = ratio * duration;
    setCurrent(ratio * duration);
  };
  const cycleSpeed = () => {
    const next = speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1;
    setSpeed(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  };
  const formatTime = (value) => `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, "0")}`;
  const progress = duration ? current / duration : 0;
  return (
    <div className="w-full p-4 flex items-center gap-3 bg-slate-900/50 rounded-xl">
      <audio
        ref={audioRef}
        src={media.url}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setCurrent(0); }}
        onTimeUpdate={(event) => setCurrent(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => {
          const value = event.currentTarget.duration;
          if (Number.isFinite(value)) setDuration(value);
        }}
      />
      <button type="button" onClick={toggle} aria-label={playing ? tr('ui.mettre_en_pause') : tr('ui.lire_le_vocal')} className="p-2 rounded-full bg-teal-500/20 text-teal-300 shrink-0">
        {playing ? <Pause size={18} /> : <Play size={18} />}
      </button>
      <div className="min-w-0 flex-1">
        <p className="text-[12px] font-semibold text-white/80 mb-1">{tr('ui.note_vocale')}</p>
        <div tabIndex={0} className="h-8 flex items-center gap-[2px] cursor-pointer" onClick={seek} onKeyDown={(event) => {
          if (!duration || !audioRef.current) return;
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            const delta = event.key === "ArrowRight" ? 5 : -5;
            audioRef.current.currentTime = Math.max(0, Math.min(duration, current + delta));
          }
        }} role="slider" aria-label={tr('ui.position_du_vocal')} aria-valuemin={0} aria-valuemax={duration} aria-valuenow={current}>
          {waveform.length ? waveform.map((peak, index) => (
            <span key={index} className="flex-1 rounded-full" style={{ height: `${Math.max(12, peak * 100)}%`, background: index / waveform.length <= progress ? COLORS.teal : "rgba(255,255,255,.28)" }} />
          )) : <span className="h-1 w-full rounded-full bg-white/20"><span className="block h-full rounded-full bg-teal-400" style={{ width: `${progress * 100}%` }} /></span>}
        </div>
        <p className="text-[11px] text-white/55">{formatTime(current)} / {formatTime(duration)}</p>
      </div>
      <button type="button" onClick={cycleSpeed} className="rounded-full px-2 py-1 text-[11px] font-bold bg-white/10 text-white">{speed}x</button>
    </div>
  );
}

/** Galerie (carrousel à swipe pour plusieurs médias) + viewer plein écran */
function MediaGallery({ items, onOpen }) {
  const { t: tr } = useTranslation();
  const [viewerIndex, setViewerIndex] = useState(null);
  const [slide, setSlide] = useState(0);

  if (!items.length) return null;

  const visuals = items.filter((m) => m.type !== "audio");
  const audios = items.filter((m) => m.type === "audio");

  const openViewer = (idx) => { onOpen?.(); setViewerIndex(idx); };

  const renderVisual = (m, single, idx) => {
    const cls = single
      ? "w-full max-h-[70vh] cursor-pointer"
      : "absolute inset-0 w-full h-full cursor-pointer";

    return m.type === "video" ? (
      <div className={single ? "relative w-full max-h-[70vh]" : "absolute inset-0"}>
        <LazyVideo
          src={m.url}
          fit={single ? "contain" : "cover"}
          className={`${cls} bg-black`}
          onClick={() => openViewer(idx)}
        />
        <button
          type="button"
          onClick={() => openViewer(idx)}
          aria-label={`Ouvrir la vidéo ${idx + 1} en plein écran`}
          className="absolute left-2 top-2 z-10 rounded-full bg-black/70 px-3 py-1.5 text-xs font-semibold text-white"
        >
          {tr('ui.ouvrir')}
        </button>
      </div>
    ) : (
      <LazyImage
        src={m.url}
        variant={single ? "full" : "feed"}
        fit={single ? "contain" : "cover"}
        className={cls}
        role="button"
        tabIndex={0}
        aria-label={`Ouvrir l’image ${idx + 1} en plein écran`}
        onClick={() => openViewer(idx)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openViewer(idx);
          }
        }}
      />
    );
  };

  return (
    <>
      <div className="flex flex-col gap-2">
        {visuals.length === 1 && (
          <div className="rounded-xl overflow-hidden border bg-black/40">
            {renderVisual(visuals[0], true, 0)}
          </div>
        )}

        {visuals.length > 1 && (
          <div className="relative rounded-xl overflow-hidden border bg-black/40">
            <div
              className="flex overflow-x-auto snap-x snap-mandatory [scrollbar-width:none]"
              onScroll={(e) =>
                setSlide(
                  Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth)
                )
              }
            >
              {visuals.map((m, i) => (
                <div
                  key={`${m.url}-${i}`}
                  className="relative snap-center shrink-0 w-full aspect-[4/5] max-h-[70vh] bg-black"
                >
                  {renderVisual(m, false, i)}
                </div>
              ))}
            </div>
            <span aria-live="polite" aria-atomic="true" className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-black/60 text-white text-[12px]">
              {Math.min(slide + 1, visuals.length)}/{visuals.length}
            </span>
          </div>
        )}

        {audios.map((m, i) => <FeedAudioPlayer key={`${m.url}-${i}`} media={m} />)}
      </div>

      {viewerIndex !== null && (
        <MediaViewer
          items={visuals}
          startIndex={viewerIndex}
          onClose={() => setViewerIndex(null)}
        />
      )}
    </>
  );
}

const COLLAPSED_HEIGHT = 150; // ≈ 6 lignes

/** Texte d'une publication : « Voir plus » si long, mis en valeur si court, #/@ cliquables */
function PostText({ text, translated, hasMedia, onHashtagClick, onMentionClick, onOpen }) {
  const { t: tr } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const boxRef = useRef(null);

  const plain = typeof text === "string" ? text.trim() : "";
  const isStatement =
    !hasMedia &&
    !translated &&
    plain.length > 0 &&
    plain.length <= 140 &&
    !plain.includes("\n");

  const textClass = isStatement
    ? "text-xl font-semibold leading-snug tracking-tight"
    : "text-[15px] leading-[1.65]";

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el || expanded) return undefined;

    const measure = () => setOverflowing(el.scrollHeight > el.clientHeight + 1);
    measure();

    if (typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, translated, expanded]);

  const collapsed = !expanded && overflowing;

  return (
    <div
      className={`text-pretty ${isStatement ? "border-l-2 pl-3" : ""}`}
      style={isStatement ? { borderColor: COLORS.gold } : undefined}
    >
      <div
        ref={boxRef}
        className="overflow-hidden"
        style={{
          maxHeight: expanded ? "none" : COLLAPSED_HEIGHT,
          ...(collapsed
            ? {
                WebkitMaskImage:
                  "linear-gradient(to bottom, #000 70%, transparent 100%)",
                maskImage: "linear-gradient(to bottom, #000 70%, transparent 100%)",
              }
            : null),
        }}
      >
        {translated ? (
          <p
            className={`whitespace-pre-wrap break-words [overflow-wrap:anywhere] ${textClass} !text-baaro-ivory`}
          >
            {translated}
          </p>
        ) : (
          <RichTextRenderer
            content={text}
            className={textClass}
            onHashtagClick={onHashtagClick}
            onMentionClick={onMentionClick}
          />
        )}
      </div>

      {(overflowing || expanded) && (
        <button
          type="button"
          onClick={() => { if (!expanded) onOpen?.(); setExpanded((v) => !v); }}
          className="mt-1.5 text-xs font-semibold active:opacity-70 !text-baaro-gold"
        >
          {expanded ? tr('ui.voir_moins') : tr('ui.voir_plus')}
        </button>
      )}
    </div>
  );
}

export function FeedTab({
  id,
  user_id,
  onOpenProfile,
  onRewardPoints,
  onSaveGuestAccount,
  isCreateOpen,
  setIsCreateOpen,
  isActive = true,
  profilePostsAuthorId = null,
  onExitProfilePosts,
}) {
  const { t: tr } = useTranslation();
  const propUserId = id || user_id || null;
  const { showToast, showPointsReward } = useToast();
  const [currentUserId, setCurrentUserId] = useState(propUserId);
  const authHydrationRef = useRef(0);

  const {
    posts: rawPosts,
    setPosts,
    hasMore,
    loading,
    loadingMore,
    error: feedError,
    reload,
    refreshLatest,
    loadMore,
  } = useCursorFeed({
    authorId: profilePostsAuthorId,
    scopeKey: currentUserId || propUserId || null,
    onError: (error) => handleDbError(error, showToast, "Erreur lors du chargement du fil"),
  });

  const [newPostsCount, setNewPostsCount] = useState(0);
  const [offlineFallback, setOfflineFallback] = useState(false);
  const posts = useMemo(() => rawPosts.map(formatPost), [rawPosts]);
  const newestPostCreatedAt = useMemo(() => {
    let newest = null;
    for (const post of rawPosts) {
      if (post.created_at && (!newest || post.created_at > newest)) newest = post.created_at;
    }
    return newest;
  }, [rawPosts]);
  const [sharedPostId, setSharedPostId] = useState(() =>
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("post")
      : null
  );
  const sharedPostRequestRef = useRef(null);

  useEffect(() => {
    const onSharedLink = (event) => {
      const postId = new URLSearchParams(event.detail?.search || "").get("post");
      if (!postId) return;
      sharedPostRequestRef.current = null;
      setSharedPostId(postId);
    };
    window.addEventListener("baaro:open-shared-link", onSharedLink);
    return () => window.removeEventListener("baaro:open-shared-link", onSharedLink);
  }, []);

  const [newText, setNewText] = useState("");
  const [draftReady, setDraftReady] = useState(false);
  const [draftAvailable, setDraftAvailable] = useState(false);
  const [isShadow, setIsShadow] = useState(false);
  const [shadowVillage, setShadowVillage] = useState("");
  const [pollData, setPollData] = useState(null);
  const [mood, setMood] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [createInitialTab, setCreateInitialTab] = useState("post");
  const publishLockRef = useRef(false);
  const postRequestRef = useRef(null);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [uploadFailed, setUploadFailed] = useState(false);
  const [mediaItems, setMediaItems] = useState([]);
  const [alsoStory, setAlsoStory] = useState(false);
  const [subscribersOnly, setSubscribersOnly] = useState(false);
  const [canRestrict, setCanRestrict] = useState(false);

  const [isRecording, setIsRecording] = useState(false);
  const [audioBlob, setAudioBlob] = useState(null);
  const [audioPreviewUrl, setAudioPreviewUrl] = useState(null);
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const recordingRequestRef = useRef(0);
  const isCreateOpenRef = useRef(Boolean(isCreateOpen));
  isCreateOpenRef.current = Boolean(isCreateOpen);

  const [commentRec, setCommentRec] = useState(EMPTY_REC);
  const [sendingComments, setSendingComments] = useState(() => new Set());
  const sendingCommentsRef = useRef(new Set());
  const [commentRecordingPending, setCommentRecordingPending] = useState(false);
  const commentRecordingStartRef = useRef(false);
  const commentRecordingRequestRef = useRef(0);
  const commentRecorderRef = useRef(null);
  const commentStreamRef = useRef(null);
  const commentChunksRef = useRef([]);
  const commentAutoStopRef = useRef(null);

  const [menuOpenId, setMenuOpenId] = useState(null);
  const menuTriggerRef = useRef(null);
  const menuPanelRef = useRef(null);
  const [engagement, setEngagement] = useState(null);
  const [performancePost, setPerformancePost] = useState(null);
  const [quotePost, setQuotePost] = useState(null);
  const [insights, setInsights] = useState(null);
  const [quoteText, setQuoteText] = useState("");
  const [quoteSubmitting, setQuoteSubmitting] = useState(false);
  const quoteDialogRef = useRef(null);
  const quoteTriggerRef = useRef(null);
  const quoteInitialFocusRef = useRef(null);
  const performanceDialogRef = useRef(null);
  const performanceTriggerRef = useRef(null);
  const performanceInitialFocusRef = useRef(null);
  useFeedDialogAccessibility(Boolean(quotePost), {
    dialogRef: quoteDialogRef,
    initialFocusRef: quoteInitialFocusRef,
    triggerRef: quoteTriggerRef,
    onClose: () => setQuotePost(null),
  });
  useFeedDialogAccessibility(Boolean(performancePost), {
    dialogRef: performanceDialogRef,
    initialFocusRef: performanceInitialFocusRef,
    triggerRef: performanceTriggerRef,
    onClose: () => setPerformancePost(null),
  });

  const [editingId, setEditingId] = useState(null);
  const [editText, setEditText] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [reportPost, setReportPost] = useState(null);
  const [reportReason, setReportReason] = useState(REPORT_REASONS[0]);
  const reportDialogRef = useRef(null);
  const reportTriggerRef = useRef(null);
  const reportInitialFocusRef = useRef(null);

  const [repostedPosts, setRepostedPosts] = useState({});
  const [commentOpen, setCommentOpen] = useState({});
  const [commentsMap, setCommentsMap] = useState({});
  const [newCommentText, setNewCommentText] = useState({});
  const [replyTo, setReplyTo] = useState({});
  const [commentMeta, setCommentMeta] = useState({});
  const commentsChannelRef = useRef({});
  const commentsRequestRef = useRef({});
  const commentsLimitRef = useRef({});
  const [commentSort, setCommentSort] = useState("recent");
  const [revealedComments, setRevealedComments] = useState({});
  const commentsMapRef = useRef({});
  commentsMapRef.current = commentsMap;
  const commentLikes = useCommentLikes(
    "post",
    Object.values(commentsMap).flat(),
    currentUserId || propUserId,
    (message) => showToast(message, "error"),
  );

  const [translatedMap, setTranslatedMap] = useState({});
  const [doubleTapPostId, setDoubleTapPostId] = useState(null);

  const fileInputRef = useRef(null);
  const mediaItemsRef = useRef([]);
  const uploadProgressRef = useRef(new Map());
  const seenRef = useRef(new Set());
  const seenOwnerRef = useRef(null);
  const pendingViewsRef = useRef(new Set());
  const repostInFlightRef = useRef(new Set());
  const readingRef = useRef(new Map());
  const watchedRef = useRef(new Set());
  const sentinelRef = useRef(null);
  const autoLoadsRef = useRef(0);

  const activeUserId = currentUserId || propUserId || null;
  const activeUserIdRef = useRef(activeUserId);
  activeUserIdRef.current = activeUserId;

  const showDoubleTapHeart = useCallback((postId) => {
    setDoubleTapPostId(postId);
    window.setTimeout(() => setDoubleTapPostId((current) => current === postId ? null : current), 750);
  }, []);

  useEffect(() => {
    if (!activeUserId) return setCanRestrict(false);
    supabase.from("creator_monetization").select("enabled").eq("creator_id", activeUserId).maybeSingle()
      .then(({ data }) => setCanRestrict(Boolean(data?.enabled)));
  }, [activeUserId]);
  const feedDraftKey = activeUserId ? `baaro:draft:feed-post:${activeUserId}` : null;
  const draftSignatureRef = useRef("");
  const draftOwnerRef = useRef(null);
  const composerTextRef = useRef("");
  composerTextRef.current = newText;
  useEffect(() => {
    let active = true;
    setDraftReady(false);
    setDraftAvailable(false);
    // Changement de compte : ne jamais reporter le brouillon du compte précédent.
    if (draftOwnerRef.current && draftOwnerRef.current !== activeUserId) {
      setNewText("");
      setMood("");
      setIsShadow(false);
      setShadowVillage("");
      setPollData(null);
      composerTextRef.current = "";
    }
    draftOwnerRef.current = activeUserId;
    draftSignatureRef.current = draftSignature({});
    if (!feedDraftKey) return undefined;
    (async () => {
      const [localResult, remoteResult] = await Promise.allSettled([
        getSecureItem(feedDraftKey),
        supabase.from("post_drafts").select("text,mood,is_shadow,shadow_village,poll_data,updated_at").eq("user_id", activeUserId).maybeSingle(),
      ]);
      if (!active) return;
      let local = null;
      try { local = JSON.parse(localResult.value || "null"); } catch { /* brouillon illisible ignoré */ }
      const row = remoteResult.value?.data;
      const remote = row ? {
        text: row.text,
        mood: row.mood,
        isShadow: row.is_shadow,
        shadowVillage: row.shadow_village,
        pollData: row.poll_data,
        updatedAt: Date.parse(row.updated_at) || 0,
      } : null;
      // Le plus récent gagne, sans écraser une saisie déjà commencée.
      const draft = remote && (!local || remote.updatedAt > (local.updatedAt || 0)) ? remote : local;
      if (draft && !composerTextRef.current) {
        setNewText(draft.text || "");
        setMood(draft.mood || "");
        setIsShadow(Boolean(draft.isShadow));
        setShadowVillage(draft.shadowVillage || "");
        setPollData(draft.pollData || null);
        draftSignatureRef.current = draftSignature(draft);
        setDraftAvailable(hasDraftContent(draft));
      }
      setDraftReady(true);
    })();
    return () => { active = false; };
  }, [activeUserId, feedDraftKey]);
  useEffect(() => {
    if (!feedDraftKey || !draftReady) return undefined;
    const draft = { text: newText, mood, isShadow, shadowVillage, pollData };
    const signature = draftSignature(draft);
    if (signature === draftSignatureRef.current) return undefined;
    const timer = window.setTimeout(() => {
      draftSignatureRef.current = signature;
      const now = Date.now();
      void setSecureItem(feedDraftKey, JSON.stringify({ ...draft, updatedAt: now })).catch(() => {});
      // Les requêtes Supabase ne partent qu'à l'appel de then().
      supabase.from("post_drafts").upsert({
        user_id: activeUserId,
        text: newText,
        mood: mood || null,
        is_shadow: Boolean(isShadow),
        shadow_village: shadowVillage || null,
        poll_data: pollData || null,
        updated_at: new Date(now).toISOString(),
      }, { onConflict: "user_id" }).then(({ error }) => {
        if (error) console.warn("[feed] brouillon non synchronisé :", error.message);
      }, () => {});
      setDraftAvailable(hasDraftContent(draft));
    }, 800);
    return () => window.clearTimeout(timer);
  }, [feedDraftKey, activeUserId, draftReady, newText, mood, isShadow, shadowVillage, pollData]);
  const offlinePostObjectUrlsRef = useRef([]);
  const releaseOfflinePostUrls = useCallback(() => {
    releaseCachedSavedPublicationUrls(offlinePostObjectUrlsRef.current);
    offlinePostObjectUrlsRef.current = [];
  }, []);
  const loadPosts = useCallback(async (opts) => {
    setOfflineFallback(false);
    const rows = await reload(opts);
    if (rows === undefined) return rows;
    if (rows !== null) {
      releaseOfflinePostUrls();
      return rows;
    }
    if (!activeUserId || profilePostsAuthorId) return rows;
    try {
      const cached = await getCachedSavedPublications(activeUserId);
      if (!cached.length) return rows;
      setOfflineFallback(true);
      releaseOfflinePostUrls();
      offlinePostObjectUrlsRef.current = cached.flatMap((post) =>
        (post.media_urls || []).map((media) => media.url).filter((url) => url?.startsWith("blob:"))
      );
      setPosts(cached);
      return cached;
    } catch (error) {
      console.warn("[offline-content] Impossible de lire les publications enregistrées :", error);
      return rows;
    }
  }, [activeUserId, profilePostsAuthorId, reload, releaseOfflinePostUrls, setPosts]);

  const feedStateRef = useRef({ count: 0, offline: false });
  feedStateRef.current = { count: rawPosts.length, offline: offlineFallback };

  const checkForNewPosts = useCallback(async () => {
    if (profilePostsAuthorId) {
      setNewPostsCount(0);
      return;
    }
    if (!newestPostCreatedAt) {
      const rows = await loadPosts({ silent: true });
      if (Array.isArray(rows) && rows.length === 0) setNewPostsCount(0);
      return;
    }
    try {
      const { count, error } = await supabase
        .from("posts")
        .select("id", { count: "exact", head: true })
        .gt("created_at", newestPostCreatedAt);
      if (error) throw error;
      setNewPostsCount(count || 0);
    } catch (error) {
      console.warn("[feed] Impossible de vérifier les nouvelles publications :", error);
    }
  }, [loadPosts, newestPostCreatedAt, profilePostsAuthorId]);

  const showNewPosts = useCallback(async () => {
    const freshRows = await refreshLatest(newestPostCreatedAt);
    if (!freshRows) return;
    setNewPostsCount(0);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [newestPostCreatedAt, refreshLatest]);

  useEffect(() => () => releaseOfflinePostUrls(), [releaseOfflinePostUrls]);

  const storyComposer = useStoryComposer({
    userId: activeUserId,
    setError: (m) => m && showToast(m, "error"),
    onCreated: ({ scheduledAt } = {}) => {
      setIsCreateOpen?.(false);
      showToast(scheduledAt ? "Story programmée" : "Story publiée", "success");
      if (!scheduledAt) callSocial("story_published").catch(() => {});
    },
  });
  const storyProducts = useMyProducts(activeUserId);
  const storyCart = useCartQuantities();

  /* ---------- Onglets « Pour toi / Suivis » ---------- */
  const [feedTab, setFeedTab] = useState("foryou");
  const [followingIds, setFollowingIds] = useState(null);


  const followLoadRef = useRef(0);
  const loadFollowing = useCallback(async () => {
    const requestId = ++followLoadRef.current;
    if (!activeUserId) {
      setFollowingIds(new Set());
      return;
    }
    try {
      const { data, error } = await supabase
        .from("follows")
        .select("followed_id,status")
        .eq("follower_id", activeUserId)
        .eq("status", "accepted")
        .limit(5000);
      if (requestId !== followLoadRef.current || error) return;
      setFollowingIds(new Set((data || []).map((r) => r.followed_id)));
    } catch {
      /* on garde la liste actuelle, une nouvelle tentative suivra */
    }
  }, [activeUserId]);

  useEffect(() => { setFollowingIds(null); }, [activeUserId]);

  useEffect(() => {
    loadFollowing();
    return () => { followLoadRef.current += 1; };
  }, [loadFollowing, feedTab]);

  // Un abonnement fait ailleurs (profil, recherche, vidéos) met « Suivis » à jour
  useRelationChange(loadFollowing);

  const handleFollowChange = useCallback((authorId, isFollowing) => {
    if (!authorId) return;

    setFollowingIds((current) => {
      const next = new Set(current || []);
      if (isFollowing) next.add(authorId);
      else next.delete(authorId);
      return next;
    });
  }, []);

  const [tagFilter, setTagFilter] = useState(null);
  const [countryFilter, setCountryFilter] = useState("");
  const [languageFilter, setLanguageFilter] = useState("");
  useEffect(() => {
    if (!profilePostsAuthorId) return;
    setFeedTab("foryou");
    setTagFilter(null);
    setCountryFilter("");
    setLanguageFilter("");
    setNewPostsCount(0);
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [profilePostsAuthorId]);
  const availableCountries = useMemo(() => {
    const flags = new Set(posts.map((post) => post.flag).filter(Boolean));
    COUNTRIES.filter((country) => PRIORITY_COUNTRIES.includes(country.code))
      .forEach((country) => flags.add(country.flag));
    return COUNTRIES.filter((country) => flags.has(country.flag));
  }, [posts]);

  const [hidden, setHiddenState] = useFeedHidden(activeUserId);
  const [undoHide, setUndoHide] = useState(null);
  useEffect(() => { setUndoHide(null); }, [activeUserId]);
  useEffect(() => {
    if (!undoHide) return undefined;
    const timer = window.setTimeout(() => setUndoHide(null), 8000);
    return () => window.clearTimeout(timer);
  }, [undoHide]);

  const hideFromFeed = async (type, post) => {
    if (!activeUserId) {
      showToast("Connectez-vous pour personnaliser votre fil", "info");
      return;
    }
    const id = type === "post" ? post.id : post.author_id;
    const ok = await setHiddenState(type, [id], true);
    if (!ok) {
      showToast("Impossible de masquer pour le moment", "error");
      return;
    }
    setUndoHide({ type, id });
  };

  const toggleAlert = async (authorId) => {
    const add = !hidden.alert.has(authorId);
    const ok = await setHiddenState("alert", [authorId], add);
    showToast(
      ok ? (add ? "Vous serez alerté de ses publications" : "Alertes coupées") : "Impossible de modifier les alertes",
      ok ? "success" : "error"
    );
  };

  const openedRef = useRef(new Set());
  const trackOpen = (post) => {
    const key = `${activeUserId}:${post.id}`;
    if (!activeUserId || post.author_id === activeUserId || openedRef.current.has(key) || navigator.onLine === false) return;
    openedRef.current.add(key);
    void recordFeedEvent(post.id, "open").catch(() => {});
  };

  const visiblePosts = useMemo(() => {
    let list = posts;

    // Sur le profil d'un membre, rien n'est masqué : la visite est volontaire.
    if (!profilePostsAuthorId) {
      list = list.filter((post) => !hidden.post.has(post.id) && !hidden.author.has(post.author_id));
    }

    if (profilePostsAuthorId) {
      list = list.filter((post) => post.author_id === profilePostsAuthorId);
    }

    if (feedTab === "following") {
      if (!followingIds) return [];
      list = list.filter(
        (p) => p.author_id === activeUserId || followingIds.has(p.author_id)
      );
      // « Suivis » reste strictement chronologique.
      list = [...list].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    }

    if (tagFilter) {
      const re = new RegExp(
        `(^|[^\\p{L}\\p{N}_])#${tagFilter}(?![\\p{L}\\p{N}_])`,
        "iu"
      );
      list = list.filter((p) => typeof p.text === "string" && re.test(p.text));
    }

    if (countryFilter) list = list.filter((post) => post.flag === countryFilter);
    if (languageFilter) list = list.filter((post) => detectPostLanguage(post.text) === languageFilter);

    return list;
  }, [feedTab, posts, followingIds, activeUserId, tagFilter, countryFilter, languageFilter, profilePostsAuthorId, hidden]);

  const [interactionMap, patchInteraction] = useFeedInteractions(
    visiblePosts.map((post) => post.id),
    activeUserId
  );

  const handleInteraction = useCallback((postId, changes, likeDelta = 0, mutationUserId = null) => {
    if (!Object.is(mutationUserId, activeUserIdRef.current)) return;
    patchInteraction(postId, changes);
    if (!likeDelta) return;
    setPosts((previous) => previous.map((p) => p.id === postId
      ? { ...p, likes_count: Math.max(0, Number(p.likes_count || 0) + likeDelta) }
      : p));
  }, [patchInteraction, setPosts]);

  const handleHashtagClick = useCallback((tag) => {
    if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(tag || "")) return;
    autoLoadsRef.current = 0;
    setTagFilter(tag);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const handleMentionClick = useCallback(
    async (name) => {
      const clean = String(name || "").replace(/^@/, "");
      if (!clean) return;
      try {
        const lower = clean.toLowerCase();
        const variants = [...new Set([clean, `@${clean}`, lower, `@${lower}`])];
        const { data, error } = await supabase
          .from("profiles")
          .select("id")
          .in("handle", variants)
          .limit(1);
        if (error) throw error;
        if (data?.[0]?.id) onOpenProfile?.(data[0].id);
        else showToast(`Profil @${clean} introuvable`, "info");
      } catch (err) {
        handleDbError(err, showToast, "Impossible d'ouvrir ce profil");
      }
    },
    [onOpenProfile, showToast]
  );

  const visibleKey = visiblePosts.map((p) => p.id).join(",");

  useEffect(() => {
    let mounted = true;
    const hydrationVersion = authHydrationRef.current;
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (mounted && authHydrationRef.current === hydrationVersion) {
        setCurrentUserId(session?.user?.id || null);
      }
    }).catch(() => {});
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (mounted) {
        authHydrationRef.current += 1;
        setCurrentUserId(session?.user?.id || null);
      }
    });
    return () => {
      mounted = false;
      subscription?.unsubscribe();
    };
  }, []);

  useEffect(() => {
    mediaItemsRef.current = mediaItems;
  }, [mediaItems]);

  useEffect(() => {
    return () => {
      mediaItemsRef.current.forEach((m) => URL.revokeObjectURL(m.preview));
    };
  }, []);

  useEffect(() => () => {
    Object.values(commentsChannelRef.current).forEach((channel) => {
      if (channel) void supabase.removeChannel(channel);
    });
    commentsChannelRef.current = {};
    commentsRequestRef.current = {};
    commentsLimitRef.current = {};
  }, []);

  useEffect(() => {
    return () => {
      if (audioPreviewUrl) URL.revokeObjectURL(audioPreviewUrl);
    };
  }, [audioPreviewUrl]);

  useEffect(() => () => {
    commentRecordingRequestRef.current += 1;
    commentRecordingStartRef.current = false;
    if (commentAutoStopRef.current) window.clearTimeout(commentAutoStopRef.current);
    commentAutoStopRef.current = null;
    const recorder = commentRecorderRef.current;
    if (recorder) {
      recorder.onstop = null;
      try {
        if (recorder.state !== "inactive") recorder.stop();
      } catch {
        // Le composant peut être démonté pendant l'arrêt du MediaRecorder.
      }
    }
    commentStreamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  useEffect(() => () => {
    if (commentRec.url) URL.revokeObjectURL(commentRec.url);
  }, [commentRec.url]);

  const stopComposerRecorder = () => {
    recordingRequestRef.current += 1;
    const recorder = mediaRecorderRef.current;
    if (!recorder) return;
    recorder.onstop = null;
    recorder.ondataavailable = null;
    try {
      if (recorder.state !== "inactive") recorder.stop();
    } catch {
      // Le navigateur peut arrêter l’enregistreur en même temps que le composeur.
    }
    recorder.stream?.getTracks().forEach((track) => track.stop());
    mediaRecorderRef.current = null;
  };
  useEffect(() => {
    if (!isCreateOpen) {
      stopComposerRecorder();
      setAudioBlob(null);
      setAudioPreviewUrl(null);
      setIsRecording(false);
    }
    return stopComposerRecorder;
  }, [isCreateOpen]);

  useEffect(() => {
    if (!menuOpenId) return;
    const close = (e) => {
      if (!e.target.closest?.("[data-post-menu]")) setMenuOpenId(null);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [menuOpenId]);

  useEffect(() => {
    if (!menuOpenId) return;
    menuPanelRef.current?.querySelector('[role="menuitem"]')?.focus();
  }, [menuOpenId]);

  useEffect(() => {
    if (!reportPost) return undefined;
    const dialog = reportDialogRef.current;
    const focusable = () => [...(dialog?.querySelectorAll(
      'button:not([disabled]), input:not([disabled]):not([type="radio"]), input[type="radio"]:checked'
    ) || [])];
    (reportInitialFocusRef.current || focusable()[0])?.focus();
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setReportPost(null);
        return;
      }
      if (event.key !== "Tab") return;
      const controls = focusable();
      if (!controls.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    dialog?.addEventListener("keydown", onKeyDown);
    return () => {
      dialog?.removeEventListener("keydown", onKeyDown);
      if (reportTriggerRef.current?.isConnected) reportTriggerRef.current.focus();
      reportTriggerRef.current = null;
    };
  }, [reportPost]);

  const postIdsKey = posts.map((p) => p.id).join(",");
  useEffect(() => {
    if (!activeUserId || !postIdsKey) return;
    let cancelled = false;
    (async () => {
      const postIds = postIdsKey.split(",");
      const chunks = [];
      for (let i = 0; i < postIds.length; i += 100) chunks.push(postIds.slice(i, i + 100));
      const results = await Promise.all(chunks.map((chunk) => supabase
        .from("post_reposts")
        .select("post_id")
        .eq("user_id", activeUserId)
        .in("post_id", chunk)));
      const reposts = results.flatMap((result) => result.data || []);
      if (!cancelled && results.every((result) => !result.error)) {
        setRepostedPosts(Object.fromEntries(reposts.map((r) => [r.post_id, true])));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeUserId, postIdsKey]);

  useEffect(() => {
    if (!activeUserId || typeof window === "undefined") return undefined;
    let running = false;
    const resume = () => {
      if (running || navigator.onLine === false) return;
      running = true;
      void resumeOfflinePhotoDownloads(activeUserId, 2)
        .catch((error) => {
          console.warn("[offline-content] Reprise des photos impossible :", error);
        })
        .finally(() => { running = false; });
    };
    const onOnline = () => {
      resume();
      const { count, offline } = feedStateRef.current;
      const refresh = !count || offline ? loadPosts({ silent: true }) : checkForNewPosts();
      void refresh.catch((error) => {
        console.warn("[offline-content] Reprise du fil impossible :", error);
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") resume();
    };
    resume();
    window.addEventListener("online", onOnline);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [activeUserId, loadPosts, checkForNewPosts]);

  useEffect(() => {
    loadPosts();
  }, [loadPosts]);

  useEffect(() => {
    if (!sharedPostId || loading) return undefined;
    const existing = rawPosts.some(
      (post) => String(post.id) === String(sharedPostId)
    );
    if (existing) {
      setFeedTab("foryou");
      setTagFilter(null);
      setCountryFilter("");
      setLanguageFilter("");
      const timer = window.setTimeout(() => {
        const target = [...document.querySelectorAll("article[data-post-id]")].find(
          (element) => element.dataset.postId === sharedPostId
        );
        target?.scrollIntoView({ behavior: "smooth", block: "start" });
        const url = new URL(window.location.href);
        url.searchParams.delete("post");
        if (url.searchParams.get("comments") === "1" && !commentsChannelRef.current[sharedPostId]) {
          toggleComments(sharedPostId);
        }
        url.searchParams.delete("comments");
        window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
        setSharedPostId(null);
      }, 150);
      return () => window.clearTimeout(timer);
    }
    if (sharedPostRequestRef.current === sharedPostId) return undefined;
    sharedPostRequestRef.current = sharedPostId;
    // Le fil peut changer pendant la requête : seul un autre lien l’annule.
    const isStale = () => sharedPostRequestRef.current !== sharedPostId;
    let retryOnOnline = null;
    (async () => {
      const withMedia = "id, text, media_url, media_type, media_urls, audience, is_shadow, shadow_village, is_pinned, created_at, updated_at, author_id, likes_count, reposts_count, comments_count, views_count, profiles:author_id ( display_name, handle, flag, avatar_url )";
      const withoutMedia = withMedia.replace("media_urls, ", "").replace("audience, ", "");
      const rpcResult = await supabase.rpc("get_visible_feed_posts", {
        p_cursor_created_at: null,
        p_cursor_id: null,
        p_page_size: 1,
        p_author_id: null,
        p_post_id: sharedPostId,
      });
      let result = { data: rpcResult.data?.[0] || null, error: rpcResult.error };
      const missingSecureFeedRpc = ["PGRST202", "42883"].includes(result.error?.code) ||
        /get_visible_feed_posts|could not find.*function|schema cache/i.test(result.error?.message || "");
      if (result.error && missingSecureFeedRpc) {
        const query = (columns) => supabase.from("posts").select(columns)
          .eq("id", sharedPostId).eq("is_shadow", false).maybeSingle();
        result = await query(withMedia);
        if (result.error && /media_urls|audience/i.test(result.error.message || "")) {
          result = await query(withoutMedia);
        }
      }
      if (isStale()) return;
      if (result.error || !result.data) {
        sharedPostRequestRef.current = null;
        retryOnOnline = () => {
          setSharedPostId(null);
          window.setTimeout(() => setSharedPostId(sharedPostId), 0);
        };
        window.addEventListener("online", retryOnOnline, { once: true });
        showToast("Cette publication n’est pas disponible. Réessayez lorsque la connexion sera rétablie.", "info");
        return;
      }
      setPosts((current) => [
        result.data,
        ...current.filter((post) => String(post.id) !== String(sharedPostId)),
      ]);
    })();
  }, [loading, rawPosts, setPosts, sharedPostId, showToast]);

  useEffect(() => {
    const onRefresh = () => {
      if (rawPosts.length === 0) loadPosts({ silent: true });
      else checkForNewPosts();
    };
    window.addEventListener(FEED_REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(FEED_REFRESH_EVENT, onRefresh);
  }, [checkForNewPosts, loadPosts, rawPosts.length]);

  /* ---------- Enregistrement des vues (table post_views) ---------- */
  useEffect(() => {
    if (!activeUserId || !visibleKey || typeof IntersectionObserver === "undefined") {
      return undefined;
    }
    if (seenOwnerRef.current !== activeUserId) {
      seenOwnerRef.current = activeUserId;
      seenRef.current.clear();
    }
    const timers = new Map();
    // Temps de lecture : mesuré entre l'entrée et la sortie de l'écran.
    const endReading = (postId) => {
      const started = readingRef.current.get(postId);
      if (started === undefined) return;
      readingRef.current.delete(postId);
      const seconds = Math.min(120, Math.round((Date.now() - started) / 1000));
      const key = `${activeUserId}:${postId}`;
      if (seconds < 3 || watchedRef.current.has(key) || navigator.onLine === false) return;
      watchedRef.current.add(key);
      void recordFeedEvent(postId, "watch", seconds).catch(() => {});
    };
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const { postId, authorId } = entry.target.dataset;
          if (!postId || authorId === activeUserId) return;
          const onScreen = entry.isIntersecting && !document.hidden && (
            entry.intersectionRatio >= 0.6 ||
            entry.intersectionRect.height >= window.innerHeight * 0.5
          );
          if (!onScreen) endReading(postId);
          else if (!readingRef.current.has(postId)) readingRef.current.set(postId, Date.now());

          if (
            seenRef.current.has(postId) ||
            pendingViewsRef.current.has(postId)
          ) return;

          // Une publication plus haute que l'écran compte dès qu'elle en remplit la moitié.
          const visible = entry.isIntersecting && (
            entry.intersectionRatio >= 0.6 ||
            entry.intersectionRect.height >= window.innerHeight * 0.5
          );
          if (visible) {
            if (timers.has(postId)) return;
            timers.set(
              postId,
              setTimeout(async () => {
                timers.delete(postId);
                if (document.hidden) return;
                pendingViewsRef.current.add(postId);
                try {
                  const { error } = await supabase.rpc("register_post_view", {
                    p_post_id: postId,
                  });
                  if (error) throw error;
                  seenRef.current.add(postId);
                } catch (error) {
                  console.warn("[feed-view] Impossible d'enregistrer la vue :", error);
                } finally {
                  pendingViewsRef.current.delete(postId);
                }
              }, 1500)
            );
          } else {
            const timer = timers.get(postId);
            if (timer !== undefined) clearTimeout(timer);
            timers.delete(postId);
          }
        });
      },
      { threshold: Array.from({ length: 21 }, (_, i) => i / 20) }
    );
    const nodes = document.querySelectorAll("[data-post-id]");
    nodes.forEach((el) => io.observe(el));
    // Au retour dans l'application, on réexamine les publications affichées.
    const onVisible = () => {
      if (document.hidden) {
        [...readingRef.current.keys()].forEach(endReading);
        return;
      }
      nodes.forEach((el) => {
        io.unobserve(el);
        io.observe(el);
      });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      timers.forEach(clearTimeout);
      io.disconnect();
    };
  }, [activeUserId, visibleKey, loading]);

  /* ---------- Défilement infini ---------- */
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || feedError || typeof IntersectionObserver === "undefined") return undefined;

    const io = new IntersectionObserver(
      (entries) => {
        if (!entries[0].isIntersecting || loadingMore) return;

        const filtered = Boolean(profilePostsAuthorId) || hidden.post.size > 0 || hidden.author.size > 0 || feedTab === "following" || Boolean(tagFilter || countryFilter || languageFilter);
        if (filtered && visiblePosts.length < 5) {
          if (autoLoadsRef.current >= 10) return;
          autoLoadsRef.current += 1;
        } else {
          autoLoadsRef.current = 0;
        }
        loadMore();
      },
      { rootMargin: "600px 0px" }
    );

    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, loading, loadingMore, loadMore, feedTab, tagFilter, countryFilter, languageFilter, profilePostsAuthorId, visiblePosts.length, feedError, hidden]);

  const handleDeletePost = async (postId) => {
    if (!window.confirm("Voulez-vous vraiment supprimer cette publication ?")) return;
    try {
      const { error } = await supabase
        .from("posts")
        .delete()
        .eq("id", postId)
        .eq("author_id", activeUserId);
      if (error) throw error;
      setPosts((prev) => prev.filter((p) => p.id !== postId));
      showToast("Publication supprimée", "success");
    } catch (err) {
      handleDbError(err, showToast, "Impossible de supprimer la publication");
    }
  };

  const handleTogglePinPost = async (post) => {
    try {
      const next = !Boolean(post.is_pinned);
      const { error } = await supabase.from("posts").update({ is_pinned: next }).eq("id", post.id).eq("author_id", activeUserId);
      if (error) throw error;
      setPosts((prev) => prev.map((item) => item.id === post.id ? { ...item, is_pinned: next } : item));
      showToast(next ? "Publication épinglée sur votre profil" : "Publication désépinglée", "success");
    } catch (error) {
      handleDbError(error, showToast, "Impossible de modifier l’épingle");
    }
  };

  const handleSaveEdit = async (postId) => {
    if (!editText.trim()) return;
    setSavingEdit(true);
    try {
      const { error } = await supabase
        .from("posts")
        .update({ text: editText.trim() })
        .eq("id", postId)
        .eq("author_id", activeUserId);
      if (error) throw error;
      const editedAt = new Date().toISOString();
      setPosts((prev) =>
        prev.map((p) => (p.id === postId ? { ...p, text: editText.trim(), updated_at: editedAt } : p))
      );
      setEditingId(null);
      setTranslatedMap((prev) => ({ ...prev, [postId]: null }));
      showToast("Publication mise à jour", "success");
    } catch (err) {
      handleDbError(err, showToast, "Échec de la modification");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleSendReport = async () => {
    if (!reportPost) return;
    if (!activeUserId) {
      showToast("Connectez-vous pour signaler", "info");
      return;
    }
    try {
      const { error } = await supabase.from("post_reports").insert({
        post_id: reportPost.id,
        reporter_id: activeUserId,
        reason: reportReason,
      });
      if (error) throw error;
      showToast("Signalement envoyé avec succès", "success");
      setReportPost(null);
    } catch (err) {
      handleDbError(err, showToast, "Erreur lors du signalement");
    }
  };

  const handleRepost = async (post) => {
    if (!activeUserId) {
      showToast("Vous devez être connecté pour republier", "error");
      return;
    }
    const postId = post.id;
    const wasReposted = !!repostedPosts[postId];
    if (repostInFlightRef.current.has(postId)) return;
    repostInFlightRef.current.add(postId);
    const delta = wasReposted ? -1 : 1;

    setRepostedPosts((prev) => ({ ...prev, [postId]: !wasReposted }));
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? { ...p, reposts_count: Math.max(0, (p.reposts_count || 0) + delta) }
          : p
      )
    );

    try {
      if (wasReposted) {
        const { error } = await supabase
          .from("post_reposts")
          .delete()
          .eq("post_id", postId)
          .eq("user_id", activeUserId);
        if (error) throw error;
        showToast("Républication retirée", "info");
      } else {
        const { data: repost, error } = await supabase
          .from("post_reposts")
          .insert({ post_id: postId, user_id: activeUserId })
          .select("id")
          .single();
        if (error?.code === "23505") {
          // Déjà républié ailleurs : on garde l'état actif sans compter deux fois.
          setPosts((prev) => prev.map((p) => p.id === postId
            ? { ...p, reposts_count: Math.max(0, (p.reposts_count || 0) - delta) }
            : p));
          return;
        }
        if (error) throw error;
        void notifyPost(post, activeUserId, "repost", repost?.id);

        onRewardPoints?.("repost_post", "Publication républiée", postId);
        showPointsReward?.(3, "Publication républiée !");
        showToast("Publication républiée avec succès", "success");
      }
    } catch (error) {
      setRepostedPosts((prev) => ({ ...prev, [postId]: wasReposted }));
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId
            ? { ...p, reposts_count: Math.max(0, (p.reposts_count || 0) - delta) }
            : p
        )
      );
      handleDbError(error, showToast, "Impossible de traiter la républication");
    } finally {
      repostInFlightRef.current.delete(postId);
    }
  };

  useEffect(() => {
    let active = true;
    setInsights(null);
    if (!performancePost) return undefined;
    supabase.rpc("get_post_insights", { p_post_id: performancePost.id }).then(({ data, error }) => {
      if (active) setInsights(error ? { failed: true } : data);
    }, () => { if (active) setInsights({ failed: true }); });
    return () => { active = false; };
  }, [performancePost]);

  const openQuoteComposer = (post, event) => {
    if (!activeUserId) {
      showToast("Connectez-vous pour citer une publication", "info");
      return;
    }
    quoteTriggerRef.current = event?.currentTarget || null;
    setPerformancePost(null);
    setQuotePost(post);
    setQuoteText("");
  };

  const handleQuoteRepost = async () => {
    if (!quotePost || quoteSubmitting) return;
    if (!activeUserId) {
      showToast("Connectez-vous pour citer une publication", "info");
      return;
    }
    if (!quoteText.trim()) return;
    const excerpt = String(quotePost.text || "Publication média").replace(/\s+/g, " ").slice(0, 500);
    const handle = String(quotePost.handle || quotePost.display_name || "BAARO").replace(/^@/, "");
    const shareOrigin = Capacitor.isNativePlatform()
      ? import.meta.env.VITE_PUBLIC_APP_URL || API_BASE || "https://baaro-xi.vercel.app"
      : window.location.origin;
    const sourceUrl = postShareUrl(shareOrigin, quotePost.id);
    const text = `${quoteText.trim()}\n\n↪ @${handle} : « ${excerpt}${excerpt.length >= 500 ? "…" : ""} »\n\n${sourceUrl}`;
    setQuoteSubmitting(true);
    try {
      const { data: source, error: sourceError } = await supabase
        .from("posts")
        .select("audience")
        .eq("id", quotePost.id)
        .maybeSingle();
      if (sourceError) throw sourceError;
      if (!source) {
        showToast("Cette publication n’est plus disponible pour être citée", "info");
        return;
      }
      if (source.audience === "subscribers" || quotePost.audience === "subscribers") {
        showToast("Une publication réservée aux abonnés payants ne peut pas être citée", "info");
        return;
      }
      const { data, error } = await supabase
        .from("posts")
        .insert([{ author_id: activeUserId, text }])
        .select("id")
        .single();
      if (error) throw error;
      if (!repostedPosts[quotePost.id]) {
        const { data: repost, error: repostError } = await supabase
          .from("post_reposts")
          .insert({ post_id: quotePost.id, user_id: activeUserId })
          .select("id")
          .single();
        if (repostError && repostError.code !== "23505") {
          await supabase.from("posts").delete().eq("id", data.id).eq("author_id", activeUserId);
          throw repostError;
        }
        setRepostedPosts((previous) => ({ ...previous, [quotePost.id]: true }));
        setPosts((previous) => previous.map((post) => post.id === quotePost.id
          ? { ...post, reposts_count: (post.reposts_count || 0) + (repostError ? 0 : 1) }
          : post));
        if (!repostError) void notifyPost(quotePost, activeUserId, "repost", repost?.id);
      }
      setQuotePost(null);
      setQuoteText("");
      showToast("Citation publiée", "success");
      await loadPosts({ silent: true });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (error) {
      handleDbError(error, showToast, "Impossible de publier la citation");
    } finally {
      setQuoteSubmitting(false);
    }
  };


  const loadComments = async (postId, older = false) => {
    if (!postId) return;
    const requestId = (commentsRequestRef.current[postId] || 0) + 1;
    commentsRequestRef.current[postId] = requestId;
    setCommentMeta((prev) => ({ ...prev, [postId]: { ...(prev[postId] || {}), loading: true } }));
    try {
      const currentLimit = commentsLimitRef.current[postId] || 0;
      const limit = older
        ? Math.max(40, currentLimit) + 40
        : Math.max(40, currentLimit);
      const query = (columns) => supabase
        .from("comments")
        .select(`${columns}, profiles:author_id(display_name, handle, avatar_url)`, { count: "exact" })
        .eq("post_id", postId)
        .order("created_at", { ascending: false })
        .limit(limit);
      const FULL = "id, text, created_at, updated_at, parent_comment_id, author_id, likes_count, is_pinned, hidden_at";
      let { data, error, count } = await query(FULL);
      // Base pas encore migrée : les commentaires restent lisibles.
      const missing = (e) => e?.code === "42703" || e?.code === "PGRST204";
      if (missing(error)) ({ data, error, count } = await query("id, text, created_at, updated_at, parent_comment_id, author_id, likes_count"));
      if (missing(error)) ({ data, error, count } = await query("id, text, created_at, author_id"));
      if (error) throw error;
      if (commentsRequestRef.current[postId] !== requestId) return;
      const hasMore = (count || 0) > (data || []).length;
      const loaded = [...(data || [])].reverse();
      // Le commentaire épinglé reste visible même s'il est plus ancien que la page chargée.
      if (!loaded.some((c) => c.is_pinned)) {
        const { data: pinned } = await supabase
          .from("comments")
          .select(`${FULL}, profiles:author_id(display_name, handle, avatar_url)`)
          .eq("post_id", postId)
          .eq("is_pinned", true)
          .limit(1)
          .maybeSingle();
        if (commentsRequestRef.current[postId] !== requestId) return;
        if (pinned && !loaded.some((c) => c.id === pinned.id)) loaded.unshift(pinned);
      }
      const rows = loaded.map((c) => ({
        id: c.id,
        text: c.text,
        author: c.profiles?.display_name || c.profiles?.handle || "Membre",
        handle: c.profiles?.handle,
        avatar_url: c.profiles?.avatar_url,
        author_id: c.author_id,
        created_at: c.created_at,
        updated_at: c.updated_at,
        parent_comment_id: c.parent_comment_id || null,
        likes_count: c.likes_count || 0,
        is_pinned: !!c.is_pinned,
        hidden_at: c.hidden_at || null,
      }));
      commentsLimitRef.current[postId] = (data || []).length;
      setCommentsMap((prev) => ({ ...prev, [postId]: rows }));
      setCommentMeta((prev) => ({
        ...prev,
        [postId]: { total: count ?? rows.length, hasMore, loading: false, error: false },
      }));
      setPosts((prev) =>
        prev.map((p) => (p.id === postId ? { ...p, comments_count: count ?? rows.length } : p))
      );
    } catch (err) {
      if (commentsRequestRef.current[postId] !== requestId) return;
      handleDbError(err, showToast, "Impossible de charger les commentaires");
      setCommentMeta((prev) => ({ ...prev, [postId]: { ...(prev[postId] || {}), loading: false, error: true } }));
    }
  };

  const toggleComments = (postId) => {
    const next = !commentOpen[postId];
    setCommentOpen((prev) => ({ ...prev, [postId]: next }));
    if (next) {
      void loadComments(postId);
      if (!commentsChannelRef.current[postId]) {
        const ch = supabase
          .channel(`comments:${postId}:${Date.now()}`)
          .on("postgres_changes", { event: "INSERT", schema: "public", table: "comments", filter: `post_id=eq.${postId}` }, () => {
            void loadComments(postId);
          })
          // Un « j'aime » modifie la ligne : on met à jour sur place sans tout recharger.
          .on("postgres_changes", { event: "UPDATE", schema: "public", table: "comments", filter: `post_id=eq.${postId}` }, (payload) => {
            const row = payload.new;
            if (!row?.id) return;
            setCommentsMap((prev) => prev[postId]?.some((item) => item.id === row.id)
              ? {
                  ...prev,
                  [postId]: prev[postId].map((item) => item.id === row.id
                    ? {
                        ...item,
                        text: row.text ?? item.text,
                        updated_at: row.updated_at ?? item.updated_at,
                        likes_count: row.likes_count ?? item.likes_count,
                        is_pinned: row.is_pinned ?? item.is_pinned,
                        hidden_at: row.hidden_at === undefined ? item.hidden_at : row.hidden_at,
                      }
                    : item),
                }
              : prev);
          })
          // Les suppressions ne sont pas filtrables côté serveur : on recharge si la ligne est connue.
          .on("postgres_changes", { event: "DELETE", schema: "public", table: "comments" }, (payload) => {
            if (commentsMapRef.current[postId]?.some((item) => item.id === payload.old?.id)) void loadComments(postId);
          })
          .subscribe();
        commentsChannelRef.current[postId] = ch;
      }
    } else {
      const channel = commentsChannelRef.current[postId];
      if (channel) {
        delete commentsChannelRef.current[postId];
        void supabase.removeChannel(channel);
      }
      commentsRequestRef.current[postId] =
        (commentsRequestRef.current[postId] || 0) + 1;
    }
  };

  const startCommentRecording = async (postId) => {
    if (!postId || commentRecordingStartRef.current || commentRecordingPending) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      showToast("L'enregistrement vocal n'est pas disponible sur cet appareil.", "error");
      return;
    }

    commentRecordingStartRef.current = true;
    setCommentRecordingPending(true);
    const requestId = ++commentRecordingRequestRef.current;
    let stream = null;

    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (requestId !== commentRecordingRequestRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      const mime = pickCommentRecorderMime();
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      commentStreamRef.current = stream;
      commentRecorderRef.current = recorder;
      commentChunksRef.current = [];

      recorder.ondataavailable = (event) => {
        if (event.data?.size > 0) commentChunksRef.current.push(event.data);
      };

      recorder.onerror = () => {
        showToast("Erreur pendant l'enregistrement vocal.", "error");
        discardCommentRecording();
      };

      recorder.onstop = () => {
        if (commentAutoStopRef.current) window.clearTimeout(commentAutoStopRef.current);
        commentAutoStopRef.current = null;
        stream.getTracks().forEach((track) => track.stop());
        if (commentStreamRef.current === stream) commentStreamRef.current = null;
        if (commentRecorderRef.current === recorder) commentRecorderRef.current = null;

        if (requestId !== commentRecordingRequestRef.current) return;
        const blob = new Blob(commentChunksRef.current, {
          type: recorder.mimeType || mime || "audio/webm",
        });
        commentChunksRef.current = [];

        if (!blob.size) {
          setCommentRec(EMPTY_REC);
          showToast("Aucun son n'a été enregistré. Réessaie.", "error");
          return;
        }

        setCommentRec({
          postId,
          recording: false,
          blob,
          url: URL.createObjectURL(blob),
        });
      };

      setCommentRec({ postId, recording: true, blob: null, url: null });
      recorder.start(250);
      commentAutoStopRef.current = window.setTimeout(() => {
        if (recorder.state === "recording") {
          showToast("Durée maximale du vocal atteinte.", "info");
          stopCommentRecording();
        }
      }, COMMENT_MAX_RECORDING_MS);
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      if (requestId === commentRecordingRequestRef.current) {
        commentRecorderRef.current = null;
        commentStreamRef.current = null;
        setCommentRec(EMPTY_REC);
        showToast(
          error?.name === "NotAllowedError"
            ? "Autorise l'accès au microphone pour enregistrer un vocal."
            : "Impossible de démarrer l'enregistrement vocal.",
          "error"
        );
      }
    } finally {
      if (requestId === commentRecordingRequestRef.current) {
        commentRecordingStartRef.current = false;
        setCommentRecordingPending(false);
      }
    }
  };

  const stopCommentRecording = () => {
    if (commentAutoStopRef.current) window.clearTimeout(commentAutoStopRef.current);
    commentAutoStopRef.current = null;
    const recorder = commentRecorderRef.current;
    if (!recorder || recorder.state === "inactive") return;
    try {
      recorder.stop();
    } catch {
      discardCommentRecording();
    }
  };

  const discardCommentRecording = () => {
    commentRecordingRequestRef.current += 1;
    commentRecordingStartRef.current = false;
    setCommentRecordingPending(false);
    if (commentAutoStopRef.current) window.clearTimeout(commentAutoStopRef.current);
    commentAutoStopRef.current = null;

    const recorder = commentRecorderRef.current;
    commentRecorderRef.current = null;
    if (recorder) {
      recorder.onstop = null;
      recorder.ondataavailable = null;
      try {
        if (recorder.state !== "inactive") recorder.stop();
      } catch {}
    }

    commentStreamRef.current?.getTracks().forEach((track) => track.stop());
    commentStreamRef.current = null;
    commentChunksRef.current = [];

    setCommentRec((previous) => {
      if (previous.url) URL.revokeObjectURL(previous.url);
      return EMPTY_REC;
    });
  };

  const sendComment = async (postId) => {
    if (!activeUserId || sendingCommentsRef.current.has(postId)) return;
    const typed = (newCommentText[postId] || "").trim();
    const audio =
      commentRec.blob && commentRec.postId === postId ? commentRec : null;
    if (!typed && !audio) return;

    sendingCommentsRef.current.add(postId);
    setSendingComments(new Set(sendingCommentsRef.current));

    let uploadedVoicePath = null;
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Session expirée");

      let text = typed;
      if (audio) {
        const up = await uploadExternalMedia(
          new File(
            [audio.blob],
            `vocal.${audioFileExtension(audio.blob.type)}`,
            { type: audio.blob.type || "audio/webm" }
          ),
          { folder: "comments", compress: false, maxBytes: MAX_MEDIA_BYTES }
        );
        uploadedVoicePath = up.path;
        text = typed
          ? `${VOICE_PREFIX} ${up.url}\n${typed}`
          : `${VOICE_PREFIX} ${up.url}`;
      }

      const res = await fetch(`${API_BASE}/api/social`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          action: "comment",
          post_id: postId,
          text,
          ...(replyTo[postId]?.id ? { parent_comment_id: replyTo[postId].id } : {}),
        }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || !result.ok || !result.comment_id) {
        throw new Error(result.error || "Échec commentaire");
      }

      // Ne pas effacer ce qui a été tapé pendant l'envoi.
      setNewCommentText((prev) => ((prev[postId] || "").trim() === typed ? { ...prev, [postId]: "" } : prev));
      setReplyTo((prev) => (prev[postId]?.id === replyTo[postId]?.id ? { ...prev, [postId]: null } : prev));
      if (audio) discardCommentRecording();
      await loadComments(postId);
      showPointsReward?.(1, "Commentaire");
    } catch (error) {
      if (uploadedVoicePath) void discardUploadedMedia(uploadedVoicePath);
      handleDbError(error, showToast, "Impossible de commenter");
    } finally {
      sendingCommentsRef.current.delete(postId);
      setSendingComments(new Set(sendingCommentsRef.current));
    }
  };


  const startEdit = (c) => {
    setEditingId(c.id);
    setEditText(parseComment(c.text).caption);
  };
  const cancelEdit = () => { setEditingId(null); setEditText(""); };
  const saveEdit = async (postId, commentId, hasVoice = false) => {
    const text = editText.trim();
    if (!text && !hasVoice) return;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Session expirée");
      const res = await fetch(`${API_BASE}/api/social`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ action: "comment_edit", comment_id: commentId, text }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || !result.ok) throw new Error(result.error || "Modification refusée");
      setEditingId(null); setEditText("");
      await loadComments(postId);
      showToast("Commentaire modifié", "success");
    } catch (error) {
      handleDbError(error, showToast, "Modification impossible");
    }
  };
  const pinComment = async (postId, commentId, pinned) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Session expirée");
      const res = await fetch(`${API_BASE}/api/social`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ action: "comment_pin", kind: "post", comment_id: commentId, pinned }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || !result.ok) throw new Error((res.status < 500 && result.error) || "Épinglage impossible");
      await loadComments(postId);
      showToast(pinned ? "Commentaire épinglé" : "Commentaire désépinglé", "success");
    } catch (error) {
      handleDbError(error, showToast, "Épinglage impossible");
    }
  };

  const handleDeleteComment = async (postId, commentId) => {
    if (!activeUserId) return;
    if (!window.confirm("Supprimer ce commentaire ?")) return;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Session expirée");
      const res = await fetch(`${API_BASE}/api/media`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ action: "delete_post_comment", comment_id: commentId }),
      });
      const result = await res.json().catch(() => ({}));
      // « Déjà supprimé » n'est pas une erreur : on rafraîchit simplement la liste.
      if (!(res.ok && result.ok) && res.status !== 404 && res.status !== 409) {
        throw new Error((res.status < 500 && result.error) || "Suppression impossible");
      }
      setReplyTo((prev) => (prev[postId]?.id === commentId ? { ...prev, [postId]: null } : prev));
      await loadComments(postId);
      showToast("Commentaire supprimé", "success");
    } catch (error) {
      handleDbError(error, showToast, "Suppression impossible");
    }
  };

  const handlePickFiles = (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (files.length === 0) return;

    const slots = MAX_MEDIA_COUNT - mediaItems.length;
    if (slots <= 0) {
      showToast(`Maximum ${MAX_MEDIA_COUNT} médias`, "error");
      return;
    }

    const acceptedBySize = (file) =>
      file.size <= MAX_MEDIA_BYTES ||
      (file.type.startsWith("image/") && file.size <= MAX_IMAGE_SOURCE_BYTES);
    const tooBig = files.filter((file) => !acceptedBySize(file));
    if (tooBig.length > 0) {
      showToast("Photo : 150 Mo maximum avant compression. Vidéo/audio : 50 Mo maximum.", "error");
    }

    const accepted = files
      .filter(acceptedBySize)
      .slice(0, slots);

    if (accepted.length < files.filter(acceptedBySize).length) {
      showToast(`Maximum ${MAX_MEDIA_COUNT} médias`, "info");
    }

    const detectKind = (file) => {
      const t = String(file.type || "").toLowerCase();
      const n = String(file.name || "").toLowerCase();
      if (t.startsWith("video/") || /\.(mp4|m4v|mov|webm|3gp|3g2)$/i.test(n)) return "video";
      if (t.startsWith("audio/") || /\.(mp3|m4a|aac|ogg|wav|webm)$/i.test(n)) return "audio";
      return "image";
    };

    const added = accepted.map((file) => ({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      file,
      preview: URL.createObjectURL(file),
      kind: detectKind(file),
    }));
    setMediaItems((prev) => [...prev, ...added]);
  };

  const removeMediaItem = (itemId) => {
    setMediaItems((prev) => {
      const target = prev.find((m) => m.id === itemId);
      if (target) URL.revokeObjectURL(target.preview);
      return prev.filter((m) => m.id !== itemId);
    });
  };

  const clearAllMedia = () => {
    mediaItemsRef.current.forEach((m) => URL.revokeObjectURL(m.preview));
    setMediaItems([]);
  };

  const startRecording = async () => {
    const requestId = ++recordingRequestRef.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (requestId !== recordingRequestRef.current || !isCreateOpenRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      mediaRecorderRef.current = new MediaRecorder(stream);
      audioChunksRef.current = [];
      mediaRecorderRef.current.ondataavailable = (event) => {
        if (event.data.size > 0) audioChunksRef.current.push(event.data);
      };
      mediaRecorderRef.current.onstop = () => {
        const mime = mediaRecorderRef.current?.mimeType || "audio/webm";
        const blob = new Blob(audioChunksRef.current, { type: mime });
        setAudioBlob(blob);
        setAudioPreviewUrl(URL.createObjectURL(blob));
        stream.getTracks().forEach((track) => track.stop());
      };
      mediaRecorderRef.current.start();
      setIsRecording(true);
    } catch (err) {
      if (requestId !== recordingRequestRef.current || !isCreateOpenRef.current) return;
      showToast("Impossible d'accéder au microphone. Vérifiez les permissions.", "error");
      console.error("Erreur d'enregistrement audio:", err);
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
    }
  };

  const discardRecording = () => {
    setAudioBlob(null);
    setAudioPreviewUrl(null);
  };

  const resetComposer = () => {
    setNewText("");
    setIsShadow(false);
    setShadowVillage("");
    setMood("");
    setPollData(null);
    clearAllMedia();
    setAudioBlob(null);
    setAudioPreviewUrl(null);
    setAlsoStory(false);
    setSubscribersOnly(false);
  };

  useEffect(() => {
    const openStoryComposer = () => {
      setCreateInitialTab("story");
      setIsCreateOpen?.(true);
    };
    window.addEventListener("baaro:open-create-story", openStoryComposer);
    return () => window.removeEventListener("baaro:open-create-story", openStoryComposer);
  }, [setIsCreateOpen]);

  const openCreate = () => {
    setCreateInitialTab("post");
    setIsCreateOpen?.(true);
  };

  const uploadComposerMedia = async () => {
    const uploadItems = mediaItems.map((item) => ({ id: item.id, file: item.file, type: item.kind || "image" }));
    let audioWaveform = null;
    if (audioBlob) {
      audioWaveform = await buildAudioWaveform(audioBlob).catch(() => null);
      const audioExt = audioFileExtension(audioBlob.type);
      const audioFile = new File([audioBlob], `voice-note.${audioExt}`, {
        type: audioBlob.type || "audio/webm",
      });
      uploadItems.push({
        id: "voice-note",
        file: audioFile,
        type: "audio",
        waveform: audioWaveform?.waveform,
        duration: audioWaveform?.duration,
      });
    }

    uploadProgressRef.current = new Map(uploadItems.map((item) => [item.id, 0]));
    setUploadFailed(false);
    setUploadProgress(uploadItems.length ? { percent: 0, label: "Préparation des médias…" } : null);
    const uploadJobs = uploadItems.map(async (item) => {
      const asset = await uploadExternalMedia(item.file, {
        folder: "posts",
        maxBytes: MAX_MEDIA_BYTES,
        maxImageSide: 1280,
        imageQuality: 0.72,
        onProgress: (percent) => {
          uploadProgressRef.current.set(item.id, percent);
          const values = [...uploadProgressRef.current.values()];
          const overall = Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
          setUploadProgress({ percent: overall, label: "Envoi des médias…" });
        },
      });
      return {
        url: asset.url,
        path: asset.path,
        type: item.type,
        ...(item.waveform ? { waveform: item.waveform, duration: item.duration } : {}),
      };
    });
    const results = await Promise.allSettled(uploadJobs);
    const uploaded = results.filter((result) => result.status === "fulfilled").map((result) => result.value);
    const failedUpload = results.find((result) => result.status === "rejected");
    if (failedUpload) {
      await Promise.all(uploaded.map((asset) => discardUploadedMedia(asset.path)));
      throw failedUpload.reason;
    }
    return uploaded;
  };

  const publishPost = async () => {
    const village = shadowVillage.trim().slice(0, 80);

    if (isShadow && village.length < 2) {
      throw new Error("Indique ton village ou ta ville pour publier en Ombre.");
    }

    if (audioBlob && audioBlob.size > MAX_MEDIA_BYTES) {
      throw new Error(`Note vocale trop lourde (max ${Math.round(MAX_MEDIA_BYTES / 1024 / 1024)} Mo)`);
    }

    const requestSignature = postRequestFingerprint({
      userId: activeUserId, text: newText, mood, isShadow, shadowVillage: isShadow ? shadowVillage.trim() : "",
      subscribersOnly: subscribersOnly && !isShadow, alsoStory, pollData,
      media: mediaItems.map(({ file }) => [file.name, file.type, file.size, file.lastModified]),
      audio: audioBlob ? [audioBlob.type, audioBlob.size] : null,
    });
    const requestStorageKey = `baaro:post-publish:v1:${activeUserId}`;
    let requestId = postRequestRef.current?.signature === requestSignature
      ? postRequestRef.current.id : null;
    if (!requestId) {
      try {
        const saved = JSON.parse(localStorage.getItem(requestStorageKey) || "null");
        if (saved?.signature === requestSignature && saved?.id) requestId = saved.id;
      } catch { /* stockage indisponible : reprise en mémoire */ }
    }
    if (!requestId) requestId = newPostRequestId();
    postRequestRef.current = { signature: requestSignature, id: requestId };
    try { localStorage.setItem(requestStorageKey, JSON.stringify({ signature: requestSignature, id: requestId })); } catch { /* stockage optionnel */ }

    const uploaded = await uploadComposerMedia();
    const first = uploaded[0] || null;
    const cleanText = String(newText || "").trim() + (mood ? ` (Humeur: ${mood})` : "");

    const payload = {
      author_id: activeUserId,
      client_request_id: requestId,
      text: cleanText,
      media_url: first?.url || null,
      media_type: first?.type || null,
      ...(uploaded.length ? { media_urls: uploaded } : {}),
      // envoyé seulement si demandé ; jamais en mode Ombre
      ...(subscribersOnly && !isShadow ? { audience: "subscribers" } : {}),
    };

    let legacyMode = false;
    let attemptPayload = { ...payload };
    let created = null;
    let postErr = null;
    let alreadyPublished = false;
    // Compatibilité stricte avec les schémas en migration : ne retirer qu’une
    // colonne optionnelle explicitement signalée comme absente par PostgREST.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      ({ data: created, error: postErr } = await supabase
        .from("posts").insert([attemptPayload]).select("id").single());
      if (!postErr) break;
      const message = String(postErr.message || "");
      const missingColumn = /column|schema cache|does not exist|could not find/i.test(message);
      if (postErr.code === "23505" && attemptPayload.client_request_id) {
        const { data: existing, error: lookupError } = await supabase
          .from("posts").select("id").eq("author_id", activeUserId)
          .eq("client_request_id", requestId).maybeSingle();
        if (!lookupError && existing?.id) {
          created = existing;
          postErr = null;
          alreadyPublished = true;
          break;
        }
        if (lookupError) { postErr = lookupError; break; }
      }
      if ("client_request_id" in attemptPayload && /client_request_id/i.test(message) && missingColumn) {
        const { client_request_id: _requestId, ...rest } = attemptPayload;
        attemptPayload = rest;
        continue;
      }
      const missingMediaUrls = "media_urls" in attemptPayload && /media_urls/i.test(message) && missingColumn;
      // Ne jamais supprimer le champ audience lors d’un retry : une publication
      // réservée pourrait sinon être rendue publique sur un schéma ancien.
      if (!missingMediaUrls) break;
      legacyMode = true;
      const { media_urls: _ignored, ...rest } = attemptPayload;
      attemptPayload = rest;
    }
    if (!postErr && legacyMode && uploaded.length > 1 && !("media_urls" in attemptPayload)) {
      showToast("Seul le premier média a été publié (migration SQL manquante)", "info");
    }

    if (postErr) {
      // Une erreur SQL explicite confirme l’échec. Sans code SQLSTATE, la réponse
      // peut avoir été perdue après l’INSERT : garder les médias évite une publication cassée.
      if (/^[0-9A-Z]{5}$/.test(String(postErr.code || ""))) {
        await Promise.all(uploaded.map((asset) => discardUploadedMedia(asset.path)));
      }
      throw postErr;
    }
    if (alreadyPublished) {
      await Promise.all(uploaded.map((asset) => discardUploadedMedia(asset.path)));
    } else if (legacyMode && uploaded.length > 1 && !("media_urls" in attemptPayload)) {
      await Promise.all(uploaded.slice(1).map((asset) => discardUploadedMedia(asset.path)));
    }

    if (postRequestRef.current?.id === requestId) postRequestRef.current = null;
    try {
      const saved = JSON.parse(localStorage.getItem(requestStorageKey) || "null");
      if (saved?.id === requestId) localStorage.removeItem(requestStorageKey);
    } catch { /* stockage optionnel */ }

    const pollQuestion = pollData?.question?.trim() || "";
    const pollOptions = (pollData?.options || [])
      .map((o) => (typeof o === "string" ? o.trim() : ""))
      .filter(Boolean);

    if (!alreadyPublished && created?.id && pollQuestion && pollOptions.length >= 2) {
      try {
        await createPollForPost(created.id, pollQuestion, pollOptions);
      } catch (pollErr) {
        handleDbError(pollErr, showToast, "Publication créée, mais le sondage a échoué");
      }
    }

    // une story est publique : pas de copie d'un contenu réservé
    if (!alreadyPublished && alsoStory && !subscribersOnly) {
      const storyMedia = uploaded.filter(
        (m) => m.type === "image" || m.type === "video"
      );
      try {
        const now = Date.now();
        for (const m of storyMedia) {
          await insertStory({
            author_id: activeUserId,
            media_url: m.url,
            media_type: m.type,
            caption: newText.trim() || null,
            publish_at: new Date(now).toISOString(),
            expires_at: new Date(now + STORY_DURATION_MS).toISOString(),
          });
        }
        if (storyMedia.length > 0) callSocial("story_published").catch(() => {});
      } catch (storyErr) {
        handleDbError(storyErr, showToast, "Publication créée, mais la story a échoué");
      }
    }

    resetComposer();
    setUploadProgress(null);
    setUploadFailed(false);
    setIsCreateOpen?.(false);
    showToast("Publication créée !", "success");
    loadPosts({ silent: true });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const [queueVersion, setQueueVersion] = useState(0);
  const [scheduleAt, setScheduleAt] = useState("");

  /** Enregistre un brouillon (sans date) ou programme la publication. */
  const handleQueue = async (publishAt) => {
    if (publishLockRef.current || submitting || !activeUserId) return;
    if (isShadow || pollData?.question?.trim() || alsoStory) {
      showToast("Ombre, sondage et story ne sont pas disponibles en brouillon ou programmation", "info");
      return;
    }
    if (!newText.trim() && !mediaItems.length && !audioBlob) return;
    if (publishAt && !(publishAt.getTime() > Date.now())) {
      showToast("Choisissez une date à venir", "info");
      return;
    }
    publishLockRef.current = true;
    setSubmitting(true);
    let uploaded = [];
    try {
      uploaded = await uploadComposerMedia();
      const { error } = await supabase.from("post_queue").insert({
        user_id: activeUserId,
        text: newText.trim() + (mood ? ` (Humeur: ${mood})` : ""),
        media_urls: uploaded,
        audience: subscribersOnly ? "subscribers" : "public",
        publish_at: publishAt?.toISOString() || null,
      });
      if (error) {
        // Échec SQL confirmé : on retire les médias envoyés.
        if (/^[0-9A-Z]{5}$/.test(String(error.code || ""))) {
          await Promise.all(uploaded.map((asset) => discardUploadedMedia(asset.path)));
        }
        throw error;
      }
      resetComposer();
      setScheduleAt("");
      setQueueVersion((value) => value + 1);
      showToast(publishAt ? "Publication programmée" : "Brouillon enregistré", "success");
    } catch (error) {
      handleDbError(error, showToast, "Enregistrement impossible");
    } finally {
      setUploadProgress(null);
      publishLockRef.current = false;
      setSubmitting(false);
    }
  };

  // Publie les programmations échues (utile si pg_cron n'est pas actif).
  useEffect(() => {
    if (!activeUserId) return undefined;
    let active = true;
    supabase.rpc("publish_my_due_posts").then(({ data, error }) => {
      if (active && !error && data > 0) {
        setQueueVersion((value) => value + 1);
        void loadPosts({ silent: true });
      }
    }, () => {});
    return () => { active = false; };
    // Une fois par compte.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeUserId]);

  const handlePublish = async () => {
    const hasText = Boolean(newText.trim());
    const hasMedia = mediaItems.length > 0;
    const hasAudio = Boolean(audioBlob);
    const pollQuestion = pollData?.question?.trim() || "";
    const pollOptions = (pollData?.options || [])
      .map((o) => (typeof o === "string" ? o.trim() : ""))
      .filter(Boolean);
    const hasPoll = Boolean(pollQuestion) && pollOptions.length >= 2;

    if (publishLockRef.current || submitting) return;

    if (pollQuestion && pollOptions.length < 2) {
      showToast("Un sondage demande au moins 2 options", "error");
      return;
    }

    if (!hasText && !hasMedia && !hasAudio && !hasPoll) return;

    if (!activeUserId) {
      showToast("Veuillez vous connecter pour publier", "error");
      return;
    }

    const oversized = mediaItems.find((m) => m.file && m.file.size > MAX_MEDIA_BYTES && !(m.kind === "image" && m.file.size <= MAX_IMAGE_SOURCE_BYTES));
    if (oversized) {
      showToast("Un média dépasse la limite de taille", "error");
      return;
    }
    if (audioBlob && audioBlob.size > MAX_MEDIA_BYTES) {
      showToast(`Note vocale trop lourde (max ${Math.round(MAX_MEDIA_BYTES / 1024 / 1024)} Mo)`, "error");
      return;
    }

    publishLockRef.current = true;
    setSubmitting(true);
    try {
      await publishPost();
    } catch (err) {
      setUploadFailed(true);
      handleDbError(err, showToast, "Échec de la publication");
    } finally {
      publishLockRef.current = false;
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="text-center py-12 text-xs font-medium tracking-widest uppercase opacity-70">
        {tr('ui.chargement_du_fil_d_actualite')}
      </div>
    );
  }

  if (feedError && !rawPosts.length) {
    return (
      <div className="text-center py-12 space-y-3" role="alert">
        <p className="text-sm !text-baaro-muted" >
          {tr('ui.impossible_de_charger_le_fil_pour_le_mom')}
        </p>
        <button
          type="button"
          onClick={() => loadPosts()}
          className="rounded-xl border px-4 py-2 text-xs font-bold !border-baaro-border-teal !text-baaro-teal"
        >
          {tr('ui.reessayer')}
        </button>
      </div>
    );
  }

  const pollQuestion = String(pollData?.question || "").trim();
  const pollOptionCount = (pollData?.options || []).filter((option) =>
    typeof option === "string" && option.trim()
  ).length;
  const hasValidPoll = Boolean(pollQuestion) && pollOptionCount >= 2;
  const canPublish = Boolean(
    newText.trim() || mediaItems.length || audioBlob || hasValidPoll
  );

  return (
    <div className="flex flex-col gap-4 sm:gap-6 max-w-2xl mx-auto w-full pb-20">
      {/* Le bouton est rendu via un portail dans document.body : il faut donc le
          démonter explicitement quand l'onglet Feed (gardé en vie) est caché. */}
      {profilePostsAuthorId && (
        <div className="flex items-center justify-between gap-3 rounded-xl border px-4 py-3 !border-baaro-border !bg-baaro-surface" >
          <strong className="text-sm !text-baaro-ivory" >{tr('ui.publications_du_membre')}</strong>
          <button type="button" onClick={onExitProfilePosts} className="shrink-0 text-xs font-semibold underline !text-baaro-gold" >
            {tr('ui.retour_au_fil')}
          </button>
        </div>
      )}

      {isActive && activeUserId && !isCreateOpen && !profilePostsAuthorId && (
        <FloatingCreateButton onCreatePost={openCreate} />
      )}

      {activeUserId && !profilePostsAuthorId && (
        <CreateHub
          open={Boolean(isCreateOpen)}
          initialTab={createInitialTab}
          onClose={() => setIsCreateOpen?.(false)}
          panels={{
            post: (
              <>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-medium !text-baaro-muted">{tr('ui.rediger_une_publication')}</div>

                <button
                  type="button"
                  onClick={() =>
                    window.dispatchEvent(
                      new CustomEvent("baaro:ai-draft", {
                        detail: {
                          prompt: newText.trim()
                            ? `Améliore ce brouillon de publication :\n"${newText.trim()}"\n\n`
                            : "Rédige une publication engageante pour BAARO : ",
                        },
                      })
                    )
                  }
                  title={tr('ui.rediger_avec_l_ia')}
                  className="px-3 py-1.5 rounded-xl transition-colors flex items-center gap-1.5 text-xs font-medium shadow-sm shrink-0"
                  style={{
                    background: "rgba(20, 184, 166, 0.15)",
                    color: COLORS.teal,
                    border: `1px solid ${COLORS.teal}40`,
                  }}
                >
                  <Sparkles size={14} />
                  <span>IA</span>
                </button>
              </div>

              <fieldset disabled={submitting} className="min-w-0 border-0 p-0 m-0">
              <RichTextComposer
                value={newText}
                onChange={setNewText}
                pollData={pollData}
                onPollChange={setPollData}
                rows={5}
                collapsibleTools
                placeholder={tr('ui.partagez_une_perspective_une_analyse_ou_')}
                className="!text-baaro-ivory"
              />
              </fieldset>
              {draftAvailable && !submitting && (
                <p className="text-[11px] !text-baaro-muted" >
                  {tr('ui.brouillon_enregistre_automatiquement_sur')}
                </p>
              )}

              {canRestrict && !isShadow && (
                <label className="flex items-center gap-2 text-xs select-none !text-baaro-ivory" >
                  <input type="checkbox" checked={subscribersOnly} disabled={submitting} onChange={(e) => setSubscribersOnly(e.target.checked)} />
                  <span>{tr('ui.reserve_a_mes_abonnes_payants')}</span>
                </label>
              )}
              <label
                className="flex items-center gap-2 text-xs select-none"
                style={{
                  color: mediaItems.length > 0 ? COLORS.ivory : COLORS.muted,
                  opacity: mediaItems.length > 0 ? 1 : 0.6,
                }}
              >
                <input
                  type="checkbox"
                  checked={alsoStory && mediaItems.length > 0 && !subscribersOnly}
                  disabled={mediaItems.length === 0 || submitting || subscribersOnly}
                  onChange={(e) => setAlsoStory(e.target.checked)}
                />
                <span>
                  Publier aussi en story
                  {mediaItems.length === 0 ? tr('ui.ajoutez_une_photo_ou_une_video') : ""}
                </span>
              </label>

              <div className="flex flex-wrap items-center gap-3 text-xs">
                <button type="button" disabled={submitting || !canPublish} onClick={() => void handleQueue(null)} className="underline disabled:opacity-50 !text-baaro-muted">
                  {tr('ui.enregistrer_en_brouillon')}
                </button>
                <input
                  type="datetime-local"
                  aria-label={tr('ui.date_de_programmation')}
                  value={scheduleAt}
                  min={toLocalInput(Date.now())}
                  onChange={(event) => setScheduleAt(event.target.value)}
                  className="rounded border bg-transparent px-1 py-0.5 !border-baaro-border !text-baaro-ivory"
                />
                <button type="button" disabled={submitting || !canPublish || !scheduleAt} onClick={() => void handleQueue(new Date(scheduleAt))} className="font-bold disabled:opacity-50 !text-baaro-gold">
                  {tr('ui.programmer')}
                </button>
              </div>
              <PostQueue
                userId={activeUserId}
                version={`${queueVersion}:${Boolean(isCreateOpen)}`}
                showToast={showToast}
                onPublished={() => { showToast("Publication créée !", "success"); void loadPosts({ silent: true }); }}
              />

              {mediaItems.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <div
                    className="flex items-center justify-between text-[12px] !text-baaro-muted"
                  >
                    <span>
                      {mediaItems.length}/{MAX_MEDIA_COUNT} média
                      {mediaItems.length > 1 ? "s" : ""}
                    </span>
                    <button type="button" onClick={clearAllMedia} className="underline">
                      {tr('ui.tout_retirer')}
                    </button>
                  </div>
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {mediaItems.map((m) => (
                      <div
                        key={m.id}
                        className="relative w-24 h-24 shrink-0 rounded-xl overflow-hidden border !border-baaro-border"
                      >
                        <button
                          type="button"
                          onClick={() => removeMediaItem(m.id)}
                          className="absolute top-1 right-1 z-10 p-1 rounded-full bg-black/70 text-white"
                          aria-label={tr('ui.retirer_ce_media')}
                        >
                          <X size={12} />
                        </button>
                        {m.kind === "video" ? (
                          <video
                            src={m.preview}
                            className="w-full h-full object-cover"
                            muted
                          />
                        ) : (
                          <img
                            src={m.preview}
                            alt={tr('ui.apercu')}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover"
                          />
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div
              className="relative z-10 flex items-center justify-between border-t p-3 flex-wrap gap-2 shrink-0 bg-baaro-surface !border-baaro-border pb-[max(0.75rem,env(safe-area-inset-bottom))]"
            >
              {uploadProgress && (
                <div className="basis-full" role="status" aria-live="polite">
                  <div className="flex justify-between text-[12px] mb-1 !text-baaro-muted" >
                    <span>{uploadFailed ? tr('ui.echec_de_lenvoi_reessayez') : uploadProgress.label}</span>
                    <span>{uploadProgress.percent}%</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div className="h-full rounded-full transition-[width] duration-200" style={{ width: `${uploadProgress.percent}%`, background: COLORS.teal }} />
                  </div>
                </div>
              )}
              <div className="flex items-center gap-2 flex-wrap">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,video/*"
                  multiple
                  className="hidden"
                  onChange={handlePickFiles}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="p-1.5 rounded-lg hover:bg-white/10 flex items-center gap-1.5 text-xs font-medium transition-colors !text-baaro-gold"
                >
                  <ImageIcon size={16} />
                  <span>{tr('ui.medias')}</span>
                </button>

                {!isRecording && !audioBlob && (
                  <button
                    type="button"
                    onClick={startRecording}
                    className="p-1.5 rounded-lg hover:bg-white/10 flex items-center gap-1.5 text-xs font-medium transition-colors !text-baaro-teal"
                  >
                    <Mic size={16} />
                    <span>{tr('ui.vocal')}</span>
                  </button>
                )}

                {isRecording && (
                  <button
                    type="button"
                    onClick={stopRecording}
                    className="p-1.5 rounded-lg bg-[var(--baaro-danger-glow)] text-[var(--baaro-danger)] flex items-center gap-1.5 text-xs font-medium animate-pulse transition-colors"
                  >
                    <Square size={16} fill="currentColor" />
                    <span>{tr('ui.arreter')}</span>
                  </button>
                )}

                {audioBlob && (
                  <>
                    <audio
                      src={audioPreviewUrl}
                      controls
                      className="h-8 max-w-[150px] rounded"
                    />
                    <button
                      type="button"
                      onClick={discardRecording}
                      className="p-1.5 rounded-lg hover:bg-[var(--baaro-danger-glow)] text-[var(--baaro-danger)] transition-colors"
                      title={tr('ui.supprimer_l_enregistrement')}
                    >
                      <Trash2 size={16} />
                    </button>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={handlePublish}
                disabled={submitting || !canPublish}
                className={`!bg-baaro-gold px-4 py-1.5 rounded-xl text-xs font-bold shadow-md flex items-center gap-1.5 disabled:opacity-50 transition-opacity ${submitting ? "publish-pop" : ""}`}
                style={{ color: "#000" }}
              >
                {submitting ? tr('ui.publication') : uploadFailed ? tr('ui.reessayer') : tr('ui.publier')} <Send size={13} />
              </button>
            </div>
              </>
            ),
            story: (
              <StoryComposer
                composer={storyComposer}
                userId={activeUserId}
                products={storyProducts}
                cart={storyCart}
                embedded
              />
            ),
          }}
        />
      )}

      {offlineFallback && (
        <div className="rounded-xl border px-3 py-2 text-xs !border-baaro-border-gold !text-baaro-gold !bg-baaro-surface" role="status" >
          {tr('ui.hors_connexion_affichage_de_vos_publicat')}
        </div>
      )}

      {!profilePostsAuthorId && <GuestBanner onUpgrade={onSaveGuestAccount} />}

      {!profilePostsAuthorId && activeUserId && <StoriesRail id={activeUserId} onOpenProfile={onOpenProfile} />}

      {activeUserId && !profilePostsAuthorId && (
        <SocialSuggestions
          user_id={activeUserId}
          followingIds={followingIds}
          onFollowChange={handleFollowChange}
          onOpenProfile={onOpenProfile}
        />
      )}

      {!profilePostsAuthorId && <div
        className="sticky z-30 flex gap-1 p-1 rounded-xl border backdrop-blur !border-baaro-border !bg-baaro-surface"
        style={{ top: 0 }}
      >
        {FEED_TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={feedTab === key}
            onClick={() => {
              autoLoadsRef.current = 0;
              setFeedTab(key);
              window.scrollTo({ top: 0 });
            }}
            className="flex-1 min-h-10 py-2 rounded-lg text-xs font-bold transition active:scale-95"
            style={
              feedTab === key
                ? { background: COLORS.gold, color: "#000" }
                : { color: "var(--baaro-text-on-dark-muted, #c2cad8)" }
            }
          >
            {label}
          </button>
        ))}
      </div>}

      {!profilePostsAuthorId && <FeedSearch hiddenAuthors={hidden.author} hiddenPosts={hidden.post} />}

      {!profilePostsAuthorId && <div className="grid grid-cols-2 gap-2">
        <select
          value={countryFilter}
          onChange={(event) => { autoLoadsRef.current = 0; setCountryFilter(event.target.value); }}
          aria-label={tr('ui.filtrer_le_feed_par_pays')}
          className="min-w-0 rounded-xl border px-3 py-2 text-xs outline-none !border-baaro-border !bg-baaro-surface !text-baaro-ivory"
        >
          <option value="">{tr('ui.tous_les_pays')}</option>
          {availableCountries.map((country) => (
            <option key={country.code} value={country.flag}>{country.flag} {country.label}</option>
          ))}
        </select>
        <select
          value={languageFilter}
          onChange={(event) => { autoLoadsRef.current = 0; setLanguageFilter(event.target.value); }}
          aria-label={tr('ui.filtrer_le_feed_par_langue_estimee')}
          className="min-w-0 rounded-xl border px-3 py-2 text-xs outline-none !border-baaro-border !bg-baaro-surface !text-baaro-ivory"
        >
          <option value="">{tr('ui.toutes_les_langues')}</option>
          {POST_LANGUAGE_OPTIONS.map(([code, label]) => (
            <option key={code} value={code}>{label} · estimée</option>
          ))}
        </select>
      </div>}
      {!profilePostsAuthorId && languageFilter && (
        <p className="-mt-1 text-[11px] !text-baaro-muted" >
          {tr('ui.filtre_linguistique_indicatif_calcule_lo')}
        </p>
      )}
      {!profilePostsAuthorId && (tagFilter || countryFilter || languageFilter) && (
        <button
          type="button"
          onClick={() => { setTagFilter(null); setCountryFilter(""); setLanguageFilter(""); autoLoadsRef.current = 0; }}
          className="self-start text-[11px] underline !text-baaro-muted"
        >
          {tr('ui.effacer_les_filtres')}
        </button>
      )}

      {!profilePostsAuthorId && newPostsCount > 0 && (
        <button
          key={newPostsCount}
          type="button"
          onClick={showNewPosts}
          className="animate-feed-new-posts fixed left-1/2 top-20 z-50 -translate-x-1/2 rounded-full border px-4 py-2 text-xs font-bold shadow-xl transition active:scale-95 !border-baaro-teal !bg-baaro-surface !text-baaro-teal"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {newPostsCount} nouveau{newPostsCount > 1 ? "x" : ""} post{newPostsCount > 1 ? "s" : ""} ↑
        </button>
      )}

      {!profilePostsAuthorId && tagFilter && (
        <div
          className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs !border-baaro-border-teal !bg-baaro-surface"
        >
          <span className="!text-baaro-ivory">
            Publications avec{" "}
            <strong className="!text-baaro-teal">#{tagFilter}</strong>
          </span>
          <button
            type="button"
            onClick={() => {
              autoLoadsRef.current = 0;
              setTagFilter(null);
            }}
            className="p-1 rounded-lg hover:bg-white/10 !text-baaro-muted"
            aria-label={tr('ui.retirer_le_filtre')}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {!profilePostsAuthorId && hidden.author.size > 0 && (
        <button type="button" onClick={() => void setHiddenState("author", [...hidden.author], false)} className="self-start text-[11px] underline !text-baaro-muted">
          {hidden.author.size} auteur{hidden.author.size > 1 ? "s" : ""} masqué{hidden.author.size > 1 ? "s" : ""} · Tout réafficher
        </button>
      )}

      {undoHide && (
        <div role="status" className="fixed inset-x-4 bottom-24 z-50 mx-auto flex max-w-md items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs shadow-xl !border-baaro-border !bg-baaro-surface !text-baaro-ivory">
          <span>{undoHide.type === "post" ? tr('ui.publication_masquee') : tr('ui.auteur_masque')}</span>
          <button type="button" onClick={() => { void setHiddenState(undoHide.type, [undoHide.id], false); setUndoHide(null); }} className="font-bold !text-baaro-gold">{tr('ui.annuler')}</button>
        </div>
      )}

      <div className="flex flex-col gap-4">
        {!profilePostsAuthorId && feedTab === "foryou" && !tagFilter && (
          <SponsoredPosts onOpenProfile={onOpenProfile} />
        )}
        {visiblePosts.map((post, index) => (
          <Fragment key={post.id}>
          <article
            data-post-id={post.id}
            data-author-id={post.author_id}
            className="glass-card baaro-feed-post rounded-2xl p-3 sm:p-5 shadow-xl border flex flex-col gap-3 relative !border-baaro-border"
            style={{ contentVisibility: "auto", containIntrinsicSize: "720px" }}
            onDoubleClick={(event) => {
              if (!activeUserId || post.is_shadow) return;
              if (!event.currentTarget.contains(event.target)) return;
              if (event.target.closest?.("button,a,input,textarea,select,label,audio,video,[role=button],[role=menu],[role=slider]")) return;
              window.dispatchEvent(new CustomEvent("baaro:double-like", { detail: { postId: post.id } }));
              showDoubleTapHeart(post.id);
            }}
          >
            {doubleTapPostId === post.id && <div className="doubletap-heart" aria-hidden="true"><Heart size={104} fill="currentColor" strokeWidth={1.2} /></div>}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => !post.is_shadow && onOpenProfile?.(post.author_id)}
                  className="w-10 h-10 rounded-full overflow-hidden border flex items-center justify-center font-bold text-sm shrink-0"
                  style={{
                    borderColor: COLORS.borderGold,
                    background: COLORS.surface,
                  }}
                >
                  {post.avatar ? (
                    <img
                      src={post.avatar}
                      alt={tr('ui.avatar')}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="!text-baaro-gold">
                      {post.display_name?.charAt(0) || "?"}
                    </span>
                  )}
                </button>
                <div>
                  <div className="flex items-center gap-2">
                    <p
                      className="font-bold text-sm flex items-center gap-1 !text-baaro-ivory"
                    >
                      {post.display_name} {post.flag}
                    </p>
                    <span className="text-xs !text-baaro-muted" >
                      ·
                    </span>
                    <span
                      className="text-xs font-normal !text-baaro-muted"
                    >
                      {formatDate(post.created_at)}
                    </span>
                    {post.audience === "subscribers" && (
                      <span className="rounded-full border px-1.5 text-[11px] font-bold !border-baaro-border-gold !text-baaro-gold" >
                        {tr('ui.abonnes_payants')}
                      </span>
                    )}
                  </div>
                  <p className="text-xs !text-baaro-muted" >
                    {post.handle}
                  </p>
                </div>
              </div>

              <div className="relative" data-post-menu>
                <button
                  type="button"
                  onClick={(event) => {
                    if (menuOpenId === post.id) {
                      setMenuOpenId(null);
                    } else {
                      menuTriggerRef.current = event.currentTarget;
                      setMenuOpenId(post.id);
                    }
                  }}
                  aria-label={`Actions de la publication de ${post.display_name || "membre"}`}
                  aria-expanded={menuOpenId === post.id}
                  aria-haspopup="menu"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
                >
                  <MoreHorizontal size={18} />
                </button>

                {menuOpenId === post.id && (
                  <div
                    ref={menuPanelRef}
                    role="menu"
                    onKeyDown={(event) => {
                      const items = [...(menuPanelRef.current?.querySelectorAll('[role="menuitem"]') || [])];
                      const current = items.indexOf(document.activeElement);
                      if (event.key === "Escape") {
                        event.preventDefault();
                        setMenuOpenId(null);
                        menuTriggerRef.current?.focus();
                      } else if (event.key === "Tab") {
                        setMenuOpenId(null);
                      } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && items.length) {
                        event.preventDefault();
                        const delta = event.key === "ArrowDown" ? 1 : -1;
                        items[(current + delta + items.length) % items.length]?.focus();
                      }
                    }}
                    className="absolute right-0 top-full mt-1 w-44 rounded-xl border shadow-xl z-20 overflow-hidden py-1"
                    style={{
                      background: COLORS.surface2,
                      borderColor: COLORS.border,
                    }}
                  >
                    {activeUserId && post.author_id === activeUserId ? (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setEditingId(post.id);
                            setEditText(post.text || "");
                            setMenuOpenId(null);
                          }}
                          className="w-full px-3 py-2 text-left text-xs font-medium flex items-center gap-2 hover:bg-white/10 !text-baaro-ivory"
                        >
                          <Pencil size={14} /> {tr('ui.modifier')}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => { setMenuOpenId(null); void handleTogglePinPost(post); }}
                          className="w-full px-3 py-2 text-left text-xs font-medium flex items-center gap-2 hover:bg-white/10"
                          style={{ color: post.is_pinned ? COLORS.gold : COLORS.ivory }}
                        >
                          <Pin size={14} fill={post.is_pinned ? "currentColor" : "none"} /> {post.is_pinned ? tr('ui.desepingler') : tr('ui.epingler_sur_le_profil')}
                        </button>
                        {!post.is_shadow && post.audience !== "subscribers" && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={async () => {
                              setMenuOpenId(null);
                              if (!window.confirm("Mettre cette publication en avant pendant 24 h ? Le prix s'affiche sur la page de paiement.")) return;
                              try {
                                await payCheckout("start_post_boost_checkout", { p_post_id: post.id });
                              } catch (error) {
                                const code = error?.message || "";
                                showToast(
                                  /ALREADY_BOOSTED/.test(code) ? "Cette publication est déjà boostée"
                                    : /POST_NOT_BOOSTABLE/.test(code) ? "Cette publication ne peut pas être boostée"
                                    : userError(error, "Boost impossible pour le moment."),
                                  "error"
                                );
                              }
                            }}
                            className="w-full px-3 py-2 text-left text-xs font-medium flex items-center gap-2 hover:bg-white/10 !text-baaro-gold"
                          >
                            {tr('ui.booster_24_h')}
                          </button>
                        )}
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMenuOpenId(null);
                            handleDeletePost(post.id);
                          }}
                          className="w-full px-3 py-2 text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--baaro-danger-glow)] text-[var(--baaro-danger)]"
                        >
                          <Trash2 size={14} /> {tr('ui.supprimer')}
                        </button>
                      </>
                    ) : (
                      <>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => { setMenuOpenId(null); void hideFromFeed("post", post); }}
                        className="w-full px-3 py-2 text-left text-xs font-medium flex items-center gap-2 hover:bg-white/10 !text-baaro-ivory"
                      >
                        <EyeOff size={14} /> {tr('ui.pas_interesse')}
                      </button>
                      {activeUserId && post.author_id && !post.is_shadow && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => { setMenuOpenId(null); void toggleAlert(post.author_id); }}
                          className="w-full px-3 py-2 text-left text-xs font-medium flex items-center gap-2 hover:bg-white/10 !text-baaro-ivory"
                        >
                          <Bell size={14} /> {hidden.alert.has(post.author_id) ? tr('ui.couper_les_alertes') : tr('ui.malerter_sil_publie')}
                        </button>
                      )}
                      {post.author_id && !post.is_shadow && !profilePostsAuthorId && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => { setMenuOpenId(null); void hideFromFeed("author", post); }}
                          className="w-full px-3 py-2 text-left text-xs font-medium flex items-center gap-2 hover:bg-white/10 !text-baaro-ivory"
                        >
                          <UserX size={14} /> {tr('ui.masquer_cet_auteur')}
                        </button>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={(event) => {
                          reportTriggerRef.current = event.currentTarget;
                          setReportPost(post);
                          setMenuOpenId(null);
                        }}
                        className="w-full px-3 py-2 text-left text-xs font-medium flex items-center gap-2 hover:bg-[var(--baaro-surface-hover)] text-[var(--baaro-warning)]"
                      >
                        <Flag size={14} /> {tr('ui.signaler')}
                      </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>

            {editingId === post.id ? (
              <div className="flex flex-col gap-2 my-2">
                <textarea
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  className="w-full p-3 rounded-xl border text-sm outline-none resize-none"
                  style={{
                    background: COLORS.surface,
                    borderColor: COLORS.border,
                    color: COLORS.ivory,
                  }}
                  rows={3}
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingId(null)}
                    className="px-3 py-1 rounded-lg text-xs !text-baaro-muted"
                  >
                    {tr('ui.annuler')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSaveEdit(post.id)}
                    disabled={savingEdit}
                    className="px-3 py-1 rounded-lg text-xs font-bold !bg-baaro-gold" style={{ color: "#000" }}
                  >
                    {savingEdit ? tr('ui.enregistrement') : tr('ui.enregistrer')}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <PostText
                  onOpen={() => trackOpen(post)}
                  text={post.text}
                  translated={translatedMap[post.id]}
                  hasMedia={getPostMedia(post).length > 0}
                  onHashtagClick={handleHashtagClick}
                  onMentionClick={handleMentionClick}
                />
                {post.updated_at && post.created_at && new Date(post.updated_at).getTime() - new Date(post.created_at).getTime() > 1500 && (
                  <span className="mt-1 block text-[11px] italic !text-baaro-muted" >{tr('ui.modifiee')}</span>
                )}
              </>
            )}

            {editingId !== post.id && post.text?.trim() && (
              <div className="flex justify-end -mt-1">
                <PostSpeechButton text={translatedMap[post.id] || post.text} showToast={showToast} />
              </div>
            )}

            {translatedMap[post.id] && (
              <p className="text-[11px] !text-baaro-muted" >
                {tr('ui.traduit_par_baaro')}
              </p>
            )}

            <MediaGallery items={getPostMedia(post)} onOpen={() => trackOpen(post)} />

            <PollCard postId={post.id} user_id={activeUserId} />
            <SocialPostEnhancements
              key={`${activeUserId || "guest"}:${post.id}`}
              post={post}
              user_id={activeUserId}
              interaction={{
                reactionCount: Number(post.likes_count || 0),
                shareCount: interactionMap.get(post.id)?.shareCount || 0,
                saved: interactionMap.get(post.id)?.saved || false,
                reaction: interactionMap.get(post.id)?.reaction || null,
              }}
              onInteraction={handleInteraction}
              isFollowing={
                followingIds ? followingIds.has(post.author_id) : null
              }
              onFollowChange={handleFollowChange}
            />

            <div
              className="flex flex-col gap-2 pt-2 border-t !border-baaro-border"
            >
              <div
                className="flex w-full items-center gap-2 overflow-x-auto pb-0.5 text-[12px] font-medium !text-baaro-muted"
              >
                <button
                  type="button"
                  onClick={() => handleRepost(post)}
                  className="flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 transition active:scale-95 hover:bg-white/5"
                  style={{
                    color: repostedPosts[post.id] ? COLORS.success : COLORS.muted,
                  }}
                >
                  <Repeat2 size={15} />
                  {Number(post.reposts_count || 0)}
                </button>

                <button
                  type="button"
                  onClick={(event) => openQuoteComposer(post, event)}
                  className="flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 transition active:scale-95 hover:bg-white/5 !text-baaro-muted"
                  aria-label={tr('ui.citer_cette_publication')}
                  title={tr('ui.citer_cette_publication')}
                >
                  <Quote size={14} /> {tr('ui.citer')}
                </button>

                {activeUserId && post.author_id === activeUserId && (
                  <div className="flex shrink-0 items-center gap-1.5 ml-1">
                    <button
                      type="button"
                      onClick={() =>
                        setEngagement({ type: "postLikes", id: post.id })
                      }
                      className="text-[11px] underline hover:text-white"
                    >
                      {tr('ui.j_aime')}
                    </button>
                    <span>·</span>
                    <button
                      type="button"
                      onClick={() =>
                        setEngagement({ type: "postReposts", id: post.id })
                      }
                      className="text-[11px] underline hover:text-white"
                    >
                      {tr('ui.reposts')}
                    </button>
                    <span>·</span>
                    <button
                      type="button"
                      onClick={() =>
                        setEngagement({ type: "postViews", id: post.id })
                      }
                      className="text-[11px] underline hover:text-white flex items-center gap-0.5"
                    >
                      <Eye size={11} /> {post.views_count ?? 0}
                    </button>
                    <span>·</span>
                    <button
                      type="button"
                      onClick={(event) => {
                        performanceTriggerRef.current = event.currentTarget;
                        setQuotePost(null);
                        setPerformancePost(post);
                      }}
                      className="text-[11px] underline hover:text-white"
                    >
                      {tr('ui.performance')}
                    </button>
                  </div>
                )}
              </div>

              <div className="flex w-full items-center gap-2 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => toggleComments(post.id)}
                  aria-label={commentOpen[post.id] ? tr('ui.masquer_les_commentaires') : tr('ui.afficher_les_commentaires')}
                  aria-expanded={Boolean(commentOpen[post.id])}
                  className="flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs transition hover:bg-white/5 !text-baaro-muted"
                >
                  <MessageCircle size={15} />
                  <span>{post.comments_count || 0} Commentaires</span>
                </button>

                <TranslateButton
                  text={typeof post.text === "string" ? post.text : ""}
                  isTranslated={!!translatedMap[post.id]}
                  preferredLang="fr"
                  quickLangs={["bm", "wo", "fuc", "dyu", "snk"]}
                  onTranslated={(translated) =>
                    setTranslatedMap((prev) => ({
                      ...prev,
                      [post.id]: translated,
                    }))
                  }
                  onClear={() =>
                    setTranslatedMap((prev) => ({ ...prev, [post.id]: null }))
                  }
                />

                <AskAiButton
                  text={typeof post.text === "string" ? post.text : ""}
                />

                {post.author_id !== activeUserId && !post.is_shadow && (
                  <TipButton
                    recipientId={post.author_id}
                    postId={post.id}
                    compact
                  />
                )}
              </div>
            </div>

            
            {commentOpen[post.id] && (
              <div className="pt-3 border-t space-y-3 !border-baaro-border">
                {commentMeta?.[post.id]?.hasMore && (
                  <button
                    type="button"
                    onClick={() => loadComments(post.id, true)}
                    disabled={commentMeta?.[post.id]?.loading}
                    className="w-full text-center text-[11px] font-bold text-baaro-teal py-1 disabled:opacity-50"
                  >
                    {commentMeta?.[post.id]?.loading ? tr('ui.chargement') : tr('ui.voir_plus_de_commentaires')}
                  </button>
                )}

                {commentMeta?.[post.id]?.loading && !commentsMap[post.id]?.length && (
                  <p className="text-center text-[11px] opacity-60">{tr('ui.chargement')}</p>
                )}
                {commentMeta?.[post.id]?.error && (
                  <button type="button" onClick={() => loadComments(post.id)} className="w-full text-center text-[11px] underline">
                    {tr('ui.chargement_impossible_reessayer')}
                  </button>
                )}
                {commentMeta?.[post.id]?.loading === false && !commentMeta[post.id].error && !commentsMap[post.id]?.length && (
                  <p className="text-center text-[11px] opacity-60">{tr('ui.aucun_commentaire_sois_le_premier')}</p>
                )}

                {(commentsMap[post.id]?.length || 0) > 1 && (
                  <div className="flex gap-1.5" role="group" aria-label={tr('ui.trier_les_commentaires')}>
                    {[["recent", "Récents"], ["top", "Populaires"]].map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={commentSort === value}
                        onClick={() => setCommentSort(value)}
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${commentSort === value ? "bg-white text-black" : "bg-white/10 opacity-70"}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}

                {orderThreads(commentsMap[post.id], { sort: commentSort }).map((c) => {
                  if (c.hidden_at && c.author_id !== activeUserId && !revealedComments[c.id]) {
                    return (
                      <div key={c.id} className="rounded-lg bg-white/5 px-2.5 py-1.5 text-[11px] opacity-70" style={c.depth ? { marginLeft: `${Math.min(c.depth, 4) * 12}px` } : undefined}>
                        Commentaire masqué après des signalements.{" "}
                        <button type="button" onClick={() => setRevealedComments((prev) => ({ ...prev, [c.id]: true }))} className="font-bold underline">
                          {tr('ui.afficher')}
                        </button>
                      </div>
                    );
                  }
                  const { voiceUrl, caption } = parseComment(c.text);
                  const isReply = c.depth > 0;
                  const openAuthor = () => onOpenProfile?.(c.author_id);
                  const isEditing = editingId === c.id;
                  return (
                    <div
                      key={c.id}
                      className={`text-xs flex gap-2 ${isReply ? "border-l-2 border-white/10 pl-2" : ""}`}
                      style={c.depth ? { marginLeft: `${Math.min(c.depth, 4) * 12}px` } : undefined}
                    >
                      <button type="button" onClick={openAuthor} aria-label={`Voir le profil de ${c.author}`} className="h-7 w-7 shrink-0 rounded-full overflow-hidden bg-zinc-800">
                        <img
                          src={c.avatar_url ? avatarUrl(c.avatar_url) : baaroLogo}
                          alt=""
                          className="h-full w-full object-cover"
                          loading="lazy"
                        />
                      </button>
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button type="button" onClick={openAuthor} className="font-bold !text-baaro-ivory">
                            {c.handle ? `@${String(c.handle).replace(/^@/, "")}` : c.author}
                          </button>
                          {c.is_pinned && (
                            <span className="text-[10px] font-bold text-baaro-gold">{tr('ui.epingle')}</span>
                          )}
                          {c.author_id === post.author_id && !post.is_shadow && (
                            <span className="text-[10px] px-1.5 rounded-full bg-white/10 font-bold">{tr('ui.auteur')}</span>
                          )}
                          <span className="text-[10px] opacity-50">
                            {formatDate(c.created_at)}
                          </span>
                          {c.updated_at && c.updated_at !== c.created_at && (
                            <span className="text-[10px] opacity-40">{tr('ui.modifie')}</span>
                          )}
                        </div>

                        {c.parent && (
                          <p className="text-[10px] opacity-50">↳ Réponse à @{String(c.parent.handle || c.parent.author || "").replace(/^@/, "")}</p>
                        )}

                        {isEditing ? (
                          <div className="mt-1 flex gap-1.5 items-center">
                            <input
                              value={editText}
                              onChange={(e) => setEditText(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" && !e.nativeEvent.isComposing) saveEdit(post.id, c.id, !!voiceUrl);
                                if (e.key === "Escape") cancelEdit();
                              }}
                              maxLength={voiceUrl ? 1700 : 2000}
                              aria-label={tr('ui.modifier_le_commentaire')}
                              className="flex-1 min-w-0 rounded-lg px-2 py-1 text-xs border outline-none"
                              style={{ background: "var(--baaro-surface2, #1A2740)", borderColor: "rgba(255,255,255,0.1)", color: "#F4EFE3" }}
                              autoFocus
                            />
                            <button type="button" onClick={() => saveEdit(post.id, c.id, !!voiceUrl)} className="text-[11px] font-bold text-baaro-gold">OK</button>
                            <button type="button" onClick={cancelEdit} className="text-[11px] opacity-60">{tr('ui.annuler')}</button>
                          </div>
                        ) : (
                          <>
                            {caption ? <CommentText text={translatedMap[c.id] || caption} onOpenProfile={onOpenProfile} className="mt-0.5 !text-baaro-muted" /> : null}
                            {voiceUrl && (
                              <audio src={voiceUrl} controls preload="none" className="mt-1 h-8 w-full max-w-[220px]" />
                            )}
                          </>
                        )}

                        {!isEditing && caption && (
                          <div className="mt-1">
                            <TranslateButton
                              text={caption}
                              isTranslated={!!translatedMap[c.id]}
                              preferredLang="fr"
                              quickLangs={["bm", "wo", "fuc", "dyu", "snk"]}
                              onTranslated={(translated) => setTranslatedMap((prev) => ({ ...prev, [c.id]: translated }))}
                              onClear={() => setTranslatedMap((prev) => ({ ...prev, [c.id]: null }))}
                            />
                          </div>
                        )}

                        {!isEditing && (
                          <div className="flex flex-wrap items-center gap-3 mt-1">
                            <CommentActions kind="post" comment={c} userId={activeUserId} likes={commentLikes} />
                            {activeUserId && (
                              <>
                            <button
                              type="button"
                              onClick={() => setReplyTo((prev) => ({ ...prev, [post.id]: { id: c.id, author: c.handle || c.author } }))}
                              className="text-[11px] font-bold opacity-60 hover:opacity-100"
                            >
                              {tr('ui.repondre')}
                            </button>
                            {c.author_id === activeUserId && (
                              <button type="button" onClick={() => startEdit(c)} className="text-[11px] font-bold opacity-60 hover:opacity-100">
                                {tr('ui.modifier')}
                              </button>
                            )}
                            {post.author_id === activeUserId && !c.depth && (
                              <button type="button" onClick={() => pinComment(post.id, c.id, !c.is_pinned)} className="text-[11px] font-bold opacity-60 hover:opacity-100">
                                {c.is_pinned ? tr('ui.desepingler') : tr('ui.epingler')}
                              </button>
                            )}
                            {(c.author_id === activeUserId || post.author_id === activeUserId) && (
                              <button type="button" onClick={() => handleDeleteComment(post.id, c.id)} className="text-[11px] font-bold text-[var(--baaro-danger)] opacity-70 hover:opacity-100">
                                {tr('ui.supprimer')}
                              </button>
                            )}
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}

                {activeUserId && (
                  <div className="space-y-1.5 pt-1">
                    {replyTo?.[post.id] && (
                      <div className="flex items-center gap-2 text-[11px] text-baaro-teal">
                        <span>↳ Réponse à @{String(replyTo[post.id].author || "").replace(/^@/, "")}</span>
                        <button type="button" onClick={() => setReplyTo((prev) => ({ ...prev, [post.id]: null }))} className="opacity-60">✕</button>
                      </div>
                    )}
                    <MentionSuggestions
                      value={newCommentText[post.id] || ""}
                      onChange={(next) => setNewCommentText((prev) => ({ ...prev, [post.id]: next }))}
                    />
                    <div className="flex items-center gap-2">
                      <input
                        value={newCommentText[post.id] || ""}
                        aria-label={`Commentaire pour la publication de ${post.display_name || "membre"}`}
                        onChange={(e) =>
                          setNewCommentText((prev) => ({
                            ...prev,
                            [post.id]: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && sendComment(post.id)}
                        placeholder={replyTo?.[post.id] ? tr('ui.ecrire_une_reponse') : tr('ui.ecrire_un_commentaire')}
                        className="flex-1 min-w-0 px-3 py-1.5 rounded-lg border text-xs outline-none"
                        style={{
                          background: "var(--baaro-surface2, #1A2740)",
                          borderColor: "rgba(255,255,255,0.1)",
                          color: "#F4EFE3",
                        }}
                        maxLength={commentRec.blob && commentRec.postId === post.id ? 1700 : 2000}
                        enterKeyHint="send"
                      />

                      {commentRec.recording && commentRec.postId === post.id ? (
                        <button type="button" onClick={stopCommentRecording} className="p-1.5 rounded-lg bg-[var(--baaro-danger-glow)] text-[var(--baaro-danger)] animate-pulse" aria-label={tr('ui.arreter_l_enregistrement')}>
                          <Square size={13} fill="currentColor" />
                        </button>
                      ) : commentRec.blob && commentRec.postId === post.id ? (
                        <>
                          <audio src={commentRec.url} controls className="h-8 max-w-[110px]" />
                          <button type="button" onClick={discardCommentRecording} className="p-1.5 text-[var(--baaro-danger)]" aria-label={tr('ui.supprimer_le_vocal')}>
                            <Trash2 size={13} />
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => startCommentRecording(post.id)}
                          disabled={commentRecordingPending || (commentRec.recording && commentRec.postId !== post.id) || (commentRec.blob && commentRec.postId !== post.id)}
                          className="p-1.5 rounded-lg disabled:opacity-40 !text-baaro-teal"
                          aria-label={tr('ui.enregistrer_un_vocal')}
                        >
                          <Mic size={13} />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => sendComment(post.id)}
                        disabled={sendingComments.has(post.id) || (!(newCommentText[post.id] || "").trim() && !(commentRec.blob && commentRec.postId === post.id))}
                        aria-label={tr('ui.envoyer_le_commentaire')}
                        className="p-1.5 rounded-lg disabled:opacity-50 !bg-baaro-gold"
                        style={{ color: "#000" }}
                      >
                        <Send size={13} />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

          </article>
          {!profilePostsAuthorId && feedTab === "foryou" && !tagFilter && index === Math.min(2, visiblePosts.length - 1) && (
            <VideoSuggestions userId={activeUserId} />
          )}
          {!profilePostsAuthorId && feedTab === "foryou" && !tagFilter && (index + 1) % 6 === 0 && (
            <AdSlot variant={Math.floor((index + 1) / 6) % 2 ? "banner" : "native"} />
          )}
          </Fragment>
        ))}

        {!profilePostsAuthorId && feedTab === "foryou" && !tagFilter && visiblePosts.length === 0 && (
          <VideoSuggestions userId={activeUserId} />
        )}

        {visiblePosts.length === 0 && !hasMore && (
            <p className="text-center text-xs py-10 !text-baaro-muted" >
              {profilePostsAuthorId ? tr('ui.ce_membre_na_pas_encore_de_publication_v')
                : offlineFallback ? tr('ui.aucune_publication_enregistree_nest_disp')
                : tagFilter ? `Aucune publication avec #${tagFilter} pour l'instant.`
                : countryFilter ? `Aucune publication chargée pour ${COUNTRY_BY_FLAG.get(countryFilter)?.label || "ce pays"}.`
                  : languageFilter ? `Aucune publication chargée correspondant à la langue ${POST_LANGUAGE_OPTIONS.find(([code]) => code === languageFilter)?.[1] || "choisie"}.`
                    : feedTab === "following" && !followingIds ? tr('ui.chargement_de_vos_abonnements')
                    : feedTab === "following" && followingIds.size === 0 ? tr('ui.vous_ne_suivez_encore_personne_appuyez_s')
                    : feedTab === "following" ? tr('ui.aucune_publication_des_comptes_que_vous_')
                      : tr('ui.aucune_publication_disponible_pour_le_mo')}
            </p>
          )}
      </div>

      {hasMore && (
        <div className="py-4 text-center !text-baaro-muted" >
          <div ref={sentinelRef} aria-hidden="true" className="h-1" />
          {loadingMore ? (
            <p role="status" className="text-[12px]">{tr('ui.chargement')}</p>
          ) : (
            <button
              type="button"
              onClick={() => {
                autoLoadsRef.current = 0;
                void loadMore();
              }}
              className="rounded-full border px-4 py-2 text-xs font-semibold !border-baaro-border !text-baaro-ivory"
            >
              {feedError ? tr('ui.echec_du_chargement_reessayer') : tr('ui.charger_plus_de_publications')}
            </button>
          )}
        </div>
      )}

      {!hasMore && visiblePosts.length > 0 && (
        <p className="text-center text-[12px] py-6 !text-baaro-muted" >
          {tr('ui.vous_avez_tout_vu')}
        </p>
      )}

      {reportPost && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div
            ref={reportDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="report-post-title"
            className="w-full max-w-md rounded-2xl p-5 border flex flex-col gap-4 !bg-baaro-surface !border-baaro-border"
          >
            <h3 id="report-post-title" className="font-bold text-sm !text-baaro-ivory" >
              {tr('ui.signaler_cette_publication')}
            </h3>
            <p className="text-xs !text-baaro-muted" >
              {tr('ui.choisissez_le_motif_du_signalement')}
            </p>
            <div className="flex flex-col gap-2">
              {REPORT_REASONS.map((reason) => (
                <label
                  key={reason}
                  className="flex items-center gap-2 text-xs cursor-pointer !text-baaro-ivory"
                >
                  <input
                    type="radio"
                    ref={reportReason === reason ? reportInitialFocusRef : undefined}
                    name="reportReason"
                    value={reason}
                    checked={reportReason === reason}
                    onChange={(e) => setReportReason(e.target.value)}
                  />
                  <span>{reason}</span>
                </label>
              ))}
            </div>
            <div
              className="flex justify-end gap-2 pt-2 border-t !border-baaro-border"
            >
              <button
                type="button"
                onClick={() => setReportPost(null)}
                className="px-3 py-1.5 rounded-lg text-xs !text-baaro-muted"
              >
                {tr('ui.annuler')}
              </button>
              <button
                type="button"
                onClick={handleSendReport}
                className="px-3 py-1.5 rounded-lg text-xs font-bold bg-[var(--baaro-warning)] text-[var(--baaro-bg,#0B1220)]"
              >
                {tr('ui.envoyer_le_signalement')}
              </button>
            </div>
          </div>
        </div>
      )}

      {quotePost && (
        <div role="presentation" className="fixed inset-0 z-[85] bg-black/75 flex items-center justify-center p-4" onClick={() => setQuotePost(null)}>
          <div
            ref={quoteDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="quote-post-title"
            tabIndex={-1}
            className="w-full max-w-md rounded-2xl border p-4 flex flex-col gap-3 !bg-baaro-surface !border-baaro-border"
            onClick={(event) => event.stopPropagation()}
          >
            <h3 id="quote-post-title" className="font-bold text-sm !text-baaro-ivory" >{tr('ui.citer_cette_publication')}</h3>
            <div className="flex items-center justify-between gap-2 text-xs !text-baaro-muted" >
              <span className="font-semibold">{quotePost.display_name || "Membre BAARO"} <span className="font-normal">{quotePost.handle || ""}</span></span>
              <span>{getPostMedia(quotePost).length ? `${getPostMedia(quotePost).length} média(s)` : tr('ui.publication_texte')}</span>
            </div>
            <textarea
              ref={quoteInitialFocusRef}
              value={quoteText}
              aria-label={tr('ui.commentaire_de_la_citation')}
              onChange={(event) => setQuoteText(event.target.value)}
              rows={3}
              maxLength={2000}
              placeholder={tr('ui.ajoutez_votre_commentaire')}
              className="w-full rounded-xl border p-3 text-sm outline-none resize-none !bg-baaro-surface2 !border-baaro-border !text-baaro-ivory"
            />
            <blockquote className="rounded-xl border-l-2 p-3 text-xs !border-baaro-teal !bg-baaro-surface2 !text-baaro-muted" >
              {String(quotePost.text || "Publication média").slice(0, 320)}
              {String(quotePost.text || "").length > 320 ? "…" : ""}
            </blockquote>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setQuotePost(null)} className="rounded-lg px-3 py-2 text-xs !text-baaro-muted" >{tr('ui.annuler')}</button>
              <button type="button" onClick={handleQuoteRepost} disabled={!quoteText.trim() || quoteSubmitting} className="rounded-lg px-3 py-2 text-xs font-bold disabled:opacity-50 !bg-baaro-gold" style={{ color: "#000" }}>{quoteSubmitting ? tr('ui.publication_2') : tr('ui.publier_la_citation')}</button>
            </div>
          </div>
        </div>
      )}

      {performancePost && performancePost.author_id === activeUserId && (
        <div role="presentation" className="fixed inset-0 z-[85] bg-black/75 flex items-center justify-center p-4" onClick={() => setPerformancePost(null)}>
          <div
            ref={performanceDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="performance-dialog-title"
            tabIndex={-1}
            className="w-full max-w-sm rounded-2xl border p-4 !bg-baaro-surface !border-baaro-border"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 id="performance-dialog-title" className="font-bold text-sm !text-baaro-ivory" >{tr('ui.performance_de_votre_post')}</h3>
              <button ref={performanceInitialFocusRef} type="button" onClick={() => setPerformancePost(null)} aria-label={tr('ui.fermer')} className="p-1"><X size={18} /></button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {[
                ["Vues", performancePost.views_count ?? 0],
                ["J’aime", performancePost.likes_count ?? 0],
                ["Reposts", performancePost.reposts_count ?? 0],
                ["Commentaires", performancePost.comments_count ?? 0],
                ...(insights && !insights.failed ? [
                  ["Personnes atteintes", insights.reach],
                  ["Ouvertures", insights.opens],
                  ["Lecture moyenne (s)", insights.read_seconds],
                  ["Favoris", insights.saves],
                  ["Partages", insights.shares],
                ] : []),
              ].map(([label, value]) => (
                <div key={label} className="rounded-xl p-3 !bg-baaro-surface2" >
                  <p className="text-[11px] !text-baaro-muted" >{label}</p>
                  <p className="text-xl font-black !text-baaro-teal" >{Number(value) || 0}</p>
                </div>
              ))}
            </div>
            {!insights && <p role="status" className="mt-3 text-[11px] !text-baaro-muted">{tr('ui.chargement_des_statistiques_detaillees')}</p>}
            {insights?.failed && <p role="alert" className="mt-3 text-[11px] !text-baaro-muted">{tr('ui.statistiques_detaillees_indisponibles_po')}</p>}
            <p className="mt-3 text-[11px] !text-baaro-muted" >{tr('ui.statistiques_visibles_uniquement_par_lau')}</p>
          </div>
        </div>
      )}

      {engagement && (
        <EngagementList
          type={engagement.type}
          targetId={engagement.id}
          ownerId={activeUserId}
          viewerId={activeUserId}
          onClose={() => setEngagement(null)}
        />
      )}
    </div>
  );
}

export default FeedTab;
