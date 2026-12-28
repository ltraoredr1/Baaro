import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  Sparkles,
  Send,
  Bot,
  ImagePlus,
  X,
  Mic,
  Square,
  Volume2,
  VolumeX,
  RotateCcw,
} from "lucide-react";
import { COLORS } from "../../theme.js";
import { useToast } from "../../components/ToastContext.jsx";
import { API_BASE } from "../../config.js";
import { supabase } from "../../supabaseClient.js";
import { useSettings } from "../../hooks/useSettings.js";
import { useApp } from "../../contexts/AppContext.jsx";
import { parseGuideReply } from "../guide/guideContent.js";
import {
  AI_HISTORY_LEGACY_PREFIX,
  aiHistoryKey,
  readAiMemory,
  removeAiHistory,
  writeAiMemory,
} from "./aiHistoryStorage.js";
import { AiMemoryPanel } from "./AiMemoryPanel.jsx";
import { prepareAiImage } from "./aiImage.js";
import { SCREEN_PROMPTS } from "./aiScreenPrompts.js";
import {
  GRIOT_KEY,
  GRIOT_VOICE_KEY,
  GRIOT_VOICE_LABELS,
  GRIOT_VOICE_PROFILES,
  HISTORY_LIMIT,
  MAX_INPUT_LENGTH,
  PRESETS_GRIOT,
  PRESETS_NORMAL,
  REQUEST_TIMEOUT_MS,
  STORED_LIMIT,
} from "./aiAssistantConfig.js";
import {
  getProviderLabel,
  getSafeHttpUrl,
  isTouchDevice,
  loadStoredMessages,
  makeWelcome,
  readGriotMode,
  readGriotVoice,
  resolveAssistantName,
} from "./aiAssistantHelpers.js";
import { useAiVoice } from "./useAiVoice.js";
import { AiMessageItem } from "./AiMessageItem.jsx";

// userProfile ne contient pas l'identifiant du compte : il vient d'useApp().
// La clé React repart d'un état vierge dès que le compte change.
export function AiAssistantTab(props) {
  const { id } = useApp();
  return <AiAssistantSession key={id || "none"} {...props} userId={id} />;
}

