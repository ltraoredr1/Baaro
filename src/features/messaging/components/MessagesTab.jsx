/**
 * BAARO MessagesTab — messagerie (texte E2E, médias, vocal via Cloudflare R2, appels)
 */
import { userError } from "../../../lib/userError.js";
import { useMessaging } from "../hooks/useMessaging.js";
import { useChatPrefs } from "../hooks/useChatPrefs.js";
import { usePresence } from "../hooks/usePresence.js";
import { getSecureItem } from "../../../lib/messageOutbox.js";
import { useMessageExtras } from "../hooks/useMessageExtras.js";
import { useTranslation } from "react-i18next";
import { Fragment, useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from "react";
import {
  ArrowLeft, MessageCircle, Plus, X, Search,
  Loader2, ChevronDown, Phone, Pin, PinOff, Wrench, Archive, ArchiveRestore, CheckCheck, MoreVertical, Bell, BellOff, Lock, Copy, Check, Eye, EyeOff
} from "lucide-react";
import { COLORS as THEME_COLORS } from "../../../theme.js";
import { supabase } from "../../../supabaseClient.js";
import { uploadChatFile, uploadVoiceBlob, mimeToMessageType } from "../../../lib/chatMedia.js";
import { discardUploadedMedia } from "../../../lib/externalMedia.js";
import { createCallRoom, getCallToken, createCallRecord, requestCallPermissions } from "../lib/chatCalls.js";
import {
  deserializePayload,
  decryptMessage,
  normalizeRecoveryInput,
} from "../lib/crypto.js";
import { makeClientMessageId } from "../lib/chatFeatures.js";
import { ChatInput, MAX_FILE_MB } from "./ChatInput.jsx";
import { MessageBubble, messagePreviewText } from "./MessageBubble.jsx";
import { AutoTranslateToggle } from "./AutoTranslateToggle.jsx";
import { ChatSearch } from "./ChatSearch.jsx";
import { CallLog } from "./CallLog.jsx";
import { EphemeralSetting, ephemeralLabel, useEphemeral } from "./EphemeralSetting.jsx";
import { messageService } from "../lib/messageService.js";
import { isValidAuthUserId } from "../../../lib/currentUserId.js";
import { matches } from "../../../lib/listUtils.js";
import { OPEN_CHAT_EVENT, OPEN_CHAT_KEY } from "../../../lib/openChat.js";
import { useSocial } from "../../../hooks/useSocial.js";
import { removeDelivered } from "../../../lib/deliveredNotifications.js";

const PENDING_VIDEO_MESSAGE_KEY = "baaro:pending_video_message";
const VIDEO_MESSAGE_TTL_MS = 10 * 60 * 1000;

function readPendingVideoMessage() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(PENDING_VIDEO_MESSAGE_KEY) || "null");
    const age = Date.now() - Number(saved?.at);
    if (!saved?.requestId || !isValidAuthUserId(saved?.recipient?.id) ||
        !isValidAuthUserId(saved?.videoId) ||
        !Number.isFinite(age) || age < 0 || age >= VIDEO_MESSAGE_TTL_MS) {
      sessionStorage.removeItem(PENDING_VIDEO_MESSAGE_KEY);
      return null;
    }
    const shareUrl = new URL(String(saved.shareUrl || ""));
    if (shareUrl.protocol !== "https:" && shareUrl.protocol !== "http:") return null;
    return { ...saved, shareUrl: shareUrl.toString() };
  } catch {
    return null;
  }
}

function clearPendingVideoMessage(requestId) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(PENDING_VIDEO_MESSAGE_KEY) || "null");
    if (!requestId || saved?.requestId === requestId) {
      sessionStorage.removeItem(PENDING_VIDEO_MESSAGE_KEY);
    }
  } catch {
    /* stockage indisponible */
  }
}

function formatRelativeTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const diff = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diff < 60) return "À l’instant";
  if (diff < 3600) return `${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} h`;
  if (diff < 604800) return `${Math.floor(diff / 86400)} j`;
  return d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}

function dayKey(iso) {
  return iso ? new Date(iso).toDateString() : "";
}

function dayLabel(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Aujourd’hui";
  if (d.toDateString() === yesterday.toDateString()) return "Hier";
  return d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
}

// `plain` : texte déjà déchiffré du dernier message (sinon on affiche « Message chiffré »)
function lastMessagePreview(msg, myId, plain) {
  if (!msg) return "Nouvelle conversation";
  const prefix = msg.sender_id && msg.sender_id === myId ? "Vous : " : "";
  if (msg.deleted_at) return "Message supprimé";
  if (msg.type === "voice") return `${prefix}🎤 Message vocal`;
  if (msg.type === "image") return `${prefix}📷 Photo`;
  if (msg.type === "video") return `${prefix}🎬 Vidéo`;
  if (msg.type === "file") return `${prefix}📎 ${msg.file_name || "Fichier"}`;
  if (plain) return prefix + plain;
  const raw = msg.text || msg.content;
  let encrypted = false;
  try {
    encrypted = !!deserializePayload(raw);
  } catch {
    encrypted = false;
  }
  if (encrypted) return `${prefix}🔒 Message chiffré`;
  return prefix + ((raw || "").slice(0, 80) || "…");
}

const FALLBACK = {
  bg: "#0B1220",
  surface: "#111A2C",
  surface2: "rgba(255,255,255,0.06)",
  border: "rgba(255,255,255,0.08)",
  borderGold: "rgba(217,174,82,0.28)",
  ivory: "#F5F3EF",
  muted: "rgba(245,243,239,0.55)",
  gold: "#D9AE52",
  teal: "#2DBFA6",
};

// Défini hors du composant : sinon il est recréé (et remonté) à chaque rendu → clignotement des avatars
function Avatar({ src, flag, size = 44, bg }) {
  return (
    <div
      className="relative flex-shrink-0 rounded-full overflow-hidden ring-2 ring-white/10"
      style={{ width: size, height: size, background: bg }}
    >
      {src ? (
        <img src={src} alt="" className="w-full h-full object-cover" />
      ) : (
        <div className="w-full h-full flex items-center justify-center text-lg">{flag || "🌍"}</div>
      )}
    </div>
  );
}

