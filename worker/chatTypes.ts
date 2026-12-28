/**
 * Shared TypeScript contracts for the Archivist's Hybrid Retrieval + Agentic Chat Engine.
 *
 * Matches the Claude.ai-style interleaved SSE contract coordinated with `src/components/ArchivistWidget.tsx`.
 */

import type { TreeScope } from './treeFilter';

export type ChatLang = 'nl' | 'en';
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

export type ToolPreviewKind =
  | 'person'
  | 'story'
  | 'place'
  | 'artifact'
  | 'document'
  | 'source'
  | 'lineage';

export interface ChatToolPreviewItem {
  kind: ToolPreviewKind;
  id?: string;
  title: string;
  subtitle?: string;
  url?: string;
}

export interface ChatTextBlock {
  type: 'text';
  id: string;
  text: string;
}

export interface ChatToolBlock {
  type: 'tool';
  id: string;
  name: string;
  label: string;
  query: string;
  status: 'running' | 'done' | 'error';
  durationMs?: number;
  count?: number;
  summary?: string;
  previewItems?: ChatToolPreviewItem[];
}

export type ChatBlock = ChatTextBlock | ChatToolBlock;

export type CitationKind = 'artifact' | 'pdf' | 'source' | 'person' | 'story' | 'document' | 'place';

