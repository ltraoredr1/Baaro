import VipGroupPanel from "../features/economy/VipGroupPanel.jsx";
import { userError } from "../lib/userError.js";
import { useState, useRef, useEffect, useMemo, useCallback } from "react";
import {
  Compass,
  Send,
  ArrowLeft,
  Home,
  Users,
  Phone,
  Search,
  Plus,
  Hash,
  Volume2,
  Mic,
  Square,
  Loader2,
  X,
  Lock,
  Globe,
  Link2,
  Megaphone,
  Radio,
  Copy,
  Trash2,
  Shield,
  CalendarDays,
  ListTodo,
  FileText,
  Paperclip,
  Pin,
  PinOff,
} from "lucide-react";
import {
  useCommunity,
  useChannelMessages,
  useCurrentUser,
} from "../hooks/useCommunity.js";
import { FriendsTab } from "../features/friends/index.js";
import { usePendingRequestCount } from "../features/friends/usePendingRequestCount.js";
import ContactsTab from "../features/contacts/ContactsTab.jsx";
import { matches } from "../lib/listUtils.js";
import { COLORS as THEME_COLORS } from "../theme.js";
import ChannelItem from "./communityChannelItem.jsx";
import GroupModerationPanel from "./community/GroupModerationPanel.jsx";
import VoiceChannelUI from "./community/VoiceChannelUI.jsx";
import SpaceBoard from "./community/SpaceBoard.jsx";
import SpaceSearchPanel from "./community/SpaceSearchPanel.jsx";
import SpaceFilesLibrary from "./community/SpaceFilesLibrary.jsx";
import MyTasksPanel from "./community/MyTasksPanel.jsx";
import SpaceFileAttachment from "./community/SpaceFileAttachment.jsx";
import useCommunitySpaceFeatures from "../hooks/useCommunitySpaceFeatures.js";
import { formatDuration, getBestAudioMime } from "../lib/chatMedia.js";
import { uploadSpaceFile, discardSpaceFile } from "../lib/spaceFiles.js";
import { getSecureItem, setSecureItem } from "../lib/messageOutbox.js";
import { parseEphemeralVoice } from "../lib/ephemeralVoice.js";
import { supabase } from "../supabaseClient.js";
import TranslateButton from "./TranslateButton.jsx";
import InlineTranslate from "./InlineTranslate.jsx";
import { useTranslation } from "react-i18next";

const CATEGORIES = [
  { id: "all", label: "Tous" },
  { id: "community", label: "Communauté", emoji: "🌍" },
  { id: "business", label: "Business", emoji: "💼" },
  { id: "tech", label: "Tech", emoji: "💻" },
  { id: "etudes", label: "Études", emoji: "📚" },
  { id: "divertissement", label: "Fun", emoji: "🎮" },
];

/* ──────────────────────────────────────────────
   Panneau d'invitations (admin)
   ────────────────────────────────────────────── */