// Configuration / récupération des clés de chiffrement par PIN à 4 chiffres.
// setup : choisir un PIN · unlock : saisir le PIN sur un nouvel appareil · reset : nouvelle clé
// (backupKind "legacy" : anciens comptes, qui gardent leur ancien code de récupération long)
function KeyRecoveryPanel({ mode, backupKind, C, onSetup, onUnlock, onReset }) {
  const [view, setView] = useState(mode); // permet de passer de "unlock" à "reset"
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [legacyCode, setLegacyCode] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [remembered, setRemembered] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const legacyUnlock = view === "unlock" && backupKind === "legacy";
  const needsConfirm = view === "setup" || view === "reset" || legacyUnlock;

  const texts = {
    setup: {
      title: "Protège tes messages",
      body: "Choisis un PIN à 4 chiffres. Il te permettra de retrouver tes conversations sur un nouvel appareil, sans rien perdre.",
      button: "Activer la messagerie sécurisée",
    },
    unlock: {
      title: "Retrouve tes conversations",
      body: legacyUnlock
        ? "Saisis une dernière fois ton ancien code de récupération, puis choisis un PIN à 4 chiffres : il le remplacera."
        : "Saisis ton PIN à 4 chiffres pour déverrouiller tes messages sur cet appareil.",
      button: "Déverrouiller",
    },
    reset: {
      title: "Nouvelle clé de chiffrement",
      body: "Aucune sauvegarde n'est utilisable. Une nouvelle clé sera créée : les anciens messages ne seront pas lisibles sur cet appareil. Choisis un nouveau PIN à 4 chiffres.",
      button: "Créer une nouvelle clé",
    },
  }[view];

  const onlyDigits = (value) => value.replace(/\D/g, "").slice(0, 4);

  const submit = async (e) => {
    e.preventDefault();
    setErr("");

    if (legacyUnlock && !legacyCode.trim()) {
      setErr("Saisis ton code de récupération.");
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      setErr("Le PIN doit contenir exactement 4 chiffres.");
      return;
    }
    if (needsConfirm && pin !== pin2) {
      setErr("Les deux PIN ne sont pas identiques.");
      return;
    }
    if ((view === "setup" || view === "reset") && !remembered) {
      setErr("Confirme que tu as retenu ton PIN.");
      return;
    }

    setBusy(true);
    try {
      if (view === "setup") await onSetup(pin);
      else if (view === "reset") await onReset(pin);
      else if (legacyUnlock) await onUnlock(normalizeRecoveryInput(legacyCode), pin);
      else await onUnlock(pin);
    } catch (error) {
      setErr(
        legacyUnlock && /incorrecte/i.test(error?.message || "")
          ? "Code de récupération incorrect."
          : error?.message || "Opération impossible."
      );
      setPin("");
      setPin2("");
    } finally {
      setBusy(false);
    }
  };

  const pinInputProps = {
    type: showPin ? "text" : "password",
    inputMode: "numeric",
    pattern: "[0-9]*",
    maxLength: 4,
    autoComplete: "off",
    className:
      "w-full px-4 py-3 rounded-2xl border text-center text-2xl font-mono tracking-[0.6em] outline-none",
    style: { background: C.surface, borderColor: C.borderGold, color: C.ivory },
  };

  return (
    <div className="flex flex-col items-center px-6 py-12 max-w-md mx-auto w-full">
      <div
        className="w-14 h-14 rounded-full flex items-center justify-center mb-4"
        style={{ background: C.surface2 }}
      >
        <Lock size={24} style={{ color: C.gold }} />
      </div>

      <h3 className="text-lg font-bold mb-2 text-center" style={{ color: C.ivory }}>
        {texts.title}
      </h3>
      <p className="text-sm text-center mb-6" style={{ color: C.muted }}>
        {texts.body}
      </p>

      <form onSubmit={submit} className="w-full space-y-3">
        {legacyUnlock && (
          <input
            value={legacyCode}
            onChange={(e) => setLegacyCode(e.target.value)}
            placeholder="XXXX-XXXX-XXXX-XXXX-XXXX"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            className="w-full px-4 py-3 rounded-2xl border text-sm font-mono outline-none"
            style={{ background: C.surface, borderColor: C.borderGold, color: C.ivory }}
          />
        )}
        <input
          {...pinInputProps}
          value={pin}
          onChange={(e) => setPin(onlyDigits(e.target.value))}
          placeholder="••••"
          aria-label={legacyUnlock ? "Nouveau PIN à 4 chiffres" : "PIN à 4 chiffres"}
          autoFocus={!legacyUnlock}
        />
        {needsConfirm && (
          <input
            {...pinInputProps}
            value={pin2}
            onChange={(e) => setPin2(onlyDigits(e.target.value))}
            placeholder="••••"
            aria-label="Confirmer le PIN"
          />
        )}

        {needsConfirm && (
          <button
            type="button"
            onClick={() => setShowPin((v) => !v)}
            className="w-full text-xs flex items-center justify-center gap-1.5"
            style={{ color: C.muted }}
          >
            {showPin ? <EyeOff size={14} /> : <Eye size={14} />}
            {showPin ? "Masquer le PIN" : "Afficher le PIN"}
          </button>
        )}

        {needsConfirm && (
          <p className="text-xs text-center" style={{ color: C.muted }}>
            Si tu perds ton téléphone et que tu oublies ce PIN, tes anciens messages ne pourront
            pas être récupérés. Note-le dans un endroit sûr (carnet, gestionnaire de mots de passe)
            et évite une date de naissance ou 1234.
          </p>
        )}

        {(view === "setup" || view === "reset") && (
          <label className="flex items-start gap-2 text-xs" style={{ color: C.muted }}>
            <input
              type="checkbox"
              checked={remembered}
              onChange={(e) => setRemembered(e.target.checked)}
              className="mt-0.5"
            />
            J'ai retenu mon PIN. On te demandera de le confirmer dans quelques jours.
          </label>
        )}

        {err && (
          <p role="alert" className="text-xs text-center" style={{ color: "var(--baaro-danger-softer)" }}>
            {err}
          </p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="w-full py-3 rounded-2xl text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
          style={{
            background: `linear-gradient(135deg, ${C.gold}, #C49A3C)`,
            color: "#0B1220",
          }}
        >
          {busy && <Loader2 size={16} className="animate-spin" />}
          {texts.button}
        </button>

        {view === "unlock" && (
          <button
            type="button"
            onClick={() => {
              setErr("");
              setView("reset");
            }}
            className="w-full text-xs py-2"
            style={{ color: C.muted }}
          >
            {legacyUnlock ? "Code perdu ?" : "PIN oublié ?"} Créer une nouvelle clé
          </button>
        )}
      </form>
    </div>
  );
}

// PIN oublié sur un appareil qui garde la clé : code SMS/e-mail, puis nouveau PIN (historique conservé).
function PinForgotPanel({ C, onSendCode, onReset, onBack, onClose }) {
  const [codeSent, setCodeSent] = useState(false);
  const [channel, setChannel] = useState("sms");
  const [code, setCode] = useState("");
  const [newPin, setNewPin] = useState("");
  const [newPin2, setNewPin2] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");

  const onlyDigits = (value) => value.replace(/\D/g, "").slice(0, 4);
  const pinField = (value, setter, label) => (
    <input
      type="password"
      inputMode="numeric"
      pattern="[0-9]*"
      maxLength={4}
      autoComplete="off"
      value={value}
      onChange={(e) => setter(onlyDigits(e.target.value))}
      placeholder="••••"
      aria-label={label}
      className="w-full px-4 py-2.5 rounded-xl border text-center text-xl font-mono tracking-[0.6em] outline-none"
      style={{ background: C.surface2, borderColor: C.borderGold, color: C.ivory }}
    />
  );

  const submit = async (e) => {
    e.preventDefault();
    setErr("");

    if (codeSent) {
      if (!code.trim()) return setErr("Saisis le code reçu.");
      if (!/^\d{4}$/.test(newPin)) return setErr("Le nouveau PIN doit contenir exactement 4 chiffres.");
      if (newPin !== newPin2) return setErr("Les deux nouveaux PIN ne sont pas identiques.");
    }

    setBusy(true);
    try {
      if (!codeSent) {
        setChannel(await onSendCode());
        setCodeSent(true);
      } else {
        await onReset(code.trim(), newPin);
        setDone("Nouveau PIN enregistré ✅ Tes conversations sont conservées.");
      }
    } catch (error) {
      setErr(userError(error, "Opération impossible."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="status"
      className="rounded-2xl border p-3 mb-3"
      style={{ background: C.surface, borderColor: C.borderGold }}
    >
      <div className="flex items-start justify-between gap-2 mb-1">
        <p className="text-sm font-semibold" style={{ color: C.ivory }}>🔑 PIN oublié</p>
        <button type="button" onClick={onClose} aria-label="Fermer" style={{ color: C.muted }}>
          <X size={16} />
        </button>
      </div>

      {done ? (
        <p className="text-xs" style={{ color: C.muted }}>{done}</p>
      ) : (
        <form onSubmit={submit} className="space-y-2">
          <p className="text-xs" style={{ color: C.muted }}>
            {codeSent
              ? `Saisis le code reçu par ${channel === "email" ? "e-mail" : "SMS"}, puis choisis un nouveau PIN. Tes conversations sont conservées.`
              : "Tu gardes ce téléphone : on te renvoie un code pour vérifier que c'est bien toi, puis tu choisis un nouveau PIN. Rien n'est perdu."}
          </p>

          {codeSent && (
            <>
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\s/g, ""))}
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="Code reçu"
                aria-label="Code reçu"
                className="w-full px-4 py-2.5 rounded-xl border text-center text-base font-mono outline-none"
                style={{ background: C.surface2, borderColor: C.borderGold, color: C.ivory }}
              />
              {pinField(newPin, setNewPin, "Nouveau PIN")}
              {pinField(newPin2, setNewPin2, "Confirmer le nouveau PIN")}
            </>
          )}

          {err && <p role="alert" className="text-xs" style={{ color: "var(--baaro-danger-softer)" }}>{err}</p>}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-60"
            style={{ background: `linear-gradient(135deg, ${C.gold}, #C49A3C)`, color: "#0B1220" }}
          >
            {busy && <Loader2 size={14} className="animate-spin" />}
            {codeSent ? "Enregistrer le nouveau PIN" : "Recevoir un code"}
          </button>
          <button type="button" onClick={onBack} className="w-full text-xs py-1" style={{ color: C.muted }}>
            Retour
          </button>
        </form>
      )}
    </div>
  );
}

// Vérification (rappel) et changement du PIN. Le PIN ne quitte jamais l'appareil.
function PinManagePanel({
  initialView = "verify",
  C,
  onVerify,
  onChange,
  canResetPin,
  onSendCode,
  onResetWithCode,
  onClose,
}) {
  const [view, setView] = useState(initialView); // "verify" | "change"
  const [oldPin, setOldPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [newPin2, setNewPin2] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");

  const onlyDigits = (value) => value.replace(/\D/g, "").slice(0, 4);
  const field = (value, setter, label) => (
    <input
      type="password"
      inputMode="numeric"
      pattern="[0-9]*"
      maxLength={4}
      autoComplete="off"
      value={value}
      onChange={(e) => setter(onlyDigits(e.target.value))}
      placeholder="••••"
      aria-label={label}
      className="w-full px-4 py-2.5 rounded-xl border text-center text-xl font-mono tracking-[0.6em] outline-none"
      style={{ background: C.surface2, borderColor: C.borderGold, color: C.ivory }}
    />
  );

  const submit = async (e) => {
    e.preventDefault();
    setErr("");

    if (!/^\d{4}$/.test(oldPin)) {
      setErr("Le PIN doit contenir exactement 4 chiffres.");
      return;
    }
    if (view === "change") {
      if (!/^\d{4}$/.test(newPin)) {
        setErr("Le nouveau PIN doit contenir exactement 4 chiffres.");
        return;
      }
      if (newPin !== newPin2) {
        setErr("Les deux nouveaux PIN ne sont pas identiques.");
        return;
      }
    }

    setBusy(true);
    try {
      if (view === "verify") {
        await onVerify(oldPin);
        setDone("PIN correct ✅ Tu t'en souviens bien.");
      } else {
        await onChange(oldPin, newPin);
        setDone("PIN modifié ✅ Tes conversations sont conservées.");
      }
      setOldPin("");
      setNewPin("");
      setNewPin2("");
    } catch (error) {
      setErr(userError(error, "Opération impossible."));
      setOldPin("");
    } finally {
      setBusy(false);
    }
  };

  if (view === "forgot") {
    return (
      <PinForgotPanel
        C={C}
        onSendCode={onSendCode}
        onReset={onResetWithCode}
        onBack={() => setView("verify")}
        onClose={onClose}
      />
    );
  }

  return (
    <div
      role="status"
      className="rounded-2xl border p-3 mb-3"
      style={{ background: C.surface, borderColor: C.borderGold }}
    >
      <div className="flex items-start justify-between gap-2 mb-1">
        <p className="text-sm font-semibold" style={{ color: C.ivory }}>
          {view === "verify" ? "🔑 Tu te souviens de ton PIN ?" : "🔑 Changer mon PIN"}
        </p>
        <button type="button" onClick={onClose} aria-label="Fermer" style={{ color: C.muted }}>
          <X size={16} />
        </button>
      </div>

      {done ? (
        <p className="text-xs" style={{ color: C.muted }}>{done}</p>
      ) : (
        <form onSubmit={submit} className="space-y-2">
          <p className="text-xs" style={{ color: C.muted }}>
            {view === "verify"
              ? "Saisis-le pour confirmer. Sans lui, tu ne pourras pas retrouver tes messages sur un nouvel appareil."
              : "Saisis ton PIN actuel, puis choisis le nouveau."}
          </p>
          {field(oldPin, setOldPin, view === "verify" ? "PIN" : "PIN actuel")}
          {view === "change" && (
            <>
              {field(newPin, setNewPin, "Nouveau PIN")}
              {field(newPin2, setNewPin2, "Confirmer le nouveau PIN")}
            </>
          )}
          {err && (
            <p role="alert" className="text-xs" style={{ color: "var(--baaro-danger-softer)" }}>{err}</p>
          )}
          <button
            type="submit"
            disabled={busy}
            className="w-full py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-60"
            style={{ background: `linear-gradient(135deg, ${C.gold}, #C49A3C)`, color: "#0B1220" }}
          >
            {busy && <Loader2 size={14} className="animate-spin" />}
            {view === "verify" ? "Vérifier" : "Changer le PIN"}
          </button>
          <button
            type="button"
            onClick={() => {
              setErr("");
              setView(view === "verify" ? "change" : "verify");
            }}
            className="w-full text-xs py-1"
            style={{ color: C.muted }}
          >
            {view === "verify" ? "Changer mon PIN" : "Juste vérifier mon PIN"}
          </button>
          {canResetPin && (
            <button
              type="button"
              onClick={() => {
                setErr("");
                setView("forgot");
              }}
              className="w-full text-xs py-1"
              style={{ color: C.gold }}
            >
              PIN oublié ?
            </button>
          )}
        </form>
      )}
    </div>
  );
}

// Bandeau affiché une seule fois après l'activation automatique de la messagerie sécurisée.
function RecoveryCodeNotice({ code, C, onDone }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* copie impossible : l'utilisateur peut recopier à la main */
    }
  };

  return (
    <div
      role="status"
      className="rounded-2xl border p-3 mb-3"
      style={{ background: C.surface, borderColor: C.borderGold }}
    >
      <p className="text-sm font-semibold mb-1" style={{ color: C.ivory }}>
        🔒 Messagerie sécurisée activée
      </p>
      <p className="text-xs mb-2" style={{ color: C.muted }}>
        Note ce code de récupération : il te permettra de retrouver tes conversations sur un
        nouvel appareil. Il ne sera plus affiché ensuite.
      </p>
      <p
        className="font-mono text-sm font-semibold tracking-wider break-all select-all text-center py-2"
        style={{ color: C.gold }}
      >
        {code}
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={copy}
          className="flex-1 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border"
          style={{ borderColor: C.border, color: C.ivory, background: C.surface2 }}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? "Copié" : "Copier"}
        </button>
        <button
          type="button"
          onClick={onDone}
          className="flex-1 py-2 rounded-xl text-xs font-semibold"
          style={{ background: `linear-gradient(135deg, ${C.gold}, #C49A3C)`, color: "#0B1220" }}
        >
          J'ai noté mon code
        </button>
      </div>
    </div>
  );
}

