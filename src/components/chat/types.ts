import {
  Artifact,
  LineageBranch,
  PdfDossier,
  Person,
  SourceRecord,
} from '../../types/genealogy';

export type SourceKind =
  | 'person'
  | 'story'
  | 'document'
  | 'place'
  | 'artifact'
  | 'source'
  | 'pdf'
  | 'lineage';

export interface ArchivistCitation {
  index: number;
  id?: string;
  kind: SourceKind;
  title: string;
  year?: string | number;
  repository?: string;
  summary?: string;
  url?: string;
  archivedCopyUrl?: string;
  imageUrl?: string;
  thumbnailUrl?: string;
  personId?: string;
  artifactId?: string;
  pdfUrl?: string;
}

export interface ArchiveLookupContext {
  peopleById?: Map<string, Person>;
  artifactsById?: Map<string, Artifact>;
  sourcesById?: Map<string, SourceRecord>;
  pdfDossiersById?: Map<string, PdfDossier>;
  pdfDossiersByUrl?: Map<string, PdfDossier>;
  artifactsByUrl?: Map<string, Artifact>;
}

export interface ToolPreviewItem {
  id?: string;
  title: string;
  subtitle?: string;
  snippet?: string;
  kind?: SourceKind;
  url?: string;
  personId?: string;
  artifactId?: string;
  branch?: string;
  score?: number;
}

export type MessageBlock =
  | {
      id: string;
      type: 'text';
      text: string;
    }
  | {
      id: string;
      type: 'tool';
      name: string;
      label: string;
      labelNl?: string;
      labelEn?: string;
      query?: string;
      status: 'running' | 'done' | 'error';
      durationMs?: number;
      count?: number;
      summary?: string;
      detailNl?: string;
      detailEn?: string;
      previewItems?: ToolPreviewItem[];
    };

export interface ArchivistSourceChip {
  id?: string;
  title: string;
  scope?: string;
  url?: string;
  personId?: string;
  artifactId?: string;
  kind: SourceKind;
}

export interface ArchivistPersonChip {
  id: string;
  displayName: string;
  years?: string;
  branch?: string;
}

export interface ArchivistArtifactChip {
  id: string;
  title: string;
  url?: string;
  year?: string | number;
}

export interface ArchivistToolStep {
  id: string;
  tool: string;
  status: 'running' | 'done' | 'error';
  labelNl: string;
  labelEn: string;
  detailNl?: string;
  detailEn?: string;
  query?: string;
  count?: number;
  elapsedMs?: number;
  previewItems?: ToolPreviewItem[];
}

export type ReasoningEffort = 'low' | 'medium' | 'high';

export interface ArchivistModelOption {
  id: string;
  label: string;
  provider: 'anthropic' | 'gemini';
  available: boolean;
  supportsReasoning: boolean;
  recommendedForVoice?: boolean;
  descriptionNl: string;
  descriptionEn: string;
}

export interface ArchivistModelsResponse {
  models: ArchivistModelOption[];
  defaultTextModel: string;
  defaultVoiceModel: string;
  defaultReasoning: ReasoningEffort;
  reasoningLevels: Array<{ id: ReasoningEffort; labelNl: string; labelEn: string }>;
  anthropicConfigured: boolean;
  geminiConfigured: boolean;
}

export const DEFAULT_MODELS_FALLBACK: ArchivistModelsResponse = {
  models: [
    {
      id: 'claude-sonnet-5-6',
      label: 'Sonnet 5.6',
      provider: 'anthropic',
      available: true,
      supportsReasoning: true,
      descriptionNl: 'Snel, scherp en zorgvuldig (standaard)',
      descriptionEn: 'Fast, sharp and thoughtful (default)',
    },
    {
      id: 'claude-opus-5-6',
      label: 'Opus 5.6',
      provider: 'anthropic',
      available: true,
      supportsReasoning: true,
      descriptionNl: 'Diepste redenering & archiefanalyse',
      descriptionEn: 'Deepest reasoning & archival analysis',
    },
    {
      id: 'gemini-3.1-pro-preview',
      label: 'Gemini 3.1 Pro',
      provider: 'gemini',
      available: true,
      supportsReasoning: true,
      descriptionNl: 'Sterk in stamboom- en brononderzoek',
      descriptionEn: 'Strong genealogy & source research',
    },
    {
      id: 'gemini-flash-latest',
      label: 'Gemini Flash',
      provider: 'gemini',
      available: true,
      supportsReasoning: true,
      recommendedForVoice: true,
      descriptionNl: 'Razendsnel voor korte vragen & spraak',
      descriptionEn: 'Ultra-fast for quick questions & voice',
    },
  ],
  defaultTextModel: 'claude-sonnet-5-6',
  defaultVoiceModel: 'gemini-flash-latest',
  defaultReasoning: 'medium',
  reasoningLevels: [
    { id: 'low', labelNl: 'Laag', labelEn: 'Low' },
    { id: 'medium', labelNl: 'Gemiddeld', labelEn: 'Medium' },
    { id: 'high', labelNl: 'Hoog', labelEn: 'High' },
  ],
  anthropicConfigured: true,
  geminiConfigured: true,
};