export interface ChatCitationItem {
  index: number;
  id: string;
  kind: CitationKind;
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

export interface ChatSourceChip {
  index?: number;
  title: string;
  url?: string;
  kind: CitationKind;
  id?: string;
  year?: string | number;
  repository?: string;
  summary?: string;
  archivedCopyUrl?: string;
  imageUrl?: string;
  thumbnailUrl?: string;
  personId?: string;
  artifactId?: string;
  pdfUrl?: string;
}

export interface ChatPersonChip {
  id: string;
  displayName: string;
  years?: string;
  branch?: string;
}

export interface ChatArtifactChip {
  id: string;
  title: string;
  url?: string;
  year?: string | number;
}

export interface ChatDonePayload {
  conversationId: string;
  messageId: string;
  blocks: ChatBlock[];
  reply: string;
  citations: ChatCitationItem[];
  sources: ChatCitationItem[];
  people: ChatPersonChip[];
  artifacts: ChatArtifactChip[];
  providerLabel: string;
  modelUsed?: string;
  reasoningEffort?: ReasoningEffort;
}

export interface ChatRequestBody {
  question?: string;
  lang?: string;
  activePersonId?: string | null;
  conversationId?: string;
  stream?: boolean;
  voiceMode?: boolean;
  model?: string;
  reasoningEffort?: ReasoningEffort;
  attachments?: Array<{ attachmentId: string; filename?: string; mimeType?: string }>;
  history?: Array<{ role: string; text: string }>;
}

export interface ArchivePerson {
  id: string;
  firstName?: string;
  lastName?: string;
  displayName?: string;
  nickname?: string;
  gender?: string;
  birthDate?: string;
  birthYear?: number;
  birthPlace?: string;
  deathDate?: string;
  deathYear?: number;
  deathPlace?: string;
  isLiving?: boolean;
  occupation?: string;
  occupationNl?: string;
  occupationEn?: string;
  branch?: string;
  confidence?: string;
  fatherId?: string;
  motherId?: string;
  spouseIds?: string[];
  formerSpouseIds?: string[];
  childrenIds?: string[];
  bio?: string;
  bioNl?: string;
  bioEn?: string;
  sourceIds?: string[];
  artifactIds?: string[];
  events?: Array<Record<string, unknown>>;
  portrait?: string;
  portraitProvenance?: Record<string, unknown>;
}

export interface ArchiveStory {
  id: string;
  year?: number | string;
  yearLabel?: string;
  date?: string;
  title?: string;
  titleNl?: string;
  titleEn?: string;
  subtitle?: string;
  summary?: string;
  summaryNl?: string;
  summaryEn?: string;
  body?: string;
  bodyNl?: string;
  bodyEn?: string;
  place?: string;
  branch?: string;
  linkedPersonIds?: string[];
  sourceCitation?: string;
  artifactId?: string;
}

export interface ArchivePlace {
  id: string;
  name?: string;
  nameNl?: string;
  nameEn?: string;
  region?: string;
  regionNl?: string;
  regionEn?: string;
  country?: string;
  countryNl?: string;
  countryEn?: string;
  yearMin?: number;
  yearMax?: number;
  personIds?: string[];
  eventIds?: string[];
  artifactIds?: string[];
  summary?: string;
  summaryNl?: string;
  summaryEn?: string;
  primaryBranch?: string;
}

export interface ArchiveArtifact {
  id: string;
  title?: string;
  titleNl?: string;
  titleEn?: string;
  category?: string;
  date?: string;
  year?: number | string;
  summary?: string;
  summaryNl?: string;
  summaryEn?: string;
  imageUrl?: string;
  archiveSource?: string;
  sourceUrl?: string;
  sourceId?: string;
  sourceIds?: string[];
  branch?: string;
  linkedPersonIds?: string[];
  parsedTextNl?: string;
  parsedTextEn?: string;
  parsedText?: string;
  ocrText?: string;
  transcription?: string;
  descriptionNl?: string;
  descriptionEn?: string;
}

export interface ArchiveSource {
  id: string;
  title?: string;
  repository?: string;
  reference?: string;
  notes?: string;
  artifactId?: string;
  artifactIds?: string[];
  url?: string;
  type?: string;
  year?: number | string;
  archivedCopyUrl?: string;
}

export interface ArchiveChapter {
  id: string;
  number?: number;
  familyLabel?: string;
  familyLabelNl?: string;
  familyLabelEn?: string;
  years?: string;
  title?: string;
  titleNl?: string;
  titleEn?: string;
  epigraph?: string;
  epigraphNl?: string;
  epigraphEn?: string;
  paragraphs?: string[];
  paragraphsNl?: string[];
  paragraphsEn?: string[];
  branch?: string;
}

export interface ArchivePdfDossier {
  id: string;
  title?: string;
  titleNl?: string;
  titleEn?: string;
  year?: number | string;
  category?: string;
  branch?: string;
  pdfUrl?: string;
  previewImageUrl?: string;
  archiveSource?: string;
  linkedPersonIds?: string[];
}

export interface ArchiveEvent {
  id: string;
  type?: string;
  date?: string;
  year?: number;
  place?: string;
  title?: string;
  titleNl?: string;
  titleEn?: string;
  description?: string;
  descriptionNl?: string;
  descriptionEn?: string;
  personIds?: string[];
  sourceIds?: string[];
  artifactId?: string;
}

export interface FilteredArchive {
  config?: import('./archiveDb').ArchiveSiteConfig;
  people: ArchivePerson[];
  stories: ArchiveStory[];
  events: ArchiveEvent[];
  places: ArchivePlace[];
  artifacts: ArchiveArtifact[];
  sources: ArchiveSource[];
  chapters: ArchiveChapter[];
  pdfDossiers?: ArchivePdfDossier[];
}

export type VectorEntityKind = 'p' | 's' | 'l' | 'a' | 'c' | 'd';

export interface VectorMetaItem {
  k: VectorEntityKind;
  id: string;
  t: string;
  y?: string;
}

export interface VectorIndexMeta {
  version: number;
  model: string;
  dims: number;
  count: number;
  items: VectorMetaItem[];
}

export interface VectorIndexLoaded {
  meta: VectorIndexMeta;
  matrix: Int8Array;
}

export interface ChatWorkerEnv {
  ASSETS: Fetcher;
  MEDIA_BUCKET?: R2Bucket;
  DB: D1Database;
  ANTHROPIC_API_KEY?: string;
  GEMINI_API_KEY?: string;
  ARCHIVIST_MODEL?: string;
}

export interface ChatViewerContext {
  email: string;
  name: string;
  relation: string;
  role: 'admin' | 'member';
  allowedTrees: TreeScope[];
  defaultRootId?: string | null;
}