const msgKey = (m) => m?.client_message_id || m?.id || null;

export function MessagesTab({ id: propId, onOpenProfile }) {
  const { t } = useTranslation();
  const C = useMemo(() => ({ ...FALLBACK, ...(THEME_COLORS || {}) }), []);
  const [id, setId] = useState(propId || null);
  const [authChecking, setAuthChecking] = useState(!propId);
  const [myName, setMyName] = useState("");
  const [conversations, setConversations] = useState([]);
  const [activeChat, setActiveChat] = useState(null);
  const messaging = useMessaging(activeChat?.id, id, activeChat?.otherUserId);
  const [pinPanel, setPinPanel] = useState(null); // null | "verify" | "change"
  const [reminderDismissed, setReminderDismissed] = useState(false);

  // Rappel (jours 1, 7, 30) ou ouverture manuelle depuis le menu : même panneau.
  const showPinPanel =
    messaging.keysBackupKind === "pin" &&
    !messaging.keysMode &&
    (!!pinPanel || (messaging.pinReminderDue && !reminderDismissed));
  const pinPanelEl = showPinPanel ? (
    <PinManagePanel
      key={pinPanel || "reminder"}
      initialView={pinPanel || "verify"}
      C={C}
      onVerify={messaging.verifyPin}
      onChange={messaging.changePin}
      canResetPin={messaging.canResetPin}
      onSendCode={messaging.sendPinResetCode}
      onResetWithCode={messaging.resetPinWithCode}
      onClose={() => {
        setPinPanel(null);
        setReminderDismissed(true);
      }}
    />
  ) : null;
  const { privateKey } = messaging;
  // Les messages éphémères disparaissent aussi d'une discussion restée ouverte
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const messages = useMemo(
    () =>
      (messaging.messages || []).filter(
        (m) => !m.expires_at || new Date(m.expires_at).getTime() > clock
      ),
    [messaging.messages, clock]
  );
  const [ephemeral, saveEphemeral] = useEphemeral(activeChat?.id, messages[messages.length - 1]?.id);
  const extras = useMessageExtras(activeChat?.id, id, messages);
  const [previews, setPreviews] = useState({}); // id du dernier message -> texte déchiffré
  const previewsRef = useRef({});
  const readMarkedRef = useRef("");
  const readMarkingRef = useRef("");
  const [visTick, setVisTick] = useState(0);
  const [loading, setLoading] = useState(true);
  const [showNewChat, setShowNewChat] = useState(false);
  const [showCalls, setShowCalls] = useState(false);
  const [pendingCall, setPendingCall] = useState(null);
  const [pendingVideoShare, setPendingVideoShare] = useState(readPendingVideoMessage);
  const [chatToolsOpen, setChatToolsOpen] = useState(false);
  const [chatSearchOpen, setChatSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [listFilter, setListFilter] = useState("");
  const [view, setView] = useState("all"); // "all" | "unread" | "archived"
  const [menuFor, setMenuFor] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [showOnline, setShowOnline] = useState(false);
  const { prefs, savePref } = useChatPrefs(id);
  const online = usePresence(showOnline ? id : null);
  const [listError, setListError] = useState(false);
  const [chatRequest, setChatRequest] = useState(0);
  const [pushRequest, setPushRequest] = useState(0);
  const fetchRef = useRef(0);
  const { friends } = useSocial(showNewChat ? id : null);
  const [uploading, setUploading] = useState(false);
  const [callStarting, setCallStarting] = useState(false);
  const [toast, setToast] = useState(null);
  const [atBottom, setAtBottom] = useState(true);
  const [replyTo, setReplyTo] = useState(null);

  const messagesEndRef = useRef(null);
  const scrollRef = useRef(null);
  const refreshTimerRef = useRef(null);
  const toastTimerRef = useRef(null);
  const prevLastKeyRef = useRef(null);
  const prependRef = useRef(null);
  const videoShareOpenRef = useRef(null);
  const videoShareSendRef = useRef(null);

  // Notification légère (remplace alert(), qui bloque l'interface)
  const notify = useCallback((message) => {
    setToast(message);
    clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 4000);
  }, []);

  useEffect(() => {
    let timer = null;
    const onShareRequest = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const request = readPendingVideoMessage();
        if (request) setPendingVideoShare(request);
      }, 0);
    };
    window.addEventListener("baaro:share-video-to-user", onShareRequest);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("baaro:share-video-to-user", onShareRequest);
    };
  }, []);

  useEffect(() => () => {
    clearTimeout(toastTimerRef.current);
    clearTimeout(refreshTimerRef.current);
  }, []);

  useEffect(() => {
    if (propId) {
      setId(propId);
      setAuthChecking(false);
      return;
    }
    let alive = true;
    supabase.auth
      .getUser()
      .then(({ data }) => {
        if (alive && data?.user) setId(data.user.id);
      })
      .catch((e) => console.error("[MessagesTab] getUser error:", e))
      .finally(() => alive && setAuthChecking(false));
    return () => {
      alive = false;
    };
  }, [propId]);

  // Nom affiché dans les appels (au lieu du "Moi" codé en dur)
  useEffect(() => {
    if (!id) return;
    let alive = true;
    supabase
      .from("profiles")
      .select("display_name")
      .eq("id", id)
      .maybeSingle()
      .then(({ data }) => {
        if (alive && data?.display_name) setMyName(data.display_name);
      });
    return () => {
      alive = false;
    };
  }, [id]);

  const fetchConversations = useCallback(
    async (silent = false) => {
      if (!id) return;
      if (!silent) setLoading(true); // pas de spinner sur les rafraîchissements temps réel
      const request = ++fetchRef.current;
      try {
        const rawConversations = await messageService.getConversations(id);
        if (request !== fetchRef.current) return; // une réponse plus récente est déjà en route
        const enriched = (rawConversations || []).map((c) => {
          const otherParticipant = c.participants?.find((p) => p.user_id !== id) || {};
          const profile = otherParticipant.profiles || {};
          return {
            id: c.id,
            otherUserId: otherParticipant.user_id,
            otherUserName: profile.display_name || "Membre",
            otherUserAvatar: profile.avatar_url,
            otherUserFlag: profile.flag || "🌍",
            lastMsg: c.last_message || null,
            unread: c.unread || false,
            unreadCount: c.unread_count || 0,
            handle: profile.handle || "",
            created_at: c.created_at,
          };
        });
        setConversations(enriched);
        setListError(false);
      } catch (e) {
        console.error("[MessagesTab] fetchConversations error:", e);
        setListError(true);
      } finally {
        if (request === fetchRef.current) setLoading(false);
      }
    },
    [id, notify]
  );

  // Liste des conversations + temps réel sur les messages REÇUS (filtre serveur)
  useEffect(() => {
    if (!id) return;
    fetchConversations();
    const refreshSoon = () => {
      clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = setTimeout(() => fetchConversations(true), 400);
    };
    const ch = supabase
      .channel(`conv-list:${id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "messages", filter: `recipient_id=eq.${id}` },
        refreshSoon
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages", filter: `sender_id=eq.${id}` },
        refreshSoon
      )
      .subscribe();
    const onWake = () => {
      if (document.visibilityState === "visible") fetchConversations(true);
    };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("online", onWake);
    return () => {
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", onWake);
      clearTimeout(refreshTimerRef.current);
      supabase.removeChannel(ch);
    };
  }, [id, fetchConversations]);

  // Ouvrir directement la conversation demandée par une notification.
  useEffect(() => {
    if (!conversations.length) return;

    let pending = null;
    try {
      pending = sessionStorage.getItem("baaro:open_conversation");
    } catch {}

    if (!pending) return;

    const target = conversations.find((conversation) => conversation.id === pending);

    if (target) {
      setActiveChat(target);
      try { sessionStorage.removeItem("baaro:open_conversation"); } catch {}
      return;
    }

    // Compatibilité avec les anciennes notifications dont source_id était
    // l'identifiant du message et non celui de la conversation.
    let cancelled = false;
    supabase
      .from("messages")
      .select("conversation_id")
      .eq("id", pending)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled || error) return;
        const conversation = conversations.find(
          (item) => item.id === data?.conversation_id
        );
        // Conversation toute neuve pas encore dans la liste : on garde la demande.
        if (conversation) {
          setActiveChat(conversation);
          try { sessionStorage.removeItem("baaro:open_conversation"); } catch {}
        }
      });

    return () => { cancelled = true; };
  }, [conversations, pushRequest]);

  useEffect(() => {
    const onOpenFromPush = () => {
      setShowCalls(false);
      setShowNewChat(false);
      setPushRequest((n) => n + 1);
      fetchConversations(true);
    };
    window.addEventListener("baaro:open-message", onOpenFromPush);
    return () => window.removeEventListener("baaro:open-message", onOpenFromPush);
  }, [fetchConversations]);

  // Ouvrir une conversation marque ses notifications (message, appel manqué) comme lues.
  useEffect(() => {
    if (!id || !activeChat?.id) return;
    void removeDelivered(
      (tag) => tag === `message-${activeChat.id}` || tag === `missed_call-${activeChat.id}`
    );
    supabase
      .from("notifications")
      .update({ read: true, read_at: new Date().toISOString() })
      .eq("user_id", id)
      .eq("source_id", activeChat.id)
      .in("type", ["message", "missed_call"])
      .eq("read", false)
      .then(({ error }) => {
        if (!error) window.dispatchEvent(new CustomEvent("baaro:notifications-changed"));
      });
  }, [id, activeChat?.id, activeChat?.lastMsg?.id]);

  // Changer de conversation efface la réponse en cours et la recherche
  useEffect(() => {
    setReplyTo(null);
    setChatSearchOpen(false);
  }, [activeChat?.id]);

  // Aperçus de la liste : les derniers messages texte sont chiffrés, on les déchiffre (une seule fois par message)
  useEffect(() => {
    if (!privateKey || !id) return;
    let cancelled = false;
    (async () => {
      const found = {};
      for (const c of conversations) {
        const lm = c.lastMsg;
        if (!lm || lm.deleted_at || (lm.type && lm.type !== "text")) continue;
        if (previewsRef.current[lm.id]) continue;
        let payload = null;
        try {
          payload = deserializePayload(lm.text);
        } catch {
          payload = null;
        }
        if (!payload) continue;
        const plain = await decryptMessage(payload, privateKey, id).catch(() => null);
        if (plain) found[lm.id] = plain.slice(0, 80);
      }
      if (cancelled || !Object.keys(found).length) return;
      previewsRef.current = { ...previewsRef.current, ...found };
      setPreviews(previewsRef.current);
    })();
    return () => {
      cancelled = true;
    };
  }, [conversations, privateKey, id]);

  // Accusés de lecture réels : on signale chaque message reçu (une seule fois) quand l'onglet est visible
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") setVisTick((n) => n + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  // Marquer comme lu : conversation affichée, app visible, messages réellement lisibles
  const unreadKey = messages
    .filter((m) => m.sender_id !== id && !m.read_at && !m.deleted_at)
    .map((m) => m.id)
    .join(",");
  useEffect(() => {
    if (!activeChat?.id || !id || !unreadKey || messaging.keysMode) return;
    if (document.visibilityState === "hidden") return;
    if (readMarkedRef.current === unreadKey || readMarkingRef.current === unreadKey) return;

    const conversationId = activeChat.id;
    readMarkingRef.current = unreadKey;

    Promise.resolve(messageService.markAsRead(conversationId, id))
      .then((ok) => {
        if (!ok) {
          readMarkedRef.current = "";
          return;
        }
        readMarkedRef.current = unreadKey;
        setConversations((prev) =>
          prev.map((c) =>
            c.id === conversationId ? { ...c, unread: false, unreadCount: 0 } : c
          )
        );
      })
      .catch((e) => {
        readMarkedRef.current = "";
        console.warn("[MessagesTab] markAsRead error:", e);
      })
      .finally(() => {
        if (readMarkingRef.current === unreadKey) {
          readMarkingRef.current = "";
        }
      });
  }, [activeChat?.id, id, unreadKey, visTick, messaging.keysMode]);

  // Défilement : on ne descend que si le DERNIER message a changé (pas quand on charge l'historique)
  useEffect(() => {
    prevLastKeyRef.current = null;
    setAtBottom(true);
  }, [activeChat?.id]);

  const lastMsg = messages[messages.length - 1];
  useEffect(() => {
    const key = msgKey(lastMsg);
    const prevKey = prevLastKeyRef.current;
    prevLastKeyRef.current = key;
    if (!key || key === prevKey || !messagesEndRef.current) return;
    if (prevKey === null) {
      messagesEndRef.current.scrollIntoView({ behavior: "auto" }); // ouverture : saut direct
    } else if (atBottom || lastMsg?.sender_id === id) {
      messagesEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages]);

  // Après chargement de messages plus anciens : garder la position de lecture
  useLayoutEffect(() => {
    const pending = prependRef.current;
    const el = scrollRef.current;
    if (!pending || !el) return;
    if (msgKey(messages[0]) !== pending.firstKey) {
      el.scrollTop += el.scrollHeight - pending.height;
      prependRef.current = null;
    }
  }, [messages]);

  const handleScroll = (e) => {
    const el = e.currentTarget;
    setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
  };

  const handleLoadOlder = async () => {
    const el = scrollRef.current;
    if (el) prependRef.current = { height: el.scrollHeight, firstKey: msgKey(messages[0]) };
    const added = await messaging.loadOlder();
    if (!added) prependRef.current = null;
  };

  const openChatWith = (convId, otherId, name, avatar, flag) => {
    setShowCalls(false);
    setActiveChat({
      id: convId,
      otherUserId: otherId,
      otherUserName: name,
      otherUserAvatar: avatar,
      otherUserFlag: flag,
    });
    setShowNewChat(false);
  };

  const openConversation = async (otherId, name, avatar, flag) => {
    if (!id || !otherId || otherId === id) return false;
    try {
      const { data: existing, error: selErr } = await supabase
        .from("conversations")
        .select("id")
        .or(`and(user1_id.eq.${id},user2_id.eq.${otherId}),and(user1_id.eq.${otherId},user2_id.eq.${id})`)
        .limit(1);

      if (selErr) throw selErr;

      if (existing?.[0]) {
        openChatWith(existing[0].id, otherId, name, avatar, flag);
        return true;
      }

      const u1 = id < otherId ? id : otherId;
      const u2 = id < otherId ? otherId : id;
      const { data: nw, error } = await supabase
        .from("conversations")
        .insert({ user1_id: u1, user2_id: u2 })
        .select("id")
        .single();

      if (error) {
        // Création simultanée (index unique sur la paire) : on rouvre la conversation existante.
        if (error.code === "23505") {
          const { data: again } = await supabase
            .from("conversations")
            .select("id")
            .or(`and(user1_id.eq.${id},user2_id.eq.${otherId}),and(user1_id.eq.${otherId},user2_id.eq.${id})`)
            .limit(1);
          if (again?.[0]) {
            openChatWith(again[0].id, otherId, name, avatar, flag);
            return true;
          }
        }
        notify(userError(error, "Impossible de créer la conversation"));
        return false;
      }

      if (nw) {
        openChatWith(nw.id, otherId, name, avatar, flag);
        fetchConversations(true);
        return true;
      }
      return false;
    } catch (e) {
      console.error("openConversation error:", e);
      notify(userError(e, "Impossible d'ouvrir la conversation"));
      return false;
    }
  };

  useEffect(() => {
    const request = pendingVideoShare;
    if (!request || !id || videoShareOpenRef.current === request.requestId) return;
    videoShareOpenRef.current = request.requestId;
    if (request.recipient.id === id) {
      clearPendingVideoMessage(request.requestId);
      setPendingVideoShare(null);
      notify("Choisis un autre membre pour partager cette vidéo.");
      return;
    }

    openConversation(
      request.recipient.id,
      request.recipient.displayName,
      request.recipient.avatarUrl,
      request.recipient.flag
    ).then((opened) => {
      if (opened) return;
      clearPendingVideoMessage(request.requestId);
      setPendingVideoShare(null);
      videoShareOpenRef.current = null;
    });
  }, [pendingVideoShare?.requestId, id]);

  useEffect(() => {
    const onRequest = () => setChatRequest((n) => n + 1);
    window.addEventListener(OPEN_CHAT_EVENT, onRequest);
    return () => window.removeEventListener(OPEN_CHAT_EVENT, onRequest);
  }, []);

  useEffect(() => {
    if (!id) return;
    let otherId = null;
    try {
      otherId = sessionStorage.getItem(OPEN_CHAT_KEY);
      sessionStorage.removeItem(OPEN_CHAT_KEY);
    } catch {}
    if (!isValidAuthUserId(otherId) || otherId === id) return;
    messageService.getProfiles([otherId]).then((map) => {
      const u = map.get(otherId) || {};
      openConversation(otherId, u.display_name || "Membre", u.avatar_url, u.flag || "🌍");
    });
  }, [id, chatRequest]);

  // « En ligne » : choix de l'utilisateur, désactivé par défaut
  useEffect(() => {
    try {
      setShowOnline(localStorage.getItem(`baaro:show_online:${id}`) === "1");
    } catch {
      setShowOnline(false);
    }
  }, [id]);

  const toggleOnline = () => {
    const next = !showOnline;
    setShowOnline(next);
    try {
      localStorage.setItem(`baaro:show_online:${id}`, next ? "1" : "0");
    } catch {}
  };

  // Brouillons (chiffrés sur l'appareil) affichés dans la liste
  useEffect(() => {
    if (!id || activeChat) return undefined;
    let alive = true;
    const t = setTimeout(async () => {
      const found = {};
      await Promise.all(
        conversations.slice(0, 100).map(async (c) => {
          const text = await getSecureItem(`baaro:draft:${id}:${c.id}`);
          if (text?.trim()) found[c.id] = text.trim().slice(0, 80);
        })
      );
      if (alive) setDrafts(found);
    }, 150);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [id, activeChat, conversations]);

  const changePref = async (convId, patch) => {
    setMenuFor(null);
    if (!(await savePref(convId, patch))) notify("Modification non enregistrée. Vérifiez votre connexion.");
  };

  const markRead = async (convId) => {
    setMenuFor(null);
    await messageService.markAsRead(convId, id);
    fetchConversations(true);
  };

  // Envoi texte OPTIMISTE : le message s'affiche aussitôt ; en cas d'échec il reste visible avec "réessayer"
  const handleSendText = async (text, options = {}) => {
    if (!text || !activeChat || !id) return { ok: false };
    if (!isValidAuthUserId(id) || !isValidAuthUserId(activeChat.otherUserId)) {
      notify("Conversation invalide");
      return { ok: false, error: "Conversation invalide" };
    }
    const isRetry = "replyToId" in options;
    const replyToId = isRetry ? options.replyToId : replyTo?.id || null;
    if (!isRetry) setReplyTo(null);
    try {
      const result = await messaging.sendMessage(text, {
        clientMessageId: options.clientMessageId || makeClientMessageId(),
        replyToId,
      });
      if (!result?.ok) notify(result?.error || "Impossible d'envoyer le message");
      else {
        if (result.data?.id && !result.data?.duplicate && !result.queued) {
          messageService.notifyNewMessage(result.data.id).catch((error) =>
            console.warn("[MessagesTab] notification message:", error?.message || error)
          );
        }
        fetchConversations(true);
      }
      return result;
    } catch (e) {
      notify(userError(e, "Impossible d'envoyer le message"));
      return { ok: false, error: e?.message || "Impossible d'envoyer le message" };
    }
  };

  useEffect(() => {
    const request = pendingVideoShare;
    if (
      !request ||
      !id ||
      activeChat?.otherUserId !== request.recipient.id ||
      !messaging.keysReady ||
      messaging.keysMode ||
      videoShareSendRef.current === request.requestId
    ) return;

    videoShareSendRef.current = request.requestId;
    const title = request.videoTitle ? ` « ${request.videoTitle} »` : "";
    const text = `Je te partage cette vidéo${title} sur BAARO :\n${request.shareUrl}`;
    const clientMessageId = `video-share-${request.requestId}`;

    void (async () => {
      const result = await handleSendText(text, { clientMessageId, replyToId: null });
      if (!result?.ok) {
        clearPendingVideoMessage(request.requestId);
        setPendingVideoShare(null);
        videoShareSendRef.current = null;
        return;
      }

      clearPendingVideoMessage(request.requestId);
      setPendingVideoShare(null);
      const { error } = await supabase
        .from("video_shares")
        .upsert(
          { user_id: id, video_id: request.videoId },
          { onConflict: "user_id,video_id", ignoreDuplicates: true }
        );
      if (error) console.debug("[video-share-count]", error.message);
      notify("Vidéo envoyée dans la conversation.");
    })().catch((error) => {
      console.warn("[video-share-message]", error);
      clearPendingVideoMessage(request.requestId);
      setPendingVideoShare(null);
      videoShareSendRef.current = null;
    });
  }, [pendingVideoShare?.requestId, id, activeChat?.otherUserId, messaging.keysReady, messaging.keysMode]);

  const handleRetry = (msg) =>
    handleSendText(msg.plaintext, {
      clientMessageId: msg.client_message_id,
      replyToId: msg.reply_to_id || null,
    });

  const handleDelete = async (msg) => {
    if (!window.confirm("Supprimer ce message pour tous ?")) return;
    const res = await messaging.deleteMessage(msg.id);
    if (!res?.ok) notify(res?.error || "Suppression impossible");
    else fetchConversations(true);
  };

  // Insertion d'un message média/vocal : passe par le hook, qui l'affiche immédiatement (sans attendre le temps réel)
  const insertMediaMessage = async (fields, replyToId, uploadedPath) => {
    const res = await messaging.sendMediaMessage(fields, {
      clientMessageId: makeClientMessageId(),
      replyToId,
    });
    if (!res?.ok) {
      if (uploadedPath) void discardUploadedMedia(uploadedPath);
      throw new Error(res?.error || "Échec de l’envoi");
    }
    if (res.data?.id && !res.data?.duplicate) {
      messageService.notifyNewMessage(res.data.id).catch((error) =>
        console.warn("[MessagesTab] notification média:", error?.message || error)
      );
    }
  };

  const handleSendMedia = async (file) => {
    if (!file || !activeChat || !id) return;
    // Validation AVANT l'upload (avant : le fichier était envoyé puis jeté silencieusement)
    if (!isValidAuthUserId(id) || !isValidAuthUserId(activeChat.otherUserId)) {
      notify("Conversation invalide");
      return;
    }
    if (file.size > MAX_FILE_MB * 1024 * 1024) {
      notify(`Fichier trop volumineux (max ${MAX_FILE_MB} Mo).`);
      return;
    }
    const replyToId = replyTo?.id || null;
    setUploading(true);
    try {
      const up = await uploadChatFile(file, id);
      await insertMediaMessage(
        {
          text: up.fileName,
          type: mimeToMessageType(up.mime),
          media_url: up.url,
          media_mime: up.mime,
          media_size: up.size,
          file_name: up.fileName,
        },
        replyToId,
        up.path
      );
      setReplyTo(null);
      fetchConversations(true);
    } catch (err) {
      console.error("[MessagesTab] handleSendMedia error:", err);
      notify(userError(err, "Échec de l’envoi du fichier"));
    } finally {
      setUploading(false);
    }
  };

  // Appelé par ChatInput avec (blob, durée en secondes)
  const handleSendVoice = async (audioBlob, duration) => {
    if (!audioBlob || !activeChat || !id) return;
    if (!isValidAuthUserId(id) || !isValidAuthUserId(activeChat.otherUserId)) {
      notify("Conversation invalide");
      return;
    }
    const replyToId = replyTo?.id || null;
    setUploading(true);
    try {
      const up = await uploadVoiceBlob(audioBlob, id, duration);
      await insertMediaMessage(
        {
          text: "Message vocal",
          type: "voice",
          media_url: up.url,
          media_mime: up.mime,
          media_size: up.size,
          file_name: up.fileName,
          media_duration: up.duration ?? duration,
        },
        replyToId,
        up.path
      );
      setReplyTo(null);
      fetchConversations(true);
    } catch (err) {
      console.error("[MessagesTab] handleSendVoice error:", err);
      notify(userError(err, "Échec de l’envoi du message vocal"));
    } finally {
      setUploading(false);
    }
  };

  const startCall = async (type) => {
    if (!activeChat || !id || callStarting) return;
    if (window.__baaroInCall) {
      notify("Un appel est déjà en cours.");
      return;
    }
    const userName = myName || "Membre";
    setCallStarting(true);
    if (!isValidAuthUserId(activeChat.otherUserId)) {
      notify("Interlocuteur introuvable : impossible d'appeler.");
      setCallStarting(false);
      return;
    }
    try {
      // Micro/caméra demandés AVANT de faire sonner l'autre personne
      await requestCallPermissions(type !== "voice");
      // callee_id + conversation_id sont indispensables côté serveur (insertion de l'appel, règles RLS)
      // /api/live n'accepte que "text" | "audio" | "video" : "voice" était transformé en "video" (appel vocal enregistré comme vidéo)
      const roomRes = await createCallRoom({
        userName,
        mode: type === "voice" ? "audio" : "video",
        callee_id: activeChat.otherUserId,
        conversation_id: activeChat.id,
      });
      const roomName = roomRes.roomName || roomRes.daily_room_name;
      if (!roomName || !roomRes.url) throw new Error("Salle non créée");
      const rec = await createCallRecord({
        conversation_id: activeChat.id,
        caller_id: id,
        callee_id: activeChat.otherUserId,
        type,
        dailyRoomName: roomName,
        caller_name: userName,
      });
      if (!rec?.id) throw new Error("Appel non enregistré");
      const tokenRes = await getCallToken({ roomName, userName, isOwner: true });
      window.dispatchEvent(new CustomEvent("baaro:outgoing-call", { detail: {
        mode: "outgoing",
        callType: type,
        callRecord: rec,
        roomName,
        roomUrl: roomRes.url,
        token: tokenRes.token,
        otherUser: {
          id: activeChat.otherUserId,
          name: activeChat.otherUserName,
          avatar: activeChat.otherUserAvatar,
          flag: activeChat.otherUserFlag,
        },
      } }));
    } catch (e) {
      notify(userError(e, "Impossible de démarrer l'appel"));
    } finally {
      setCallStarting(false);
    }
  };

  // Rappel depuis le journal : on ouvre la discussion, puis on lance l'appel
  useEffect(() => {
    if (!pendingCall || activeChat?.otherUserId !== pendingCall.userId) return;
    setPendingCall(null);
    startCall(pendingCall.type);
  }, [pendingCall, activeChat?.otherUserId]);

  // Après un appel : « Rappeler », « Message » ou réponse rapide
  const [followText, setFollowText] = useState(null);
  const followRef = useRef(null);
  followRef.current = async () => {
    const next = window.__baaroFollowUp;
    if (!next || !id) return;
    window.__baaroFollowUp = null;
    if (Date.now() - next.at > 30000) return;
    if (!(await openFromLog(next.userId, next.person || {}))) return;
    if (next.action === "call") setPendingCall({ userId: next.userId, type: next.type });
    else if (next.text) setFollowText({ userId: next.userId, text: next.text });
  };
  useEffect(() => {
    const run = () => followRef.current?.();
    run();
    window.addEventListener("baaro:call-followup", run);
    return () => window.removeEventListener("baaro:call-followup", run);
  }, [id]);
  useEffect(() => {
    if (!followText || activeChat?.otherUserId !== followText.userId || !messaging.keysReady) return;
    setFollowText(null);
    handleSendText(followText.text);
  }, [followText, activeChat?.otherUserId, messaging.keysReady]);

  const openFromLog = async (otherId, person) => {
    const opened = await openConversation(otherId, person.display_name || "Membre", person.avatar_url, person.flag || "🌍");
    if (opened) setShowCalls(false);
    return opened;
  };

  const callFromLog = async (otherId, person, type) => {
    if (await openFromLog(otherId, person)) setPendingCall({ userId: otherId, type });
  };

  // Recherche d'un membre (nouvelle conversation) — avec garde contre les réponses périmées
  useEffect(() => {
    if (!showNewChat) return;
    const q = searchQuery.trim();
    if (q.replace(/^@/, "").length < 2) {
      setSearchResults([]);
      setSearchLoading(false);
      return;
    }
    let cancelled = false;
    setSearchLoading(true);
    const t = setTimeout(async () => {
      // On retire % _ et la virgule pour ne pas casser le filtre ni créer de jokers
      const safe = q.replace(/^@/, "").replace(/[%_,()*\\"]/g, " ").trim();
      try {
        const [{ data, error }, blocked] = await Promise.all([
          supabase
            .from("profiles")
            .select("id, display_name, avatar_url, flag, handle")
            .or(`display_name.ilike.%${safe}%,handle.ilike.%${safe}%`)
            .neq("id", id)
            .limit(20),
          messageService.getBlockedIds(),
        ]);
        if (cancelled) return;
        if (error) throw error;
        setSearchResults((data || []).filter((u) => !blocked.has(u.id)));
      } catch (error) {
        if (cancelled) return;
        console.warn("[MessagesTab] recherche ou vérification des blocages:", error?.message || error);
        setSearchResults([]);
        notify("Recherche indisponible. Réessayez dans un instant.");
      } finally {
        if (!cancelled) setSearchLoading(false);
      }
    }, 280);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [searchQuery, showNewChat, id, notify]);

  // Archivée tant qu'aucun message plus récent n'arrive
  const isArchived = (c) => {
    const at = prefs[c.id]?.archived_at;
    return !!at && new Date(c.lastMsg?.created_at || c.created_at) <= new Date(at);
  };
  const archivedCount = conversations.filter(isArchived).length;
  const unreadTotal = conversations.filter((c) => c.unread && !isArchived(c)).length;

  const filteredConversations = conversations
    .filter(
      (c) =>
        isArchived(c) === (view === "archived") &&
        (view !== "unread" || c.unread) &&
        matches(listFilter, c.otherUserName, c.handle, previews[c.lastMsg?.id])
    )
    // Tri stable : les épinglées montent, l'ordre par date est conservé
    .sort((x, y) => Number(!!prefs[y.id]?.pinned) - Number(!!prefs[x.id]?.pinned));

  // Nouvelle conversation : mes amis d'abord, puis les autres membres trouvés
  const friendResults = friends.filter((f) => matches(searchQuery, f.display_name, f.handle));
  const otherResults =
    searchQuery.trim().length >= 2
      ? searchResults.filter((u) => !friendResults.some((f) => f.id === u.id))
      : [];

  // Pour afficher la citation d'une réponse : retrouver le message d'origine parmi ceux chargés
  const messageById = useMemo(() => {
    const map = new Map();
    for (const m of messages) if (m.id) map.set(m.id, m);
    return map;
  }, [messages]);

  const quoteFor = (m) => {
    if (!m.reply_to_id) return null;
    const target = messageById.get(m.reply_to_id);
    if (!target) return null;
    return {
      name: target.sender_id === id ? "Vous" : activeChat?.otherUserName || "Membre",
      text: messagePreviewText(target),
    };
  };

  const changeEphemeral = async (seconds) => {
    try {
      await saveEphemeral(seconds);
      notify(
        seconds
          ? `Les nouveaux messages disparaîtront après ${ephemeralLabel(seconds)}.`
          : "Messages éphémères désactivés."
      );
    } catch (e) {
      notify(userError(e, "Réglage non enregistré"));
    }
  };

  const handleReact = async (m, emoji) => {
    const res = await extras.toggleReaction(m.id, emoji);
    if (!res?.ok) notify(res?.error || "Réaction impossible");
  };

  const handleStar = async (m) => {
    const res = await extras.toggleStar(m.id);
    if (!res?.ok) notify(res?.error || "Favori impossible");
    else notify(res.starred ? "Ajouté aux favoris" : "Retiré des favoris");
  };

  const handlePin = async (m) => {
    const res = await extras.togglePin(m.id);
    if (!res?.ok) notify(res?.error || "Épinglage impossible");
    else notify(res.pinned ? "Message épinglé" : "Message désépinglé");
  };

  // Bandeau « message épinglé » : le plus récent parmi les messages chargés
  const pinnedMessages = useMemo(
    () => messages.filter((m) => m.id && extras.pins.has(m.id) && !m.deleted_at),
    [messages, extras.pins]
  );
  const lastPinned = pinnedMessages[pinnedMessages.length - 1] || null;
  const jumpToMessage = (mid) =>
    document.getElementById(`msg-${mid}`)?.scrollIntoView({ behavior: "smooth", block: "center" });

  const replyBar = replyTo
    ? {
        name: replyTo.sender_id === id ? "vous-même" : activeChat?.otherUserName || "Membre",
        text: messagePreviewText(replyTo),
      }
    : null;

  const toastEl = toast ? (
    <div
      role="alert"
      className="fixed top-3 left-1/2 -translate-x-1/2 z-[90] max-w-[90vw] px-4 py-2.5 rounded-xl text-sm shadow-lg border"
      style={{ background: C.surface, borderColor: C.borderGold, color: C.ivory }}
    >
      {toast}
    </div>
  ) : null;

  if (authChecking) {
    return (
      <div className="flex flex-col items-center justify-center py-32 gap-3" style={{ color: C.muted }}>
        <Loader2 size={28} className="animate-spin" style={{ color: C.gold }} />
        <p className="text-sm">{t("chat2.checking", "Vérification de la session…")}</p>
      </div>
    );
  }

  if (!id) {
    return (
      <div className="text-center py-24 px-6">
        <p className="text-sm" style={{ color: C.muted }}>{t("chat2.login", "Connectez-vous pour accéder à vos messages.")}</p>
      </div>
    );
  }

  if (showCalls && !activeChat) {
    return (
      <>
        {toastEl}
        <CallLog
          userId={id}
          onClose={() => setShowCalls(false)}
          onOpenChat={openFromLog}
          onCall={callFromLog}
          formatTime={formatRelativeTime}
          C={C}
        />
      </>
    );
  }

  if (showNewChat) {
    return (
      <div className="max-w-2xl mx-auto w-full px-4 pt-4 pb-28">
        {toastEl}
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-xl font-bold tracking-tight" style={{ color: C.ivory }}>
            Nouvelle conversation
          </h2>
          <button
            onClick={() => setShowNewChat(false)}
            className="p-2.5 rounded-full hover:bg-white/10"
            aria-label="Fermer"
          >
            <X size={20} style={{ color: C.muted }} />
          </button>
        </div>

        <div className="relative mb-5">
          <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2" style={{ color: C.muted }} />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("chat2.ph_name", "Nom ou pseudo…")}
            autoFocus
            className="w-full pl-11 pr-4 py-3.5 rounded-2xl border text-sm outline-none"
            style={{ background: C.surface, borderColor: C.borderGold, color: C.ivory }}
          />
        </div>

        <div className="space-y-1.5">
          {searchLoading && (
            <div className="flex justify-center py-10 gap-2" style={{ color: C.muted }}>
              <Loader2 size={18} className="animate-spin" />
              <span className="text-sm">{t("chat2.searching", "Recherche…")}</span>
            </div>
          )}
          {!searchLoading && searchQuery.trim().length >= 2 && friendResults.length + otherResults.length === 0 && (
            <p className="text-center text-sm py-10" style={{ color: C.muted }}>{t("chat2.no_member", "Aucun membre trouvé")}</p>
          )}
          {!searchQuery.trim() && friendResults.length > 0 && (
            <p className="text-xs font-bold px-1 pb-1" style={{ color: C.muted }}>Mes amis</p>
          )}
          {[...friendResults, ...otherResults].map((u) => (
            <button
              key={u.id}
              onClick={() => openConversation(u.id, u.display_name, u.avatar_url, u.flag)}
              className="w-full p-3.5 rounded-2xl border flex items-center gap-3.5 text-left"
              style={{ background: C.surface, borderColor: C.border }}
            >
              <Avatar src={u.avatar_url} flag={u.flag} size={48} bg={C.surface2} />
              <div>
                <p className="font-semibold text-sm" style={{ color: C.ivory }}>{u.display_name}</p>
                {u.handle && <p className="text-xs" style={{ color: C.muted }}>@{u.handle}</p>}
              </div>
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (activeChat) {
    return (
      <>
        {toastEl}
        <div className="flex flex-col max-w-2xl mx-auto w-full" style={{ height: "calc(100dvh - 120px - var(--baaro-nav-h, 0px))" }}>
          <div
            className="flex items-center gap-3 px-3 py-3 border-b sticky top-0 z-20"
            style={{ borderColor: C.border, background: C.bg }}
          >
            <button
              onClick={() => {
                setActiveChat(null);
                fetchConversations(true);
              }}
              className="p-2 rounded-full hover:bg-white/10"
              aria-label={t("chat2.back", "Retour")}
            >
              <ArrowLeft size={20} style={{ color: C.ivory }} />
            </button>

            <button
              type="button"
              className="flex items-center gap-3 flex-1 text-left min-w-0"
              onClick={() => onOpenProfile?.(activeChat.otherUserId)}
            >
              <Avatar src={activeChat.otherUserAvatar} flag={activeChat.otherUserFlag} size={40} bg={C.surface2} />
              <div className="min-w-0">
                <p className="font-bold text-sm truncate" style={{ color: C.ivory }}>{activeChat.otherUserName}</p>
                <p className="text-[12px]" style={{ color: messaging.otherTyping ? C.teal : C.muted }}>
                  {messaging.otherTyping ? "écrit…" : online.has(activeChat.otherUserId) ? "En ligne" : "Sécurisé 🔒"}
                  {ephemeral > 0 && ` · ⏱ ${ephemeralLabel(ephemeral)}`}
                </p>
              </div>
            </button>

            {!messaging.keysMode && (
              <button
                type="button"
                onClick={() => setChatSearchOpen((open) => !open)}
                aria-expanded={chatSearchOpen}
                aria-label="Rechercher dans la discussion"
                className="p-2 rounded-full flex-shrink-0 hover:bg-white/10"
                style={{ color: chatSearchOpen ? C.gold : C.ivory }}
              >
                <Search size={18} />
              </button>
            )}

            <div className="relative flex-shrink-0">
              <button
                type="button"
                onClick={() => setChatToolsOpen((open) => !open)}
                aria-expanded={chatToolsOpen}
                aria-label="Outils de messagerie"
                className="flex items-center gap-1.5 px-2.5 py-2 rounded-full text-xs font-semibold hover:bg-white/10"
                style={{ color: C.gold }}
              >
                <Wrench size={16} /> Outils
              </button>

              {chatToolsOpen && (
                <div
                  role="dialog"
                  aria-label="Outils de messagerie"
                  className="absolute right-0 top-full mt-2 z-30 w-72 rounded-2xl border p-3 shadow-2xl"
                  style={{ background: C.surface, borderColor: C.borderGold, color: C.ivory }}
                >
                  <p className="text-sm font-bold mb-1">Outils de messagerie</p>
                  <p className="text-xs leading-snug mb-2" style={{ color: C.muted }}>
                    La traduction automatique est désactivée par défaut. Active-la uniquement si tu en as besoin.
                  </p>
                  <EphemeralSetting seconds={ephemeral} onChange={changeEphemeral} C={C} />
                  {messaging.keysBackupKind === "pin" && (
                    <button
                      type="button"
                      onClick={() => {
                        setPinPanel("verify");
                        setChatToolsOpen(false);
                      }}
                      className="w-full text-left text-xs rounded-xl bg-white/5 px-2 py-2 mb-2"
                      style={{ color: C.ivory }}
                    >
                      🔑 Vérifier ou changer mon PIN
                    </button>
                  )}
                  <div className="flex items-center justify-between rounded-xl bg-white/5 px-2">
                    <span className="text-xs" style={{ color: C.muted }}>
                      Traduction automatique
                    </span>
                    <AutoTranslateToggle color={C.gold} />
                  </div>
                </div>
              )}
            </div>
          </div>

          {pendingVideoShare && activeChat.otherUserId === pendingVideoShare.recipient.id && !messaging.keysReady && (
            <p role="status" className="px-4 py-2 text-xs text-amber-200">
              Le lien sera envoyé dès que le chat sécurisé sera prêt.
            </p>
          )}
          {pinPanelEl && <div className="px-3 pt-3">{pinPanelEl}</div>}
          {messaging.recoveryCode && !messaging.keysMode && (
            <div className="px-3 pt-3">
              <RecoveryCodeNotice
                code={messaging.recoveryCode}
                C={C}
                onDone={messaging.acknowledgeRecoveryCode}
              />
            </div>
          )}

          {/* Clés E2E : écran de configuration / récupération, sinon bandeau d'erreur simple */}
          {messaging.keysMode ? (
            <div className="flex-1 min-h-0 overflow-y-auto">
              <KeyRecoveryPanel
                key={messaging.keysMode}
                mode={messaging.keysMode}
                backupKind={messaging.keysBackupKind}
                C={C}
                onSetup={messaging.setupKeys}
                onUnlock={messaging.unlockKeys}
                onReset={messaging.resetKeys}
              />
            </div>
          ) : (
            messaging.keysError && (
              <div
                role="status"
                className="px-4 py-2 text-xs border-b"
                style={{ background: "rgba(239,68,68,0.1)", borderColor: C.border, color: "var(--baaro-danger-softer)" }}
              >
                Messagerie sécurisée indisponible : {messaging.keysError}
              </div>
            )
          )}

          {!messaging.keysMode && chatSearchOpen && (
            <ChatSearch
              key={activeChat.id}
              messages={messages}
              hasMore={messaging.hasMore}
              loadingOlder={messaging.loadingOlder}
              onLoadOlder={handleLoadOlder}
              onClose={() => setChatSearchOpen(false)}
              C={C}
            />
          )}

          {!messaging.keysMode && lastPinned && (
            <button
              type="button"
              onClick={() => jumpToMessage(lastPinned.id)}
              className="flex items-center gap-2 px-4 py-2 text-xs text-left border-b w-full"
              style={{ background: C.surface, borderColor: C.border, color: C.ivory }}
            >
              <Pin size={14} style={{ color: C.gold }} className="flex-shrink-0" />
              <span className="truncate flex-1">{messagePreviewText(lastPinned)}</span>
              {pinnedMessages.length > 1 && (
                <span style={{ color: C.muted }}>+{pinnedMessages.length - 1}</span>
              )}
            </button>
          )}

          {!messaging.keysMode && (
            <div className="relative flex-1 min-h-0">
              <div ref={scrollRef} onScroll={handleScroll} className="h-full overflow-y-auto px-3 py-4 space-y-1">
                {messaging.hasMore && (
                  <div className="flex justify-center pb-2">
                    <button
                      type="button"
                      onClick={handleLoadOlder}
                      disabled={messaging.loadingOlder}
                      className="flex items-center gap-2 text-xs px-4 py-2 rounded-full border disabled:opacity-60"
                      style={{ borderColor: C.borderGold, color: C.gold, background: C.surface }}
                    >
                      {messaging.loadingOlder && <Loader2 size={14} className="animate-spin" />}
                      {messaging.olderLoadError ? "Réessayer" : "Messages précédents"}
                    </button>
                  </div>
                )}
                {messaging.olderLoadError && (
                  <p className="pb-2 text-center text-xs" style={{ color: C.muted }}>
                    {messaging.olderLoadError}
                  </p>
                )}

                {messaging.loading && messages.length === 0 && (
                  <div className="flex justify-center py-16" style={{ color: C.muted }}>
                    <Loader2 size={24} className="animate-spin" />
                  </div>
                )}

                {messaging.loadError && messages.length === 0 && (
                  <p className="text-center text-sm py-16" style={{ color: C.muted }}>
                    Impossible de charger les messages ({messaging.loadError})
                  </p>
                )}

                {!messaging.loading && !messaging.loadError && !messaging.keysError && messages.length === 0 && (
                  <p className="text-center text-sm py-16" style={{ color: C.muted }}>
                    Dites bonjour à {activeChat.otherUserName} 👋
                  </p>
                )}

                {messages.map((m, i) => {
                  const prev = messages[i - 1];
                  const showDay = !prev || dayKey(prev.created_at) !== dayKey(m.created_at);
                  return (
                    <Fragment key={msgKey(m) || i}>
                      {showDay && (
                        <div className="flex justify-center py-2">
                          <span
                            className="text-[12px] px-3 py-1 rounded-full capitalize"
                            style={{ background: C.surface2, color: C.muted }}
                          >
                            {dayLabel(m.created_at)}
                          </span>
                        </div>
                      )}
                      <MessageBubble
                        message={m}
                        isMe={m.sender_id === id}
                        domId={m.id ? `msg-${m.id}` : undefined}
                        reply={quoteFor(m)}
                        reactions={extras.reactionsByMessage.get(m.id) || []}
                        starred={extras.starred.has(m.id)}
                        pinned={extras.pins.has(m.id)}
                        onRetry={handleRetry}
                        onReply={setReplyTo}
                        onDelete={handleDelete}
                        onReact={handleReact}
                        onStar={handleStar}
                        onPin={handlePin}
                      />
                    </Fragment>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>

              {!atBottom && messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })}
                  className="absolute bottom-3 right-4 p-2.5 rounded-full shadow-lg border"
                  style={{ background: C.surface, borderColor: C.borderGold, color: C.gold }}
                  aria-label="Aller au dernier message"
                >
                  <ChevronDown size={18} />
                </button>
              )}
            </div>
          )}

          {uploading && (
            <div className="flex items-center gap-2 px-4 py-1.5 text-xs" style={{ color: C.muted }}>
              <Loader2 size={14} className="animate-spin" style={{ color: C.gold }} />
              Envoi en cours…
            </div>
          )}

          {!messaging.keysMode && (
            <ChatInput
              key={activeChat.id}
              disabled={uploading}
              placeholder={t("chat2.ph_write", "Écrire un message…")}
              draftKey={id && activeChat?.id ? `baaro:draft:${id}:${activeChat.id}` : undefined}
              onSend={handleSendText}
              onSendMedia={handleSendMedia}
              onSendVoice={handleSendVoice}
              onStartVoiceCall={() => startCall("voice")}
              onStartVideoCall={() => startCall("video")}
              callDisabled={callStarting}
              onTyping={messaging.notifyTyping}
              onError={notify}
              replyTo={replyBar}
              onCancelReply={() => setReplyTo(null)}
            />
          )}
        </div>
      </>
    );
  }

  return (
    <div className="max-w-2xl mx-auto w-full px-4 pt-4 pb-28">
      {toastEl}
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-2xl font-bold flex items-center gap-2.5" style={{ color: C.ivory }}>
          <MessageCircle size={20} style={{ color: C.gold }} /> Messages
        </h2>
        {messaging.keysBackupKind === "pin" && (
          <button
            type="button"
            onClick={() => setPinPanel((v) => (v ? null : "verify"))}
            aria-label="Vérifier ou changer mon PIN"
            className="mr-2 px-3 py-2.5 rounded-full text-sm hover:bg-white/10"
            style={{ color: C.gold }}
          >
            🔑
          </button>
        )}
        <button
          type="button"
          onClick={() => setShowCalls(true)}
          aria-label="Journal d'appels"
          className="ml-auto mr-2 p-2.5 rounded-full hover:bg-white/10"
          style={{ color: C.gold }}
        >
          <Phone size={18} />
        </button>
        <button
          onClick={() => setShowNewChat(true)}
          className="flex items-center gap-1.5 px-4 py-2.5 rounded-full text-sm font-semibold"
          style={{ background: `linear-gradient(135deg, ${C.gold}, #C49A3C)`, color: "#0B1220" }}
        >
          <Plus size={16} /> Nouveau
        </button>
      </div>

      {pinPanelEl}
      {messaging.recoveryCode && !messaging.keysMode && (
        <RecoveryCodeNotice
          code={messaging.recoveryCode}
          C={C}
          onDone={messaging.acknowledgeRecoveryCode}
        />
      )}

      {(conversations.length > 3 || listFilter) && (
        <div className="relative mb-4">
          <Search size={15} className="absolute left-4 top-1/2 -translate-y-1/2" style={{ color: C.muted }} />
          <input
            value={listFilter}
            onChange={(e) => setListFilter(e.target.value)}
            placeholder={t("chat2.ph_search", "Rechercher une conversation…")}
            className="w-full pl-10 pr-4 py-2.5 rounded-2xl border text-sm outline-none"
            style={{ background: C.surface, borderColor: C.border, color: C.ivory }}
          />
        </div>
      )}

      {conversations.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 mb-3">
          {[
            ["all", "Toutes"],
            ["unread", unreadTotal ? `Non lues (${unreadTotal})` : "Non lues"],
            ["archived", archivedCount ? `Archivées (${archivedCount})` : "Archivées"],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={view === value}
              onClick={() => {
                setView(value);
                setMenuFor(null);
              }}
              className="px-3 py-1.5 rounded-full text-xs font-semibold border"
              style={{
                borderColor: view === value ? C.borderGold : C.border,
                color: view === value ? C.gold : C.muted,
              }}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={showOnline}
            onClick={toggleOnline}
            className="ml-auto text-xs font-semibold"
            style={{ color: showOnline ? C.teal : C.muted }}
          >
            {showOnline ? "● En ligne visible" : "○ Masqué"}
          </button>
        </div>
      )}

      {listError && (
        <p role="alert" className="text-center text-sm mb-3" style={{ color: C.muted }}>
          Impossible de charger les conversations.{" "}
          <button type="button" onClick={() => fetchConversations()} className="underline" style={{ color: C.gold }}>
            Réessayer
          </button>
        </p>
      )}

      {loading ? (
        <div className="flex flex-col items-center justify-center py-20 gap-3" style={{ color: C.muted }}>
          <Loader2 size={28} className="animate-spin" style={{ color: C.gold }} />
          <p className="text-sm">{t("chat2.loading", "Chargement des conversations…")}</p>
        </div>
      ) : conversations.length === 0 ? (
        <div className={listError ? "hidden" : "text-center py-20"}>
          <p className="text-sm" style={{ color: C.muted }}>{t("chat2.none", "Aucune conversation")}</p>
        </div>
      ) : filteredConversations.length === 0 ? (
        <div className="text-center py-20">
          <p className="text-sm" style={{ color: C.muted }}>{t("chat2.no_result", "Aucun résultat")}</p>
        </div>
      ) : (
        <div className="space-y-1">
          {filteredConversations.map((c) => (
            <div key={c.id}>
            <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setActiveChat(c)}
              className="flex-1 min-w-0 p-3.5 rounded-2xl border text-left flex items-center gap-3.5 transition hover:scale-[1.01]"
              style={{ background: C.surface, borderColor: c.unread ? C.borderGold : C.border }}
            >
              <div className="relative flex-shrink-0">
                <Avatar src={c.otherUserAvatar} flag={c.otherUserFlag} size={52} bg={C.surface2} />
                {online.has(c.otherUserId) && (
                  <span
                    className="absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full border-2"
                    style={{ background: C.teal, borderColor: C.surface }}
                    aria-label="En ligne"
                  />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  {prefs[c.id]?.pinned && <Pin size={12} className="flex-shrink-0" style={{ color: C.gold }} />}
                  <p
                    className={`flex-1 text-sm truncate ${c.unread ? "font-bold" : "font-semibold"}`}
                    style={{ color: C.ivory }}
                  >
                    {c.otherUserName}
                  </p>
                  {prefs[c.id]?.muted && (
                    <BellOff size={12} className="flex-shrink-0" style={{ color: C.muted }} aria-label="En sourdine" />
                  )}
                  <span className="text-[11px] flex-shrink-0" style={{ color: c.unread ? C.gold : C.muted }}>
                    {formatRelativeTime(c.lastMsg?.created_at || c.created_at)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 mt-0.5">
                  <p
                    className="text-xs truncate"
                    style={{ color: c.unread ? C.ivory : C.muted, fontWeight: c.unread ? 600 : 400 }}
                  >
                    {drafts[c.id] ? (
                      <>
                        <span style={{ color: C.gold }}>Brouillon : </span>
                        {drafts[c.id]}
                      </>
                    ) : (
                      lastMessagePreview(c.lastMsg, id, previews[c.lastMsg?.id])
                    )}
                  </p>
                  {c.unread && (
                    <span
                      className="min-w-[1.25rem] px-1 rounded-full text-[11px] leading-5 text-center font-bold flex-shrink-0"
                      style={{ background: C.gold, color: "#0B1220" }}
                      aria-label={`${c.unreadCount} non lus`}
                    >
                      {c.unreadCount > 99 ? "99+" : c.unreadCount}
                    </span>
                  )}
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setMenuFor((v) => (v === c.id ? null : c.id))}
              aria-label="Options de la conversation"
              aria-expanded={menuFor === c.id}
              className="p-2 rounded-full flex-shrink-0"
              style={{ color: C.muted }}
            >
              <MoreVertical size={18} />
            </button>
            </div>
            {menuFor === c.id && (
              <div className="flex flex-wrap justify-end gap-2 py-2">
                {[
                  {
                    label: prefs[c.id]?.pinned ? "Désépingler" : "Épingler",
                    Icon: prefs[c.id]?.pinned ? PinOff : Pin,
                    run: () => changePref(c.id, { pinned: !prefs[c.id]?.pinned }),
                  },
                  {
                    label: isArchived(c) ? "Désarchiver" : "Archiver",
                    Icon: isArchived(c) ? ArchiveRestore : Archive,
                    // Date du dernier message (heure du serveur), pas celle du téléphone
                    run: () =>
                      changePref(c.id, {
                        archived_at: isArchived(c) ? null : c.lastMsg?.created_at || c.created_at,
                      }),
                  },
                  {
                    label: prefs[c.id]?.muted ? "Réactiver le son" : "Sourdine",
                    Icon: prefs[c.id]?.muted ? Bell : BellOff,
                    run: () => changePref(c.id, { muted: !prefs[c.id]?.muted }),
                  },
                  c.unread && { label: "Marquer comme lu", Icon: CheckCheck, run: () => markRead(c.id) },
                ]
                  .filter(Boolean)
                  .map(({ label, Icon, run }) => (
                    <button
                      key={label}
                      type="button"
                      onClick={run}
                      className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border"
                      style={{ borderColor: C.border, color: C.ivory, background: C.surface }}
                    >
                      <Icon size={14} /> {label}
                    </button>
                  ))}
              </div>
            )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