export interface ArchivistAttachment {
  attachmentId: string;
  filename: string;
  mimeType: string;
  byteSize?: number;
  previewUrl?: string;
}

/** Server-side state of an answer. A run keeps going when the browser disconnects. */
export type ArchivistRunStatus = 'running' | 'completed' | 'error';

/** GET /api/archivist/sessions/:id (and the older /api/archivist/conversations/:id). */
export interface ArchivistSessionResponse {
  id?: string;
  title?: string;
  status?: ArchivistRunStatus;
  runId?: string | null;
  messages?: unknown;
}

export interface ArchivistMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  attachments?: ArchivistAttachment[];
  blocks?: MessageBlock[];
  thinking?: string;
  statusPhase?: 'thinking' | 'searching' | 'writing';
  statusLabel?: string;
  citations?: ArchivistCitation[];
  sources?: ArchivistSourceChip[];
  people?: ArchivistPersonChip[];
  artifacts?: ArchivistArtifactChip[];
  toolSteps?: ArchivistToolStep[];
  providerLabel?: string;
  streaming?: boolean;
  /** The live stream is gone, but the server is still working on this answer. */
  background?: boolean;
  status?: ArchivistRunStatus;
  runId?: string;
  error?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface SavedConversationSummary {
  id: string;
  title: string;
  message_count: number;
  preview: string;
  updated_at: string;
  created_at?: string;
}

export interface ChatNavigationHandlers {
  onOpenPerson: (personId: string) => void;
  onOpenArtifact?: (artifactId: string) => void;
  onPlayBranchFilm: (branch: LineageBranch) => void;
  onPlayPersonFilm: (personId: string) => void;
  onCloseMobilePanel?: () => void;
}

/**
 * Formats raw or verbose provider labels into crisp human-friendly model names.
 */
export function formatProviderLabel(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const low = s.toLowerCase();
  if (low.includes('opus-5-6') || low.includes('opus 5.6') || low.includes('opus-4-6')) {
    return 'Opus 5.6';
  }
  if (low.includes('sonnet-5-6') || low.includes('sonnet 5.6') || low.includes('sonnet-4-6')) {
    return 'Sonnet 5.6';
  }
  if (low.includes('gemini-3.1-pro') || low.includes('gemini 3.1 pro')) return 'Gemini 3.1 Pro';
  if (low.includes('gemini-3-pro') || low.includes('gemini 3 pro')) return 'Gemini 3 Pro';
  if (low.includes('gemini-2.5-pro') || low.includes('gemini 2.5 pro')) return 'Gemini 2.5 Pro';
  if (low.includes('gemini') && low.includes('flash')) return 'Gemini Flash';
  return s.replace(/^(?:Anthropic|Google|Gemini)\s*[·-]\s*/i, '').trim() || s;
}

function isRunStatus(value: unknown): value is ArchivistRunStatus {
  return value === 'running' || value === 'completed' || value === 'error';
}

/**
 * Finds the answer to one specific run in a polled session. Without a runId (older worker)
 * it accepts only an assistant message we had not seen when the question was sent, so the
 * previous answer is never mistaken for the new one.
 */
export function findRunAnswer(
  sessionMessages: ArchivistMessage[],
  run: { runId?: string; knownAnswers?: string[] },
): ArchivistMessage | undefined {
  if (run.runId) {
    const exact = sessionMessages.find((m) => m.role === 'assistant' && m.runId === run.runId);
    if (exact) return exact;
  }
  const last = sessionMessages[sessionMessages.length - 1];
  if (!last || last.role !== 'assistant') return undefined;
  if (run.runId && last.runId) return undefined;
  const known = run.knownAnswers ?? [];
  return known.includes(last.id) || (last.runId && known.includes(last.runId)) ? undefined : last;
}

/**
 * Filters null/non-object items out of messages loaded from D1 or localStorage
 * so malformed historical entries can never crash rendering.
 */