function GroupInvitesPanel({ groupId, createInvite, listInvites, revokeInvite, C }) {
  const { t: tr } = useTranslation();
  const [invites, setInvites] = useState([]);
  const [loading, setLoading] = useState(false);
  const [maxUses, setMaxUses] = useState(0);
  const [hours, setHours] = useState("");
  const [lastCode, setLastCode] = useState("");
  const [err, setErr] = useState("");

  const reload = useCallback(async () => {
    if (!groupId) return;
    setLoading(true);
    try {
      setInvites(await listInvites(groupId));
    } catch (e) {
      setErr(userError(e, "Erreur"));
    } finally {
      setLoading(false);
    }
  }, [groupId, listInvites]);

  useEffect(() => { reload(); }, [reload]);

  const handleCreate = async () => {
    setErr("");
    try {
      const row = await createInvite(groupId, {
        maxUses: Number(maxUses) || 0,
        expiresHours: hours === "" ? null : Number(hours),
      });
      setLastCode(row?.code || "");
      await reload();
    } catch (e) {
      setErr(userError(e, "Création impossible"));
    }
  };

  const shareLink = lastCode
    ? `${typeof window !== "undefined" ? window.location.origin : ""}/?invite=${lastCode}`
    : "";

  return (
    <div className="p-3 space-y-3 rounded-xl border mt-2" style={{ borderColor: C.border, background: C.surface2 }}>
      <p className="text-xs font-bold flex items-center gap-1.5" style={{ color: C.gold }}>
        <Link2 size={14} /> {tr('ui.invitations')}
      </p>

      <div className="flex flex-wrap gap-2 items-end">
        <label className="text-[11px]" style={{ color: C.muted }}>
          {tr('ui.max_uses_0')}
          <input type="number" min={0} value={maxUses} onChange={(e) => setMaxUses(e.target.value)}
            className="block w-20 mt-1 px-2 py-1 rounded-lg border text-sm outline-none"
            style={{ background: C.surface, borderColor: C.border, color: C.ivory }} />
        </label>
        <label className="text-[11px]" style={{ color: C.muted }}>
          {tr('ui.expire_h')}
          <input type="number" min={1} value={hours} onChange={(e) => setHours(e.target.value)} placeholder="∞"
            className="block w-20 mt-1 px-2 py-1 rounded-lg border text-sm outline-none"
            style={{ background: C.surface, borderColor: C.border, color: C.ivory }} />
        </label>
        <button type="button" onClick={handleCreate}
          className="px-3 py-2 rounded-xl text-xs font-bold" style={{ background: C.gold, color: "var(--baaro-bg, #0B1220)" }}>
          {tr('ui.generer')}
        </button>
      </div>

      {lastCode && (
        <div className="text-sm space-y-1">
          <p>{tr('ui.code')} <b style={{ color: C.gold }}>{lastCode}</b></p>
          <button type="button" className="text-xs underline flex items-center gap-1" style={{ color: C.teal }}
            onClick={() => navigator.clipboard?.writeText(shareLink || lastCode)}>
            <Copy size={12} /> {tr('ui.copier_le_lien')}
          </button>
        </div>
      )}

      {err && <p className="text-xs" style={{ color: "var(--baaro-danger)" }}>{err}</p>}

      <ul className="space-y-1.5 max-h-36 overflow-y-auto">
        {loading && <li className="text-xs" style={{ color: C.muted }}>…</li>}
        {invites.map((inv) => (
          <li key={inv.id} className="flex items-center justify-between gap-2 text-xs px-2 py-1.5 rounded-lg"
            style={{ background: C.surface }}>
            <span>
              <b>{inv.code}</b> · {inv.uses}/{inv.max_uses || "∞"}
              {inv.expires_at ? ` · ${new Date(inv.expires_at).toLocaleDateString()}` : ""}
            </span>
            <button type="button" className="p-1" style={{ color: "var(--baaro-danger)" }} title={tr('ui.revoquer')}
              onClick={async () => { await revokeInvite(inv.id); reload(); }}>
              <Trash2 size={12} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ──────────────────────────────────────────────
   Composant principal : CommunityTab
   ────────────────────────────────────────────── */
export default function CommunityTab({ onOpenProfile }) {
  const { t: tr } = useTranslation();
  const C = THEME_COLORS;
  const { id, loadingUser } = useCurrentUser() || {};
  const pendingRequests = usePendingRequestCount(id);
  const {
    groups = [], loading, error,
    createGroup, createChannel, joinGroup, leaveGroup, loadAll,
    myRole, isMember, isAdmin, canPostInChannel,
    createInvite, listInvites, revokeInvite, peekInvite,
  } = useCommunity(id) || {};

  /* ── États UI ── */
  const [selectedGroup, setSelectedGroup] = useState(null);
  const [selectedChannel, setSelectedChannel] = useState(null);
  const [spaceTool, setSpaceTool] = useState(null);
  const [spaceSearchOpen, setSpaceSearchOpen] = useState(false);
  const [spaceFocusId, setSpaceFocusId] = useState(null);
  const [pendingCommunityEventId, setPendingCommunityEventId] = useState(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [draftReadyFor, setDraftReadyFor] = useState(null);
  const [vipPrice, setVipPrice] = useState(null);
  const [radioChannel, setRadioChannel] = useState(null);
  const [activeTab, setActiveTab] = useState("groups");
  const [mobileView, setMobileView] = useState("groups");
  const [groupSearch, setGroupSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [msgText, setMsgText] = useState("");
  const [messageTranslations, setMessageTranslations] = useState({});
  const [sending, setSending] = useState(false);
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceBlob, setVoiceBlob] = useState(null);
  const [voicePreviewUrl, setVoicePreviewUrl] = useState("");
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const [voiceSending, setVoiceSending] = useState(false);

  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [showCreateChannel, setShowCreateChannel] = useState(false);
  const [showInvites, setShowInvites] = useState(false);
  const [showModeration, setShowModeration] = useState(false);

  const [gName, setGName] = useState("");
  const [gDesc, setGDesc] = useState("");
  const [gPublic, setGPublic] = useState(true);
  const [gCategory, setGCategory] = useState("community");
  const [cName, setCName] = useState("");
  const [cType, setCType] = useState("text");
  const [cDesc, setCDesc] = useState("");
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState("");
  const [toast, setToast] = useState("");

  const [inviteCode, setInviteCode] = useState("");
  const [peek, setPeek] = useState(null);
  const [peekLoading, setPeekLoading] = useState(false);
  const [pendingGroupId, setPendingGroupId] = useState(null);

  /* ── Refs ── */
  const messagesEndRef = useRef(null);
  const chatContainerRef = useRef(null);
  const voiceRecorderRef = useRef(null);
  const voiceStreamRef = useRef(null);
  const voiceChunksRef = useRef([]);
  const voiceStartedAtRef = useRef(0);
  const voicePreviewUrlRef = useRef("");
  const fileInputRef = useRef(null);

  /* ── Messages du canal (avec pagination) ── */
  const {
    messages = [], sendVoiceMessage, loading: msgLoading,
    loadOlder, hasMore, loadingOlder, error: msgError,
  } = useChannelMessages(selectedChannel?.id) || {};
  const {
    pendingMessages = [], pinnedMessages = [], sendSpaceMessage, togglePin,
  } = useCommunitySpaceFeatures({ channelId: selectedChannel?.id, userId: id, serverMessages: messages });
  const chatMessages = useMemo(
    () => [...messages, ...pendingMessages].sort((a, b) => new Date(a.created_at) - new Date(b.created_at)),
    [messages, pendingMessages]
  );

  const currentDraftKey = id && selectedChannel?.id
    ? `baaro:draft:space:${id}:${selectedChannel.id}`
    : null;

  useEffect(() => {
    let active = true;
    setDraftReadyFor(null);
    setMsgText("");
    if (!currentDraftKey) return () => { active = false; };
    void getSecureItem(currentDraftKey).then((draft) => {
      if (!active) return;
      setMsgText(draft || "");
      setDraftReadyFor(currentDraftKey);
    });
    return () => { active = false; };
  }, [currentDraftKey]);

  useEffect(() => {
    if (currentDraftKey && draftReadyFor === currentDraftKey) {
      void setSecureItem(currentDraftKey, msgText);
    }
  }, [currentDraftKey, draftReadyFor, msgText]);

  /* ── Sync groupes → sélection ── */
  useEffect(() => {
    if (!groups.length) { setSelectedGroup(null); setSelectedChannel(null); return; }
    if (selectedGroup) {
      const fresh = groups.find((g) => g.id === selectedGroup.id);
      if (fresh) {
        setSelectedGroup(fresh);
        if (selectedChannel) {
          const ch = fresh.channels?.find((c) => c.id === selectedChannel.id);
          if (ch) setSelectedChannel(ch);
          else setSelectedChannel(fresh.channels?.find((c) => c.type !== "voice") || fresh.channels?.[0] || null);
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups]);

  /* ── Auto-scroll vers le bas ── */
  useEffect(() => {
    // Le chargement des anciens messages ajoute des lignes en tête : il ne
    // faut pas déplacer l'utilisateur en bas de la conversation.
    if (!loadingOlder && !spaceFocusId) messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatMessages.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Évite qu'une cible introuvable (message ancien, élément supprimé) reste ciblée indéfiniment.
  useEffect(() => {
    if (!spaceFocusId) return undefined;
    const timer = window.setTimeout(() => setSpaceFocusId(null), 6000);
    return () => window.clearTimeout(timer);
  }, [spaceFocusId]);

  useEffect(() => {
    if (!spaceFocusId || !selectedChannel?.id) return;
    const timer = window.setTimeout(() => {
      const target = document.getElementById(`community-message-${spaceFocusId}`);
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        target.classList.add("ring-2");
        window.setTimeout(() => target.classList.remove("ring-2"), 1500);
        setSpaceFocusId(null);
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [spaceFocusId, selectedChannel?.id, chatMessages.length]);

  /* ── Pagination infinie (scroll vers le haut) ── */
  const handleChatScroll = useCallback(() => {
    const el = chatContainerRef.current;
    if (!el || !hasMore || loadingOlder) return;
    if (el.scrollTop < 100) loadOlder?.();
  }, [hasMore, loadingOlder, loadOlder]);

  useEffect(() => {
    const el = chatContainerRef.current;
    if (!el) return;
    el.addEventListener("scroll", handleChatScroll, { passive: true });
    return () => el.removeEventListener("scroll", handleChatScroll);
  }, [handleChatScroll]);

  /* ── Deep-link ?invite= ── */
  useEffect(() => {
    const applySharedParams = (search) => {
      const params = new URLSearchParams(search);
      const inv = params.get("invite");
      if (inv) { setInviteCode(inv); setActiveTab("discover"); setMobileView("discover"); }
      const groupId = params.get("group");
      if (groupId) setPendingGroupId(groupId);
    };
    const onSharedLink = (event) => applySharedParams(event.detail?.search || "");
    try { applySharedParams(window.location.search); } catch {}
    window.addEventListener("baaro:open-shared-link", onSharedLink);
    return () => window.removeEventListener("baaro:open-shared-link", onSharedLink);
  }, []);

  useEffect(() => {
    const captureEvent = (event) => {
      const eventId = event.detail?.eventId;
      if (eventId) setPendingCommunityEventId(eventId);
    };
    window.addEventListener("baaro:open-community-event", captureEvent);
    try {
      const fromUrl = new URLSearchParams(window.location.search).get("open_community_event");
      const saved = sessionStorage.getItem("baaro:open_community_event");
      const eventId = fromUrl || saved;
      if (eventId) setPendingCommunityEventId(eventId);
    } catch {}
    return () => window.removeEventListener("baaro:open-community-event", captureEvent);
  }, []);

  useEffect(() => {
    if (!pendingCommunityEventId || loading) return undefined;
    let active = true;
    const openEvent = async () => {
      try {
        const { data, error: eventError } = await supabase
          .from("community_events")
          .select("id,group_id")
          .eq("id", pendingCommunityEventId)
          .maybeSingle();
        if (eventError) throw eventError;
        if (!active) return;
        let target = data;
        let tool = "events";
        if (!target) {
          const { data: taskData, error: taskError } = await supabase
            .from("community_space_tasks")
            .select("id,group_id")
            .eq("id", pendingCommunityEventId)
            .maybeSingle();
          if (taskError) throw taskError;
          if (!active) return;
          target = taskData;
          tool = "tasks";
        }
        const group = target?.group_id ? groups.find((item) => item.id === target.group_id) : null;
        if (group && isMember?.(group)) {
          setSelectedGroup(group);
          setSelectedChannel(null);
          setRadioChannel(null);
          setSpaceTool(tool);
          setSpaceFocusId(pendingCommunityEventId);
          setMobileView("chat");
          setActiveTab("groups");
        }
      } catch (eventError) {
        console.warn("[community event reminder]", eventError?.message || eventError);
      } finally {
        if (active) {
          try { sessionStorage.removeItem("baaro:open_community_event"); } catch {}
          try {
            const url = new URL(window.location.href);
            url.searchParams.delete("open_community_event");
            window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
          } catch {}
          setPendingCommunityEventId(null);
        }
      }
    };
    void openEvent();
    return () => { active = false; };
  }, [pendingCommunityEventId, loading, groups, isMember]);

  /* ── Helpers ── */
  const toastTimerRef = useRef(null);
  const showToast = (msg) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(""), 2800);
  };
  useEffect(() => () => { if (toastTimerRef.current) clearTimeout(toastTimerRef.current); }, []);

  const filteredGroups = useMemo(() => {
    const list = groups.filter((g) => {
      const matchesSearch = matches(groupSearch, g.name, g.description);
      const matchesCat = selectedCategory === "all" || g.category === selectedCategory;
      return matchesSearch && matchesCat;
    });
    // Mes espaces en premier
    return list.sort((a, b) => Number(Boolean(isMember?.(b))) - Number(Boolean(isMember?.(a))));
  }, [groups, groupSearch, selectedCategory, isMember]);

  const discoverGroups = useMemo(
    () => groups.filter((g) => g.is_public && !isMember?.(g)),
    [groups, isMember]
  );

  const role = selectedGroup ? myRole?.(selectedGroup) : null;
  const member = selectedGroup ? isMember?.(selectedGroup) : false;
  const admin = selectedGroup ? isAdmin?.(selectedGroup) : false;
  const canModerate = admin || role === "moderator";
  const canPost = selectedGroup && selectedChannel ? canPostInChannel?.(selectedGroup, selectedChannel) : false;

  /* ── Handlers ── */
  const handleSelectGroup = (group) => {
    setSelectedGroup(group);
    setSpaceTool(null);
    setSelectedChannel(group.channels?.find((c) => c.type !== "voice") || group.channels?.[0] || null);
    setMobileView("channels");
    setShowInvites(false);
    setShowModeration(false);
  };

  useEffect(() => {
    if (!pendingGroupId || !groups.length) return;
    const group = groups.find((item) => item.id === pendingGroupId);
    if (!group) return;
    handleSelectGroup(group);
    setActiveTab("groups");
    setPendingGroupId(null);
  }, [groups, pendingGroupId]);

  const handleSelectChannel = (channel) => {
    setSpaceTool(null);
    setRadioChannel(null);
    setSelectedChannel(channel);
    setMobileView("chat");
  };

  const handleSpaceSearchResult = (result) => {
    setSpaceSearchOpen(false);
    if (result?.kind === "message") {
      const channel = selectedGroup?.channels?.find((item) => item.id === result.channel_id);
      if (channel) {
        setSpaceFocusId(result.entity_id);
        handleSelectChannel(channel);
      } else {
        showToast("Ce canal n’est plus disponible.");
      }
      return;
    }
    if (result?.kind === "task" || result?.kind === "event") {
      setSelectedChannel(null);
      setRadioChannel(null);
      setSpaceTool(result.kind === "task" ? "tasks" : "events");
      setSpaceFocusId(result.entity_id);
      setMobileView("chat");
      return;
    }
    if (result?.kind === "member") {
      onOpenProfile?.(result.entity_id);
      setMobileView("channels");
    }
  };

  const handleOpenRadio = () => {
    if (!selectedGroup?.id || !member) {
      showToast("Rejoins le groupe pour parler");
      return;
    }

    setSpaceTool(null);
    setSelectedChannel(null);
    setRadioChannel({
      id: `radio-${selectedGroup.id}`,
      name: "BAARO Radio",
      type: "voice",
      roomName: `community-radio-${selectedGroup.id}`,
    });
    setMobileView("chat");
  };

  const handleCreateGroup = async (e) => {
    e?.preventDefault?.();
    if (!id) { setFormError("Connecte-toi pour créer un groupe"); return; }
    setCreating(true); setFormError("");
    try {
      await createGroup({ name: gName, description: gDesc, is_public: gPublic, category: gCategory });
      setShowCreateGroup(false); setGName(""); setGDesc(""); setGPublic(true); setGCategory("community");
      showToast("Espace créé");
      setTimeout(() => loadAll?.(true), 100);
    } catch (err) { setFormError(userError(err, "Création impossible")); }
    finally { setCreating(false); }
  };

  const handleCreateChannel = async (e) => {
    e?.preventDefault?.();
    if (!selectedGroup?.id) { setFormError("Sélectionne un groupe"); return; }
    if (!admin) { setFormError("Seuls les admins peuvent créer un canal"); return; }
    setCreating(true); setFormError("");
    try {
      await createChannel(selectedGroup.id, { name: cName, type: cType, description: cDesc });
      setShowCreateChannel(false); setCName(""); setCType("text"); setCDesc("");
      showToast("Canal créé");
    } catch (err) { setFormError(userError(err, "Création canal impossible")); }
    finally { setCreating(false); }
  };

  const handleJoin = async (group = selectedGroup, code = null) => {
    try {
      const res = await joinGroup(group?.id || null, code);
      showToast(res?.already_member ? "Déjà membre" : "Tu as rejoint le groupe");
      if (res?.group_id) {
        const g = groups.find((x) => x.id === res.group_id);
        if (g) handleSelectGroup(g); else setTimeout(() => loadAll?.(true), 200);
      }
    } catch (err) {
      if (/VIP_PAYMENT_REQUIRED/.test(err?.message || "")) {
        const g = groups.find((x) => x.id === group?.id);
        if (g) handleSelectGroup(g);
        showToast("Groupe payant : paie l'accès pour le rejoindre");
        return;
      }
      showToast(userError(err, "Impossible de rejoindre"));
    }
  };

  const handleLeave = async () => {
    if (!selectedGroup?.id) return;
    if (!window.confirm("Quitter ce groupe ?")) return;
    try {
      await leaveGroup(selectedGroup.id);
      showToast("Groupe quitté");
      setSelectedGroup(null); setSelectedChannel(null); setMobileView("groups");
    } catch (err) { showToast(userError(err, "Erreur")); }
  };

  const handleSend = async (e) => {
    e?.preventDefault?.();
    if ((!msgText.trim() && !selectedFile) || sending || !canPost || !selectedChannel?.id) return;
    setSending(true);
    let uploadedFile = null;
    try {
      let result;
      if (selectedFile) {
        setUploadingFile(true);
        uploadedFile = await uploadSpaceFile({
          groupId: selectedGroup.id,
          channelId: selectedChannel.id,
          file: selectedFile,
        });
        result = await sendSpaceMessage(msgText.trim() || selectedFile.name, {
          fileId: uploadedFile.id,
          messageType: "file",
          targetChannelId: selectedChannel.id,
        });
        setSelectedFile(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
      } else {
        result = await sendSpaceMessage(msgText);
      }
      setMsgText("");
      if (result?.queued) showToast("Brouillon conservé : envoi dès le retour du réseau.");
    } catch (err) {
      if (uploadedFile?.id) await discardSpaceFile(uploadedFile.id).catch(() => {});
      showToast(userError(err, "Envoi impossible"));
    } finally {
      setUploadingFile(false);
      setSending(false);
    }
  };

  useEffect(() => {
    if (!voiceRecording) return undefined;

    const timer = window.setInterval(() => {
      const elapsed = Math.floor(
        (Date.now() - voiceStartedAtRef.current) / 1000
      );

      setVoiceSeconds(elapsed);

      if (elapsed >= 90) {
        voiceRecorderRef.current?.stop?.();
        setVoiceRecording(false);
        showToast("Vocal limité à 1 min 30");
      }
    }, 250);

    return () => window.clearInterval(timer);
  }, [voiceRecording]);

  const startVoiceRecording = async () => {
    if (!canPost || voiceRecording || voiceSending) return;

    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      showToast("L'enregistrement vocal n'est pas disponible sur cet appareil");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
      });

      const mimeType = getBestAudioMime();
      const recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType } : undefined
      );

      voiceStreamRef.current = stream;
      voiceRecorderRef.current = recorder;
      voiceChunksRef.current = [];
      voiceStartedAtRef.current = Date.now();

      setVoiceSeconds(0);

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          voiceChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const blob = new Blob(voiceChunksRef.current, {
          type: recorder.mimeType || mimeType || "audio/webm",
        });

        setVoiceBlob(blob);
        const previewUrl = URL.createObjectURL(blob);
        voicePreviewUrlRef.current = previewUrl;
        setVoicePreviewUrl(previewUrl);

        stream.getTracks().forEach((track) => track.stop());
        voiceStreamRef.current = null;
        if (voiceRecorderRef.current === recorder) voiceRecorderRef.current = null;
      };

      recorder.start();
      setVoiceRecording(true);
    } catch (error) {
      voiceStreamRef.current?.getTracks?.().forEach((track) => track.stop());
      showToast("Impossible d'accéder au microphone. Vérifie les permissions.");
      console.error("[community voice message] start:", error);
    }
  };

  const stopVoiceRecording = () => {
    if (!voiceRecorderRef.current || !voiceRecording) return;

    voiceRecorderRef.current.stop();
    setVoiceRecording(false);
  };

  const discardVoiceRecording = useCallback(() => {
    const recorder = voiceRecorderRef.current;
    if (recorder?.state === "recording") {
      recorder.onstop = null;
      recorder.ondataavailable = null;
      try { recorder.stop(); } catch {}
    }
    voiceStreamRef.current?.getTracks?.().forEach((track) => track.stop());
    voiceRecorderRef.current = null;
    voiceStreamRef.current = null;
    voiceChunksRef.current = [];

    setVoiceRecording(false);
    setVoiceBlob(null);

    if (voicePreviewUrlRef.current) {
      URL.revokeObjectURL(voicePreviewUrlRef.current);
    }
    voicePreviewUrlRef.current = "";
    setVoicePreviewUrl("");
    setVoiceSeconds(0);
  }, []);

  useEffect(() => {
    setMsgText("");
    setMessageTranslations({});
    setSelectedFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    discardVoiceRecording();
  }, [selectedChannel?.id, discardVoiceRecording]);

  useEffect(() => () => {
    const recorder = voiceRecorderRef.current;
    if (recorder?.state === "recording") {
      recorder.onstop = null;
      recorder.ondataavailable = null;
      try { recorder.stop(); } catch {}
    }
    voiceStreamRef.current?.getTracks?.().forEach((track) => track.stop());
    if (voicePreviewUrlRef.current) URL.revokeObjectURL(voicePreviewUrlRef.current);
  }, []);

  const sendRecordedVoice = async () => {
    if (!voiceBlob || voiceSending || !canPost) return;

    setVoiceSending(true);

    try {
      await sendVoiceMessage(voiceBlob, voiceSeconds);
      discardVoiceRecording();
      showToast("Vocal envoyé — il disparaîtra dans 24 h");
    } catch (error) {
      showToast(userError(error, "Envoi du vocal impossible"));
    } finally {
      setVoiceSending(false);
    }
  };

  const handlePeekInvite = async () => {
    if (!inviteCode.trim()) return;
    setPeekLoading(true); setPeek(null);
    try { const info = await peekInvite(inviteCode.trim()); setPeek(info); }
    catch (e) { setPeek({ ok: false, error: e.message }); }
    finally { setPeekLoading(false); }
  };

  const handleJoinByCode = async () => {
    try {
      const res = await joinGroup(null, inviteCode.trim());
      showToast(res?.already_member ? "Déjà membre" : "Espace rejoint");
      setInviteCode(""); setPeek(null); setActiveTab("groups"); setMobileView("groups");
      try { const url = new URL(window.location.href); url.searchParams.delete("invite"); window.history.replaceState({}, "", url.pathname + url.search); } catch {}
    } catch (e) { showToast(userError(e, "Invitation invalide")); }
  };

  /* ── États de chargement / non-connecté ── */
  if (loadingUser || (loading && !groups.length)) {
    return (
      <div className="flex items-center justify-center min-h-[40vh]">
        <Loader2 className="animate-spin" size={28} style={{ color: C.gold }} />
      </div>
    );
  }
  if (!id) {
    return (<div className="p-6 text-center" style={{ color: C.muted }}>{tr('ui.connecte_toi_pour_acceder_a_tes_espaces')}</div>);
  }

  const textChannels = selectedGroup?.channels?.filter((c) => c.type !== "voice") || [];
  const voiceChannels = selectedGroup?.channels?.filter((c) => c.type === "voice") || [];
  const shellHeight = "calc(100dvh - env(safe-area-inset-top, 0px) - 3.5rem - 5.75rem - env(safe-area-inset-bottom, 0px))";

  /* ────────────────────── RENDER ────────────────────── */
  return (
    <div className="flex flex-col max-w-5xl mx-auto w-full relative min-h-0 overflow-hidden"
      style={{ color: C.ivory, height: shellHeight, maxHeight: shellHeight }}>

      {/* Toast */}
      {toast && (
        <div className="absolute top-2 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl text-sm font-bold shadow-lg"
          style={{ background: C.surface, border: `1px solid ${C.gold}`, color: C.gold }}>{toast}</div>
      )}

      {/* Erreur globale */}
      {error && (
        <div className="baaro-alert-danger mx-3 mt-2 p-3 rounded-xl text-sm" role="alert" aria-live="assertive">
          <span>{error}</span>
          <button type="button" className="ms-2 underline font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" onClick={() => loadAll?.()}>{tr('ui.reessayer')}</button>
        </div>
      )}

      {/* ── Onglets desktop ── */}
      <div className="hidden md:flex gap-2 p-3 border-b shrink-0" style={{ borderColor: C.border }}>
        {[
          { id: "groups", label: "Espaces", icon: Home },
          { id: "discover", label: "Découvrir", icon: Compass },
          { id: "friends", label: "Amis", icon: Users },
          { id: "contacts", label: "Contacts", icon: Phone },
        ].map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button key={t.id} type="button"
              onClick={() => { setActiveTab(t.id); setMobileView(t.id === "groups" ? "groups" : t.id); }}
              className="flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-bold"
              style={{ background: active ? "rgba(217,174,82,0.15)" : "transparent", color: active ? C.gold : C.muted }}>
              <Icon size={16} /> {t.label}
              {t.id === "friends" && pendingRequests > 0 && (
                <span aria-label={`${pendingRequests} demandes d'amis`} className="min-w-[1.1rem] px-1 rounded-full text-[11px] leading-4 text-center text-white" style={{ background: "var(--baaro-danger)" }}>
                  {pendingRequests > 99 ? "99+" : pendingRequests}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* ── Amis ── */}
      {activeTab === "friends" && (
        <div className="flex-1 overflow-y-auto p-3 min-h-0 overscroll-contain pb-2">
          <FriendsTab id={id} onOpenProfile={onOpenProfile} />
        </div>
      )}

      {/* ── Contacts ── */}
      {activeTab === "contacts" && (
        <div className="flex-1 overflow-y-auto p-3 min-h-0 overscroll-contain pb-2">
          <ContactsTab onOpenProfile={onOpenProfile} />
        </div>
      )}

      {/* ── Découvrir ── */}
      {activeTab === "discover" && (
        <div className="flex-1 overflow-y-auto p-3 space-y-4 min-h-0 overscroll-contain pb-2">
          <div className="p-4 rounded-2xl border space-y-2" style={{ background: C.surface2, borderColor: C.border }}>
            <p className="text-xs font-bold" style={{ color: C.gold }}>{tr('ui.rejoindre_avec_un_code')}</p>
            <div className="flex gap-2">
              <input value={inviteCode} onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                placeholder={tr('ui.ex_ba7k2m9x')} className="flex-1 px-3 py-2 rounded-xl border text-sm outline-none font-mono"
                style={{ background: C.surface, borderColor: C.border, color: C.ivory }} />
              <button type="button" onClick={handlePeekInvite} disabled={peekLoading || !inviteCode.trim()}
                className="px-3 py-2 rounded-xl text-xs font-bold disabled:opacity-40"
                style={{ background: C.surface, color: C.gold, border: `1px solid ${C.border}` }}>
                {peekLoading ? "…" : tr('ui.voir')}
              </button>
              <button type="button" onClick={handleJoinByCode} disabled={!inviteCode.trim()}
                className="px-3 py-2 rounded-xl text-xs font-bold disabled:opacity-40"
                style={{ background: C.teal, color: "var(--baaro-text-on-accent, #0B1220)" }}>{tr('ui.rejoindre_lespace')}</button>
            </div>
            {peek?.ok && (
              <div className="text-sm pt-1">
                <b>{peek.name}</b>
                <span className="text-xs ml-2" style={{ color: C.muted }}>{peek.member_count} membres</span>
                {peek.description && <p className="text-xs mt-1" style={{ color: C.muted }}>{peek.description}</p>}
              </div>
            )}
            {peek && !peek.ok && <p className="text-xs" style={{ color: "var(--baaro-danger)" }}>{tr('ui.invitation_invalide_ou_expiree')}</p>}
          </div>

          <h2 className="font-bold text-lg" style={{ color: C.gold }}>{tr('ui.espaces_publics')}</h2>
          {discoverGroups.length === 0 && <p className="text-sm" style={{ color: C.muted }}>{tr('ui.aucun_nouvel_espace_public_pour_le_momen')}</p>}
          {discoverGroups.map((g) => (
            <div key={g.id} className="w-full text-left p-4 rounded-2xl border flex flex-col gap-2"
              style={{ background: C.surface2, borderColor: C.border }}>
              <div className="flex items-center justify-between gap-2">
                <b>{g.name}</b><Globe size={14} style={{ color: C.teal }} />
              </div>
              <p className="text-xs" style={{ color: C.muted }}>
                {g.description || "Sans description"} · {g.members?.length || 0} membres · {g.channels?.length || 0} canaux
              </p>
              <button type="button" onClick={() => handleJoin(g)}
                className="self-start px-4 py-1.5 rounded-xl text-xs font-bold"
                style={{ background: C.teal, color: "var(--baaro-text-on-accent, #0B1220)" }}>{tr('ui.rejoindre')}</button>
            </div>
          ))}
        </div>
      )}

      {/* ── Groupes + Canaux + Chat ── */}
      {(activeTab === "groups" || mobileView === "chat" || mobileView === "channels") &&
        activeTab !== "friends" && activeTab !== "contacts" && activeTab !== "discover" && (
        <div className="flex-1 flex min-h-0">

          {/* Colonne 1 : Liste des groupes */}
          <div className={`w-full md:w-72 border-r flex flex-col min-h-0 ${
            mobileView === "groups" ? "" : "hidden md:flex"
          }`} style={{ borderColor: C.border }}>
            <div className="px-3 pt-3 pb-1 shrink-0">
              <h1 className="text-base font-extrabold" style={{ color: C.gold }}>{tr('ui.espaces_baaro')}</h1>
              <p className="text-[11px] mt-1" style={{ color: C.muted }}>{tr('ui.un_espace_pour_echanger_et_avancer_ensem')}</p>
            </div>
            <div className="px-3 pb-3 space-y-2 shrink-0">
              <div className="flex items-center gap-2">
                <div className="flex-1 relative">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: C.muted }} />
                  <input value={groupSearch} onChange={(e) => setGroupSearch(e.target.value)} placeholder={tr('ui.rechercher')}
                    className="w-full pl-8 pr-3 py-2 rounded-xl border text-sm outline-none"
                    style={{ background: C.surface2, borderColor: C.border, color: C.ivory }} />
                </div>
                <button type="button" onClick={() => { setFormError(""); setShowCreateGroup(true); }}
                  className="p-2 rounded-xl" style={{ background: C.gold, color: "var(--baaro-bg, #0B1220)" }} title={tr('ui.creer_un_espace')}>
                  <Plus size={18} />
                </button>
              </div>
              <MyTasksPanel
                userId={id}
                C={C}
                onOpen={(task) => {
                  const group = groups.find((item) => item.id === task.group_id);
                  if (!group) { showToast("Espace introuvable."); return; }
                  handleSelectGroup(group);
                  setSpaceTool("tasks");
                  setSpaceFocusId(task.id);
                  setMobileView("chat");
                }}
              />
              <div className="flex gap-1 overflow-x-auto pb-1">
                {CATEGORIES.map((cat) => (
                  <button key={cat.id} type="button" onClick={() => setSelectedCategory(cat.id)}
                    className="shrink-0 px-2 py-1 rounded-lg text-[11px] font-bold"
                    style={{
                      background: selectedCategory === cat.id ? "rgba(217,174,82,0.2)" : C.surface2,
                      color: selectedCategory === cat.id ? C.gold : C.muted,
                    }}>{cat.emoji || ""} {cat.label}</button>
                ))}
              </div>
            </div>
            <div className="flex-1 overflow-y-auto px-2 pb-2 space-y-1 min-h-0">
              {filteredGroups.length === 0 ? (
                <div className="p-4 text-center text-sm" style={{ color: C.muted }}>
                  <p>{tr('ui.aucun_espace_pour_le_moment')}</p>
                  <button type="button" onClick={() => setShowCreateGroup(true)}
                    className="mt-3 px-4 py-2 rounded-xl text-sm font-bold" style={{ background: C.gold, color: "var(--baaro-bg, #0B1220)" }}>
                    {tr('ui.creer_le_premier_espace')}
                  </button>
                </div>
              ) : filteredGroups.map((g) => {
                const active = selectedGroup?.id === g.id;
                const mine = isMember?.(g);
                return (
                  <button key={g.id} type="button" onClick={() => handleSelectGroup(g)}
                    className="w-full text-left px-3 py-2.5 rounded-xl"
                    style={{
                      background: active ? "rgba(217,174,82,0.12)" : "transparent",
                      borderLeft: active ? `3px solid ${C.gold}` : "3px solid transparent",
                    }}>
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-sm truncate">{g.name}</span>
                      {g.is_public ? <Globe size={11} style={{ color: C.teal }} /> : <Lock size={11} style={{ color: C.muted }} />}
                      {mine && <span className="text-[11px] px-1 rounded" style={{ background: "rgba(45,191,166,0.2)", color: C.teal }}>{tr('ui.membre')}</span>}
                    </div>
                    <div className="text-[11px]" style={{ color: C.muted }}>
                      {g.channels?.length || 0} canaux · {g.members?.length || 0} membres
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Colonne 2 : Canaux */}
          <div className={`w-full md:w-56 border-r flex flex-col min-h-0 ${
            mobileView === "channels" ? "" : "hidden md:flex"
          } ${mobileView === "chat" ? "hidden md:flex" : ""} ${mobileView === "groups" ? "hidden md:flex" : ""}`}
            style={{ borderColor: C.border }}>
            {selectedGroup ? (
              <>
                <div className="p-3 border-b shrink-0" style={{ borderColor: C.border }}>
                  <div className="flex items-center gap-2 md:hidden mb-2">
                    <button aria-label={tr('ui.retour')} title={tr('ui.retour')} type="button" onClick={() => setMobileView("groups")}><ArrowLeft size={18} /></button>
                    <span className="font-bold text-sm truncate">{selectedGroup.name}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold" style={{ color: C.gold }}>{tr('ui.canaux')}</span>
                    {canModerate && (
                      <div className="flex gap-1">
                        <button type="button" onClick={() => setShowModeration((v) => !v)}
                          className="p-1 rounded-lg" style={{ color: "var(--baaro-danger)" }} title={tr('ui.moderation')}>
                          <Shield size={16} />
                        </button>
                        {admin && <>
                        <button type="button" onClick={() => setShowInvites((v) => !v)}
                          className="p-1 rounded-lg" style={{ color: C.teal }} title={tr('ui.invitations')}>
                          <Link2 size={16} />
                        </button>
                        <button type="button" onClick={() => { setFormError(""); setShowCreateChannel(true); }}
                          className="p-1 rounded-lg" style={{ color: C.gold }} title={tr('ui.nouveau_canal')}>
                          <Plus size={16} />
                        </button>
                        </>}
                      </div>
                    )}
                  </div>
                  {selectedGroup.description ? <InlineTranslate text={selectedGroup.description} as="p" className="text-[11px] mt-1" style={{ color: C.muted }} /> : <p className="text-[11px] mt-1" style={{ color: C.muted }}>—</p>}
                  {(member || !vipPrice) && (<button
                    type="button"
                    onClick={handleOpenRadio}
                    className="mt-3 w-full flex items-center justify-center gap-2 py-2 rounded-xl text-xs font-black transition-transform active:scale-[0.98]"
                    style={{
                      background: `linear-gradient(135deg, ${C.gold}, ${C.teal})`,
                      color: "var(--baaro-text-on-accent, #0B1220)",
                    }}
                    title={tr('ui.ouvrir_baaro_radio')}
                  >
                    <Radio size={15} />
                    {tr('ui.parler')}
                  </button>)}
                  <VipGroupPanel group={selectedGroup} userId={id} role={role} onPrice={setVipPrice} C={C} />
                  {!member && !vipPrice && (
                    <button type="button" onClick={() => handleJoin(selectedGroup)}
                      className="mt-2 w-full py-1.5 rounded-lg text-xs font-bold" style={{ background: C.teal, color: "var(--baaro-text-on-accent, #0B1220)" }}>
                      {tr('ui.rejoindre')}
                    </button>
                  )}
                  {member && role !== "owner" && (
                    <button type="button" onClick={handleLeave}
                      className="mt-2 w-full py-1.5 rounded-lg text-xs" style={{ color: C.muted, border: `1px solid ${C.border}` }}>
                      {tr('ui.quitter')}
                    </button>
                  )}
                  {admin && showInvites && (
                    <GroupInvitesPanel groupId={selectedGroup.id} createInvite={createInvite}
                      listInvites={listInvites} revokeInvite={revokeInvite} C={C} />
                  )}
                </div>
                <div className="flex-1 overflow-y-auto p-2 space-y-1 min-h-0">
                  {member && (
                    <div className="grid grid-cols-3 gap-1.5 mb-2">
                      <button type="button" onClick={() => { setRadioChannel(null); setSelectedChannel(null); setSpaceTool("events"); setMobileView("chat"); }}
                        className="flex items-center justify-center gap-1.5 px-2 py-2 rounded-lg text-[12px] font-bold"
                        style={{ background: spaceTool === "events" ? "rgba(217,174,82,0.18)" : C.surface2, color: C.gold }}>
                        <CalendarDays size={14} /> {tr('ui.evenements')}
                      </button>
                      <button type="button" onClick={() => { setRadioChannel(null); setSelectedChannel(null); setSpaceTool("tasks"); setMobileView("chat"); }}
                        className="flex items-center justify-center gap-1.5 px-2 py-2 rounded-lg text-[12px] font-bold"
                        style={{ background: spaceTool === "tasks" ? "rgba(45,191,166,0.18)" : C.surface2, color: C.teal }}>
                        <ListTodo size={14} /> {tr('ui.taches')}
                      </button>
                      <button type="button" onClick={() => { setRadioChannel(null); setSelectedChannel(null); setSpaceTool("files"); setMobileView("chat"); }}
                        className="flex items-center justify-center gap-1.5 px-2 py-2 rounded-lg text-[12px] font-bold"
                        style={{ background: spaceTool === "files" ? "rgba(217,174,82,0.18)" : C.surface2, color: C.gold }}>
                        <FileText size={14} /> {tr('ui.fichiers')}
                      </button>
                    </div>
                  )}
                  {textChannels.length === 0 && voiceChannels.length === 0 ? (
                    <p className="text-xs p-2" style={{ color: C.muted }}>
                      {tr('ui.aucun_canal')} {admin && <button type="button" className="underline" style={{ color: C.gold }}
                        onClick={() => setShowCreateChannel(true)}>{tr('ui.creer')}</button>}
                    </p>
                  ) : (
                    <>
                      {textChannels.map((ch) => (
                        <ChannelItem key={ch.id} channel={ch} isActive={selectedChannel?.id === ch.id} onSelect={handleSelectChannel} />
                      ))}
                      {voiceChannels.map((ch) => (
                        <ChannelItem key={ch.id} channel={ch} isActive={selectedChannel?.id === ch.id} onSelect={handleSelectChannel} />
                      ))}
                    </>
                  )}
                </div>
              </>
            ) : (
              <div className="p-4 text-sm" style={{ color: C.muted }}>{tr('ui.selectionne_un_groupe')}</div>
            )}
          </div>

          {/* Colonne 3 : Chat / Vocal */}
          <div className={`flex-1 flex flex-col min-w-0 min-h-0 ${mobileView === "chat" ? "" : "hidden md:flex"}`}>
            {spaceTool === "files" ? (
              <SpaceFilesLibrary
                key={`${selectedGroup?.id}-files`}
                groupId={selectedGroup?.id}
                C={C}
                onBack={() => { setSpaceTool(null); setMobileView("channels"); }}
              />
            ) : spaceTool ? (
              <SpaceBoard
                key={`${selectedGroup?.id}-${spaceTool}`}
                groupId={selectedGroup?.id}
                userId={id}
                tool={spaceTool}
                canManageEvents={role === "owner" || role === "admin" || role === "moderator"}
                canManageTasks={role === "owner" || role === "admin" || role === "moderator"}
                members={selectedGroup?.members || []}
                channels={selectedGroup?.channels || []}
                initialFocusId={spaceFocusId}
                C={C}
                onBack={() => { setSpaceTool(null); setMobileView("channels"); }}
              />
            ) : (selectedChannel || radioChannel) ? (
              <>
                {(() => {
                  const activeChannel = selectedChannel || radioChannel;

                  return (
                    <>
                {/* En-tête du canal */}
                <div className="flex items-center gap-2 p-3 border-b shrink-0" style={{ borderColor: C.border }}>
                  <button aria-label={tr('ui.retour')} title={tr('ui.retour')} type="button" className="md:hidden" onClick={() => setMobileView("channels")}><ArrowLeft size={18} /></button>
                  {activeChannel.type === "voice" ? <Volume2 size={16} style={{ color: C.teal }} />
                    : activeChannel.type === "announce" ? <Megaphone size={16} style={{ color: C.gold }} />
                    : <Hash size={16} style={{ color: C.gold }} />}
                  <span className="font-bold text-sm">{activeChannel.name}</span>
                  {activeChannel.type === "announce" && (
                    <span className="text-[11px] px-1.5 py-0.5 rounded font-bold"
                      style={{ background: "rgba(217,174,82,0.2)", color: C.gold }}>{tr('ui.annonces')}</span>
                  )}
                  {selectedGroup && activeChannel.type !== "voice" && (
                    <button type="button" onClick={() => setSpaceSearchOpen((open) => !open)}
                      className="ml-auto rounded-lg p-2" style={{ color: spaceSearchOpen ? C.gold : C.muted }}
                      aria-label={tr('ui.rechercher_dans_cet_espace')} title={tr('ui.rechercher_dans_lespace')}>
                      <Search size={17} />
                    </button>
                  )}
                </div>
                {spaceSearchOpen && selectedGroup && activeChannel.type !== "voice" && (
                  <SpaceSearchPanel groupId={selectedGroup.id} C={C} onSelect={handleSpaceSearchResult}
                    onClose={() => setSpaceSearchOpen(false)} />
                )}
                {pinnedMessages.length > 0 && activeChannel.type !== "voice" && (
                  <div className="shrink-0 border-b px-2 py-1.5 space-y-1" style={{ borderColor: C.border, background: C.surface }}>
                    {pinnedMessages.slice(0, 3).map((pin) => {
                      const voice = parseEphemeralVoice(pin.message?.text);
                      const preview = pin.message?.message_type === "file" ? "Fichier partagé" : voice ? "Message vocal" : pin.message?.text;
                      return (
                        <div key={pin.id} className="flex items-center gap-2 text-[11px]">
                          <Pin size={13} style={{ color: C.gold }} />
                          <button type="button" className="min-w-0 flex-1 truncate text-left" style={{ color: C.ivory }}
                            onClick={() => document.getElementById(`community-message-${pin.message_id}`)?.scrollIntoView({ behavior: "smooth", block: "center" })}>
                            {preview || "Annonce épinglée"}
                          </button>
                          {canModerate && <button type="button" onClick={() => togglePin(pin.message_id, true).catch((error) => showToast(userError(error, "Désépinglage impossible")))} className="p-1" aria-label={tr('ui.desepingler')}>
                            <PinOff size={13} style={{ color: C.muted }} />
                          </button>}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* ── Canal vocal ── */}
                {activeChannel.type === "voice" ? (
                  <VoiceChannelUI
                    channelId={activeChannel.id}
                    roomName={activeChannel.roomName}
                    user_id={id}
                    C={C}
                    radio={Boolean(activeChannel.roomName)}
                  />
                ) : (
                  /* ── Canal texte / annonce ── */
                  <>
                    <div ref={chatContainerRef} className="flex-1 overflow-y-auto p-3 space-y-2 min-h-0 overscroll-contain">
                      {/* Pagination : chargement des anciens messages */}
                      {loadingOlder && (
                        <div className="flex justify-center py-4">
                          <Loader2 className="animate-spin" size={20} style={{ color: C.muted }} />
                        </div>
                      )}
                      {!hasMore && chatMessages.length > 0 && (
                        <p className="text-center text-xs py-2" style={{ color: C.muted }}>{tr('ui.debut_de_la_conversation')}</p>
                      )}

                      {msgLoading && chatMessages.length === 0 && (
                        <div className="flex justify-center py-8">
                          <Loader2 className="animate-spin" size={20} style={{ color: C.muted }} />
                        </div>
                      )}
                      {msgError && (
                        <div className="baaro-alert-danger p-3 rounded-xl text-xs text-center" role="alert" aria-live="assertive">
                          {msgError}
                        </div>
                      )}
                      {chatMessages.length === 0 && !msgLoading && (
                        <p className="text-center text-sm py-8" style={{ color: C.muted }}>{tr('ui.aucun_message_dis_bonjour')}</p>
                      )}
                      {chatMessages.map((m) => {
                        const mine = m.sender_id === id;
                        const name = m.profiles?.display_name || m.profiles?.handle || "Membre";
                        const pinned = pinnedMessages.some((pin) => pin.message_id === m.id);
                        return (
                          <div key={m.id} id={`community-message-${m.id}`} className={`group flex items-end gap-1 ${mine ? "justify-end" : "justify-start"}`}>
                            <div className="max-w-[80%] px-3 py-2 rounded-2xl text-sm"
                              style={{ background: mine ? C.gold : C.surface2, color: mine ? "var(--baaro-text-on-accent, #171717)" : C.ivory, opacity: m._pending ? 0.78 : 1 }}>
                              {!mine && <p className="text-[11px] font-bold mb-0.5 opacity-70">{name}</p>}
                              {(() => {
                                const voice = parseEphemeralVoice(m.text);

                                if (m.message_type === "file" && m.file_id) {
                                  return (
                                    <div className="space-y-1.5">
                                      <p className="break-words whitespace-pre-wrap">{m.text}</p>
                                      <SpaceFileAttachment fileId={m.file_id} C={C} />
                                    </div>
                                  );
                                }

                                if (!voice) {
                                  return (
                                    <div className="space-y-1.5">
                                      <p className="break-words whitespace-pre-wrap">
                                        {messageTranslations[m.id] || m.text}
                                      </p>
                                      <TranslateButton
                                        text={m.text}
                                        preferredLang="fr"
                                        quickLangs={["bm", "wo", "fuc", "dyu", "snk"]}
                                        isTranslated={!!messageTranslations[m.id]}
                                        onTranslated={(translated) =>
                                          setMessageTranslations((prev) => ({
                                            ...prev,
                                            [m.id]: translated,
                                          }))
                                        }
                                        onClear={() =>
                                          setMessageTranslations((prev) => {
                                            const next = { ...prev };
                                            delete next[m.id];
                                            return next;
                                          })
                                        }
                                      />
                                    </div>
                                  );
                                }

                                return (
                                  <div className="min-w-[220px] space-y-1.5">
                                    <div className="flex items-center gap-2 font-bold">
                                      <Mic size={15} />
                                      <span>{tr('ui.message_vocal_ephemere')}</span>
                                    </div>
                                    <audio
                                      src={voice.url}
                                      controls
                                      preload="metadata"
                                      className="w-full h-8"
                                    />
                                    <p className="text-[11px] opacity-70">
                                      {formatDuration(voice.duration)} · disparaît après 24 h
                                    </p>
                                  </div>
                                );
                              })()}
                              {m._pending && <p className="mt-1 text-[10px] font-semibold" style={{ color: "inherit" }}>{m._sendError || "En attente du réseau · envoi automatique"}</p>}
                            </div>
                            {canModerate && !m._pending && !parseEphemeralVoice(m.text) && (
                              <button type="button" onClick={() => togglePin(m.id, pinned).catch((error) => showToast(userError(error, "Épinglage impossible")))}
                                className="mb-1 rounded-lg p-1 opacity-70 hover:opacity-100" style={{ color: pinned ? C.gold : C.muted }}
                                title={pinned ? tr('ui.desepingler') : tr('ui.epingler_comme_annonce')} aria-label={pinned ? tr('ui.desepingler_le_message') : tr('ui.epingler_le_message')}>
                                {pinned ? <PinOff size={14} /> : <Pin size={14} />}
                              </button>
                            )}
                          </div>
                        );
                      })}
                      <div ref={messagesEndRef} />
                    </div>

                    {/* Zone de saisie */}
                    {member ? (
                      canPost ? (
                        <form onSubmit={handleSend} className="p-3 border-t flex flex-wrap gap-2 shrink-0"
                          style={{ borderColor: C.border, background: C.surface || C.bg }}>
                          {(voiceRecording || voiceBlob) && (
                            <div
                              className="w-full flex items-center gap-2 rounded-xl px-3 py-2"
                              style={{
                                background: C.surface2,
                                border: `1px solid ${C.border}`,
                              }}
                            >
                              {voiceRecording ? (
                                <>
                                  <span
                                    className="w-2 h-2 rounded-full bg-[var(--baaro-danger)] animate-pulse"
                                    aria-hidden
                                  />
                                  <span className="text-xs font-bold">
                                    Enregistrement {formatDuration(voiceSeconds)} / 1:30
                                  </span>
                                  <button
                                    type="button"
                                    onClick={stopVoiceRecording}
                                    className="ml-auto p-1.5 rounded-lg"
                                    style={{
                                      background: "var(--baaro-danger-strong)",
                                      color: "#fff",
                                    }}
                                    aria-label={tr('ui.arreter_l_enregistrement_vocal')}
                                  >
                                    <Square size={14} fill="currentColor" />
                                  </button>
                                </>
                              ) : (
                                <>
                                  <Mic size={15} style={{ color: C.teal }} />
                                  <span className="text-xs font-bold">
                                    Vocal prêt · {formatDuration(voiceSeconds)}
                                  </span>
                                  <audio
                                    src={voicePreviewUrl}
                                    controls
                                    preload="metadata"
                                    className="h-7 flex-1 min-w-[130px]"
                                  />
                                  <button
                                    type="button"
                                    onClick={discardVoiceRecording}
                                    className="p-1.5 rounded-lg"
                                    style={{ color: "var(--baaro-danger-soft)" }}
                                    aria-label={tr('ui.supprimer_le_vocal')}
                                  >
                                    {tr('ui.supprimer')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={sendRecordedVoice}
                                    disabled={voiceSending}
                                    className="px-3 py-1.5 rounded-lg text-xs font-bold disabled:opacity-40"
                                    style={{
                                      background: C.teal,
                                      color: "var(--baaro-text-on-accent, #0B1220)",
                                    }}
                                  >
                                    {voiceSending ? tr('ui.envoi') : tr('ui.envoyer')}
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                          {selectedFile && (
                            <div className="w-full flex min-w-0 items-center gap-2 rounded-xl border px-3 py-2 text-xs" style={{ borderColor: C.border, background: C.surface2 }}>
                              <Paperclip size={14} style={{ color: C.teal }} />
                              <span className="min-w-0 flex-1 truncate">{selectedFile.name} · {(selectedFile.size / (1024 * 1024)).toFixed(1)} Mo</span>
                              <button type="button" onClick={() => { setSelectedFile(null); if (fileInputRef.current) fileInputRef.current.value = ""; }} disabled={uploadingFile} className="p-1" aria-label={tr('ui.retirer_le_fichier')}><X size={14} /></button>
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={
                              voiceRecording
                                ? stopVoiceRecording
                                : startVoiceRecording
                            }
                            disabled={voiceSending || Boolean(voiceBlob)}
                            className="p-2.5 rounded-xl disabled:opacity-40"
                            style={{
                              background: voiceRecording
                                ? "var(--baaro-danger-strong)"
                                : C.surface2,
                              color: voiceRecording ? "#fff" : C.teal,
                              border: `1px solid ${C.border}`,
                            }}
                            aria-label={
                              voiceRecording
                                ? tr('ui.arreter_l_enregistrement_vocal')
                                : tr('ui.enregistrer_un_message_vocal')
                            }
                            title={
                              voiceRecording
                                ? tr('ui.arreter')
                                : tr('ui.message_vocal_ephemere')
                            }
                          >
                            {voiceRecording ? (
                              <Square size={18} fill="currentColor" />
                            ) : (
                              <Mic size={18} />
                            )}
                          </button>
                          <input ref={fileInputRef} type="file" className="hidden" onChange={(event) => setSelectedFile(event.target.files?.[0] || null)} />
                          <button type="button" onClick={() => fileInputRef.current?.click()} disabled={sending || voiceRecording || Boolean(voiceBlob)}
                            className="p-2.5 rounded-xl disabled:opacity-40" style={{ background: C.surface2, color: C.teal, border: `1px solid ${C.border}` }}
                            title={tr('ui.partager_un_fichier_prive_dans_lespace')} aria-label={tr('ui.joindre_un_fichier')}><Paperclip size={18} /></button>
                          <input value={msgText} maxLength={2000} onChange={(e) => setMsgText(e.target.value)} placeholder={tr('ui.ecrire_un_message')}
                            className="flex-1 px-3 py-2.5 rounded-xl border text-sm outline-none"
                            style={{ background: C.surface2, borderColor: C.border, color: C.ivory }} />
                          <button type="submit" disabled={(!msgText.trim() && !selectedFile) || sending}
                            className="p-2.5 rounded-xl disabled:opacity-40" style={{ background: C.gold, color: "var(--baaro-bg, #0B1220)" }}>
                            {uploadingFile ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
                          </button>
                        </form>
                      ) : (
                        <div className="p-3 border-t text-center text-xs shrink-0" style={{ borderColor: C.border, color: C.muted }}>
                          {tr('ui.seuls_les_admins_peuvent_publier_dans_ce')}
                        </div>
                      )
                    ) : (
                      <div className="p-3 border-t text-center text-xs shrink-0" style={{ borderColor: C.border, color: C.muted }}>
                        {tr('ui.rejoins_le_groupe_pour_discuter')}
                      </div>
                    )}
                  </>
                )}
                    </>
                  );
                })()}
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center text-sm" style={{ color: C.muted }}>
                {tr('ui.choisis_un_canal_pour_discuter')}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Navigation mobile (bas) ── */}
      {mobileView !== "chat" && (
        <div className="md:hidden flex justify-around border-t py-1.5 shrink-0"
          style={{ borderColor: C.border, background: C.surface || C.bg }}>
          {[
            { id: "groups", icon: Home, label: "Espaces" },
            { id: "discover", icon: Compass, label: "Découvrir" },
            { id: "friends", icon: Users, label: "Amis" },
            { id: "contacts", icon: Phone, label: "Contacts" },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id || (tab.id === "groups" && mobileView === "channels");
            return (
              <button key={tab.id} type="button"
                onClick={() => { setActiveTab(tab.id); setMobileView(tab.id === "groups" ? "groups" : tab.id); }}
                className="relative flex flex-col items-center py-1.5 px-3 min-w-[4rem]">
                {tab.id === "friends" && pendingRequests > 0 && (
                  <span aria-label={`${pendingRequests} demandes d'amis`} className="absolute top-0 right-2 min-w-[1.1rem] px-1 rounded-full text-[11px] font-bold leading-4 text-center text-white" style={{ background: "var(--baaro-danger)" }}>
                    {pendingRequests > 99 ? "99+" : pendingRequests}
                  </span>
                )}
                <Icon size={18} style={{ color: active ? C.gold : C.muted }} />
                <span className="text-[11px] font-bold" style={{ color: active ? C.gold : C.muted }}>{tab.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* ── Modal : Créer un espace ── */}
      {showCreateGroup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4">
          <form onSubmit={handleCreateGroup} className="w-full max-w-md rounded-2xl border p-5 space-y-3"
            style={{ background: C.surface, borderColor: C.border }}>
            <div className="flex items-center justify-between">
              <h3 className="font-bold" style={{ color: C.gold }}>{tr('ui.nouvel_espace')}</h3>
              <button aria-label={tr('ui.fermer')} title={tr('ui.fermer')} type="button" onClick={() => setShowCreateGroup(false)}><X size={18} /></button>
            </div>
            {formError && <p className="text-sm" style={{ color: "var(--baaro-danger)" }}>{formError}</p>}
            <input required value={gName} onChange={(e) => setGName(e.target.value)} placeholder={tr('ui.nom_de_lespace')} maxLength={80}
              className="w-full px-3 py-2.5 rounded-xl border text-sm outline-none"
              style={{ background: C.surface2, borderColor: C.border, color: C.ivory }} />
            <textarea value={gDesc} onChange={(e) => setGDesc(e.target.value)} placeholder={tr('ui.description_optionnel')} rows={2}
              className="w-full px-3 py-2.5 rounded-xl border text-sm outline-none resize-none"
              style={{ background: C.surface2, borderColor: C.border, color: C.ivory }} />
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="checkbox" checked={gPublic} onChange={(e) => setGPublic(e.target.checked)} /> {tr('ui.groupe_public')}
            </label>
            <select value={gCategory} onChange={(e) => setGCategory(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border text-sm outline-none"
              style={{ background: C.surface2, borderColor: C.border, color: C.ivory }}>
              {CATEGORIES.filter((c) => c.id !== "all").map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
            <button type="submit" disabled={creating || !gName.trim()}
              className="w-full py-3 rounded-xl font-bold disabled:opacity-40" style={{ background: C.gold, color: "var(--baaro-bg, #0B1220)" }}>
              {creating ? tr('ui.creation') : tr('ui.creer_le_groupe')}
            </button>
          </form>
        </div>
      )}

      {/* ── Modal : Créer un canal ── */}
      {showCreateChannel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4">
          <form onSubmit={handleCreateChannel} className="w-full max-w-md rounded-2xl border p-5 space-y-3"
            style={{ background: C.surface, borderColor: C.border }}>
            <div className="flex items-center justify-between">
              <h3 className="font-bold" style={{ color: C.gold }}>{tr('ui.nouveau_canal')}</h3>
              <button aria-label={tr('ui.fermer')} title={tr('ui.fermer')} type="button" onClick={() => setShowCreateChannel(false)}><X size={18} /></button>
            </div>
            <p className="text-xs" style={{ color: C.muted }}>Espace : {selectedGroup?.name}</p>
            {formError && <p className="text-sm" style={{ color: "var(--baaro-danger)" }}>{formError}</p>}
            <input required value={cName} onChange={(e) => setCName(e.target.value)} placeholder={tr('ui.nom_ex_annonces')} maxLength={40}
              className="w-full px-3 py-2.5 rounded-xl border text-sm outline-none"
              style={{ background: C.surface2, borderColor: C.border, color: C.ivory }} />
            <div className="flex gap-2">
              {[
                { id: "text", label: "Discussion", icon: Hash },
                { id: "announce", label: "Annonces", icon: Megaphone },
                { id: "voice", label: "Vocal", icon: Volume2 },
              ].map((t) => {
                const Icon = t.icon;
                return (
                  <button key={t.id} type="button" onClick={() => setCType(t.id)}
                    className="flex-1 py-2 rounded-xl text-xs font-bold border flex flex-col items-center gap-1"
                    style={{ borderColor: cType === t.id ? C.gold : C.border, color: cType === t.id ? C.gold : C.muted }}>
                    <Icon size={14} />{t.label}
                  </button>
                );
              })}
            </div>
            <input value={cDesc} onChange={(e) => setCDesc(e.target.value)} placeholder={tr('ui.description_optionnel')}
              className="w-full px-3 py-2.5 rounded-xl border text-sm outline-none"
              style={{ background: C.surface2, borderColor: C.border, color: C.ivory }} />
            <button type="submit" disabled={creating || !cName.trim()}
              className="w-full py-3 rounded-xl font-bold disabled:opacity-40" style={{ background: C.gold, color: "var(--baaro-bg, #0B1220)" }}>
              {creating ? tr('ui.creation') : tr('ui.creer_le_canal')}
            </button>
          </form>
        </div>
      )}

      {/* ── Modal : Modération ── */}
      {showModeration && canModerate && selectedGroup && (
        <GroupModerationPanel groupId={selectedGroup.id} userId={id} onClose={() => setShowModeration(false)} C={C} />
      )}
    </div>
  );
}