function AiAssistantSession({
  userId,
  userProfile,
  onPublishAction,
  onGenerateMedia,
  prefill,
  activeTab,
  onNavigate,
}) {
  const { showToast } = useToast();
  const { settings } = useSettings();

  const displayName = useMemo(
    () => resolveAssistantName(userProfile),
    [userProfile]
  );

  // Mode Griot : conversation séparée de l'assistant normal
  const [isGriot, setIsGriot] = useState(readGriotMode);
  const [griotVoice, setGriotVoice] = useState(readGriotVoice);

  const storageKey = aiHistoryKey(userId, isGriot);

  const [messages, setMessages] = useState(() =>
    loadStoredMessages(storageKey, displayName, isGriot)
  );
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [pendingImage, setPendingImage] = useState(null);
  const fileRef = useRef(null);
  const [provider, setProvider] = useState(null);
  const [memory, setMemory] = useState(() => readAiMemory(userId));

  const saveMemory = useCallback(
    (value) => {
      if (!writeAiMemory(userId, value)) {
        showToast("Impossible d'enregistrer la mémoire", "error");
        return false;
      }
      setMemory(readAiMemory(userId));
      return true;
    },
    [userId, showToast]
  );

  const bottomRef = useRef(null);
  const inputRef = useRef(null);
  const abortRef = useRef(null);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(false);

  const screenPresets = SCREEN_PROMPTS[activeTab]?.map((text) => ({
    icon: Sparkles,
    text,
  }));
  const presets = settings.ai_suggest
    ? isGriot
      ? PRESETS_GRIOT
      : screenPresets || PRESETS_NORMAL
    : [];

  /* ----- Voix (lecture + dictée) ----- */

  const appendTranscript = useCallback((transcript) => {
    setInput((previous) =>
      (previous ? `${previous} ${transcript}` : transcript).slice(
        0,
        MAX_INPUT_LENGTH
      )
    );
  }, []);

  const {
    autoSpeak,
    speakingMessageId,
    isListening,
    speakText,
    stopSpeech,
    stopListening,
    toggleAutoSpeak,
    toggleListening,
  } = useAiVoice({
    isGriot,
    griotVoice,
    onTranscript: appendTranscript,
    showToast,
  });

  /* ----- Cycle de vie ----- */

  useEffect(() => {
    mountedRef.current = true;
    // Propriétaire impossible à déterminer : on supprime l'ancien historique commun.
    removeAiHistory(AI_HISTORY_LEGACY_PREFIX);
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!displayName || displayName === "ami") return;
    setMessages((previous) => {
      if (previous.length !== 1 || previous[0]?.id !== "welcome") return previous;
      return [makeWelcome(displayName, isGriot)];
    });
  }, [displayName, isGriot]);

  /* ----- Persistance de la conversation ----- */

  useEffect(() => {
    if (!storageKey) return;
    try {
      const toStore = messages.filter((m) => !m.isError).slice(-STORED_LIMIT);
      if (toStore.length <= 1) {
        localStorage.removeItem(storageKey);
      } else {
        localStorage.setItem(storageKey, JSON.stringify(toStore));
      }
    } catch {
      // Stockage indisponible ou plein.
    }
  }, [messages, storageKey]);

  /* ----- Scroll, prefill, auto-resize ----- */

  useEffect(() => {
    bottomRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
    });
  }, [messages, loading]);

  useEffect(() => {
    if (!prefill?.text) return;
    setInput(String(prefill.text).slice(0, MAX_INPUT_LENGTH));
    const timeoutId = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(timeoutId);
  }, [prefill?.key, prefill?.text]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [input]);

  /* ----- Actions sur les messages ----- */

  const copyMessage = useCallback(
    async (text) => {
      try {
        await navigator.clipboard.writeText(text);
        showToast("Réponse copiée", "success");
      } catch {
        showToast("Impossible de copier", "error");
      }
    },
    [showToast]
  );

  const stopGeneration = useCallback(() => {
    requestIdRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    if (mountedRef.current) setLoading(false);
  }, []);

  const resetConversation = useCallback(() => {
    stopGeneration();
    stopSpeech();
    stopListening();
    setInput("");
    setPendingImage(null);
    setMessages([makeWelcome(displayName, isGriot)]);
    try {
      if (storageKey) localStorage.removeItem(storageKey);
    } catch {
      // Ignoré.
    }
  }, [
    stopGeneration,
    stopSpeech,
    stopListening,
    displayName,
    isGriot,
    storageKey,
  ]);

  /* ----- Mode Griot ----- */

  const toggleGriot = useCallback(() => {
    stopGeneration();
    stopSpeech();
    stopListening();
    setInput("");

    setPendingImage(null);
    const next = !isGriot;
    try {
      localStorage.setItem(GRIOT_KEY, next ? "1" : "0");
    } catch {
      // Ignoré.
    }

    // Les deux états changent dans le même rendu : la conversation de
    // l'autre mode est rechargée sans écraser celle qu'on quitte.
    setIsGriot(next);
    setMessages(
      loadStoredMessages(
        aiHistoryKey(userId, next),
        displayName,
        next
      )
    );
  }, [
    isGriot,
    userId,
    displayName,
    stopGeneration,
    stopSpeech,
    stopListening,
  ]);

  const changeGriotVoice = useCallback((voice) => {
    if (!GRIOT_VOICE_PROFILES[voice]) return;
    setGriotVoice(voice);
    try {
      localStorage.setItem(GRIOT_VOICE_KEY, voice);
    } catch {
      // Ignoré.
    }
  }, []);

  /* ----- Envoi ----- */

  const handleSend = useCallback(
    async (customText, { retry = false, retryImage } = {}) => {
      const typed = typeof customText !== "string";
      const image = isGriot ? null : retry ? retryImage : typed ? pendingImage : null;
      const rawText = typed ? input || (image
        ? image.mimeType === "application/pdf" ? "Résume ce document." : "Décris cette image."
        : "") : customText;
      const query = String(rawText || "")
        .trim()
        .slice(0, MAX_INPUT_LENGTH);

      if (!query || loading || !mountedRef.current) return;

      if (!retry) setInput("");
      if (typed) setPendingImage(null);
      stopSpeech();
      stopListening();

      const requestId = ++requestIdRef.current;
      abortRef.current?.abort();

      const controller = new AbortController();
      abortRef.current = controller;

      let timedOut = false;
      const timeoutId = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, REQUEST_TIMEOUT_MS);

      const userMsg = {
        id: `u_${Date.now()}_${requestId}`,
        role: "user",
        text: query,
        // L'image elle-même n'est pas conservée dans l'historique.
        hasImage: Boolean(image),
        fileName: image?.name,
      };

      const baseMessages = retry
        ? messages.filter((m) => !m.isError)
        : [...messages.filter((m) => !m.isError), userMsg];

      const history = baseMessages
        .filter((m) => m.id !== "welcome")
        .slice(-HISTORY_LIMIT)
        .map((m) => ({
          role: m.role,
          content: m.hasImage
            ? `${m.text}\n[Un fichier accompagnait ce message]`
            : m.text,
        }));

      setMessages((previous) =>
        retry
          ? previous.filter((m) => !m.isError)
          : [...previous.filter((m) => !m.isError), userMsg]
      );
      setLoading(true);

      try {
        const {
          data: { session },
          error: sessionError,
        } = await supabase.auth.getSession();

        if (sessionError) throw sessionError;

        if (!session?.access_token) {
          throw new Error(
            "Session expirée. Reconnectez-vous pour utiliser l'assistant."
          );
        }

        const response = await fetch(`${API_BASE}/api/chat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          // Relue à chaque envoi : le panneau flottant et l'onglet la partagent.
          body: JSON.stringify({
            messages: history,
            image: image ? { mimeType: image.mimeType, data: image.data } : undefined,
            // Mode Griot : le serveur (api/live.js) choisit lui-même le prompt
            mode: isGriot ? "griot" : "chat",
            context: {
              display_name: displayName,
              language: settings.lang || "fr",
              ai_region: settings.ai_region || "auto",
              privacy_ai: settings.privacy_ai !== false,
              app: "BAARO",
              griot_voice: isGriot ? griotVoice : undefined,
              current_tab: activeTab,
              memory: isGriot ? undefined : readAiMemory(userId) || undefined,
              nav_buttons: typeof onNavigate === "function",
            },
          }),
          signal: controller.signal,
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
          const serverMessage =
            typeof data?.error === "string" && data.error.trim()
              ? data.error.trim()
              : response.status === 429
                ? "Trop de demandes, patiente quelques secondes."
                : "IA temporairement indisponible";
          throw new Error(serverMessage);
        }

        if (!mountedRef.current || requestId !== requestIdRef.current) return;

        if (typeof data.provider === "string") setProvider(data.provider);

        const { text, tabs } = parseGuideReply(data.reply);
        const replyText =
          text ||
          (tabs.length ? "Voici où aller :" : "Voici une suggestion personnalisée.");

        const imageUrl = getSafeHttpUrl(data.imageUrl);
        const assistantMsgId = `a_${Date.now()}_${requestId}`;

        setMessages((previous) => [
          ...previous,
          {
            id: assistantMsgId,
            role: "assistant",
            text: replyText,
            tabs,
            imageUrl,
            sources: Array.isArray(data.sources) ? data.sources : [],
            canPublish: true,
            canGenerate: true,
          },
        ]);

        if (autoSpeak) speakText(assistantMsgId, replyText);
      } catch (error) {
        if (
          !timedOut &&
          (error?.name === "AbortError" || controller.signal.aborted)
        ) {
          return;
        }

        if (!mountedRef.current || requestId !== requestIdRef.current) return;

        const errorText = timedOut
          ? "L'IA met trop de temps à répondre. Réessaie."
          : typeof error?.message === "string" && error.message.trim()
            ? error.message
            : "Une erreur est survenue. Réessayez.";

        setMessages((previous) => [
          ...previous,
          {
            id: `err_${Date.now()}_${requestId}`,
            role: "assistant",
            text: errorText,
            isError: true,
            retryText: query,
            retryImage: image,
          },
        ]);
      } finally {
        clearTimeout(timeoutId);
        if (mountedRef.current && requestId === requestIdRef.current) {
          setLoading(false);
          if (abortRef.current === controller) abortRef.current = null;
        }
      }
    },
    [
      input,
      pendingImage,
      loading,
      messages,
      displayName,
      isGriot,
      griotVoice,
      autoSpeak,
      speakText,
      stopSpeech,
      stopListening,
      settings.lang,
      settings.ai_region,
      settings.privacy_ai,
      userId,
      activeTab,
      onNavigate,
    ]
  );

  const handleRetry = useCallback(
    (text, retryImage) => handleSend(text, { retry: true, retryImage }),
    [handleSend]
  );

  const handleKeyDown = (event) => {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent?.isComposing &&
      !isTouchDevice()
    ) {
      event.preventDefault();
      handleSend();
    }
  };

  const pickImage = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      setPendingImage(await prepareAiImage(file));
    } catch (error) {
      showToast(error.message, "error");
    }
  };

  const hasConversation = messages.length > 1;

  /* ----- Rendu ----- */

  return (
    <div className="flex flex-col gap-3 max-w-3xl mx-auto w-full pb-4">
      {/* En-tête */}
      <div
        className="rounded-2xl p-3 border flex items-center gap-3"
        className="!bg-baaro-surface !border-baaro-border-gold"
      >
        <div
          className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
          className="!bg-baaro-gold" style={{ color: "#000" }}
        >
          {isGriot ? <span className="text-xl">👩🏾</span> : <Bot size={20} />}
        </div>

        <div className="min-w-0 flex-1">
          <h2 className="font-bold text-sm text-white truncate">
            {isGriot ? "Fa-Baaro, la Griotte" : "Assistant IA BAARO"}
          </h2>
          <p className="text-xs text-white/50 truncate">
            {isGriot ? "Voix féminines du Mandé" : "Multi-IA intelligent"}
          </p>
        </div>

        <span
          className="text-[11px] font-mono px-2 py-1 rounded-full border whitespace-nowrap shrink-0"
          className="!border-baaro-border-teal !text-baaro-teal"
        >
          {getProviderLabel(provider, isGriot)}
        </span>

        <button
          type="button"
          onClick={toggleGriot}
          className="px-2.5 py-2 rounded-lg border shrink-0 text-xs font-semibold transition-all active:scale-95"
          style={{
            background: isGriot ? `${COLORS.gold}25` : COLORS.surface2,
            borderColor: isGriot ? COLORS.borderGold : COLORS.border,
            color: isGriot ? COLORS.gold : COLORS.muted,
          }}
          aria-pressed={isGriot}
          aria-label={isGriot ? "Quitter le mode Griot" : "Activer le mode Griot"}
          title="Mode Griot"
        >
          👩🏾 Griotte
        </button>

        <button
          type="button"
          onClick={toggleAutoSpeak}
          className="p-2 rounded-lg border shrink-0 transition-all active:scale-95"
          style={{
            background: autoSpeak ? `${COLORS.teal}20` : COLORS.surface2,
            borderColor: autoSpeak ? COLORS.borderTeal : COLORS.border,
            color: autoSpeak ? COLORS.teal : COLORS.muted,
          }}
          aria-label={
            autoSpeak ? "Désactiver la lecture auto" : "Activer la lecture auto"
          }
          aria-pressed={autoSpeak}
          title="Lecture vocale automatique"
        >
          {autoSpeak ? <Volume2 size={14} /> : <VolumeX size={14} />}
        </button>

        {hasConversation && (
          <button
            type="button"
            onClick={resetConversation}
            className="p-2 rounded-lg border shrink-0 transition-all active:scale-95"
            style={{
              background: COLORS.surface2,
              borderColor: COLORS.border,
              color: COLORS.muted,
            }}
            aria-label="Nouvelle conversation"
            title="Nouvelle conversation"
          >
            <RotateCcw size={14} />
          </button>
        )}
      </div>

      {/* Voix du Griot */}
      {isGriot && (
        <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
          {Object.entries(GRIOT_VOICE_LABELS).map(([key, label]) => {
            const active = griotVoice === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => changeGriotVoice(key)}
                aria-pressed={active}
                className="px-3 py-1.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 transition-all active:scale-95"
                style={{
                  background: active ? `${COLORS.gold}25` : COLORS.surface,
                  borderColor: active ? COLORS.borderGold : COLORS.border,
                  color: active ? COLORS.gold : COLORS.muted,
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}

      {userId && !isGriot && (
        <AiMemoryPanel memory={memory} onSave={saveMemory} />
      )}

      {/* Suggestions */}
      <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
        {presets.map((preset) => {
          const PresetIcon = preset.icon;
          return (
            <button
              key={preset.text}
              type="button"
              onClick={() => handleSend(preset.text)}
              disabled={loading}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs whitespace-nowrap shrink-0 hover:bg-white/5 transition-all active:scale-95 disabled:opacity-50"
              style={{
                background: COLORS.surface,
                borderColor: COLORS.border,
                color: COLORS.ivory,
              }}
            >
              <PresetIcon size={13} className="!text-baaro-gold" />
              {preset.text}
            </button>
          );
        })}
      </div>

      {/* Conversation */}
      <div
        className="rounded-2xl border p-3 flex flex-col"
        className="!bg-baaro-surface !border-baaro-border"
      >
        <div
          className="overflow-y-auto space-y-4 min-h-[180px] max-h-[48vh] pr-1"
          aria-live="polite"
          aria-relevant="additions"
        >
          {messages.map((message) => (
            <AiMessageItem
              key={message.id}
              message={message}
              isGriot={isGriot}
              isSpeaking={speakingMessageId === message.id}
              loading={loading}
              onSpeak={speakText}
              onCopy={copyMessage}
              onRetry={handleRetry}
              onSend={handleSend}
              onGenerateMedia={onGenerateMedia}
              onPublishAction={onPublishAction}
              onNavigate={onNavigate}
              lang={settings.lang}
            />
          ))}

          {loading && (
            <div
              className="flex items-center gap-2 text-xs"
              className="!text-baaro-gold"
              role="status"
            >
              <Sparkles size={14} className="animate-spin" />
              {isGriot
                ? "Fa-Baaro réfléchit..."
                : "L'Assistant BAARO réfléchit..."}
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        {pendingImage && !isGriot && (
          <div className="flex items-center gap-2 pt-3">
            {pendingImage.preview && (
              <img
                src={pendingImage.preview}
                alt="Image à envoyer"
                className="w-14 h-14 rounded-lg object-cover"
              />
            )}
            <p className="flex-1 min-w-0 break-words text-[11px] !text-baaro-muted">
              {pendingImage.name && <span className="block">📄 {pendingImage.name}</span>}
              Fichier envoyé à Google Gemini avec ta question. 10 fichiers par 24 h.
            </p>
            <button
              type="button"
              onClick={() => setPendingImage(null)}
              className="p-1.5 rounded-lg !text-baaro-muted"
              aria-label="Retirer le fichier"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {/* Saisie */}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            handleSend();
          }}
          className="flex items-end gap-2 pt-3 border-t mt-3"
          className="!border-baaro-border"
        >
          <button
            type="button"
            onClick={toggleListening}
            disabled={loading}
            className={`p-2.5 rounded-xl border flex items-center justify-center shrink-0 transition-all ${
              isListening ? "animate-pulse" : ""
            }`}
            style={{
              background: isListening ? `${COLORS.teal}20` : COLORS.surface2,
              borderColor: isListening ? COLORS.borderTeal : COLORS.border,
              color: isListening ? COLORS.teal : COLORS.ivory,
            }}
            aria-label={isListening ? "Arrêter la dictée" : "Dicter par la voix"}
            aria-pressed={isListening}
          >
            {isListening ? <Square size={16} /> : <Mic size={16} />}
          </button>

          {!isGriot && (
            <>
              <input
                ref={fileRef}
                type="file"
                accept="image/*,application/pdf"
                onChange={pickImage}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={loading}
                className="p-2.5 rounded-xl border shrink-0 !border-baaro-border !bg-baaro-surface2 !text-baaro-ivory disabled:opacity-50"
                aria-label="Joindre une image ou un PDF"
              >
                <ImagePlus size={16} />
              </button>
            </>
          )}

          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(event) =>
              setInput(event.target.value.slice(0, MAX_INPUT_LENGTH))
            }
            onKeyDown={handleKeyDown}
            maxLength={MAX_INPUT_LENGTH}
            placeholder={
              isListening
                ? "Écoute en cours..."
                : isGriot
                  ? "Parle au Griot…"
                  : "Écris ton message…"
            }
            disabled={loading}
            className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl border text-sm outline-none resize-none disabled:opacity-60"
            style={{
              background: COLORS.surface2,
              borderColor: COLORS.border,
              color: COLORS.ivory,
              maxHeight: 120,
            }}
            aria-label="Message à l'assistant IA"
          />

          {loading ? (
            <button
              type="button"
              onClick={stopGeneration}
              className="p-2.5 rounded-xl border flex items-center justify-center shrink-0 transition-all active:scale-95"
              style={{
                background: "rgba(239,68,68,0.15)",
                borderColor: "rgba(239,68,68,0.4)",
                color: "var(--baaro-danger)",
              }}
              aria-label="Arrêter la génération"
            >
              <Square size={16} />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim() && !(pendingImage && !isGriot)}
              className="p-2.5 rounded-xl font-bold disabled:opacity-40 transition-all active:scale-95 flex items-center justify-center shrink-0"
              className="!bg-baaro-gold" style={{ color: "#000" }}
              aria-label="Envoyer"
            >
              <Send size={16} />
            </button>
          )}
        </form>
      </div>
    </div>
  );
}

export default AiAssistantTab;