export function sanitizeMessages(raw: unknown): ArchivistMessage[] {
  if (!Array.isArray(raw)) return [];
  const out: ArchivistMessage[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const role = obj.role === 'user' || obj.role === 'assistant' ? obj.role : null;
    if (!role) continue;
    const rawBlocks = Array.isArray(obj.blocks)
      ? obj.blocks.filter((b): b is MessageBlock => Boolean(b && typeof b === 'object'))
      : undefined;
    const rawToolSteps = Array.isArray(obj.toolSteps)
      ? obj.toolSteps.filter((t): t is ArchivistToolStep => Boolean(t && typeof t === 'object'))
      : undefined;
    const rawCitations = Array.isArray(obj.citations)
      ? obj.citations.filter((c): c is ArchivistCitation => Boolean(c && typeof c === 'object'))
      : undefined;
    const rawSources = Array.isArray(obj.sources)
      ? obj.sources.filter((s): s is ArchivistSourceChip => Boolean(s && typeof s === 'object'))
      : undefined;
    const rawPeople = Array.isArray(obj.people)
      ? obj.people.filter((p): p is ArchivistPersonChip => Boolean(p && typeof p === 'object'))
      : undefined;
    const rawArtifacts = Array.isArray(obj.artifacts)
      ? obj.artifacts.filter((a): a is ArchivistArtifactChip => Boolean(a && typeof a === 'object'))
      : undefined;
    const rawAttachments = Array.isArray(obj.attachments)
      ? obj.attachments.filter(
          (a): a is ArchivistAttachment =>
            Boolean(a && typeof a === 'object' && typeof (a as ArchivistAttachment).attachmentId === 'string'),
        )
      : undefined;
    out.push({
      id: typeof obj.id === 'string' && obj.id ? obj.id : `msg-${i}`,
      role,
      text: typeof obj.text === 'string' ? obj.text : '',
      attachments: rawAttachments,
      blocks: rawBlocks,
      toolSteps: rawToolSteps,
      citations: rawCitations,
      sources: rawSources,
      people: rawPeople,
      artifacts: rawArtifacts,
      providerLabel: typeof obj.providerLabel === 'string' ? obj.providerLabel : undefined,
      streaming: false,
      status: isRunStatus(obj.status) ? obj.status : undefined,
      runId: typeof obj.runId === 'string' && obj.runId ? obj.runId : undefined,
      error: Boolean(obj.error) || obj.status === 'error',
      createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : undefined,
      updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined,
    });
  }
  return out;
}

/**
 * Normalizes a message into an ordered list of text & tool blocks.
 * Supports both new interleaved `blocks` and legacy `toolSteps` + `text` saved in D1.
 */
export function normalizeMessageBlocks(msg: ArchivistMessage, lang: 'nl' | 'en'): MessageBlock[] {
  const rawBlocks = (msg.blocks ?? []).filter(
    (b): b is MessageBlock => Boolean(b && typeof b === 'object'),
  );
  if (rawBlocks.length > 0) {
    return rawBlocks.map((b, idx) => {
      if (b.type === 'text') {
        return {
          id: b.id || `txt-${idx}`,
          type: 'text',
          text: String(b.text ?? ''),
        };
      }
      return {
        id: b.id || `tool-${idx}`,
        type: 'tool',
        name: b.name || 'search_archive',
        label: b.label || (lang === 'nl' ? b.labelNl : b.labelEn) || b.name || 'Archief',
        labelNl: b.labelNl,
        labelEn: b.labelEn,
        query: b.query,
        status: b.status || 'done',
        durationMs: b.durationMs,
        count: b.count,
        summary: b.summary,
        detailNl: b.detailNl,
        detailEn: b.detailEn,
        previewItems: Array.isArray(b.previewItems)
          ? b.previewItems.filter((p): p is ToolPreviewItem => Boolean(p && typeof p === 'object'))
          : [],
      };
    });
  }

  const out: MessageBlock[] = [];
  const legacyTools = (msg.toolSteps ?? []).filter(
    (t): t is ArchivistToolStep => Boolean(t && typeof t === 'object'),
  );
  for (const step of legacyTools) {
    out.push({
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
      previewItems: Array.isArray(step.previewItems)
        ? step.previewItems.filter((p): p is ToolPreviewItem => Boolean(p && typeof p === 'object'))
        : [],
    });
  }
  if (msg.text) {
    out.push({
      id: `${msg.id}-text`,
      type: 'text',
      text: msg.text,
    });
  }
  return out;
}

/** Joins all text blocks (or legacy text) of a message. */
export function getMessageCombinedText(msg: ArchivistMessage): string {
  const blocks = msg.blocks ?? [];
  if (blocks.length > 0) {
    const joined = blocks
      .filter((b): b is Extract<MessageBlock, { type: 'text' }> => b.type === 'text')
      .map((b) => b.text)
      .filter(Boolean)
      .join('\n\n');
    if (joined.trim()) return joined;
  }
  return msg.text || '';
}

/** Converts the archivist's reply into clean plain text for copy and speech synthesis. */
export function toSpokenPlainText(raw: string): string {
  return String(raw || '')
    .replace(/\[\[(?:(?:person|film:branch|film:person|doc):)?[^|\]]+\|([^\]]+)\]\]/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^#{1,4}\s+/gm, '')
    .replace(/^>\s+/gm, '')
    .replace(/^[-*•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}
