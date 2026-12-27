import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  AudioLines,
  FilePlus2,
  FileText,
  Maximize2,
  Minimize2,
  PanelLeft,
  SquarePen,
  X,
} from 'lucide-react';
import {
  Artifact,
  LineageBranch,
  PdfDossier,
  Person,
  SourceRecord,
} from '../types/genealogy';
import { getArchivistName, useArchiveConfig } from '../utils/archiveConfig';
import { useLanguage } from '../utils/i18n';
import { AssistantMessage } from './chat/AssistantMessage';
import { branchToTreeScope, prepareAndUploadAttachment } from './chat/attachments';
import { AutoGrowComposer } from './chat/AutoGrowComposer';
import { ChatSidebar } from './chat/ChatSidebar';
import {
  ArchiveLookupContext,
  ChatNavigationHandlers,
  DEFAULT_MODELS_FALLBACK,
  getMessageCombinedText,
  MessageBlock,
  ReasoningEffort,
  sanitizeMessages,
  SavedConversationSummary,
  ToolPreviewItem,
  toSpokenPlainText,
  ArchivistArtifactChip,
  ArchivistAttachment,
  ArchivistCitation,
  ArchivistMessage,
  ArchivistModelsResponse,
  ArchivistPersonChip,
  ArchivistSourceChip,
  ArchivistToolStep,
} from './chat/types';
import { RealtimeTurnPayload, useRealtimeVoice } from './chat/useRealtimeVoice';
import { VoiceModeView } from './chat/VoiceModeView';

interface ArchivistWidgetProps {
  viewerName?: string;
  viewerEmail?: string;
  allowedTrees?: string[];
  activePersonId?: string | null;
  activePersonName?: string | null;
  compactBottom?: boolean;
  /** True when the PersonDrawer or the PlacesView detail sheet is open. */
  rightDrawerOpen?: boolean;
  /** True when the mobile tree controls bar sits above the bottom nav (<640px). */
  mobileTreeBarActive?: boolean;
  /** When mounted lazily from the floating launcher, open the chat dialog immediately. */
  initialOpen?: boolean;
  peopleById?: Map<string, Person>;
  artifactsById?: Map<string, Artifact>;
  sourcesById?: Map<string, SourceRecord>;
  pdfDossiers?: PdfDossier[];
  onOpenPerson: (personId: string) => void;
  onOpenArtifact?: (artifactId: string) => void;
  onPlayBranchFilm: (branch: LineageBranch) => void;
  onPlayPersonFilm: (personId: string) => void;
  onTrackEvent?: (
    eventType: string,
    payload?: {
      targetType?: string;
      targetId?: string;
      targetLabel?: string;
      metadata?: Record<string, unknown>;
    },
  ) => void;
}

const LOCAL_CACHE_PREFIX = 'archivist_history_v3';
const MODEL_PREFS_KEY = 'archivist_model_prefs_v2';
const LEGACY_MODEL_PREFS_KEY = 'archivist_model_prefs_v1';

function makeConvId(): string {
  return `archivist_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Derives a clean sidebar conversation title from the user's first message,
 * stripping leading filler greetings (e.g. "Goedemorgen, archivaris, kan je...").
 */
function makeCleanChatTitle(rawText: string, lang: 'nl' | 'en'): string {
  const collapsed = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!collapsed) return lang === 'nl' ? 'Gesprek met de archivaris' : 'Chat with the archivist';

  const greetingRe =
    /^(?:(?:good\s+(?:morning|afternoon|evening|day)|goedemorgen|goedemiddag|goedenavond|goedendag|goededag|hallo|hello|hey|hoi|hi|h[eé]|dag|beste|dear)(?:\s+(?:archivaris|archivist))?\s*[,!.:;—–-]*\s*)+/i;
  const stripped = collapsed.replace(greetingRe, '').trim();
  const base = stripped || collapsed;
  const capitalized = base.charAt(0).toUpperCase() + base.slice(1);
  return capitalized.slice(0, 72);
}

function pickBestVoice(lang: 'nl' | 'en'): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  const prefix = lang === 'nl' ? 'nl' : 'en';
  const matching = voices.filter((v) => v.lang.toLowerCase().startsWith(prefix));
  if (!matching.length) return voices[0] || null;
  const preferred =
    lang === 'nl'
      ? ['xander', 'google nederlands', 'claire', 'ellen', 'ruben', 'frank', 'colette', 'maarten']
      : ['daniel', 'samantha', 'google uk', 'arthur', 'oliver', 'karen'];
  for (const name of preferred) {
    const hit = matching.find((v) => v.name.toLowerCase().includes(name));
    if (hit) return hit;
  }
  return matching[0];
}

// SpeechRecognition browser type shim
type BrowserSpeechRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

function createSpeechRecognition(): BrowserSpeechRecognition | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRecognition;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  };
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  return Ctor ? new Ctor() : null;
}

export const ArchivistWidget: React.FC<ArchivistWidgetProps> = ({
  viewerName,
  viewerEmail,
  allowedTrees,
  activePersonId,
  activePersonName,
  compactBottom = false,
  rightDrawerOpen = false,
  mobileTreeBarActive = false,
  initialOpen = false,
  peopleById,
  artifactsById,
  sourcesById,
  pdfDossiers,
  onOpenPerson,
  onOpenArtifact,
  onPlayBranchFilm,
  onPlayPersonFilm,
  onTrackEvent,
}) => {
  const { lang } = useLanguage();
  const { site, treeScopes, branches, getStarterPrompts } = useArchiveConfig();
  const archivistName = getArchivistName(site, lang);
  const archivistRole =
    lang === 'nl'
      ? site.archivist?.roleNl || 'Familie-archivaris'
      : site.archivist?.roleEn || 'Family Archivist';
  const archivistAvatar = site.archivist?.avatarUrl || '/archivist-avatar.svg';
  const [open, setOpen] = useState(initialOpen);
  const [expanded, setExpanded] = useState(false);
  const [panelView, setPanelView] = useState<'chat' | 'voice'>('chat');
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const [conversationId, setConversationId] = useState<string>(() => makeConvId());
  const [conversationTitle, setConversationTitle] = useState<string>('');
  const [conversations, setConversations] = useState<SavedConversationSummary[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [messages, setMessages] = useState<ArchivistMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<ArchivistAttachment[]>([]);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);

  // Model & reasoning strength state (synced with GET /api/archivist/models + localStorage)
  const [modelsConfig, setModelsConfig] = useState<ArchivistModelsResponse>(DEFAULT_MODELS_FALLBACK);
  const [selectedModelId, setSelectedModelId] = useState<string>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(MODEL_PREFS_KEY) || '{}') as { model?: string };
      return typeof saved.model === 'string' && saved.model ? saved.model : DEFAULT_MODELS_FALLBACK.defaultTextModel;
    } catch {
      return DEFAULT_MODELS_FALLBACK.defaultTextModel;
    }
  });
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>(() => {
    try {
      const rawV2 = localStorage.getItem(MODEL_PREFS_KEY);
      const savedV2 = rawV2 ? (JSON.parse(rawV2) as { reasoningEffort?: string }) : null;
      if (
        savedV2?.reasoningEffort === 'low' ||
        savedV2?.reasoningEffort === 'medium' ||
        savedV2?.reasoningEffort === 'high'
      ) {
        return savedV2.reasoningEffort;
      }
      // Migrate reasoningEffort from v1 when v2 is absent (leaving model on the new Sonnet 5.6 default)
      if (!rawV2) {
        const rawV1 = localStorage.getItem(LEGACY_MODEL_PREFS_KEY);
        const savedV1 = rawV1 ? (JSON.parse(rawV1) as { reasoningEffort?: string }) : null;
        if (
          savedV1?.reasoningEffort === 'low' ||
          savedV1?.reasoningEffort === 'medium' ||
          savedV1?.reasoningEffort === 'high'
        ) {
          localStorage.setItem(
            MODEL_PREFS_KEY,
            JSON.stringify({ reasoningEffort: savedV1.reasoningEffort }),
          );
          return savedV1.reasoningEffort;
        }
      }
    } catch {
      // ignore
    }
    return DEFAULT_MODELS_FALLBACK.defaultReasoning;
  });

  // Voice states (both dictation & hands-free 2-way voice loop)
  const [voicePhase, setVoicePhase] = useState<
    'idle' | 'listening' | 'transcribing' | 'thinking' | 'speaking'
  >('idle');
  const [liveTranscript, setLiveTranscript] = useState('');
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [loadingSpeechMsgId, setLoadingSpeechMsgId] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const userScrolledUpRef = useRef(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const mediaChunksRef = useRef<Blob[]>([]);
  const voiceLoopActiveRef = useRef(false);
  const voiceCancelledRef = useRef(false);
  const abortCtrlRef = useRef<AbortController | null>(null);
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const ttsCacheRef = useRef<Map<string, string>>(new Map());
  const activeConvIdRef = useRef(conversationId);
  activeConvIdRef.current = conversationId;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const deletedConvIdsRef = useRef<Set<string>>(new Set());

  const safeAllowedTrees = useMemo(
    () => allowedTrees ?? treeScopes.map((scope) => scope.id),
    [allowedTrees, treeScopes],
  );

  const archiveLookup = useMemo<ArchiveLookupContext>(() => {
    const pdfById = new Map<string, PdfDossier>();
    const pdfByUrl = new Map<string, PdfDossier>();
    for (const d of pdfDossiers ?? []) {
      if (d.id) pdfById.set(d.id, d);
      if (d.pdfUrl) pdfByUrl.set(d.pdfUrl, d);
    }
    const artByUrl = new Map<string, Artifact>();
    if (artifactsById) {
      for (const a of artifactsById.values()) {
        if (a.imageUrl) artByUrl.set(a.imageUrl, a);
        if (a.archivedCopyUrl) artByUrl.set(a.archivedCopyUrl, a);
        if (a.sourceUrl) artByUrl.set(a.sourceUrl, a);
      }
    }
    return {
      peopleById,
      artifactsById,
      sourcesById,
      pdfDossiersById: pdfById,
      pdfDossiersByUrl: pdfByUrl,
      artifactsByUrl: artByUrl,
    };
  }, [peopleById, artifactsById, sourcesById, pdfDossiers]);

  // Namespace localStorage cache per viewer + allowedTrees so switching accounts
  // on a shared family device never leaks another member's cached chats.
  const localCacheKey = useMemo(() => {
    const email = viewerEmail?.trim().toLowerCase();
    if (!email) return null;
    const scopes = [...safeAllowedTrees].sort();
    return LOCAL_CACHE_PREFIX + '_' + encodeURIComponent(JSON.stringify([email, scopes]));
  }, [viewerEmail, safeAllowedTrees]);

  // Ignore late history responses after logout, unmount or a viewer change.
  const activeCacheKey = useRef(localCacheKey);
  useEffect(() => {
    activeCacheKey.current = localCacheKey;
    return () => { activeCacheKey.current = null; };
  }, [localCacheKey]);

  const firstName = useMemo(() => {
    const clean = (viewerName || '').trim().split(/\s+/)[0];
    return clean || (lang === 'nl' ? 'familie' : 'family');
  }, [viewerName, lang]);

  const starterPrompts = useMemo(
    () => getStarterPrompts(safeAllowedTrees, activePersonName, lang),
    [getStarterPrompts, safeAllowedTrees, activePersonName, lang],
  );

  // Pre-warm speech synthesis voices & fetch live available models
  useEffect(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.getVoices();
    }
  }, []);

  const fetchModels = useCallback(async () => {
    try {
      const res = await fetch('/api/archivist/models', { credentials: 'same-origin' });
      if (!res.ok) return;
      const data = (await res.json()) as Partial<ArchivistModelsResponse>;
      if (!Array.isArray(data.models) || data.models.length === 0) return;
      const resolved: ArchivistModelsResponse = {
        models: data.models,
        defaultTextModel: data.defaultTextModel || DEFAULT_MODELS_FALLBACK.defaultTextModel,
        defaultVoiceModel: data.defaultVoiceModel || DEFAULT_MODELS_FALLBACK.defaultVoiceModel,
        defaultReasoning:
          data.defaultReasoning === 'low' ||
          data.defaultReasoning === 'medium' ||
          data.defaultReasoning === 'high'
            ? data.defaultReasoning
            : DEFAULT_MODELS_FALLBACK.defaultReasoning,
        reasoningLevels:
          Array.isArray(data.reasoningLevels) && data.reasoningLevels.length > 0
            ? data.reasoningLevels
            : DEFAULT_MODELS_FALLBACK.reasoningLevels,
        anthropicConfigured: Boolean(data.anthropicConfigured),
        geminiConfigured: data.geminiConfigured !== false,
      };
      setModelsConfig(resolved);
      setSelectedModelId((cur) => {
        const match = resolved.models.find((m) => m.id === cur && m.available);
        if (match) return match.id;
        return resolved.defaultTextModel;
      });
    } catch {
      // keep fallback config
    }
  }, []);

  useEffect(() => {
    void fetchModels();
  }, [fetchModels]);

  const handleSelectModel = useCallback((modelId: string) => {
    setSelectedModelId(modelId);
    try {
      const prev = JSON.parse(localStorage.getItem(MODEL_PREFS_KEY) || '{}') as Record<string, unknown>;
      localStorage.setItem(MODEL_PREFS_KEY, JSON.stringify({ ...prev, model: modelId }));
    } catch {
      // ignore
    }
  }, []);

  const handleSelectReasoning = useCallback((effort: ReasoningEffort) => {
    setReasoningEffort(effort);
    try {
      const prev = JSON.parse(localStorage.getItem(MODEL_PREFS_KEY) || '{}') as Record<string, unknown>;
      localStorage.setItem(MODEL_PREFS_KEY, JSON.stringify({ ...prev, reasoningEffort: effort }));
    } catch {
      // ignore
    }
  }, []);

  // Load saved conversation summaries from D1 (with localStorage fallback ONLY on network error)
  const refreshConversations = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await fetch('/api/archivist/conversations', { credentials: 'same-origin' });
      if (res.status === 401 || res.status === 403) {
        setConversations([]);
        setLoadingHistory(false);
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as { conversations?: SavedConversationSummary[] };
        if (Array.isArray(data.conversations)) {
          setConversations(data.conversations);
          try {
            if (localCacheKey && activeCacheKey.current === localCacheKey) {
              localStorage.setItem(localCacheKey, JSON.stringify(data.conversations.slice(0, 30)));
            }
          } catch {
            // ignore storage quota
          }
          setLoadingHistory(false);
          return;
        }
      }
      setLoadingHistory(false);
      return;
    } catch {
      // Genuine network error: fall through to viewer-namespaced local cache
    }
    try {
      const cached = localCacheKey && localStorage.getItem(localCacheKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) setConversations(parsed);
      }
    } catch {
      // ignore
    }
    setLoadingHistory(false);
  }, [localCacheKey]);

  useEffect(() => {
    if (open) {
      void refreshConversations();
      void fetchModels();
      if (panelView === 'chat') {
        window.setTimeout(() => inputRef.current?.focus(), 140);
      }
    }
  }, [open, panelView, refreshConversations, fetchModels]);

  // Smart auto-scroll: follow live tokens unless the user manually scrolled up
  useEffect(() => {
    const el = scrollRef.current;
    if (el && panelView === 'chat' && !userScrolledUpRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, loading, panelView]);

  const handleMessagesScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    userScrolledUpRef.current = distanceFromBottom > 80;
  }, []);

  // Stop speech/mic cleanly on unmount or close
  const stopSpeaking = useCallback(() => {
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    if (ttsAudioRef.current) {
      try {
        ttsAudioRef.current.onended = null;
        ttsAudioRef.current.onerror = null;
        ttsAudioRef.current.pause();
        ttsAudioRef.current.currentTime = 0;
      } catch {
        // ignore
      }
      ttsAudioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setLoadingSpeechMsgId(null);
    setSpeakingMsgId(null);
    setVoicePhase((p) => (p === 'speaking' ? 'idle' : p));
  }, []);

  const stopListening = useCallback(() => {
    voiceCancelledRef.current = true;
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (mediaRecRef.current && mediaRecRef.current.state !== 'inactive') {
      try {
        mediaRecRef.current.stop();
      } catch {
        // ignore
      }
    }
  }, []);

  const closePanel = useCallback(() => {
    voiceLoopActiveRef.current = false;
    stopListening();
    stopSpeaking();
    realtimeVoiceStopRef.current();
    setMobileSidebarOpen(false);
    setOpen(false);
  }, [stopListening, stopSpeaking]);

  useEffect(() => {
    const cache = ttsCacheRef.current;
    return () => {
      voiceLoopActiveRef.current = false;
      stopListening();
      stopSpeaking();
      abortCtrlRef.current?.abort();
      for (const objUrl of cache.values()) {
        URL.revokeObjectURL(objUrl);
      }
      cache.clear();
    };
  }, [stopListening, stopSpeaking]);

  // Close on Escape when open
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (mobileSidebarOpen) {
          setMobileSidebarOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, mobileSidebarOpen]);

  // Save conversation to D1 + localStorage (preserves interleaved blocks!)
  const persistConversation = useCallback(
    async (convId: string, nextMessages: ArchivistMessage[], explicitTitle?: string) => {
      if (deletedConvIdsRef.current.has(convId)) return;
      const safeMsgs = nextMessages ?? [];
      if (!safeMsgs.length) return;
      const firstUser =
        safeMsgs.find((m) => m.role === 'user')?.text ||
        (lang === 'nl' ? 'Gesprek met de archivaris' : 'Chat with the archivist');
      const title = explicitTitle
        ? explicitTitle.replace(/\s+/g, ' ').trim().slice(0, 72)
        : conversationTitle
          ? conversationTitle.replace(/\s+/g, ' ').trim().slice(0, 72)
          : makeCleanChatTitle(firstUser, lang);

      const compact = safeMsgs.map((m) => ({
        id: m.id,
        role: m.role,
        text: m.text,
        attachments: m.attachments,
        blocks: m.blocks,
        citations: m.citations,
        sources: m.sources,
        people: m.people,
        artifacts: m.artifacts,
        toolSteps: m.toolSteps,
        providerLabel: m.providerLabel,
        createdAt: m.createdAt,
      }));
      try {
        if (localCacheKey && activeCacheKey.current === localCacheKey) {
          localStorage.setItem(`${localCacheKey}_msg_${convId}`, JSON.stringify(compact));
        }
      } catch {
        // ignore
      }
      try {
        if (deletedConvIdsRef.current.has(convId)) return;
        await fetch(`/api/archivist/conversations/${encodeURIComponent(convId)}`, {
          method: 'PUT',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title, messages: compact }),
        });
        if (!deletedConvIdsRef.current.has(convId)) {
          void refreshConversations();
        }
      } catch {
        // local copy still kept
      }
    },
    [conversationTitle, lang, localCacheKey, refreshConversations],
  );

  const loadConversation = async (id: string) => {
    stopSpeaking();
    stopListening();
    realtimeVoiceStopRef.current();
    abortCtrlRef.current?.abort();
    voiceLoopActiveRef.current = false;
    setLoading(false);
    setLoadingHistory(true);
    try {
      const res = await fetch(`/api/archivist/conversations/${encodeURIComponent(id)}`, {
        credentials: 'same-origin',
      });
      if (res.status === 401 || res.status === 403) {
        setLoadingHistory(false);
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as { title?: string; messages?: unknown };
        const cleanMsgs = sanitizeMessages(data.messages);
        setConversationId(id);
        setConversationTitle(data.title || '');
        setMessages(cleanMsgs);
        setPanelView('chat');
        setLoadingHistory(false);
        return;
      }
      setLoadingHistory(false);
      return;
    } catch {
      // Genuine network error: fallback to viewer-namespaced localStorage
    }
    try {
      const raw = localCacheKey && localStorage.getItem(`${localCacheKey}_msg_${id}`);
      if (raw) {
        const cleanMsgs = sanitizeMessages(JSON.parse(raw));
        const found = conversations.find((c) => c.id === id);
        setConversationId(id);
        setConversationTitle(found?.title || '');
        setMessages(cleanMsgs);
        setPanelView('chat');
      }
    } catch {
      // ignore
    }
    setLoadingHistory(false);
  };

  const renameConversation = async (id: string, newTitle: string) => {
    const clean = newTitle.trim().slice(0, 120);
    if (!clean) return;

    setConversations((prev) =>
      (prev ?? []).map((c) => (c.id === id ? { ...c, title: clean } : c)),
    );
    if (conversationId === id) {
      setConversationTitle(clean);
    }

    try {
      const patchRes = await fetch(`/api/archivist/conversations/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: clean }),
      });
      if (patchRes.ok) return;

      // Fallback for older worker without PATCH: fetch messages and PUT updated title
      let targetMessages: ArchivistMessage[] | null = id === conversationId ? messages : null;
      if (!targetMessages) {
        const getRes = await fetch(`/api/archivist/conversations/${encodeURIComponent(id)}`, {
          credentials: 'same-origin',
        });
        if (getRes.ok) {
          const d = (await getRes.json()) as { messages?: ArchivistMessage[] };
          if (Array.isArray(d.messages)) targetMessages = d.messages;
        }
      }
      if (targetMessages) {
        await fetch(`/api/archivist/conversations/${encodeURIComponent(id)}`, {
          method: 'PUT',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: clean, messages: targetMessages }),
        });
      }
    } catch {
      // keep optimistic title
    }
  };

  const deleteConversation = async (id: string) => {
    deletedConvIdsRef.current.add(id);
    setConversations((prev) => (prev ?? []).filter((c) => c.id !== id));
    try {
      if (localCacheKey) localStorage.removeItem(`${localCacheKey}_msg_${id}`);
    } catch {
      // ignore
    }
    if (activeConvIdRef.current === id) {
      abortCtrlRef.current?.abort();
      stopSpeaking();
      stopListening();
      realtimeVoiceStopRef.current();
      setLoading(false);
      const nextId = makeConvId();
      setConversationId(nextId);
      setConversationTitle('');
      setMessages([]);
    }
    try {
      await fetch(`/api/archivist/conversations/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
      });
    } catch {
      // ignore
    }
  };

  const startNewChat = useCallback(() => {
    stopSpeaking();
    stopListening();
    realtimeVoiceStopRef.current();
    abortCtrlRef.current?.abort();
    voiceLoopActiveRef.current = false;
    setLoading(false);
    setVoicePhase('idle');
    setConversationId(makeConvId());
    setConversationTitle('');
    setMessages([]);
    setInput('');
    setPendingAttachments([]);
    setAttachmentError(null);
    setPanelView('chat');
    window.setTimeout(() => inputRef.current?.focus(), 100);
  }, [stopListening, stopSpeaking]);

  // Always start a fresh empty chat when reopening via the floating Archivist launcher
  const openFreshChat = useCallback(() => {
    startNewChat();
    setOpen(true);
  }, [startNewChat]);

  const speakText = useCallback(
    async (msgId: string, rawText: string, onComplete?: () => void) => {
      if (typeof window === 'undefined' || voiceMuted) {
        onComplete?.();
        return;
      }
      stopSpeaking();
      const plain = toSpokenPlainText(rawText);
      if (!plain) {
        onComplete?.();
        return;
      }

      const playWavUrl = (url: string): Promise<boolean> =>
        new Promise((resolve) => {
          const audio = new Audio(url);
          ttsAudioRef.current = audio;
          setLoadingSpeechMsgId(null);
          setSpeakingMsgId(msgId);
          setVoicePhase('speaking');
          audio.onended = () => {
            if (ttsAudioRef.current === audio) ttsAudioRef.current = null;
            setSpeakingMsgId(null);
            setVoicePhase('idle');
            onComplete?.();
            resolve(true);
          };
          audio.onerror = () => {
            if (ttsAudioRef.current === audio) ttsAudioRef.current = null;
            setSpeakingMsgId(null);
            setVoicePhase('idle');
            resolve(false);
          };
          audio.play().catch(() => {
            if (ttsAudioRef.current === audio) ttsAudioRef.current = null;
            setSpeakingMsgId(null);
            setVoicePhase('idle');
            resolve(false);
          });
        });

      const cacheKey = `${msgId}:${lang}`;
      const cachedUrl = ttsCacheRef.current.get(cacheKey);
      if (cachedUrl) {
        const played = await playWavUrl(cachedUrl);
        if (played) return;
      }

      const ctrl = new AbortController();
      ttsAbortRef.current = ctrl;
      setLoadingSpeechMsgId(msgId);

      try {
        const res = await fetch('/api/archivist/tts', {
          method: 'POST',
          credentials: 'same-origin',
          signal: ctrl.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: plain, lang }),
        });
        if (!res.ok) throw new Error('TTS unavailable');
        const blob = await res.blob();
        if (ctrl.signal.aborted) return;
        const objUrl = URL.createObjectURL(blob);
        ttsCacheRef.current.set(cacheKey, objUrl);
        if (ttsAbortRef.current === ctrl) ttsAbortRef.current = null;
        const played = await playWavUrl(objUrl);
        if (played) return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
        // Silent last-resort fallback to browser speechSynthesis
        if (ttsAbortRef.current === ctrl) ttsAbortRef.current = null;
        setLoadingSpeechMsgId(null);
        if ('speechSynthesis' in window) {
          window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance(plain);
          utter.lang = lang === 'nl' ? 'nl-NL' : 'en-US';
          const best = pickBestVoice(lang);
          if (best) utter.voice = best;
          utter.rate = 1.02;
          utter.pitch = 0.96;
          setSpeakingMsgId(msgId);
          setVoicePhase('speaking');
          utter.onend = () => {
            setSpeakingMsgId(null);
            setVoicePhase('idle');
            onComplete?.();
          };
          utter.onerror = () => {
            setSpeakingMsgId(null);
            setVoicePhase('idle');
          };
          window.speechSynthesis.speak(utter);
          return;
        }
        onComplete?.();
      }
    },
    [lang, stopSpeaking, voiceMuted],
  );

  const emitTelemetry = useCallback(
    (
      eventType: string,
      payload?: {
        targetType?: string;
        targetId?: string;
        targetLabel?: string;
        metadata?: Record<string, unknown>;
      },
    ) => {
      if (onTrackEvent) {
        onTrackEvent(eventType, payload);
        return;
      }
      try {
        void fetch('/api/telemetry/event', {
          method: 'POST',
          credentials: 'same-origin',
          keepalive: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            eventType,
            targetType: payload?.targetType || '',
            targetId: payload?.targetId || '',
            targetLabel: payload?.targetLabel || '',
            metadata: payload?.metadata || {},
            path: typeof window !== 'undefined' ? window.location.pathname : '/',
          }),
        }).catch(() => {});
      } catch {
        // ignore telemetry failures
      }
    },
    [onTrackEvent],
  );

  const handlePickFiles = useCallback(
    async (files: FileList) => {
      setAttachmentError(null);
      const activePerson = activePersonId ? peopleById?.get(activePersonId) : undefined;
      const treeScope = branchToTreeScope(activePerson?.branch, safeAllowedTrees, branches);
      const fileArray = Array.from(files).slice(0, 3);
      if (fileArray.length === 0) return;

      setUploadingAttachment(true);
      try {
        for (const file of fileArray) {
          const uploaded = await prepareAndUploadAttachment(file, treeScope, lang);
          setPendingAttachments((prev) => [...prev.slice(-3), uploaded]);
        }
      } catch (err) {
        setAttachmentError(
          err instanceof Error
            ? err.message
            : lang === 'nl'
              ? 'Bijlage uploaden mislukt.'
              : 'Failed to upload attachment.',
        );
      } finally {
        setUploadingAttachment(false);
      }
    },
    [activePersonId, lang, peopleById, safeAllowedTrees, branches],
  );

  const handleRemoveAttachment = useCallback((attachmentId: string) => {
    setPendingAttachments((prev) => prev.filter((a) => a.attachmentId !== attachmentId));
  }, []);

  // Core SSE streaming question sender supporting Claude.ai interleaved blocks
  const sendQuestion = useCallback(
    async (rawQ: string, opts?: { fromVoice?: boolean; baseHistory?: ArchivistMessage[] }) => {
      const attachedNow = opts?.baseHistory ? [] : pendingAttachments;
      const rawTrimmed = rawQ.trim();
      const question =
        rawTrimmed ||
        (attachedNow.length > 0
          ? lang === 'nl'
            ? `Ik heb ${attachedNow.length === 1 ? 'een bijlage' : `${attachedNow.length} bijlagen`} toegevoegd (${attachedNow.map((a) => a.filename).join(', ')}). Kun je dit bekijken en vastleggen als suggestie voor het familiearchief?`
            : `I attached ${attachedNow.length === 1 ? 'a file' : `${attachedNow.length} files`} (${attachedNow.map((a) => a.filename).join(', ')}). Could you review it and save a suggestion for the family archive?`
          : '');
      if (!question || loading) return;

      stopSpeaking();
      setVoiceError(null);
      setAttachmentError(null);
      const isVoice = opts?.fromVoice === true || panelView === 'voice';
      const nowIso = new Date().toISOString();
      const baseMessages = opts?.baseHistory ?? messages;

      const userMsg: ArchivistMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        text: question,
        attachments: attachedNow.length > 0 ? attachedNow : undefined,
        createdAt: nowIso,
      };
      const asstId = `a-${Date.now() + 1}`;
      const placeholderAsst: ArchivistMessage = {
        id: asstId,
        role: 'assistant',
        text: '',
        blocks: [],
        thinking: '',
        statusPhase: 'thinking',
        statusLabel:
          lang === 'nl' ? 'Kijkt in het familiearchief…' : 'Checking the family archive…',
        streaming: true,
        toolSteps: [],
        createdAt: nowIso,
      };

      const nextHistory = [...baseMessages, userMsg];
      const startedConvId = conversationId;
      let effectiveTitle = conversationTitle;
      if (!effectiveTitle && baseMessages.length === 0) {
        effectiveTitle = makeCleanChatTitle(question, lang);
        setConversationTitle(effectiveTitle);
      }
      // Immediately show/promote this conversation at the top of the left sidebar
      const sidebarTitle = effectiveTitle || makeCleanChatTitle(question, lang);
      setConversations((prev) => [
        {
          id: startedConvId,
          title: sidebarTitle,
          message_count: nextHistory.length,
          preview: question.replace(/\s+/g, ' ').trim().slice(0, 120),
          updated_at: nowIso,
        },
        ...(prev ?? []).filter((c) => c.id !== startedConvId),
      ]);
      userScrolledUpRef.current = false;
      setMessages([...nextHistory, placeholderAsst]);
      setInput('');
      if (attachedNow.length > 0) setPendingAttachments([]);
      setLoading(true);
      if (isVoice) setVoicePhase('thinking');

      emitTelemetry('archivist_chat', {
        targetType: activePersonId ? 'person' : 'chat',
        targetId: activePersonId || startedConvId,
        targetLabel: question.slice(0, 80),
        metadata: {
          model: isVoice ? modelsConfig.defaultVoiceModel : selectedModelId,
          reasoningEffort: isVoice ? 'low' : reasoningEffort,
          attachmentCount: attachedNow.length,
        },
      });

      const ctrl = new AbortController();
      abortCtrlRef.current = ctrl;

      try {
        const res = await fetch('/api/archivist/chat', {
          method: 'POST',
          credentials: 'same-origin',
          signal: ctrl.signal,
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
          },
          body: JSON.stringify({
            question,
            lang,
            stream: true,
            voiceMode: isVoice,
            model: isVoice ? undefined : selectedModelId,
            reasoningEffort: isVoice ? 'low' : reasoningEffort,
            conversationId,
            activePersonId: activePersonId || undefined,
            attachments:
              attachedNow.length > 0
                ? attachedNow.map((a) => ({
                    attachmentId: a.attachmentId,
                    filename: a.filename,
                    mimeType: a.mimeType,
                  }))
                : undefined,
            history: nextHistory.slice(-8).map((m) => ({
              role: m.role,
              text: getMessageCombinedText(m).slice(0, 900),
            })),
          }),
        });

        if (!res.ok) {
          const errData = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(
            errData.error ||
              (lang === 'nl'
                ? 'De archivaris kon het archief even niet bereiken.'
                : 'The archivist could not reach the archive right now.'),
          );
        }

        const ctype = res.headers.get('content-type') || '';
        let finalBlocks: MessageBlock[] = [];
        let finalReply = '';
        let finalThinking = '';
        let liveStatusPhase: 'thinking' | 'searching' | 'writing' | undefined = 'thinking';
        let liveStatusLabel: string | undefined =
          lang === 'nl' ? 'Kijkt in het familiearchief…' : 'Checking the family archive…';
        let finalSources: ArchivistSourceChip[] = [];
        let finalCitations: ArchivistCitation[] = [];
        let finalPeople: ArchivistPersonChip[] = [];
        let finalArtifacts: ArchivistArtifactChip[] = [];
        let finalProvider = '';
        let finalTools: ArchivistToolStep[] = [];
        let resolvedConvId = startedConvId;
        let isSseStream = false;
        let sawDoneEvent = false;

        const syncTextFromBlocks = () => {
          const joined = finalBlocks
            .filter((b): b is Extract<MessageBlock, { type: 'text' }> => b.type === 'text')
            .map((b) => b.text)
            .filter(Boolean)
            .join('\n\n');
          if (joined) finalReply = joined;
        };

        const appendTextDelta = (blockId: string, delta: string) => {
          if (!delta) return;
          const idx = finalBlocks.findIndex((b) => b.type === 'text' && b.id === blockId);
          if (idx >= 0) {
            const cur = finalBlocks[idx] as Extract<MessageBlock, { type: 'text' }>;
            finalBlocks[idx] = { ...cur, text: cur.text + delta };
          } else {
            finalBlocks.push({ id: blockId, type: 'text', text: delta });
          }
          syncTextFromBlocks();
        };

        const upsertToolBlock = (incoming: Extract<MessageBlock, { type: 'tool' }>) => {
          const idx = finalBlocks.findIndex((b) => b.type === 'tool' && b.id === incoming.id);
          if (idx >= 0) {
            const prev = finalBlocks[idx] as Extract<MessageBlock, { type: 'tool' }>;
            finalBlocks[idx] = {
              ...prev,
              ...incoming,
              query: incoming.query ?? prev.query,
              previewItems: incoming.previewItems ?? prev.previewItems,
            };
          } else {
            finalBlocks.push(incoming);
          }
        };

        if (ctype.includes('text/event-stream') && res.body) {
          isSseStream = true;
          const reader = res.body.getReader();
          const dec = new TextDecoder();
          let buf = '';
          let curEvent = 'message';

          const applyState = () => {
            setMessages((prev) =>
              (prev ?? []).map((m) =>
                m.id === asstId
                  ? {
                      ...m,
                      text: finalReply,
                      blocks: [...finalBlocks],
                      thinking: finalThinking,
                      statusPhase: liveStatusPhase,
                      statusLabel: liveStatusLabel,
                      toolSteps: [...finalTools],
                      citations: [...finalCitations],
                      sources: [...finalSources],
                      people: [...finalPeople],
                      artifacts: [...finalArtifacts],
                      providerLabel: finalProvider || m.providerLabel,
                      streaming: true,
                    }
                  : m,
              ),
            );
          };

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            let idx: number;
            while ((idx = buf.indexOf('\n')) >= 0) {
              const line = buf.slice(0, idx).replace(/\r$/, '');
              buf = buf.slice(idx + 1);
              if (!line) {
                curEvent = 'message';
                continue;
              }
              if (line.startsWith('event:')) {
                curEvent = line.slice(6).trim();
                continue;
              }
              if (!line.startsWith('data:')) continue;
              const rawPayload = line.slice(5).trim();
              if (!rawPayload) continue;
              try {
                const payload = JSON.parse(rawPayload) as Record<string, unknown>;

                if (curEvent === 'status') {
                  const phase = payload.phase;
                  if (phase === 'thinking' || phase === 'searching' || phase === 'writing') {
                    liveStatusPhase = phase;
                  }
                  if (typeof payload.label === 'string' && payload.label.trim()) {
                    liveStatusLabel = payload.label.trim();
                  }
                  applyState();
                } else if (curEvent === 'thinking_delta') {
                  const delta = String(payload.delta ?? payload.text ?? '');
                  if (delta) {
                    finalThinking += delta;
                    liveStatusPhase = 'thinking';
                    applyState();
                  }
                } else if (curEvent === 'text_delta') {
                  const blockId = String(payload.blockId || 'txt_0');
                  const delta = String(payload.delta ?? payload.text ?? '');
                  liveStatusPhase = 'writing';
                  appendTextDelta(blockId, delta);
                  applyState();
                } else if (curEvent === 'tool_start') {
                  const id = String(payload.id || `tc_${finalBlocks.length + 1}`);
                  const name = String(payload.name || 'search_archive');
                  const label = String(payload.label || name);
                  const query = payload.query ? String(payload.query) : undefined;
                  upsertToolBlock({
                    id,
                    type: 'tool',
                    name,
                    label,
                    query,
                    status: 'running',
                  });
                  applyState();
                } else if (curEvent === 'tool_result') {
                  const id = String(payload.id || `tc_${finalBlocks.length}`);
                  const name = String(payload.name || 'search_archive');
                  const label = String(payload.label || name);
                  const query = payload.query ? String(payload.query) : undefined;
                  const durationMs =
                    typeof payload.durationMs === 'number' ? payload.durationMs : undefined;
                  const count = typeof payload.count === 'number' ? payload.count : undefined;
                  const summary = payload.summary ? String(payload.summary) : undefined;
                  const previewItems = Array.isArray(payload.previewItems)
                    ? (payload.previewItems as ToolPreviewItem[])
                    : [];
                  upsertToolBlock({
                    id,
                    type: 'tool',
                    name,
                    label,
                    query,
                    status: payload.error ? 'error' : 'done',
                    durationMs,
                    count,
                    summary,
                    previewItems,
                  });
                  applyState();
                } else if (curEvent === 'sources') {
                  if (Array.isArray(payload.citations)) {
                    finalCitations = payload.citations as ArchivistCitation[];
                  }
                  if (Array.isArray(payload.sources)) {
                    finalSources = payload.sources as ArchivistSourceChip[];
                    if (finalCitations.length === 0) {
                      const maybeIndexed = payload.sources as ArchivistCitation[];
                      if (maybeIndexed.some((s) => typeof s?.index === 'number')) {
                        finalCitations = maybeIndexed;
                      }
                    }
                  }
                  if (Array.isArray(payload.people)) {
                    finalPeople = payload.people as ArchivistPersonChip[];
                  }
                  if (Array.isArray(payload.artifacts)) {
                    finalArtifacts = payload.artifacts as ArchivistArtifactChip[];
                  }
                  applyState();
                } else if (curEvent === 'tool') {
                  // Legacy SSE event support
                  const step = payload as unknown as ArchivistToolStep;
                  const existingIdx = finalTools.findIndex((t) => t.id === step.id);
                  if (existingIdx >= 0) finalTools[existingIdx] = step;
                  else finalTools.push(step);
                  upsertToolBlock({
                    id: step.id,
                    type: 'tool',
                    name: step.tool,
                    label: (lang === 'nl' ? step.labelNl : step.labelEn) || step.tool,
                    labelNl: step.labelNl,
                    labelEn: step.labelEn,
                    query: step.query,
                    status: step.status,
                    durationMs: step.elapsedMs,
                    count: step.count,
                    detailNl: step.detailNl,
                    detailEn: step.detailEn,
                    previewItems: Array.isArray(step.previewItems) ? step.previewItems : [],
                  });
                  applyState();
                } else if (curEvent === 'delta') {
                  // Legacy SSE event support
                  const delta = String(payload.text || '');
                  appendTextDelta('legacy_txt', delta);
                  applyState();
                } else if (curEvent === 'done') {
                  sawDoneEvent = true;
                  if (typeof payload.conversationId === 'string' && payload.conversationId.trim()) {
                    resolvedConvId = payload.conversationId.trim();
                  }
                  if (Array.isArray(payload.blocks) && payload.blocks.length > 0) {
                    finalBlocks = payload.blocks.filter(
                      (b): b is MessageBlock => Boolean(b && typeof b === 'object'),
                    );
                    syncTextFromBlocks();
                  }
                  if (typeof payload.reply === 'string' && payload.reply.trim()) {
                    finalReply = payload.reply;
                  }
                  if (Array.isArray(payload.citations)) {
                    finalCitations = payload.citations as ArchivistCitation[];
                  }
                  if (Array.isArray(payload.sources)) {
                    finalSources = payload.sources as ArchivistSourceChip[];
                    if (finalCitations.length === 0) {
                      const maybeIndexed = payload.sources as ArchivistCitation[];
                      if (maybeIndexed.some((s) => typeof s?.index === 'number')) {
                        finalCitations = maybeIndexed;
                      }
                    }
                  }
                  if (Array.isArray(payload.people)) {
                    finalPeople = payload.people as ArchivistPersonChip[];
                  }
                  if (Array.isArray(payload.artifacts)) {
                    finalArtifacts = payload.artifacts as ArchivistArtifactChip[];
                  }
                  if (typeof payload.providerLabel === 'string') {
                    finalProvider = payload.providerLabel;
                  }
                  if (Array.isArray(payload.toolSteps)) {
                    finalTools = payload.toolSteps as ArchivistToolStep[];
                  }
                } else if (curEvent === 'error') {
                  throw new Error(String(payload.error || 'Archive error'));
                }
              } catch (parseErr) {
                if (parseErr instanceof Error && curEvent === 'error') throw parseErr;
              }
            }
          }
        } else {
          // Backwards-compatible JSON fallback
          const data = (await res.json()) as {
            conversationId?: string;
            blocks?: MessageBlock[];
            reply?: string;
            citations?: ArchivistCitation[];
            sources?: ArchivistSourceChip[];
            people?: ArchivistPersonChip[];
            artifacts?: ArchivistArtifactChip[];
            providerLabel?: string;
            toolSteps?: ArchivistToolStep[];
          };
          if (data.conversationId) resolvedConvId = data.conversationId;
          finalBlocks = Array.isArray(data.blocks) ? data.blocks : [];
          finalReply = data.reply || '';
          finalCitations = Array.isArray(data.citations) ? data.citations : [];
          finalSources = Array.isArray(data.sources) ? data.sources : [];
          finalPeople = Array.isArray(data.people) ? data.people : [];
          finalArtifacts = Array.isArray(data.artifacts) ? data.artifacts : [];
          finalProvider = data.providerLabel || '';
          finalTools = Array.isArray(data.toolSteps) ? data.toolSteps : [];
        }

        if (isSseStream && !sawDoneEvent) {
          throw new Error(
            lang === 'nl'
              ? 'De verbinding met het archief werd onderbroken voordat het antwoord compleet was. Probeer het opnieuw.'
              : 'The archive connection was interrupted before the answer completed. Please try again.',
          );
        }

        if (
          deletedConvIdsRef.current.has(startedConvId) ||
          deletedConvIdsRef.current.has(resolvedConvId) ||
          activeConvIdRef.current !== startedConvId
        ) {
          return;
        }

        if (finalBlocks.length === 0 && finalReply.trim()) {
          finalBlocks = [{ id: `${asstId}-txt`, type: 'text', text: finalReply }];
        }
        syncTextFromBlocks();

        if (!finalReply.trim() && finalBlocks.length === 0) {
          throw new Error(
            lang === 'nl'
              ? 'De archivaris gaf geen antwoord terug. Probeer het opnieuw.'
              : 'The archivist returned an empty answer. Please try again.',
          );
        }

        // Ensure any still-running tool block is marked done
        const settledBlocks: MessageBlock[] = finalBlocks.map((b) =>
          b.type === 'tool' && b.status === 'running' ? { ...b, status: 'done' } : b,
        );

        const completedAsst: ArchivistMessage = {
          id: asstId,
          role: 'assistant',
          text: finalReply,
          blocks: settledBlocks,
          thinking: finalThinking.trim() || undefined,
          citations: finalCitations.length > 0 ? finalCitations : undefined,
          sources: finalSources,
          people: finalPeople,
          artifacts: finalArtifacts,
          toolSteps: finalTools,
          providerLabel: finalProvider,
          streaming: false,
          createdAt: new Date().toISOString(),
        };
        const completedList = [...nextHistory, completedAsst];
        if (resolvedConvId !== startedConvId) {
          setConversationId(resolvedConvId);
        }
        setMessages(completedList);
        void persistConversation(resolvedConvId, completedList, sidebarTitle);

        if (isVoice && !voiceMuted) {
          speakText(asstId, finalReply, () => {
            if (voiceLoopActiveRef.current) {
              window.setTimeout(() => {
                if (voiceLoopActiveRef.current) {
                  void startVoiceCaptureRef.current(true);
                }
              }, 450);
            }
          });
        } else if (isVoice) {
          setVoicePhase('idle');
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') {
          // Settle partial output cleanly when user stops generation
          setMessages((prev) =>
            (prev ?? []).map((m) =>
              m.id === asstId
                ? {
                    ...m,
                    streaming: false,
                    blocks: (m.blocks ?? []).map((b) =>
                      b.type === 'tool' && b.status === 'running' ? { ...b, status: 'done' } : b,
                    ),
                  }
                : m,
            ),
          );
          return;
        }
        const msg =
          err instanceof Error
            ? err.message
            : lang === 'nl'
              ? 'Er ging iets mis bij het doorzoeken van het archief.'
              : 'Something went wrong while searching the archive.';
        setMessages((prev) =>
          (prev ?? []).map((m) =>
            m.id === asstId ? { ...m, text: msg, error: true, streaming: false } : m,
          ),
        );
        if (isVoice) {
          setVoicePhase('idle');
          setVoiceError(msg);
        }
      } finally {
        setLoading(false);
        abortCtrlRef.current = null;
      }
    },
    [
      activePersonId,
      conversationId,
      conversationTitle,
      emitTelemetry,
      lang,
      loading,
      messages,
      modelsConfig.defaultVoiceModel,
      panelView,
      pendingAttachments,
      persistConversation,
      reasoningEffort,
      selectedModelId,
      speakText,
      stopSpeaking,
      voiceMuted,
    ],
  );

  const handleRegenerate = useCallback(
    (assistantIndex: number) => {
      if (loading) return;
      // Find the nearest preceding user message
      let userIdx = assistantIndex - 1;
      while (userIdx >= 0 && messages[userIdx]?.role !== 'user') {
        userIdx--;
      }
      if (userIdx < 0) return;
      const promptText = messages[userIdx].text;
      const baseHistory = messages.slice(0, userIdx);
      void sendQuestion(promptText, { baseHistory });
    },
    [loading, messages, sendQuestion],
  );

  // Voice capture (Web Speech API primary + MediaRecorder -> /api/archivist/transcribe Safari/iOS fallback)
  const startVoiceCapture = useCallback(
    async (autoSend: boolean) => {
      stopSpeaking();
      stopListening();
      voiceCancelledRef.current = false;
      setVoiceError(null);
      setLiveTranscript('');

      const recog = createSpeechRecognition();
      if (recog) {
        recognitionRef.current = recog;
        recog.lang = lang === 'nl' ? 'nl-NL' : 'en-US';
        recog.continuous = false;
        recog.interimResults = true;
        let finalBuf = '';

        recog.onresult = (ev) => {
          let interim = '';
          for (let i = 0; i < ev.results.length; i++) {
            const res = ev.results[i];
            const txt = res[0]?.transcript || '';
            if (res.isFinal) finalBuf += txt + ' ';
            else interim += txt;
          }
          const combined = (finalBuf + interim).trim();
          setLiveTranscript(combined);
          if (!autoSend) setInput(combined);
        };

        recog.onerror = (ev) => {
          const code = ev.error || '';
          if (code === 'not-allowed' || code === 'service-not-allowed') {
            setVoiceError(
              lang === 'nl'
                ? 'Microfoontoegang geweigerd. Sta de microfoon toe in je browser.'
                : 'Microphone access denied. Please allow microphone permission.',
            );
            voiceLoopActiveRef.current = false;
          } else if (code !== 'no-speech' && code !== 'aborted') {
            setVoiceError(
              lang === 'nl'
                ? 'Spraakherkenning onderbroken. Tik op de microfoon om opnieuw te spreken.'
                : 'Speech recognition paused. Tap the microphone to speak again.',
            );
          }
          setVoicePhase('idle');
        };

        recog.onend = () => {
          recognitionRef.current = null;
          if (voiceCancelledRef.current) {
            setVoicePhase('idle');
            return;
          }
          const spoken = finalBuf.trim();
          if (spoken && autoSend) {
            setLiveTranscript('');
            void sendQuestion(spoken, { fromVoice: true });
          } else {
            setVoicePhase('idle');
          }
        };

        try {
          setVoicePhase('listening');
          recog.start();
          return;
        } catch {
          // fall through to MediaRecorder
        }
      }

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setVoiceError(
          lang === 'nl'
            ? 'Deze browser ondersteunt geen microfoonopname.'
            : 'This browser does not support microphone recording.',
        );
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const mime = MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : '';
        const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        mediaRecRef.current = rec;
        mediaChunksRef.current = [];
        rec.ondataavailable = (ev) => {
          if (ev.data.size > 0) mediaChunksRef.current.push(ev.data);
        };
        rec.onstop = async () => {
          stream.getTracks().forEach((tr) => tr.stop());
          if (voiceCancelledRef.current) {
            mediaChunksRef.current = [];
            setVoicePhase('idle');
            return;
          }
          const blob = new Blob(mediaChunksRef.current, { type: rec.mimeType || 'audio/webm' });
          if (blob.size < 400) {
            setVoicePhase('idle');
            return;
          }
          setVoicePhase('transcribing');
          try {
            const arr = new Uint8Array(await blob.arrayBuffer());
            let bin = '';
            for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
            const audioBase64 = btoa(bin);
            const r = await fetch('/api/archivist/transcribe', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ audioBase64, mimeType: blob.type, lang }),
            });
            const data = (await r.json().catch(() => ({}))) as { transcript?: string; error?: string };
            if (voiceCancelledRef.current) {
              setVoicePhase('idle');
              return;
            }
            if (!r.ok || !data.transcript) {
              throw new Error(data.error || 'Kon spraak niet verstaan.');
            }
            if (autoSend) {
              void sendQuestion(data.transcript, { fromVoice: true });
            } else {
              setInput((prev) => (prev ? `${prev} ${data.transcript}` : data.transcript!));
              setVoicePhase('idle');
            }
          } catch (err) {
            setVoiceError(err instanceof Error ? err.message : 'Spraaktranscriptie mislukt.');
            setVoicePhase('idle');
          }
        };
        setVoicePhase('listening');
        rec.start();
      } catch {
        setVoiceError(
          lang === 'nl'
            ? 'Microfoontoegang is vereist om te praten met de archivaris.'
            : 'Microphone permission is required to talk with the archivist.',
        );
        setVoicePhase('idle');
      }
    },
    [lang, sendQuestion, stopListening, stopSpeaking],
  );

  const startVoiceCaptureRef = useRef(startVoiceCapture);
  startVoiceCaptureRef.current = startVoiceCapture;

  // Append completed real-time Gemini Live voice turns into the active chat & D1
  const handleRealtimeVoiceTurn = useCallback(
    (turn: RealtimeTurnPayload) => {
      const convId = activeConvIdRef.current;
      if (deletedConvIdsRef.current.has(convId)) return;
      const nowIso = new Date().toISOString();
      const additions: ArchivistMessage[] = [];
      if (turn.userTranscript) {
        additions.push({
          id: `vu-${Date.now()}`,
          role: 'user',
          text: turn.userTranscript,
          createdAt: nowIso,
        });
      }
      if (turn.assistantTranscript) {
        additions.push({
          id: `va-${Date.now() + 1}`,
          role: 'assistant',
          text: turn.assistantTranscript,
          blocks: [{ id: `vtxt-${Date.now()}`, type: 'text', text: turn.assistantTranscript }],
          citations: turn.citations.length > 0 ? turn.citations : undefined,
          people: turn.people.length > 0 ? turn.people : undefined,
          artifacts: turn.artifacts.length > 0 ? turn.artifacts : undefined,
          providerLabel: turn.modelLabel,
          streaming: false,
          createdAt: nowIso,
        });
      }
      if (additions.length === 0) return;

      const updated = [...(messagesRef.current ?? []), ...additions];
      messagesRef.current = updated;
      setMessages(updated);

      const firstPrompt =
        turn.userTranscript ||
        updated.find((m) => m.role === 'user')?.text ||
        (lang === 'nl' ? 'Spraakgesprek met de archivaris' : 'Voice chat with the archivist');
      const title = conversationTitle || makeCleanChatTitle(firstPrompt, lang);
      if (!conversationTitle) setConversationTitle(title);

      setConversations((prev) => [
        {
          id: convId,
          title,
          message_count: updated.length,
          preview: (turn.assistantTranscript || turn.userTranscript).slice(0, 120),
          updated_at: nowIso,
        },
        ...(prev ?? []).filter((c) => c.id !== convId),
      ]);
      void persistConversation(convId, updated, title);
    },
    [conversationTitle, lang, persistConversation],
  );

  const realtimeVoice = useRealtimeVoice({
    lang,
    activePersonId,
    onTurnComplete: handleRealtimeVoiceTurn,
  });

  const realtimeVoiceStopRef = useRef(realtimeVoice.stop);
  realtimeVoiceStopRef.current = realtimeVoice.stop;

  const toggleVoiceConversation = () => {
    if (panelView === 'voice') {
      voiceLoopActiveRef.current = false;
      stopListening();
      stopSpeaking();
      realtimeVoice.stop();
      setVoicePhase('idle');
      setPanelView('chat');
    } else {
      stopListening();
      stopSpeaking();
      setPanelView('voice');
      emitTelemetry('archivist_voice', {
        targetType: activePersonId ? 'person' : 'voice',
        targetId: activePersonId || activeConvIdRef.current,
      });
      void realtimeVoice.start();
    }
  };

  const toggleDictation = () => {
    if (voicePhase === 'listening') {
      voiceCancelledRef.current = false;
      if (mediaRecRef.current && mediaRecRef.current.state !== 'inactive') {
        mediaRecRef.current.stop();
      } else if (recognitionRef.current) {
        recognitionRef.current.stop();
      }
    } else {
      void startVoiceCapture(false);
    }
  };

  const copyMessage = (m: ArchivistMessage) => {
    const plain = toSpokenPlainText(getMessageCombinedText(m));
    navigator.clipboard?.writeText(plain).catch(() => {});
    setCopiedId(m.id);
    window.setTimeout(() => setCopiedId((cur) => (cur === m.id ? null : cur)), 1800);
  };

  const navHandlers: ChatNavigationHandlers = useMemo(
    () => ({
      onOpenPerson,
      onOpenArtifact: onOpenArtifact
        ? (artifactId) => {
            closePanel();
            onOpenArtifact(artifactId);
          }
        : undefined,
      onPlayBranchFilm: (branch) => {
        closePanel();
        onPlayBranchFilm(branch);
      },
      onPlayPersonFilm: (pid) => {
        closePanel();
        onPlayPersonFilm(pid);
      },
      onCloseMobilePanel: () => {
        if (typeof window !== 'undefined' && window.innerWidth < 768) {
          closePanel();
        }
      },
    }),
    [closePanel, onOpenArtifact, onOpenPerson, onPlayBranchFilm, onPlayPersonFilm],
  );

  const safeMessages = messages ?? [];

  // Launcher placement: never on top of drawer text, tree controls or map controls.
  // On phones (<640px), hide the floating launcher while a full-screen drawer/reader is open.
  const drawerOpen = !compactBottom && (rightDrawerOpen || Boolean(activePersonId));
  const launcherPosition = compactBottom
    ? 'max-sm:hidden right-3 bottom-4 sm:right-5 sm:bottom-5'
    : drawerOpen
      ? 'max-sm:hidden right-3 bottom-4 sm:right-[462px] sm:bottom-[196px] lg:bottom-[116px] min-[1540px]:bottom-[68px]'
      : mobileTreeBarActive
        ? 'right-3 bottom-[calc(112px+env(safe-area-inset-bottom,0px))] sm:right-5 sm:bottom-[116px] md:bottom-[164px] lg:bottom-[68px]'
        : 'right-3 bottom-[calc(68px+env(safe-area-inset-bottom,0px))] sm:right-5 sm:bottom-[68px]';

  return (
    <>
      {/* Backdrop */}
      {open && (
        <div
          onClick={closePanel}
          className="fixed inset-0 z-[55] bg-[#1C1A17]/25 backdrop-blur-[2px] transition-opacity"
          aria-hidden="true"
        />
      )}

      {/* Archivist chat workspace */}
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${archivistName} — ${archivistRole}`}
          className={`fixed z-[60] flex overflow-hidden bg-[#FAF9F5] text-[#1C1A17] transition-all duration-200 ${
            expanded
              ? 'inset-0 sm:inset-4 sm:rounded-3xl sm:border sm:border-[#DFD9CE] sm:shadow-[0_28px_80px_rgba(20,18,15,0.28)]'
              : 'inset-0 h-[100dvh] sm:inset-auto sm:bottom-5 sm:right-5 sm:w-[min(900px,calc(100vw-40px))] sm:h-[min(760px,calc(100dvh-56px))] sm:rounded-3xl sm:border sm:border-[#DFD9CE] sm:shadow-[0_24px_70px_rgba(20,18,15,0.24)]'
          }`}
        >
          {/* Left-hand Collapsible Chat History Sidebar */}
          <ChatSidebar
            conversations={conversations}
            activeConversationId={conversationId}
            loadingHistory={loadingHistory}
            lang={lang}
            mobileOpen={mobileSidebarOpen}
            desktopOpen={desktopSidebarOpen}
            onCloseMobile={() => setMobileSidebarOpen(false)}
            onToggleDesktop={() => setDesktopSidebarOpen((v) => !v)}
            onNewChat={startNewChat}
            onSelectConversation={(id) => void loadConversation(id)}
            onRenameConversation={renameConversation}
            onDeleteConversation={deleteConversation}
          />

          {/* Main Right Column */}
          <div className="flex-1 flex flex-col min-w-0 h-full bg-[#FAF9F5]">
            {/* Calm Editorial Header */}
            <header className="h-14 flex items-center justify-between gap-2 px-3.5 sm:px-5 bg-[#FAF9F5] border-b border-[#EAE6DC] shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                {/* Mobile sidebar drawer toggle */}
                <button
                  type="button"
                  onClick={() => setMobileSidebarOpen(true)}
                  title={lang === 'nl' ? 'Chatgeschiedenis openen' : 'Open chat history'}
                  aria-label={lang === 'nl' ? 'Chatgeschiedenis openen' : 'Open chat history'}
                  className="md:hidden h-10 w-10 flex items-center justify-center -ml-1.5 rounded-xl text-[#5C564C] hover:text-[#1C1A17] hover:bg-[#EFECE4] transition-colors shrink-0"
                >
                  <PanelLeft className="w-4 h-4" />
                </button>

                {/* Desktop sidebar reopen toggle (when collapsed) */}
                {!desktopSidebarOpen && (
                  <button
                    type="button"
                    onClick={() => setDesktopSidebarOpen(true)}
                    title={lang === 'nl' ? 'Zijbalk tonen' : 'Show sidebar'}
                    aria-label={lang === 'nl' ? 'Zijbalk tonen' : 'Show sidebar'}
                    className="hidden md:inline-flex p-2 -ml-1 rounded-xl text-[#5C564C] hover:text-[#1C1A17] hover:bg-[#EFECE4] transition-colors shrink-0"
                  >
                    <PanelLeft className="w-4 h-4" />
                  </button>
                )}

                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="relative shrink-0">
                    <img
                      src={archivistAvatar}
                      alt={archivistName}
                      decoding="async"
                      className="w-8 h-8 rounded-full object-cover ring-1 ring-[#DFC097]"
                    />
                    <span
                      className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-[#FAF9F5] ${
                        voicePhase === 'listening' || realtimeVoice.phase === 'listening'
                          ? 'bg-[#D96B3B] animate-pulse'
                          : voicePhase === 'speaking' ||
                              realtimeVoice.phase === 'speaking' ||
                              realtimeVoice.phase === 'thinking' ||
                              loading
                            ? 'bg-[#B8633C] animate-pulse'
                            : 'bg-[#3FA378]'
                      }`}
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-serif-editorial text-[15.5px] font-medium text-[#1C1A17] whitespace-nowrap">
                        {archivistName}
                      </span>
                      {conversationTitle && safeMessages.length > 0 ? (
                        <>
                          <span className="hidden sm:inline text-[#CFC8BC]">/</span>
                          <span className="hidden sm:inline text-[12px] text-[#7D776D] truncate max-w-[220px]">
                            {conversationTitle}
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="hidden sm:inline text-[#CFC8BC]">·</span>
                          <span className="hidden sm:inline text-[12px] text-[#7D776D] whitespace-nowrap">
                            {archivistRole}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={toggleVoiceConversation}
                  title={lang === 'nl' ? `Spraakgesprek met ${archivistName}` : `Voice conversation with ${archivistName}`}
                  aria-label={lang === 'nl' ? 'Spraakgesprek' : 'Voice mode'}
                  className={`h-10 w-10 sm:h-auto sm:w-auto sm:p-2 flex items-center justify-center rounded-xl transition-colors ${
                    panelView === 'voice'
                      ? 'bg-[#B8633C] text-white'
                      : 'text-[#6B655C] hover:text-[#1C1A17] hover:bg-[#EFECE4]'
                  }`}
                >
                  <AudioLines className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={startNewChat}
                  title={lang === 'nl' ? 'Nieuwe chat' : 'New chat'}
                  aria-label={lang === 'nl' ? 'Nieuwe chat' : 'New chat'}
                  className="h-10 w-10 sm:h-auto sm:w-auto sm:p-2 flex items-center justify-center rounded-xl text-[#6B655C] hover:text-[#1C1A17] hover:bg-[#EFECE4] transition-colors"
                >
                  <SquarePen className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => setExpanded((v) => !v)}
                  title={
                    expanded
                      ? lang === 'nl'
                        ? 'Compact formaat'
                        : 'Compact view'
                      : lang === 'nl'
                        ? 'Volledig scherm'
                        : 'Expand view'
                  }
                  aria-label={lang === 'nl' ? 'Vergroot of verklein' : 'Toggle size'}
                  className="hidden sm:inline-flex p-2 rounded-xl text-[#6B655C] hover:text-[#1C1A17] hover:bg-[#EFECE4] transition-colors"
                >
                  {expanded ? (
                    <Minimize2 className="w-4 h-4" />
                  ) : (
                    <Maximize2 className="w-4 h-4" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={closePanel}
                  title={lang === 'nl' ? 'Sluiten' : 'Close'}
                  aria-label={lang === 'nl' ? 'Sluiten' : 'Close'}
                  className="h-10 w-10 sm:h-auto sm:w-auto sm:p-2 flex items-center justify-center rounded-xl text-[#6B655C] hover:text-[#1C1A17] hover:bg-[#EFECE4] transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </header>

            {/* VIEW 1: REAL-TIME FULL-DUPLEX GEMINI LIVE VOICE CONVERSATION */}
            {panelView === 'voice' ? (
              <VoiceModeView
                lang={lang}
                phase={realtimeVoice.phase}
                micMuted={realtimeVoice.micMuted}
                speakerMuted={realtimeVoice.speakerMuted}
                userTranscript={realtimeVoice.userTranscript}
                assistantTranscript={realtimeVoice.assistantTranscript}
                activeToolStatus={realtimeVoice.activeToolStatus}
                liveCitations={realtimeVoice.liveCitations}
                error={realtimeVoice.error}
                micLevel={realtimeVoice.micLevel}
                speakerLevel={realtimeVoice.speakerLevel}
                modelLabel={realtimeVoice.modelLabel}
                nav={navHandlers}
                archive={archiveLookup}
                onToggleMicMute={realtimeVoice.toggleMicMute}
                onToggleSpeakerMute={realtimeVoice.toggleSpeakerMute}
                onInterrupt={realtimeVoice.interruptPlayback}
                onReconnect={() => void realtimeVoice.start()}
                onEndVoice={toggleVoiceConversation}
              />
            ) : (
              /* VIEW 2: CLAUDE.AI EDITORIAL CHAT + AUTO-GROWING COMPOSER */
              <>
                <div
                  ref={scrollRef}
                  onScroll={handleMessagesScroll}
                  className="flex-1 overflow-y-auto px-4 sm:px-6 py-5"
                >
                  <div className="max-w-[680px] mx-auto">
                    {safeMessages.length === 0 ? (
                      /* Calm Claude.ai Empty State */
                      <div className="pt-6 sm:pt-12 pb-6 flex flex-col items-center text-center">
                        <img
                          src={archivistAvatar}
                          alt={archivistName}
                          decoding="async"
                          className="w-16 h-16 rounded-full object-cover ring-2 ring-[#DFC097] shadow-sm mb-4"
                        />
                        <h2 className="font-serif-editorial text-[26px] sm:text-[30px] font-normal tracking-tight text-[#1C1A17] leading-tight">
                          {lang === 'nl'
                            ? `Goedendag, ${firstName}`
                            : `Good day, ${firstName}`}
                        </h2>
                        <p className="mt-2 max-w-[460px] text-[14px] text-[#6B655C] leading-relaxed">
                          {lang === 'nl'
                            ? 'Stel mij een vraag over een voorouder, akte, familieverhaal of foto uit het archief. Ik zoek live mee in stamboom en bronnen.'
                            : 'Ask me about any ancestor, archival record, family story, or historic photo. I search the tree and sources live.'}
                        </p>

                        <div className="mt-7 w-full grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-left">
                          {starterPrompts.map((sp, i) => {
                            const label = lang === 'nl' ? sp.nl : sp.en;
                            return (
                              <button
                                key={i}
                                type="button"
                                onClick={() => void sendQuestion(label)}
                                className="group text-left flex items-start justify-between gap-2.5 p-3.5 rounded-2xl bg-white hover:bg-[#F5F3ED] border border-[#E6E2D8] hover:border-[#CFC8BA] text-[14px] text-[#2B2723] leading-snug transition-all shadow-[0_1px_2px_rgba(28,25,20,0.03)]"
                              >
                                <span className="line-clamp-2">{label}</span>
                                <ArrowUpRight className="w-4 h-4 text-[#A8A095] group-hover:text-[#B8633C] shrink-0 mt-0.5 transition-colors" />
                              </button>
                            );
                          })}
                        </div>

                        {/* Quick discovery pill for sharing corrections, memories, or documents */}
                        <button
                          type="button"
                          onClick={() => {
                            setInput(
                              lang === 'nl'
                                ? 'Ik wil graag een correctie, herinnering of document doorgeven voor het archief: '
                                : "I'd like to share a correction, memory, or document for the archive: ",
                            );
                            window.setTimeout(() => inputRef.current?.focus(), 40);
                          }}
                          className="mt-4 inline-flex max-sm:min-h-10 items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#F3F1EB] hover:bg-[#EAE6DC] border border-[#E3DDD1] text-[12px] font-medium text-[#3A352E] transition-colors"
                        >
                          <FilePlus2 className="w-3.5 h-3.5 text-[#1F514C] shrink-0" />
                          <span>
                            {lang === 'nl'
                              ? 'Correctie of document doorgeven'
                              : 'Share a correction or document'}
                          </span>
                        </button>
                      </div>
                    ) : (
                      /* Message Stream */
                      <div className="space-y-6 pb-4">
                        {safeMessages.map((m, idx) =>
                          m.role === 'user' ? (
                            <div key={m.id} className="flex justify-end">
                              <div className="max-w-[85%] rounded-[20px] bg-[#F1EFE9] text-[#1C1A17] px-4 py-2.5 text-[14px] leading-relaxed whitespace-pre-wrap border border-[#E7E3D8]/70 space-y-2">
                                {(m.attachments ?? []).length > 0 && (
                                  <div className="flex flex-wrap gap-1.5">
                                    {(m.attachments ?? []).map((att) => (
                                      <span
                                        key={att.attachmentId}
                                        className="inline-flex items-center gap-1.5 pl-1.5 pr-2.5 py-1 rounded-xl bg-white/90 border border-[#E2DDD2] text-[12px] text-[#2B2723] max-w-[220px]"
                                      >
                                        {att.previewUrl ? (
                                          <img
                                            src={att.previewUrl}
                                            alt={att.filename}
                                            loading="lazy"
                                            decoding="async"
                                            className="w-5 h-5 rounded object-cover border border-[#DFD9CE] shrink-0"
                                          />
                                        ) : (
                                          <FileText className="w-3.5 h-3.5 text-[#8A5A2B] shrink-0" />
                                        )}
                                        <span className="truncate font-medium">{att.filename}</span>
                                      </span>
                                    ))}
                                  </div>
                                )}
                                <div>{m.text}</div>
                              </div>
                            </div>
                          ) : (
                            <AssistantMessage
                              key={m.id}
                              message={m}
                              lang={lang}
                              nav={navHandlers}
                              archive={archiveLookup}
                              isSpeaking={speakingMsgId === m.id}
                              isLoadingSpeech={loadingSpeechMsgId === m.id}
                              copied={copiedId === m.id}
                              canRegenerate={!loading && idx > 0}
                              onCopy={() => copyMessage(m)}
                              onToggleSpeak={() =>
                                speakingMsgId === m.id || loadingSpeechMsgId === m.id
                                  ? stopSpeaking()
                                  : void speakText(m.id, getMessageCombinedText(m))
                              }
                              onRegenerate={() => handleRegenerate(idx)}
                            />
                          ),
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Auto-Growing Multi-Line Composer with Model, Reasoning Strength & Attachments */}
                <AutoGrowComposer
                  value={input}
                  onChange={setInput}
                  onSend={() => void sendQuestion(input)}
                  onStop={() => abortCtrlRef.current?.abort()}
                  loading={loading}
                  lang={lang}
                  archivistName={archivistName}
                  voicePhase={voicePhase}
                  voiceError={voiceError}
                  onClearVoiceError={() => setVoiceError(null)}
                  onToggleDictation={toggleDictation}
                  onStartVoiceMode={toggleVoiceConversation}
                  activePersonName={activePersonName}
                  textareaRef={inputRef}
                  modelsConfig={modelsConfig}
                  selectedModelId={selectedModelId}
                  reasoningEffort={reasoningEffort}
                  onSelectModel={handleSelectModel}
                  onSelectReasoning={handleSelectReasoning}
                  attachments={pendingAttachments}
                  uploadingAttachment={uploadingAttachment}
                  attachmentError={attachmentError}
                  onClearAttachmentError={() => setAttachmentError(null)}
                  onPickFiles={(files) => void handlePickFiles(files)}
                  onRemoveAttachment={handleRemoveAttachment}
                />
              </>
            )}
          </div>
        </div>
      )}

      {/* Floating launcher: 44px portrait circle on phones, labelled pill from sm up (always opens a fresh new chat) */}
      {!open && (
        <button
          type="button"
          onClick={openFreshChat}
          aria-expanded={open}
          aria-label={lang === 'nl' ? `Vraag ${archivistName}` : `Ask ${archivistName}`}
          title={lang === 'nl' ? `Vraag ${archivistName}` : `Ask ${archivistName}`}
          className={`fixed z-40 ${launcherPosition} group flex h-11 w-11 items-center justify-center gap-2.5 sm:h-auto sm:w-auto sm:min-w-[196px] sm:justify-start sm:pl-1.5 sm:pr-4 sm:py-1.5 rounded-full bg-[#1B1917] text-[#FAF8F3] shadow-[0_10px_28px_rgba(27,25,23,0.34)] hover:bg-[#272421] hover:shadow-[0_14px_34px_rgba(27,25,23,0.42)] active:scale-[0.98] transition-all duration-200 border border-white/10`}
        >
          <span className="relative flex shrink-0">
            <img
              src={archivistAvatar}
              alt={archivistName}
              decoding="async"
              className="w-9 h-9 rounded-full object-cover ring-2 ring-[#D96B3B] group-hover:ring-[#E88456] transition-all"
            />
            <span
              aria-hidden="true"
              className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#1B1917] bg-[#3FA378] sm:hidden"
            />
          </span>
          <span className="hidden sm:inline text-[14px] font-semibold tracking-tight whitespace-nowrap">
            {lang === 'nl' ? `Vraag ${archivistName}` : `Ask ${archivistName}`}
          </span>
        </button>
      )}
    </>
  );
};
