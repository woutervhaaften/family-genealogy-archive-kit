/**
 * Genealogy tools for the Archivist.
 *
 * SECURITY INVARIANT:
 *   Every tool operates EXCLUSIVELY on `filteredArchive` (produced by
 *   `filterArchiveForTrees(master, viewer.allowedTrees)`) and strictly scoped D1 FTS5
 *   (`WHERE c.tree_scope IN (...)`). Model-supplied IDs are validated against
 *   `allowed.peopleById` / `allowed.*` before reading any field.
 */

import { branchToTreeScope, type TreeScope } from './treeFilter';
import { createContributionRecord } from './contributions';
import {
  bm25SearchArchive,
  fts5SearchChunks,
  hybridSearchArchive,
  normalizeText,
  tokenizeQuery,
  type AllowedEntitySets,
} from './chatSearch';
import type {
  ArchivePerson,
  ArchiveSource,
  ChatArtifactChip,
  ChatCitationItem,
  ChatLang,
  ChatPersonChip,
  ChatSourceChip,
  ChatToolPreviewItem,
  ChatWorkerEnv,
  FilteredArchive,
  VectorEntityKind,
} from './chatTypes';

export class CitationRegistry {
  private items: ChatCitationItem[] = [];
  private keyToIndex = new Map<string, number>();

  register(input: Omit<ChatCitationItem, 'index'>): number {
    const key = `${input.kind}:${input.id || input.title.toLowerCase()}`;
    const existing = this.keyToIndex.get(key);
    if (existing !== undefined) return existing;
    const index = this.items.length + 1;
    this.items.push({ ...input, index });
    this.keyToIndex.set(key, index);
    return index;
  }

  list(): ChatCitationItem[] {
    return this.items.slice(0, 24);
  }
}

export interface ToolExecutionContext {
  env: ChatWorkerEnv;
  origin: string;
  filtered: FilteredArchive;
  allowed: AllowedEntitySets;
  sourcesById: Map<string, ArchiveSource>;
  allowedTrees: TreeScope[];
  isAdmin: boolean;
  lang: ChatLang;
  activePersonId?: string | null;
  citations?: CitationRegistry;
  viewerEmail?: string;
  viewerName?: string;
  viewerRole?: string;
  conversationId?: string;
}

export interface ToolExecutionResult {
  resultForLlm: string;
  count: number;
  summary: string;
  previewItems: ChatToolPreviewItem[];
  discoveredSources: ChatSourceChip[];
  discoveredPeople: ChatPersonChip[];
  discoveredArtifacts: ChatArtifactChip[];
}

export type GenealogyToolName =
  | 'hybrid_search_archive'
  | 'get_person_dossier'
  | 'trace_lineage'
  | 'search_sources_and_documents'
  | 'read_document_content'
  | 'query_family_tree'
  | 'get_place_history'
  | 'submit_archive_suggestion';

function formatYears(p: ArchivePerson): string {
  const b = p.birthYear || (p.birthDate ? String(p.birthDate).slice(0, 4) : '');
  const d = p.isLiving ? 'heden' : (p.deathYear || (p.deathDate ? String(p.deathDate).slice(0, 4) : ''));
  if (b && d) return `${b}–${d}`;
  if (b) return `*${b}`;
  if (d && !p.isLiving) return `†${d}`;
  return '';
}

function resolvePersonInAllowed(
  ctx: ToolExecutionContext,
  idOrName?: string,
  exactIdOnly = false,
): ArchivePerson | null {
  const raw = String(idOrName || '').trim();
  if (!raw) return null;
  const direct = ctx.allowed.peopleById.get(raw);
  if (direct) return direct;
  if (exactIdOnly) return null;

  const norm = normalizeText(raw);
  if (!norm) return null;

  // Exact displayName match first
  for (const p of ctx.filtered.people || []) {
    if (normalizeText(p.displayName || '') === norm) return p;
  }

  // Fuzzy BM25 over people only — require strong name overlap for multi-token names
  const queryTokens = tokenizeQuery(raw, 6);
  const hits = bm25SearchArchive(ctx.filtered, raw, new Set<VectorEntityKind>(['p']), 3, ctx.activePersonId);
  for (const hit of hits) {
    const candidate = ctx.allowed.peopleById.get(hit.id);
    if (!candidate) continue;
    if (queryTokens.length >= 2) {
      const nameNorm = normalizeText(`${candidate.displayName || ''} ${candidate.firstName || ''} ${candidate.lastName || ''}`);
      const matched = queryTokens.filter((t) => nameNorm.includes(t)).length;
      if (matched < Math.ceil(queryTokens.length * 0.6)) continue;
    }
    return candidate;
  }
  return null;
}

export function getToolRunningLabel(name: string, args: Record<string, unknown>, lang: ChatLang): { label: string; query: string } {
  const q = String(
    args.query ||
      args.name ||
      args.person_id ||
      args.doc_title ||
      args.source_id ||
      args.artifact_id ||
      args.story_id ||
      args.chapter_id ||
      args.url ||
      args.place ||
      args.surname ||
      args.occupation ||
      args.branch ||
      args.query_type ||
      (args.from_person && args.to_person ? `${args.from_person} → ${args.to_person}` : args.from_person) ||
      '',
  ).trim();
  const shortQ = q.length > 48 ? `${q.slice(0, 45)}…` : q;

  switch (name) {
    case 'hybrid_search_archive':
      return {
        query: q,
        label:
          lang === 'nl'
            ? shortQ
              ? `Doorzoekt archief op “${shortQ}”…`
              : 'Doorzoekt archief…'
            : shortQ
              ? `Searching archive for “${shortQ}”…`
              : 'Searching archive…',
      };
    case 'get_person_dossier':
      return {
        query: q,
        label:
          lang === 'nl'
            ? shortQ
              ? `Bekijkt persoonsdossier van ${shortQ}…`
              : 'Bekijkt persoonsdossier…'
            : shortQ
              ? `Reading person dossier for ${shortQ}…`
              : 'Reading person dossier…',
      };
    case 'trace_lineage':
      return {
        query: q,
        label:
          lang === 'nl'
            ? shortQ
              ? `Volgt stamboomlijn (${shortQ})…`
              : 'Volgt stamboomlijn…'
            : shortQ
              ? `Tracing family line (${shortQ})…`
              : 'Tracing family line…',
      };
    case 'search_sources_and_documents':
      return {
        query: q,
        label:
          lang === 'nl'
            ? shortQ
              ? `Doorzoekt brondocumenten op “${shortQ}”…`
              : 'Doorzoekt brondocumenten…'
            : shortQ
              ? `Searching source documents for “${shortQ}”…`
              : 'Searching source documents…',
      };
    case 'read_document_content':
      return {
        query: q,
        label:
          lang === 'nl'
            ? shortQ
              ? `Leest origineel document (${shortQ})…`
              : 'Leest origineel document…'
            : shortQ
              ? `Reading original document (${shortQ})…`
              : 'Reading original document…',
      };
    case 'query_family_tree':
      return {
        query: q,
        label:
          lang === 'nl'
            ? 'Analyseert stamboom…'
            : 'Analyzing family tree…',
      };
    case 'get_place_history':
      return {
        query: q,
        label:
          lang === 'nl'
            ? shortQ
              ? `Zoekt plaatsgeschiedenis van ${shortQ}…`
              : 'Zoekt plaatsgeschiedenis…'
            : shortQ
              ? `Exploring place history for ${shortQ}…`
              : 'Exploring place history…',
      };
    case 'submit_archive_suggestion':
      return {
        query: String(args.title || args.person_name || '').trim(),
        label:
          lang === 'nl'
            ? 'Suggestie vastleggen voor beoordeling…'
            : 'Recording suggestion for review…',
      };
    default:
      return {
        query: q,
        label: lang === 'nl' ? 'Raadpleegt archief…' : 'Consulting archive…',
      };
  }
}

export function getToolDoneLabel(name: string, args: Record<string, unknown>, lang: ChatLang): string {
  const q = String(
    args.query ||
      args.name ||
      args.person_id ||
      args.doc_title ||
      args.source_id ||
      args.artifact_id ||
      args.story_id ||
      args.chapter_id ||
      args.place ||
      args.surname ||
      args.occupation ||
      (args.from_person && args.to_person ? `${args.from_person} → ${args.to_person}` : args.from_person) ||
      '',
  ).trim();
  const shortQ = q.length > 36 ? `${q.slice(0, 34)}…` : q;
  const withSubject = (base: string) => (shortQ ? `${base}: ${shortQ}` : base);

  switch (name) {
    case 'hybrid_search_archive':
      return withSubject(lang === 'nl' ? 'Archief doorzocht' : 'Searched archive');
    case 'get_person_dossier':
      return withSubject(lang === 'nl' ? 'Persoonsdossier' : 'Person dossier');
    case 'trace_lineage':
      return withSubject(lang === 'nl' ? 'Stamboomlijn' : 'Family line');
    case 'search_sources_and_documents':
      return withSubject(lang === 'nl' ? 'Brondocumenten' : 'Source documents');
    case 'read_document_content':
      return withSubject(lang === 'nl' ? 'Document gelezen' : 'Read document');
    case 'query_family_tree':
      return withSubject(lang === 'nl' ? 'Stamboom geanalyseerd' : 'Analyzed family tree');
    case 'get_place_history':
      return withSubject(lang === 'nl' ? 'Plaatsgeschiedenis' : 'Place history');
    case 'submit_archive_suggestion':
      return lang === 'nl' ? 'Suggestie opgeslagen voor beoordeling' : 'Suggestion saved for review';
    default:
      return withSubject(lang === 'nl' ? 'Archief geraadpleegd' : 'Consulted archive');
  }
}

// ---------------------------------------------------------------------------
// Tool 1: hybrid_search_archive
// ---------------------------------------------------------------------------
async function execHybridSearch(
  ctx: ToolExecutionContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const query = String(args.query || '').trim().slice(0, 400);
  const limit = Math.min(16, Math.max(3, Number(args.limit) || 10));
  const rawTypes: string[] = [];
  if (Array.isArray(args.types)) {
    for (const t of args.types) rawTypes.push(String(t).toLowerCase());
  }
  if (typeof args.kind === 'string' && args.kind.trim()) {
    rawTypes.push(args.kind.trim().toLowerCase());
  } else if (Array.isArray(args.kind)) {
    for (const t of args.kind) rawTypes.push(String(t).toLowerCase());
  }
  const branchFilter = typeof args.branch === 'string' && args.branch.trim() ? args.branch.trim().toLowerCase() : '';
  const yearFrom = typeof args.yearFrom === 'number' && Number.isFinite(args.yearFrom) ? args.yearFrom : null;
  const yearTo = typeof args.yearTo === 'number' && Number.isFinite(args.yearTo) ? args.yearTo : null;

  const typeMap: Record<string, VectorEntityKind> = {
    person: 'p',
    people: 'p',
    story: 's',
    stories: 's',
    place: 'l',
    places: 'l',
    artifact: 'a',
    artifacts: 'a',
    chapter: 'c',
    chapters: 'c',
    pdf: 'd',
    document: 'd',
    documents: 'd',
  };
  const kinds = rawTypes.map((t) => typeMap[t]).filter((x): x is VectorEntityKind => Boolean(x));

  const res = await hybridSearchArchive(
    ctx.env,
    ctx.origin,
    ctx.filtered,
    ctx.allowed,
    ctx.allowedTrees,
    ctx.isAdmin,
    query,
    {
      kinds: kinds.length > 0 ? kinds : null,
      limit: branchFilter || yearFrom !== null || yearTo !== null ? Math.min(20, limit * 2) : limit,
      includeChunks: true,
      activePersonId: ctx.activePersonId,
    },
  );

  // Optional branch / year range post-filtering (strictly within already-authorized hits)
  const matchesFilters = (branch?: string, yearVal?: number | string): boolean => {
    if (branchFilter && branch && !branch.toLowerCase().includes(branchFilter)) return false;
    if (yearFrom !== null || yearTo !== null) {
      const yrNum =
        typeof yearVal === 'number'
          ? yearVal
          : typeof yearVal === 'string'
            ? Number((yearVal.match(/\d{4}/) || [])[0] || NaN)
            : NaN;
      if (Number.isFinite(yrNum)) {
        if (yearFrom !== null && yrNum < yearFrom) return false;
        if (yearTo !== null && yrNum > yearTo) return false;
      }
    }
    return true;
  };

  const filteredEntities = res.entities
    .filter((hit) => {
      if (!branchFilter && yearFrom === null && yearTo === null) return true;
      if (hit.kind === 'p') {
        const p = ctx.allowed.peopleById.get(hit.id);
        return p ? matchesFilters(p.branch, p.birthYear ?? p.deathYear) : false;
      }
      if (hit.kind === 's') {
        const st = ctx.allowed.storiesById.get(hit.id);
        return st ? matchesFilters(st.branch, st.year ?? st.yearLabel) : false;
      }
      if (hit.kind === 'a') {
        const art = ctx.allowed.artifactsById.get(hit.id);
        return art ? matchesFilters(art.branch, art.year ?? art.date) : false;
      }
      if (hit.kind === 'd') {
        const pdf = ctx.allowed.pdfsById.get(hit.id);
        return pdf ? matchesFilters(pdf.branch, pdf.year) : false;
      }
      return true;
    })
    .slice(0, limit);

  const lines: string[] = [];
  const previewItems: ChatToolPreviewItem[] = [];
  const discoveredPeople: ChatPersonChip[] = [];
  const discoveredSources: ChatSourceChip[] = [];
  const discoveredArtifacts: ChatArtifactChip[] = [];

  lines.push(
    `HYBRID_SEARCH("${query}") [entities=${filteredEntities.length}, passages=${res.chunks.length}]`,
  );

  for (const hit of filteredEntities) {
    if (hit.kind === 'p') {
      const p = ctx.allowed.peopleById.get(hit.id);
      if (!p) continue;
      const yrs = formatYears(p);
      const father = p.fatherId ? ctx.allowed.peopleById.get(p.fatherId)?.displayName : undefined;
      const mother = p.motherId ? ctx.allowed.peopleById.get(p.motherId)?.displayName : undefined;
      const bio = String((ctx.lang === 'en' ? p.bioEn || p.bioNl : p.bioNl || p.bio) || '').slice(0, 320);
      lines.push(
        `- [PERSON id=${p.id}] ${p.displayName} (${yrs || '?'}) | branch=${p.branch || '-'} | birthPlace=${p.birthPlace || '-'} | occ=${p.occupationNl || p.occupation || '-'} | parents=${father || '?'} × ${mother || '?'}${bio ? ` | bio: ${bio}` : ''}`,
      );
      if (previewItems.length < 6) {
        previewItems.push({
          kind: 'person',
          id: p.id,
          title: p.displayName || p.id,
          subtitle: [yrs, p.birthPlace].filter(Boolean).join(' · ') || undefined,
        });
      }
      discoveredPeople.push({
        id: p.id,
        displayName: p.displayName || p.id,
        years: yrs || undefined,
        branch: p.branch,
      });
    } else if (hit.kind === 's') {
      const st = ctx.allowed.storiesById.get(hit.id);
      if (!st) continue;
      const title = String((ctx.lang === 'en' ? st.titleEn || st.titleNl : st.titleNl || st.title) || st.id);
      const sum = String((ctx.lang === 'en' ? st.summaryEn || st.summaryNl : st.summaryNl || st.summary) || '').slice(0, 380);
      const yr = st.yearLabel || st.year || '';
      const refNum = ctx.citations?.register({
        id: st.id,
        kind: 'story',
        title,
        year: yr || undefined,
        summary: sum.slice(0, 200) || undefined,
      });
      lines.push(`- ${refNum ? `[ref:${refNum}] ` : ''}[STORY id=${st.id}] (${yr}) ${title} | place=${st.place || '-'} | ${sum}`);
      if (previewItems.length < 6) {
        previewItems.push({
          kind: 'story',
          id: st.id,
          title,
          subtitle: [yr, st.place].filter(Boolean).join(' · ') || undefined,
        });
      }
      discoveredSources.push({
        index: refNum,
        title: `${yr ? `${yr} · ` : ''}${title}`,
        kind: 'story',
        id: st.id,
        year: yr || undefined,
        summary: sum.slice(0, 200) || undefined,
      });
    } else if (hit.kind === 'l') {
      const pl = ctx.allowed.placesById.get(hit.id);
      if (!pl) continue;
      const name = String(pl.nameNl || pl.name || pl.id);
      const sum = String((ctx.lang === 'en' ? pl.summaryEn || pl.summaryNl : pl.summaryNl || pl.summary) || '').slice(0, 280);
      lines.push(`- [PLACE id=${pl.id}] ${name} (${pl.regionNl || pl.region || ''}) | people=${(pl.personIds || []).length} | ${sum}`);
      if (previewItems.length < 6) {
        previewItems.push({
          kind: 'place',
          id: pl.id,
          title: name,
          subtitle: pl.regionNl || pl.countryNl || undefined,
        });
      }
    } else if (hit.kind === 'a') {
      const art = ctx.allowed.artifactsById.get(hit.id);
      if (!art) continue;
      const title = String((ctx.lang === 'en' ? art.titleEn || art.titleNl : art.titleNl || art.title) || art.id);
      const sum = String((ctx.lang === 'en' ? art.summaryEn || art.summaryNl : art.summaryNl || art.summary) || '').slice(0, 260);
      const refNum = ctx.citations?.register({
        id: art.id,
        kind: 'artifact',
        title,
        year: art.date || art.year || undefined,
        repository: art.archiveSource || undefined,
        summary: sum.slice(0, 200) || undefined,
        url: art.sourceUrl || undefined,
        imageUrl: art.imageUrl || undefined,
        thumbnailUrl: art.imageUrl || undefined,
        artifactId: art.id,
      });
      lines.push(
        `- ${refNum ? `[ref:${refNum}] ` : ''}[ARTIFACT id=${art.id}] ${title} (${art.date || art.year || ''}) | src=${art.archiveSource || '-'}${art.sourceUrl ? ` | url=${art.sourceUrl}` : ''} | ${sum}`,
      );
      if (previewItems.length < 6) {
        previewItems.push({
          kind: 'artifact',
          id: art.id,
          title,
          subtitle: String(art.date || art.year || art.archiveSource || '') || undefined,
          url: art.sourceUrl || undefined,
        });
      }
      discoveredArtifacts.push({
        id: art.id,
        title,
        url: art.sourceUrl || undefined,
        year: art.date || art.year,
      });
    } else if (hit.kind === 'c') {
      const ch = ctx.allowed.chaptersById.get(hit.id);
      if (!ch) continue;
      const title = String((ctx.lang === 'en' ? ch.titleEn || ch.titleNl : ch.titleNl || ch.title) || ch.id);
      const ep = String(ch.epigraphNl || ch.epigraph || '').slice(0, 220);
      lines.push(`- [CHAPTER id=${ch.id}] ${title} (${ch.years || ''}) | ${ep}`);
    } else if (hit.kind === 'd') {
      const pdf = ctx.allowed.pdfsById.get(hit.id);
      if (!pdf) continue;
      const title = String((ctx.lang === 'en' ? pdf.titleEn || pdf.titleNl : pdf.titleNl || pdf.title) || pdf.id);
      const refNum = ctx.citations?.register({
        id: pdf.id,
        kind: 'pdf',
        title,
        year: pdf.year || undefined,
        repository: pdf.archiveSource || undefined,
        url: pdf.pdfUrl || undefined,
        pdfUrl: pdf.pdfUrl || undefined,
        thumbnailUrl: pdf.previewImageUrl || undefined,
      });
      lines.push(`- ${refNum ? `[ref:${refNum}] ` : ''}[PDF id=${pdf.id}] ${title} (${pdf.year || ''}) | url=${pdf.pdfUrl || ''}`);
      if (previewItems.length < 6) {
        previewItems.push({
          kind: 'document',
          id: pdf.id,
          title,
          subtitle: pdf.year ? String(pdf.year) : undefined,
          url: pdf.pdfUrl || undefined,
        });
      }
      discoveredSources.push({
        index: refNum,
        title,
        url: pdf.pdfUrl || undefined,
        pdfUrl: pdf.pdfUrl || undefined,
        thumbnailUrl: pdf.previewImageUrl || undefined,
        kind: 'pdf',
        id: pdf.id,
      });
    }
  }

  if (res.chunks.length > 0) {
    lines.push('--- TRANSCRIBED ARCHIVE PASSAGES (D1 FTS5) ---');
    for (const ch of res.chunks.slice(0, 4)) {
      const refNum = ctx.citations?.register({
        id: ch.chunk_id,
        kind: 'document',
        title: ch.doc_title,
        summary: ch.content.slice(0, 200),
        url: ch.doc_url || undefined,
      });
      lines.push(
        `${refNum ? `[ref:${refNum}] ` : ''}[DOC: ${ch.doc_title}${ch.doc_url ? ` | url=${ch.doc_url}` : ''}]\n${ch.content.slice(0, 650)}`,
      );
      if (previewItems.length < 6) {
        previewItems.push({
          kind: 'document',
          title: ch.doc_title,
          subtitle: ch.tree_scope,
          url: ch.doc_url || undefined,
        });
      }
      discoveredSources.push({
        index: refNum,
        title: ch.doc_title,
        url: ch.doc_url || undefined,
        kind: 'document',
      });
    }
  }

  const totalCount = filteredEntities.length + res.chunks.length;
  const summary =
    ctx.lang === 'nl'
      ? totalCount > 0
        ? `${totalCount} ${totalCount === 1 ? 'resultaat' : 'resultaten'} gevonden`
        : 'Geen directe resultaten gevonden'
      : totalCount > 0
        ? `${totalCount} ${totalCount === 1 ? 'result' : 'results'} found`
        : 'No direct matches found';

  return {
    resultForLlm: lines.join('\n').slice(0, 7500),
    count: totalCount,
    summary,
    previewItems,
    discoveredSources,
    discoveredPeople,
    discoveredArtifacts,
  };
}

// ---------------------------------------------------------------------------
// Tool 2: get_person_dossier
// ---------------------------------------------------------------------------
async function execPersonDossier(
  ctx: ToolExecutionContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const rawId = String(args.person_id || '').trim();
  const rawName = String(args.name || '').trim();
  const lookup = rawId || rawName;
  const person = rawId
    ? resolvePersonInAllowed(ctx, rawId, true) || (rawName ? resolvePersonInAllowed(ctx, rawName, false) : null)
    : resolvePersonInAllowed(ctx, rawName, false);

  if (!person) {
    return {
      resultForLlm: `PERSON_NOT_FOUND("${lookup}") within the viewer's authorized family branches.`,
      count: 0,
      summary: ctx.lang === 'nl' ? `Geen dossier gevonden voor "${lookup}"` : `No dossier found for "${lookup}"`,
      previewItems: [],
      discoveredSources: [],
      discoveredPeople: [],
      discoveredArtifacts: [],
    };
  }

  const yrs = formatYears(person);
  const father = person.fatherId ? ctx.allowed.peopleById.get(person.fatherId) : undefined;
  const mother = person.motherId ? ctx.allowed.peopleById.get(person.motherId) : undefined;
  const spouses = (person.spouseIds || [])
    .map((id) => ctx.allowed.peopleById.get(id))
    .filter((x): x is ArchivePerson => Boolean(x));
  const formerSpouses = (person.formerSpouseIds || [])
    .map((id) => ctx.allowed.peopleById.get(id))
    .filter((x): x is ArchivePerson => Boolean(x));
  const children = (person.childrenIds || [])
    .map((id) => ctx.allowed.peopleById.get(id))
    .filter((x): x is ArchivePerson => Boolean(x));

  // Siblings sharing father or mother strictly within allowed people
  const siblings: ArchivePerson[] = [];
  if (person.fatherId || person.motherId) {
    for (const other of ctx.filtered.people || []) {
      if (other.id === person.id) continue;
      if (
        (person.fatherId && other.fatherId === person.fatherId) ||
        (person.motherId && other.motherId === person.motherId)
      ) {
        siblings.push(other);
        if (siblings.length >= 12) break;
      }
    }
  }

  const linkedArtifacts = (person.artifactIds || [])
    .map((id) => ctx.allowed.artifactsById.get(id))
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .slice(0, 8);

  const linkedStories = (ctx.filtered.stories || [])
    .filter((s) => Array.isArray(s.linkedPersonIds) && s.linkedPersonIds.includes(person.id))
    .slice(0, 6);

  const linkedSources = (person.sourceIds || [])
    .map((id) => ctx.sourcesById.get(id))
    .filter((x): x is ArchiveSource => Boolean(x))
    .slice(0, 10);

  const fmtRel = (p: ArchivePerson) => `[${p.id}] ${p.displayName} (${formatYears(p) || '?'})`;
  const bio = String((ctx.lang === 'en' ? person.bioEn || person.bioNl : person.bioNl || person.bio) || '').slice(0, 1400);

  const lines: string[] = [
    `PERSON_DOSSIER [ID=${person.id}]: ${person.displayName} (${yrs || '?'})`,
    `Branch: ${person.branch || '-'} | Living: ${person.isLiving ? 'yes (respect privacy!)' : 'no'} | Confidence: ${person.confidence || '-'}`,
    `Birth: ${person.birthDate || person.birthYear || '?'} in ${person.birthPlace || '?'}`,
    !person.isLiving ? `Death: ${person.deathDate || person.deathYear || '?'} in ${person.deathPlace || '?'}` : '',
    `Occupation: ${person.occupationNl || person.occupation || '-'}`,
    `Father: ${father ? fmtRel(father) : '?'}`,
    `Mother: ${mother ? fmtRel(mother) : '?'}`,
    spouses.length ? `Spouse(s): ${spouses.map(fmtRel).join('; ')}` : '',
    formerSpouses.length ? `Former spouse(s): ${formerSpouses.map(fmtRel).join('; ')}` : '',
    children.length ? `Children (${children.length}): ${children.slice(0, 14).map(fmtRel).join('; ')}` : '',
    siblings.length ? `Siblings (${siblings.length}): ${siblings.slice(0, 10).map(fmtRel).join('; ')}` : '',
    bio ? `Biography: ${bio}` : '',
  ].filter(Boolean);

  if (Array.isArray(person.events) && person.events.length > 0) {
    lines.push('Life events:');
    for (const ev of person.events.slice(0, 10)) {
      lines.push(
        `  - ${ev.date || ev.year || '?'} (${ev.type || ''}) ${ev.place || ''}: ${String(ev.titleNl || ev.title || ev.descriptionNl || ev.description || '').slice(0, 200)}`,
      );
    }
  }

  if (linkedStories.length > 0) {
    lines.push('Linked stories:');
    for (const st of linkedStories) {
      const title = String(st.titleNl || st.title || st.id);
      const refNum = ctx.citations?.register({
        id: st.id,
        kind: 'story',
        title,
        year: st.yearLabel || st.year || undefined,
        summary: String(st.summaryNl || st.summary || '').slice(0, 200) || undefined,
      });
      lines.push(
        `  - ${refNum ? `[ref:${refNum}] ` : ''}[story_id=${st.id}] (${st.yearLabel || st.year || '?'}) ${title}: ${String(st.summaryNl || st.summary || '').slice(0, 240)}`,
      );
    }
  }

  if (linkedArtifacts.length > 0) {
    lines.push('Linked artifacts:');
    for (const art of linkedArtifacts) {
      const title = String(art.titleNl || art.title || art.id);
      const refNum = ctx.citations?.register({
        id: art.id,
        kind: 'artifact',
        title,
        year: art.date || art.year || undefined,
        repository: art.archiveSource || undefined,
        summary: String(art.summaryNl || art.summary || '').slice(0, 200) || undefined,
        url: art.sourceUrl || undefined,
        imageUrl: art.imageUrl || undefined,
        thumbnailUrl: art.imageUrl || undefined,
        artifactId: art.id,
      });
      lines.push(
        `  - ${refNum ? `[ref:${refNum}] ` : ''}[${art.id}] ${title} (${art.date || art.year || ''}, ${art.archiveSource || ''})${art.sourceUrl ? ` | url=${art.sourceUrl}` : ''}`,
      );
    }
  }

  if (linkedSources.length > 0) {
    lines.push('Verified institutional sources:');
    for (const src of linkedSources) {
      const title = src.title || src.id;
      const refNum = ctx.citations?.register({
        id: src.id,
        kind: 'source',
        title,
        year: src.year || undefined,
        repository: src.repository || undefined,
        summary: src.reference || undefined,
        url: src.url || src.archivedCopyUrl || undefined,
        archivedCopyUrl: src.archivedCopyUrl || undefined,
      });
      lines.push(
        `  - ${refNum ? `[ref:${refNum}] ` : ''}[source_id=${src.id}] ${title} (${src.repository || ''}, ${src.year || ''}) ${src.reference || ''}${src.archivedCopyUrl ? ` | archivedCopyUrl=${src.archivedCopyUrl}` : ''}${src.url ? ` | url=${src.url}` : ''}`,
      );
    }
  }

  const previewItems: ChatToolPreviewItem[] = [
    {
      kind: 'person',
      id: person.id,
      title: person.displayName || person.id,
      subtitle: [yrs, person.birthPlace].filter(Boolean).join(' · ') || undefined,
    },
    ...linkedStories.slice(0, 2).map((st) => ({
      kind: 'story' as const,
      id: st.id,
      title: String(st.titleNl || st.title || st.id),
      subtitle: st.yearLabel || (st.year ? String(st.year) : undefined),
    })),
    ...linkedArtifacts.slice(0, 2).map((art) => ({
      kind: 'artifact' as const,
      id: art.id,
      title: String(art.titleNl || art.title || art.id),
      subtitle: String(art.date || art.year || art.archiveSource || '') || undefined,
      url: art.sourceUrl || undefined,
    })),
  ];

  const discoveredPeople: ChatPersonChip[] = [
    { id: person.id, displayName: person.displayName || person.id, years: yrs || undefined, branch: person.branch },
    ...[father, mother, ...spouses.slice(0, 2)]
      .filter((x): x is ArchivePerson => Boolean(x))
      .map((rel) => ({
        id: rel.id,
        displayName: rel.displayName || rel.id,
        years: formatYears(rel) || undefined,
        branch: rel.branch,
      })),
  ];

  const discoveredArtifacts: ChatArtifactChip[] = linkedArtifacts.slice(0, 4).map((art) => ({
    id: art.id,
    title: String(art.titleNl || art.title || art.id),
    url: art.sourceUrl || undefined,
    year: art.date || art.year,
  }));

  const discoveredSources: ChatSourceChip[] = [
    ...linkedSources.slice(0, 4).map((src) => ({
      title: `${src.title || src.id}${src.repository ? ` (${src.repository})` : ''}`,
      url: src.archivedCopyUrl || src.url || undefined,
      kind: 'source' as const,
      id: src.id,
    })),
    ...linkedStories.slice(0, 2).map((st) => ({
      title: `${st.year ? `${st.year} · ` : ''}${st.titleNl || st.title}`,
      kind: 'story' as const,
      id: st.id,
    })),
  ];

  const relCount = (father ? 1 : 0) + (mother ? 1 : 0) + spouses.length + children.length + linkedSources.length;
  const summary =
    ctx.lang === 'nl'
      ? `${person.displayName} (${yrs || '?'}) · ${linkedSources.length} bronnen · ${linkedArtifacts.length} stukken`
      : `${person.displayName} (${yrs || '?'}) · ${linkedSources.length} sources · ${linkedArtifacts.length} artifacts`;

  return {
    resultForLlm: lines.join('\n').slice(0, 7500),
    count: Math.max(1, relCount),
    summary,
    previewItems,
    discoveredSources,
    discoveredPeople,
    discoveredArtifacts,
  };
}

// ---------------------------------------------------------------------------
// Tool 3: trace_lineage
// ---------------------------------------------------------------------------
async function execTraceLineage(
  ctx: ToolExecutionContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const fromQuery = String(args.from_person || '').trim();
  const toQuery = String(args.to_person || '').trim();
  const direction = String(args.direction || 'ancestors').toLowerCase();
  const maxGen = Math.min(16, Math.max(1, Number(args.max_generations) || 6));

  const fromPerson = resolvePersonInAllowed(ctx, fromQuery);
  if (!fromPerson) {
    return {
      resultForLlm: `LINEAGE_PERSON_NOT_FOUND("${fromQuery}") within authorized branches.`,
      count: 0,
      summary: ctx.lang === 'nl' ? `Persoon "${fromQuery}" niet gevonden` : `Person "${fromQuery}" not found`,
      previewItems: [],
      discoveredSources: [],
      discoveredPeople: [],
      discoveredArtifacts: [],
    };
  }

  // Case A: Shortest kinship path between two people (BFS strictly over allowed.peopleById)
  if (toQuery) {
    const toPerson = resolvePersonInAllowed(ctx, toQuery);
    if (!toPerson) {
      return {
        resultForLlm: `LINEAGE_TARGET_NOT_FOUND("${toQuery}") within authorized branches.`,
        count: 0,
        summary: ctx.lang === 'nl' ? `Persoon "${toQuery}" niet gevonden` : `Person "${toQuery}" not found`,
        previewItems: [],
        discoveredSources: [],
        discoveredPeople: [{ id: fromPerson.id, displayName: fromPerson.displayName || fromPerson.id, years: formatYears(fromPerson) || undefined }],
        discoveredArtifacts: [],
      };
    }

    if (fromPerson.id === toPerson.id) {
      return {
        resultForLlm: `SAME_PERSON: ${fromPerson.displayName} [${fromPerson.id}]`,
        count: 1,
        summary: `${fromPerson.displayName}`,
        previewItems: [{ kind: 'person', id: fromPerson.id, title: fromPerson.displayName || fromPerson.id }],
        discoveredSources: [],
        discoveredPeople: [{ id: fromPerson.id, displayName: fromPerson.displayName || fromPerson.id }],
        discoveredArtifacts: [],
      };
    }

    interface BfsNode {
      id: string;
      parentId: string | null;
      edgeLabelNl: string;
      edgeLabelEn: string;
      genDelta: number; // +1 going up to parent, -1 going down to child, 0 spouse
      depth: number;
    }

    const visited = new Map<string, BfsNode>();
    const queue: BfsNode[] = [
      { id: fromPerson.id, parentId: null, edgeLabelNl: '', edgeLabelEn: '', genDelta: 0, depth: 0 },
    ];
    visited.set(fromPerson.id, queue[0]!);

    let found: BfsNode | null = null;
    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (curr.depth >= 16) continue;
      const p = ctx.allowed.peopleById.get(curr.id);
      if (!p) continue;

      const neighbors: Array<{ id: string; nl: string; en: string; dGen: number }> = [];
      if (p.fatherId) neighbors.push({ id: p.fatherId, nl: 'vader is', en: 'father is', dGen: 1 });
      if (p.motherId) neighbors.push({ id: p.motherId, nl: 'moeder is', en: 'mother is', dGen: 1 });
      for (const cid of p.childrenIds || []) {
        neighbors.push({ id: cid, nl: 'kind is', en: 'child is', dGen: -1 });
      }
      for (const sid of p.spouseIds || []) {
        neighbors.push({ id: sid, nl: 'partner is', en: 'spouse is', dGen: 0 });
      }

      for (const nb of neighbors) {
        // STRICT BRANCH ISOLATION: every hop must exist in allowed.peopleById
        if (!ctx.allowed.peopleById.has(nb.id)) continue;
        if (visited.has(nb.id)) continue;
        const next: BfsNode = {
          id: nb.id,
          parentId: curr.id,
          edgeLabelNl: nb.nl,
          edgeLabelEn: nb.en,
          genDelta: curr.genDelta + nb.dGen,
          depth: curr.depth + 1,
        };
        visited.set(nb.id, next);
        if (nb.id === toPerson.id) {
          found = next;
          break;
        }
        queue.push(next);
      }
      if (found) break;
    }

    if (!found) {
      return {
        resultForLlm: `NO_PATH_FOUND between [${fromPerson.id}] ${fromPerson.displayName} and [${toPerson.id}] ${toPerson.displayName} within authorized branches (max 12 hops).`,
        count: 0,
        summary: ctx.lang === 'nl' ? 'Geen directe verwantschapslijn gevonden' : 'No direct kinship path found',
        previewItems: [],
        discoveredSources: [],
        discoveredPeople: [
          { id: fromPerson.id, displayName: fromPerson.displayName || fromPerson.id },
          { id: toPerson.id, displayName: toPerson.displayName || toPerson.id },
        ],
        discoveredArtifacts: [],
      };
    }

    const chain: BfsNode[] = [];
    let cur: BfsNode | null = found;
    while (cur) {
      chain.unshift(cur);
      cur = cur.parentId ? visited.get(cur.parentId) || null : null;
    }

    const lines: string[] = [
      `KINSHIP_PATH (${chain.length - 1} steps, generation_delta=${found.genDelta}):`,
    ];
    const previewItems: ChatToolPreviewItem[] = [];
    const discoveredPeople: ChatPersonChip[] = [];

    for (let i = 0; i < chain.length; i++) {
      const node = chain[i]!;
      const p = ctx.allowed.peopleById.get(node.id)!;
      const yrs = formatYears(p);
      const arrow = i === 0 ? 'START' : `--(${ctx.lang === 'en' ? node.edgeLabelEn : node.edgeLabelNl})-->`;
      lines.push(`  ${i + 1}. ${arrow} [${p.id}] ${p.displayName} (${yrs || '?'})`);
      discoveredPeople.push({ id: p.id, displayName: p.displayName || p.id, years: yrs || undefined, branch: p.branch });
      if (previewItems.length < 6) {
        previewItems.push({
          kind: 'lineage',
          id: p.id,
          title: p.displayName || p.id,
          subtitle: i === 0 ? yrs || undefined : `${ctx.lang === 'en' ? node.edgeLabelEn : node.edgeLabelNl}${yrs ? ` · ${yrs}` : ''}`,
        });
      }
    }

    const summary =
      ctx.lang === 'nl'
        ? `Pad van ${chain.length - 1} stappen tussen ${fromPerson.displayName} en ${toPerson.displayName}`
        : `${chain.length - 1}-step path between ${fromPerson.displayName} and ${toPerson.displayName}`;

    return {
      resultForLlm: lines.join('\n'),
      count: chain.length,
      summary,
      previewItems,
      discoveredSources: [],
      discoveredPeople,
      discoveredArtifacts: [],
    };
  }

  // Case B: Ancestor or descendant tree from one person
  const lines: string[] = [
    `LINEAGE_TREE(${direction}, max_gen=${maxGen}) from [${fromPerson.id}] ${fromPerson.displayName} (${formatYears(fromPerson) || '?'})`,
  ];
  const discoveredPeople: ChatPersonChip[] = [
    { id: fromPerson.id, displayName: fromPerson.displayName || fromPerson.id, years: formatYears(fromPerson) || undefined, branch: fromPerson.branch },
  ];
  const previewItems: ChatToolPreviewItem[] = [
    { kind: 'person', id: fromPerson.id, title: fromPerson.displayName || fromPerson.id, subtitle: formatYears(fromPerson) || undefined },
  ];

  const seen = new Set<string>([fromPerson.id]);

  if (direction === 'ancestors' || direction === 'both') {
    const walkUp = (pid: string, gen: number) => {
      if (gen > maxGen || discoveredPeople.length >= 45) return;
      const p = ctx.allowed.peopleById.get(pid);
      if (!p) return;
      for (const [role, parentId] of [
        ['vader/father', p.fatherId],
        ['moeder/mother', p.motherId],
      ] as const) {
        if (!parentId || seen.has(parentId)) continue;
        const par = ctx.allowed.peopleById.get(parentId);
        if (!par) continue;
        seen.add(parentId);
        const yrs = formatYears(par);
        lines.push(`${'  '.repeat(gen)}Gen +${gen} (${role} of ${p.displayName}): [${par.id}] ${par.displayName} (${yrs || '?'}) | ${par.birthPlace || ''}`);
        discoveredPeople.push({ id: par.id, displayName: par.displayName || par.id, years: yrs || undefined, branch: par.branch });
        if (previewItems.length < 6) {
          previewItems.push({ kind: 'lineage', id: par.id, title: par.displayName || par.id, subtitle: `Gen +${gen}${yrs ? ` · ${yrs}` : ''}` });
        }
        walkUp(par.id, gen + 1);
      }
    };
    walkUp(fromPerson.id, 1);
  }

  if (direction === 'descendants' || direction === 'both') {
    const walkDown = (pid: string, gen: number) => {
      if (gen > maxGen || discoveredPeople.length >= 45) return;
      const p = ctx.allowed.peopleById.get(pid);
      if (!p) return;
      for (const cid of p.childrenIds || []) {
        if (seen.has(cid)) continue;
        const ch = ctx.allowed.peopleById.get(cid);
        if (!ch) continue;
        seen.add(cid);
        const yrs = formatYears(ch);
        lines.push(`${'  '.repeat(gen)}Gen -${gen} (child of ${p.displayName}): [${ch.id}] ${ch.displayName} (${yrs || '?'})`);
        discoveredPeople.push({ id: ch.id, displayName: ch.displayName || ch.id, years: yrs || undefined, branch: ch.branch });
        if (previewItems.length < 6) {
          previewItems.push({ kind: 'lineage', id: ch.id, title: ch.displayName || ch.id, subtitle: `Gen -${gen}${yrs ? ` · ${yrs}` : ''}` });
        }
        walkDown(ch.id, gen + 1);
      }
    };
    walkDown(fromPerson.id, 1);
  }

  const summary =
    ctx.lang === 'nl'
      ? `${discoveredPeople.length} personen in lijn van ${fromPerson.displayName}`
      : `${discoveredPeople.length} people in lineage of ${fromPerson.displayName}`;

  return {
    resultForLlm: lines.join('\n').slice(0, 7500),
    count: discoveredPeople.length,
    summary,
    previewItems,
    discoveredSources: [],
    discoveredPeople: discoveredPeople.slice(0, 12),
    discoveredArtifacts: [],
  };
}

// ---------------------------------------------------------------------------
// Tool 4: search_sources_and_documents
// ---------------------------------------------------------------------------
async function execSearchSources(
  ctx: ToolExecutionContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const query = String(args.query || '').trim().slice(0, 400);
  const limit = Math.min(12, Math.max(3, Number(args.limit) || 8));
  const tokens = tokenizeQuery(query, 10);

  const [chunks, pdfHits, artHits] = await Promise.all([
    fts5SearchChunks(ctx.env, ctx.allowedTrees, ctx.isAdmin, query, limit),
    Promise.resolve(bm25SearchArchive(ctx.filtered, query, new Set<VectorEntityKind>(['d']), 5)),
    Promise.resolve(bm25SearchArchive(ctx.filtered, query, new Set<VectorEntityKind>(['a']), 5)),
  ]);

  // Score institutional sources strictly from filteredArchive.sources
  const scoredSources = (ctx.filtered.sources || [])
    .map((src) => {
      const hay = normalizeText(`${src.title || ''} ${src.repository || ''} ${src.reference || ''} ${src.year || ''} ${src.type || ''}`);
      let sc = 0;
      for (const tok of tokens) {
        if (hay.includes(tok)) sc += tok.length >= 5 ? 3 : 2;
      }
      return { src, sc };
    })
    .filter((x) => x.sc > 0)
    .sort((a, b) => b.sc - a.sc)
    .slice(0, 8);

  const lines: string[] = [`SOURCES_AND_DOCUMENTS("${query}"):`];
  const previewItems: ChatToolPreviewItem[] = [];
  const discoveredSources: ChatSourceChip[] = [];
  const discoveredArtifacts: ChatArtifactChip[] = [];

  if (chunks.length > 0) {
    lines.push('=== TRANSCRIBED ARCHIVE PASSAGES (D1 FTS5) ===');
    for (const ch of chunks) {
      const refNum = ctx.citations?.register({
        id: ch.chunk_id,
        kind: 'document',
        title: ch.doc_title,
        summary: ch.content.slice(0, 200),
        url: ch.doc_url || undefined,
      });
      lines.push(`- ${refNum ? `[ref:${refNum}] ` : ''}[DOC] ${ch.doc_title}${ch.doc_url ? ` | url=${ch.doc_url}` : ''}\n  ${ch.content.slice(0, 850)}`);
      if (previewItems.length < 6) {
        previewItems.push({ kind: 'document', title: ch.doc_title, subtitle: ch.tree_scope, url: ch.doc_url || undefined });
      }
      discoveredSources.push({ index: refNum, title: ch.doc_title, url: ch.doc_url || undefined, kind: 'document' });
    }
  }

  if (pdfHits.length > 0) {
    lines.push('=== PDF DOSSIERS ===');
    for (const h of pdfHits) {
      const pdf = ctx.allowed.pdfsById.get(h.id);
      if (!pdf) continue;
      const title = String(pdf.titleNl || pdf.title || pdf.id);
      const refNum = ctx.citations?.register({
        id: pdf.id,
        kind: 'pdf',
        title,
        year: pdf.year || undefined,
        repository: pdf.archiveSource || undefined,
        url: pdf.pdfUrl || undefined,
        pdfUrl: pdf.pdfUrl || undefined,
        thumbnailUrl: pdf.previewImageUrl || undefined,
      });
      lines.push(`- ${refNum ? `[ref:${refNum}] ` : ''}[PDF] ${title} (${pdf.year || ''}) | url=${pdf.pdfUrl || ''} | src=${pdf.archiveSource || ''}`);
      if (previewItems.length < 6) {
        previewItems.push({ kind: 'document', id: pdf.id, title, subtitle: pdf.year ? String(pdf.year) : undefined, url: pdf.pdfUrl || undefined });
      }
      discoveredSources.push({ index: refNum, title, url: pdf.pdfUrl || undefined, pdfUrl: pdf.pdfUrl || undefined, thumbnailUrl: pdf.previewImageUrl || undefined, kind: 'pdf', id: pdf.id });
    }
  }

  if (scoredSources.length > 0) {
    lines.push('=== ORIGINAL INSTITUTIONAL ARCHIVE SOURCES ===');
    for (const { src } of scoredSources) {
      const url = src.archivedCopyUrl || src.url || '';
      const title = src.title || src.id;
      const refNum = ctx.citations?.register({
        id: src.id,
        kind: 'source',
        title,
        year: src.year || undefined,
        repository: src.repository || undefined,
        summary: src.reference || undefined,
        url: src.url || src.archivedCopyUrl || undefined,
        archivedCopyUrl: src.archivedCopyUrl || undefined,
      });
      lines.push(`- ${refNum ? `[ref:${refNum}] ` : ''}[SOURCE id=${src.id}] ${title} | repo=${src.repository || '-'} | ref=${src.reference || '-'} | year=${src.year || '-'}${url ? ` | url=${url}` : ''}`);
      if (previewItems.length < 6) {
        previewItems.push({
          kind: 'source',
          id: src.id,
          title,
          subtitle: [src.repository, src.year].filter(Boolean).join(' · ') || undefined,
          url: url || undefined,
        });
      }
      discoveredSources.push({ index: refNum, title, url: url || undefined, archivedCopyUrl: src.archivedCopyUrl || undefined, kind: 'source', id: src.id });
    }
  }

  if (artHits.length > 0) {
    lines.push('=== ARCHIVAL PLATES & ARTIFACTS ===');
    for (const h of artHits) {
      const art = ctx.allowed.artifactsById.get(h.id);
      if (!art) continue;
      const title = String(art.titleNl || art.title || art.id);
      const refNum = ctx.citations?.register({
        id: art.id,
        kind: 'artifact',
        title,
        year: art.date || art.year || undefined,
        repository: art.archiveSource || undefined,
        summary: String(art.summaryNl || art.summary || '').slice(0, 200) || undefined,
        url: art.sourceUrl || undefined,
        imageUrl: art.imageUrl || undefined,
        thumbnailUrl: art.imageUrl || undefined,
        artifactId: art.id,
      });
      lines.push(`- ${refNum ? `[ref:${refNum}] ` : ''}[ARTIFACT id=${art.id}] ${title} (${art.date || art.year || ''}, ${art.archiveSource || ''})${art.sourceUrl ? ` | url=${art.sourceUrl}` : ''}`);
      discoveredArtifacts.push({ id: art.id, title, url: art.sourceUrl || undefined, year: art.date || art.year });
    }
  }

  const total = chunks.length + pdfHits.length + scoredSources.length + artHits.length;
  const summary =
    ctx.lang === 'nl'
      ? `${chunks.length} passages · ${scoredSources.length} archiefbronnen · ${pdfHits.length} PDF-dossiers`
      : `${chunks.length} passages · ${scoredSources.length} archive sources · ${pdfHits.length} PDF dossiers`;

  return {
    resultForLlm: lines.join('\n').slice(0, 7500),
    count: total,
    summary,
    previewItems,
    discoveredSources,
    discoveredPeople: [],
    discoveredArtifacts,
  };
}

// ---------------------------------------------------------------------------
// Tool 5: get_place_history
// ---------------------------------------------------------------------------
async function execPlaceHistory(
  ctx: ToolExecutionContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const placeQuery = String(args.place || '').trim().slice(0, 200);
  const normPlace = normalizeText(placeQuery);
  const limit = Math.min(20, Math.max(5, Number(args.limit) || 12));

  if (!normPlace) {
    return {
      resultForLlm: 'PLACE_QUERY_EMPTY',
      count: 0,
      summary: ctx.lang === 'nl' ? 'Geen plaats opgegeven' : 'No place specified',
      previewItems: [],
      discoveredSources: [],
      discoveredPeople: [],
      discoveredArtifacts: [],
    };
  }

  const matchedPlaces = (ctx.filtered.places || []).filter((pl) =>
    normalizeText(`${pl.nameNl || ''} ${pl.name || ''} ${pl.regionNl || ''} ${pl.region || ''}`).includes(normPlace),
  );

  const matchedPeople = (ctx.filtered.people || [])
    .filter((p) => normalizeText(`${p.birthPlace || ''} ${p.deathPlace || ''}`).includes(normPlace))
    .slice(0, limit);

  const matchedStories = (ctx.filtered.stories || [])
    .filter((s) => normalizeText(`${s.place || ''} ${s.titleNl || ''} ${s.summaryNl || ''}`).includes(normPlace))
    .slice(0, 8);

  const matchedEvents = (ctx.filtered.events || [])
    .filter((e) => normalizeText(e.place || '').includes(normPlace))
    .slice(0, 10);

  const lines: string[] = [`PLACE_HISTORY("${placeQuery}"):`];
  const previewItems: ChatToolPreviewItem[] = [];
  const discoveredPeople: ChatPersonChip[] = [];
  const discoveredSources: ChatSourceChip[] = [];

  for (const pl of matchedPlaces.slice(0, 3)) {
    const name = String(pl.nameNl || pl.name || pl.id);
    const sum = String((ctx.lang === 'en' ? pl.summaryEn || pl.summaryNl : pl.summaryNl || pl.summary) || '').slice(0, 400);
    lines.push(`- [PLACE] ${name} (${pl.regionNl || ''}, ${pl.yearMin || '?'}–${pl.yearMax || '?'}): ${sum}`);
    previewItems.push({ kind: 'place', id: pl.id, title: name, subtitle: pl.regionNl || pl.countryNl || undefined });
    discoveredSources.push({ title: name, kind: 'place', id: pl.id });
  }

  if (matchedPeople.length > 0) {
    lines.push(`People connected to ${placeQuery} (${matchedPeople.length} shown):`);
    for (const p of matchedPeople) {
      const yrs = formatYears(p);
      lines.push(`  - [${p.id}] ${p.displayName} (${yrs || '?'}) | born=${p.birthPlace || '-'} | died=${p.isLiving ? 'living' : (p.deathPlace || '-')}`);
      discoveredPeople.push({ id: p.id, displayName: p.displayName || p.id, years: yrs || undefined, branch: p.branch });
      if (previewItems.length < 6) {
        previewItems.push({ kind: 'person', id: p.id, title: p.displayName || p.id, subtitle: yrs || undefined });
      }
    }
  }

  if (matchedStories.length > 0) {
    lines.push(`Stories in ${placeQuery}:`);
    for (const st of matchedStories) {
      const title = String(st.titleNl || st.title || st.id);
      lines.push(`  - (${st.yearLabel || st.year || '?'}) ${title}: ${String(st.summaryNl || st.summary || '').slice(0, 260)}`);
      discoveredSources.push({ title: `${st.year ? `${st.year} · ` : ''}${title}`, kind: 'story', id: st.id });
      if (previewItems.length < 6) {
        previewItems.push({ kind: 'story', id: st.id, title, subtitle: st.yearLabel || (st.year ? String(st.year) : undefined) });
      }
    }
  }

  if (matchedEvents.length > 0) {
    lines.push(`Events in ${placeQuery}:`);
    for (const ev of matchedEvents.slice(0, 8)) {
      lines.push(`  - ${ev.date || ev.year || '?'} (${ev.type || ''}): ${String(ev.titleNl || ev.title || ev.descriptionNl || '').slice(0, 200)}`);
    }
  }

  const total = matchedPlaces.length + matchedPeople.length + matchedStories.length + matchedEvents.length;
  const summary =
    ctx.lang === 'nl'
      ? `${matchedPeople.length} personen en ${matchedStories.length} verhalen in ${placeQuery}`
      : `${matchedPeople.length} people and ${matchedStories.length} stories in ${placeQuery}`;

  return {
    resultForLlm: lines.join('\n').slice(0, 7500),
    count: total,
    summary,
    previewItems,
    discoveredSources,
    discoveredPeople: discoveredPeople.slice(0, 10),
    discoveredArtifacts: [],
  };
}

// ---------------------------------------------------------------------------
// Tool 6: read_document_content (NEW — strictly scoped full document reader)
// ---------------------------------------------------------------------------
function stripHtmlToPlainText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote|section)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function execReadDocument(
  ctx: ToolExecutionContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const MAX_CHARS = 8000;
  const offset = Math.max(0, Number(args.offset) || 0);
  const sourceId = String(args.source_id || '').trim();
  const artifactId = String(args.artifact_id || '').trim();
  const storyId = String(args.story_id || '').trim();
  const chapterId = String(args.chapter_id || '').trim();
  const docTitle = String(args.doc_title || '').trim();
  const rawUrl = String(args.url || '').trim();

  const slicePaged = (fullText: string, header: string) => {
    const totalLen = fullText.length;
    const chunk = fullText.slice(offset, offset + MAX_CHARS);
    const hasMore = offset + MAX_CHARS < totalLen;
    return {
      text: `${header}\n[chars ${offset}..${offset + chunk.length} of ${totalLen}${hasMore ? `, next_offset=${offset + MAX_CHARS}` : ', END'}]\n\n${chunk}`,
      totalLen,
    };
  };

  // 1. Story full body (strictly from allowed.storiesById)
  if (storyId) {
    const st = ctx.allowed.storiesById.get(storyId);
    if (!st) {
      return {
        resultForLlm: `STORY_NOT_FOUND("${storyId}") within authorized branches.`,
        count: 0,
        summary: ctx.lang === 'nl' ? 'Verhaal niet gevonden' : 'Story not found',
        previewItems: [],
        discoveredSources: [],
        discoveredPeople: [],
        discoveredArtifacts: [],
      };
    }
    const title = String((ctx.lang === 'en' ? st.titleEn || st.titleNl : st.titleNl || st.title) || st.id);
    const body = String((ctx.lang === 'en' ? st.bodyEn || st.bodyNl || st.summaryEn : st.bodyNl || st.body || st.summaryNl) || '');
    const paged = slicePaged(body, `STORY [${st.id}]: ${title} (${st.yearLabel || st.year || ''}) | Place: ${st.place || '-'} | Source: ${st.sourceCitation || '-'}`);
    return {
      resultForLlm: paged.text,
      count: 1,
      summary: ctx.lang === 'nl' ? `Verhaal “${title}” gelezen` : `Read story “${title}”`,
      previewItems: [{ kind: 'story', id: st.id, title, subtitle: st.yearLabel || (st.year ? String(st.year) : undefined) }],
      discoveredSources: [{ title, kind: 'story', id: st.id }],
      discoveredPeople: [],
      discoveredArtifacts: [],
    };
  }

  // 2. Chronicle chapter full text (strictly from allowed.chaptersById)
  if (chapterId) {
    const ch = ctx.allowed.chaptersById.get(chapterId);
    if (!ch) {
      return {
        resultForLlm: `CHAPTER_NOT_FOUND("${chapterId}") within authorized branches.`,
        count: 0,
        summary: ctx.lang === 'nl' ? 'Hoofdstuk niet gevonden' : 'Chapter not found',
        previewItems: [],
        discoveredSources: [],
        discoveredPeople: [],
        discoveredArtifacts: [],
      };
    }
    const title = String((ctx.lang === 'en' ? ch.titleEn || ch.titleNl : ch.titleNl || ch.title) || ch.id);
    const paras = (ctx.lang === 'en' ? ch.paragraphsEn || ch.paragraphsNl : ch.paragraphsNl || ch.paragraphs) || [];
    const body = [ch.epigraphNl || ch.epigraph || '', ...paras].filter(Boolean).join('\n\n');
    const paged = slicePaged(body, `CHAPTER [${ch.id}]: ${title} (${ch.years || ''})`);
    return {
      resultForLlm: paged.text,
      count: 1,
      summary: ctx.lang === 'nl' ? `Kroniekhoofdstuk “${title}” gelezen` : `Read chapter “${title}”`,
      previewItems: [{ kind: 'document', id: ch.id, title, subtitle: ch.years || undefined }],
      discoveredSources: [{ title, kind: 'story', id: ch.id }],
      discoveredPeople: [],
      discoveredArtifacts: [],
    };
  }

  // 3. Artifact full parsed text & callouts (strictly from allowed.artifactsById)
  if (artifactId) {
    const art = ctx.allowed.artifactsById.get(artifactId);
    if (!art) {
      return {
        resultForLlm: `ARTIFACT_NOT_FOUND("${artifactId}") within authorized branches.`,
        count: 0,
        summary: ctx.lang === 'nl' ? 'Archiefstuk niet gevonden' : 'Artifact not found',
        previewItems: [],
        discoveredSources: [],
        discoveredPeople: [],
        discoveredArtifacts: [],
      };
    }
    const title = String((ctx.lang === 'en' ? art.titleEn || art.titleNl : art.titleNl || art.title) || art.id);
    const fullText = [
      art.summaryNl || art.summary || '',
      art.parsedTextNl || art.parsedTextEn || '',
    ].filter(Boolean).join('\n\n');
    const paged = slicePaged(fullText || title, `ARTIFACT [${art.id}]: ${title} (${art.date || art.year || ''}, ${art.archiveSource || ''})`);
    return {
      resultForLlm: paged.text,
      count: 1,
      summary: ctx.lang === 'nl' ? `Archiefstuk “${title}” gelezen` : `Read artifact “${title}”`,
      previewItems: [{ kind: 'artifact', id: art.id, title, subtitle: String(art.date || art.year || '') || undefined, url: art.sourceUrl || undefined }],
      discoveredSources: [],
      discoveredPeople: [],
      discoveredArtifacts: [{ id: art.id, title, url: art.sourceUrl || undefined, year: art.date || art.year }],
    };
  }

  // 4. Institutional source / archived HTML copy (strictly validated against filtered.sources!)
  if (sourceId || rawUrl.startsWith('/sources/')) {
    let matchedSource: ArchiveSource | undefined;
    if (sourceId) {
      matchedSource = ctx.sourcesById.get(sourceId);
    } else if (rawUrl.startsWith('/sources/')) {
      // STRICT BRANCH ISOLATION: ONLY allow reading a /sources/*.html file referenced by an authorized source!
      matchedSource = (ctx.filtered.sources || []).find(
        (s) => s.archivedCopyUrl === rawUrl || s.url === rawUrl,
      );
    }
    if (!matchedSource) {
      return {
        resultForLlm: `SOURCE_NOT_FOUND("${sourceId || rawUrl}") within authorized branches.`,
        count: 0,
        summary: ctx.lang === 'nl' ? 'Brondocument niet gevonden' : 'Source document not found',
        previewItems: [],
        discoveredSources: [],
        discoveredPeople: [],
        discoveredArtifacts: [],
      };
    }
    const title = matchedSource.title || matchedSource.id;
    const copyUrl = matchedSource.archivedCopyUrl || (matchedSource.url?.startsWith('/sources/') ? matchedSource.url : '');
    let extracted = `Title: ${title}\nRepository: ${matchedSource.repository || '-'}\nReference: ${matchedSource.reference || '-'}\nYear: ${matchedSource.year || '-'}\nURL: ${matchedSource.url || '-'}`;

    if (copyUrl && copyUrl.startsWith('/sources/') && copyUrl.endsWith('.html')) {
      try {
        const assetRes = await ctx.env.ASSETS.fetch(new Request(`${ctx.origin}${copyUrl}`));
        if (assetRes.ok) {
          const html = await assetRes.text();
          const plain = stripHtmlToPlainText(html);
          if (plain) extracted += `\n\n--- ARCHIVED COPY (${copyUrl}) ---\n${plain}`;
        }
      } catch (err) {
        console.error('read_document_content asset fetch warning:', err);
      }
    }

    const paged = slicePaged(extracted, `SOURCE [${matchedSource.id}]: ${title}`);
    return {
      resultForLlm: paged.text,
      count: 1,
      summary: ctx.lang === 'nl' ? `Brondocument “${title.slice(0, 48)}” gelezen` : `Read source “${title.slice(0, 48)}”`,
      previewItems: [{ kind: 'source', id: matchedSource.id, title, subtitle: matchedSource.repository || undefined, url: copyUrl || matchedSource.url || undefined }],
      discoveredSources: [{ title, url: copyUrl || matchedSource.url || undefined, kind: 'source', id: matchedSource.id }],
      discoveredPeople: [],
      discoveredArtifacts: [],
    };
  }

  // 5. Full D1 transcribed document chunks (strictly scoped by tree_scope IN allowedTrees!)
  if (docTitle) {
    const scopes = Array.from(new Set(ctx.allowedTrees));
    if (scopes.length === 0) {
      return {
        resultForLlm: 'NO_AUTHORIZED_SCOPES',
        count: 0,
        summary: ctx.lang === 'nl' ? 'Document niet toegankelijk' : 'Document not accessible',
        previewItems: [],
        discoveredSources: [],
        discoveredPeople: [],
        discoveredArtifacts: [],
      };
    }
    const placeholders = scopes.map(() => '?').join(',');
    const pageOffset = Math.max(0, Math.floor(offset / MAX_CHARS) * 6);
    try {
      const res = await ctx.env.DB.prepare(
        `SELECT chunk_id, doc_title, tree_scope, doc_url, content
         FROM archive_chunks
         WHERE LOWER(doc_title) LIKE ? AND tree_scope IN (${placeholders})
         ORDER BY id ASC
         LIMIT 6 OFFSET ?`,
      )
        .bind(`%${docTitle.toLowerCase()}%`, ...scopes, pageOffset)
        .all<{ chunk_id: string; doc_title: string; tree_scope: string; doc_url: string; content: string }>();
      const rows = res.results || [];
      if (rows.length === 0) {
        return {
          resultForLlm: `TRANSCRIPT_NOT_FOUND("${docTitle}") within authorized branches.`,
          count: 0,
          summary: ctx.lang === 'nl' ? 'Transcriptie niet gevonden' : 'Transcript not found',
          previewItems: [],
          discoveredSources: [],
          discoveredPeople: [],
          discoveredArtifacts: [],
        };
      }
      const combined = rows.map((r) => `[${r.chunk_id}] ${r.doc_title}\n${r.content}`).join('\n\n---\n\n');
      const title = rows[0]!.doc_title;
      const url = rows[0]!.doc_url || undefined;
      return {
        resultForLlm: combined.slice(0, MAX_CHARS),
        count: rows.length,
        summary: ctx.lang === 'nl' ? `${rows.length} fragmenten uit “${title.slice(0, 44)}” gelezen` : `Read ${rows.length} sections of “${title.slice(0, 44)}”`,
        previewItems: [{ kind: 'document', title, subtitle: rows[0]!.tree_scope, url }],
        discoveredSources: [{ title, url, kind: 'document' }],
        discoveredPeople: [],
        discoveredArtifacts: [],
      };
    } catch (err) {
      console.error('read_document_content D1 error:', err);
    }
  }

  return {
    resultForLlm: 'Provide one of: source_id, artifact_id, story_id, chapter_id, doc_title, or url (/sources/*.html).',
    count: 0,
    summary: ctx.lang === 'nl' ? 'Geen document opgegeven' : 'No document specified',
    previewItems: [],
    discoveredSources: [],
    discoveredPeople: [],
    discoveredArtifacts: [],
  };
}

// ---------------------------------------------------------------------------
// Tool 7: query_family_tree (NEW — exact structured analytical queries)
// ---------------------------------------------------------------------------
async function execQueryFamilyTree(
  ctx: ToolExecutionContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const qType = String(args.query_type || 'people_filter').toLowerCase();
  const limit = Math.min(60, Math.max(5, Number(args.limit) || 25));

  if (qType === 'summary') {
    const byBranch: Record<string, number> = {};
    for (const p of ctx.filtered.people || []) {
      const b = p.branch || 'unknown';
      byBranch[b] = (byBranch[b] || 0) + 1;
    }
    const years = (ctx.filtered.people || [])
      .map((p) => p.birthYear)
      .filter((y): y is number => typeof y === 'number' && y > 1000);
    const earliest = years.length ? Math.min(...years) : '?';
    const lines = [
      `ARCHIVE_SUMMARY (strictly authorized branches: ${ctx.allowedTrees.join(', ')}):`,
      `- People: ${(ctx.filtered.people || []).length} (earliest birth year: ${earliest})`,
      `- By branch: ${Object.entries(byBranch).map(([k, v]) => `${k}=${v}`).join(', ')}`,
      `- Stories: ${(ctx.filtered.stories || []).length}`,
      `- Events: ${(ctx.filtered.events || []).length}`,
      `- Places: ${(ctx.filtered.places || []).length}`,
      `- Artifacts: ${(ctx.filtered.artifacts || []).length}`,
      `- Institutional sources: ${(ctx.filtered.sources || []).length}`,
      `- Chronicle chapters: ${(ctx.filtered.chapters || []).length}`,
      `- PDF dossiers: ${(ctx.filtered.pdfDossiers || []).length}`,
    ];
    return {
      resultForLlm: lines.join('\n'),
      count: (ctx.filtered.people || []).length,
      summary:
        ctx.lang === 'nl'
          ? `${(ctx.filtered.people || []).length} personen in ${Object.keys(byBranch).length} takken`
          : `${(ctx.filtered.people || []).length} people across ${Object.keys(byBranch).length} branches`,
      previewItems: [],
      discoveredSources: [],
      discoveredPeople: [],
      discoveredArtifacts: [],
    };
  }

  if (qType === 'chapters') {
    const chapters = ctx.filtered.chapters || [];
    const lines = [
      `CHRONICLE_CHAPTERS (${chapters.length}):`,
      ...chapters.map(
        (ch) =>
          `- [${ch.id}] ${ch.titleNl || ch.title} (${ch.years || ''}) | ${ch.familyLabelNl || ch.familyLabel || ''} | ${(ch.epigraphNl || ch.epigraph || '').slice(0, 180)}`,
      ),
    ];
    return {
      resultForLlm: lines.join('\n'),
      count: chapters.length,
      summary: ctx.lang === 'nl' ? `${chapters.length} kroniekhoofdstukken gevonden` : `${chapters.length} chronicle chapters found`,
      previewItems: chapters.slice(0, 6).map((ch) => ({
        kind: 'document' as const,
        id: ch.id,
        title: String(ch.titleNl || ch.title || ch.id),
        subtitle: ch.years || undefined,
      })),
      discoveredSources: [],
      discoveredPeople: [],
      discoveredArtifacts: [],
    };
  }

  if (qType === 'places_summary') {
    const places = [...(ctx.filtered.places || [])]
      .sort((a, b) => (b.personIds?.length || 0) - (a.personIds?.length || 0))
      .slice(0, limit);
    const lines = [
      `TOP_PLACES (${places.length} of ${(ctx.filtered.places || []).length}):`,
      ...places.map(
        (pl) =>
          `- [${pl.id}] ${pl.nameNl || pl.name} (${pl.regionNl || pl.countryNl || ''}): ${pl.personIds?.length || 0} people, ${pl.eventIds?.length || 0} events (${pl.yearMin || '?'}–${pl.yearMax || '?'})`,
      ),
    ];
    return {
      resultForLlm: lines.join('\n'),
      count: places.length,
      summary: ctx.lang === 'nl' ? `${places.length} plaatsen geanalyseerd` : `${places.length} places analyzed`,
      previewItems: places.slice(0, 6).map((pl) => ({
        kind: 'place' as const,
        id: pl.id,
        title: String(pl.nameNl || pl.name || pl.id),
        subtitle: `${pl.personIds?.length || 0} ${ctx.lang === 'nl' ? 'personen' : 'people'}`,
      })),
      discoveredSources: [],
      discoveredPeople: [],
      discoveredArtifacts: [],
    };
  }

  // Default: `people_filter`
  const branch = typeof args.branch === 'string' ? args.branch.trim().toLowerCase() : '';
  const surname = typeof args.surname === 'string' ? normalizeText(args.surname) : '';
  const occupation = typeof args.occupation === 'string' ? normalizeText(args.occupation) : '';
  const place = typeof args.place === 'string' ? normalizeText(args.place) : '';
  const birthYearFrom = typeof args.birthYearFrom === 'number' ? args.birthYearFrom : null;
  const birthYearTo = typeof args.birthYearTo === 'number' ? args.birthYearTo : null;
  const deathYearFrom = typeof args.deathYearFrom === 'number' ? args.deathYearFrom : null;
  const deathYearTo = typeof args.deathYearTo === 'number' ? args.deathYearTo : null;
  const hasFormerSpouse = typeof args.hasFormerSpouse === 'boolean' ? args.hasFormerSpouse : null;
  const isLiving = typeof args.isLiving === 'boolean' ? args.isLiving : null;
  const hasPortrait = typeof args.hasPortrait === 'boolean' ? args.hasPortrait : null;

  const matched = (ctx.filtered.people || []).filter((p) => {
    if (branch && !(p.branch || '').toLowerCase().includes(branch)) return false;
    if (surname && !normalizeText(`${p.lastName || ''} ${p.displayName || ''}`).includes(surname)) return false;
    if (occupation && !normalizeText(`${p.occupationNl || ''} ${p.occupation || ''} ${p.occupationEn || ''} ${p.bioNl || ''}`).includes(occupation)) return false;
    if (place && !normalizeText(`${p.birthPlace || ''} ${p.deathPlace || ''}`).includes(place)) return false;
    if (birthYearFrom !== null && (typeof p.birthYear !== 'number' || p.birthYear < birthYearFrom)) return false;
    if (birthYearTo !== null && (typeof p.birthYear !== 'number' || p.birthYear > birthYearTo)) return false;
    if (deathYearFrom !== null && (typeof p.deathYear !== 'number' || p.deathYear < deathYearFrom)) return false;
    if (deathYearTo !== null && (typeof p.deathYear !== 'number' || p.deathYear > deathYearTo)) return false;
    if (hasFormerSpouse !== null) {
      const hasFs = Array.isArray(p.formerSpouseIds) && p.formerSpouseIds.length > 0;
      if (hasFs !== hasFormerSpouse) return false;
    }
    if (isLiving !== null && Boolean(p.isLiving) !== isLiving) return false;
    if (hasPortrait !== null && Boolean(p.portrait) !== hasPortrait) return false;
    return true;
  });

  matched.sort((a, b) => (a.birthYear ?? 9999) - (b.birthYear ?? 9999));
  const shown = matched.slice(0, limit);

  const lines = [
    `PEOPLE_FILTER_RESULT: total_exact_matches=${matched.length} (showing ${shown.length})`,
    ...shown.map((p) => {
      const yrs = formatYears(p);
      const fs =
        Array.isArray(p.formerSpouseIds) && p.formerSpouseIds.length > 0
          ? ` | formerSpouses=${p.formerSpouseIds.map((id) => ctx.allowed.peopleById.get(id)?.displayName || id).join(', ')}`
          : '';
      return `- [${p.id}] ${p.displayName} (${yrs || '?'}) | branch=${p.branch || '-'} | birthPlace=${p.birthPlace || '-'} | occ=${p.occupationNl || p.occupation || '-'}${fs}`;
    }),
  ];

  const previewItems: ChatToolPreviewItem[] = shown.slice(0, 6).map((p) => ({
    kind: 'person',
    id: p.id,
    title: p.displayName || p.id,
    subtitle: [formatYears(p), p.birthPlace].filter(Boolean).join(' · ') || undefined,
  }));

  const discoveredPeople: ChatPersonChip[] = shown.slice(0, 10).map((p) => ({
    id: p.id,
    displayName: p.displayName || p.id,
    years: formatYears(p) || undefined,
    branch: p.branch,
  }));

  return {
    resultForLlm: lines.join('\n').slice(0, 7500),
    count: matched.length,
    summary:
      ctx.lang === 'nl'
        ? `${matched.length} ${matched.length === 1 ? 'persoon' : 'personen'} gevonden`
        : `${matched.length} ${matched.length === 1 ? 'person' : 'people'} found`,
    previewItems,
    discoveredSources: [],
    discoveredPeople,
    discoveredArtifacts: [],
  };
}

// ---------------------------------------------------------------------------
// Tool 8: submit_archive_suggestion (queues family suggestion in Admin Review Inbox)
// ---------------------------------------------------------------------------
async function execSubmitArchiveSuggestion(
  ctx: ToolExecutionContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  if (!ctx.viewerEmail) {
    return {
      resultForLlm: 'ERROR: Viewer identity unavailable for submitting suggestions.',
      count: 0,
      summary: ctx.lang === 'nl' ? 'Kon suggestie niet opslaan' : 'Could not save suggestion',
      previewItems: [],
      discoveredSources: [],
      discoveredPeople: [],
      discoveredArtifacts: [],
    };
  }

  const personIdRaw = String(args.person_id || '').trim();
  const personNameRaw = String(args.person_name || '').trim();
  const matchedPerson = personIdRaw
    ? resolvePersonInAllowed(ctx, personIdRaw, true)
    : personNameRaw
      ? resolvePersonInAllowed(ctx, personNameRaw, false)
      : null;

  const allowedSet = new Set<string>(ctx.allowedTrees);
  let treeScope = String(args.tree_scope || '').trim();
  if (!treeScope || !allowedSet.has(treeScope)) {
    const personScope = matchedPerson ? branchToTreeScope(matchedPerson.branch, ctx.filtered.config) : null;
    if (personScope && personScope !== 'core' && allowedSet.has(personScope)) {
      treeScope = personScope;
    } else {
      treeScope = ctx.allowedTrees[0] || '';
    }
  }

  const title = String(args.title || '').trim().slice(0, 180);
  const summaryText = String(args.summary || '').trim().slice(0, 4000);
  const category = String(args.category || 'correction').trim();
  const attachmentId = String(args.attachment_id || '').trim();
  const sourceContext = String(args.source_context || '').trim();
  const proposedChanges =
    args.proposed_changes && typeof args.proposed_changes === 'object' && !Array.isArray(args.proposed_changes)
      ? (args.proposed_changes as Record<string, unknown>)
      : {};

  const res = await createContributionRecord(
    ctx.env.DB,
    {
      email: ctx.viewerEmail,
      name: ctx.viewerName || ctx.viewerEmail,
      role: ctx.viewerRole || 'member',
      allowedTrees: ctx.allowedTrees,
    },
    {
      category,
      treeScope,
      personId: matchedPerson?.id || '',
      personName: matchedPerson?.displayName || personNameRaw,
      title,
      summary: summaryText,
      proposedChanges,
      sourceContext,
      attachmentId,
      via: 'archivist',
      conversationId: ctx.conversationId || '',
    },
  );

  if (!res.ok) {
    return {
      resultForLlm: `SUGGESTION_FAILED: ${res.error}`,
      count: 0,
      summary: ctx.lang === 'nl' ? 'Kon suggestie niet vastleggen' : 'Could not record suggestion',
      previewItems: [],
      discoveredSources: [],
      discoveredPeople: [],
      discoveredArtifacts: [],
    };
  }

  const cid = String(res.contribution.id || '');
  return {
    resultForLlm: `SUGGESTION_QUEUED [id=${cid}, status=pending, tree_scope=${treeScope}]: "${title}". Tell the user warmly that their suggestion has been recorded in the administrator's review inbox (pending administrator approval) — NEVER claim the live archive has already been modified!`,
    count: 1,
    summary:
      ctx.lang === 'nl'
        ? `Opgeslagen voor beoordeling: “${title}”`
        : `Saved for review: “${title}”`,
    previewItems: [
      {
        kind: 'document',
        id: cid,
        title,
        subtitle:
          ctx.lang === 'nl'
            ? 'In afwachting van goedkeuring door de beheerder'
            : 'Pending administrator approval',
      },
    ],
    discoveredSources: [],
    discoveredPeople: matchedPerson
      ? [{ id: matchedPerson.id, displayName: matchedPerson.displayName || matchedPerson.id, years: formatYears(matchedPerson) || undefined, branch: matchedPerson.branch }]
      : [],
    discoveredArtifacts: [],
  };
}

export async function executeGenealogyTool(
  ctx: ToolExecutionContext,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  switch (name) {
    case 'hybrid_search_archive':
      return execHybridSearch(ctx, args);
    case 'get_person_dossier':
      return execPersonDossier(ctx, args);
    case 'trace_lineage':
      return execTraceLineage(ctx, args);
    case 'search_sources_and_documents':
      return execSearchSources(ctx, args);
    case 'read_document_content':
      return execReadDocument(ctx, args);
    case 'query_family_tree':
      return execQueryFamilyTree(ctx, args);
    case 'get_place_history':
      return execPlaceHistory(ctx, args);
    case 'submit_archive_suggestion':
      return execSubmitArchiveSuggestion(ctx, args);
    default:
      return {
        resultForLlm: `UNKNOWN_TOOL("${name}")`,
        count: 0,
        summary: ctx.lang === 'nl' ? 'Onbekende archieftool' : 'Unknown archive tool',
        previewItems: [],
        discoveredSources: [],
        discoveredPeople: [],
        discoveredArtifacts: [],
      };
  }
}

// ---------------------------------------------------------------------------
// Tool Schemas (Anthropic & Gemini)
// ---------------------------------------------------------------------------
export const ANTHROPIC_TOOLS = [
  {
    name: 'hybrid_search_archive',
    description:
      'Hybrid semantic vector + BM25 + D1 FTS5 search across the authorized family archive (people, stories, places, artifacts, chronicle chapters, PDF dossiers, and transcribed documents). Supports optional kind, branch, and year range filters.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query (names, topics, places, years, events)' },
        types: {
          type: 'array',
          items: { type: 'string', enum: ['person', 'story', 'place', 'artifact', 'chapter', 'document'] },
          description: 'Optional filter to specific entity types',
        },
        kind: { type: 'string', enum: ['person', 'story', 'place', 'artifact', 'chapter', 'document'], description: 'Optional single entity kind filter' },
        branch: { type: 'string', description: 'Optional branch filter (e.g. van-der-meer, de-vries, bakker, jansen)' },
        yearFrom: { type: 'integer', description: 'Optional earliest year filter' },
        yearTo: { type: 'integer', description: 'Optional latest year filter' },
        limit: { type: 'integer', description: 'Max entities to return (default 10, max 16)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_person_dossier',
    description:
      'Retrieve the complete verified dossier of a specific person: biography, dates, places, occupation, parents, spouses, former spouses, children, siblings, life events, linked stories, artifacts, and institutional sources (with source_id & archivedCopyUrl for reading full documents).',
    input_schema: {
      type: 'object',
      properties: {
        person_id: { type: 'string', description: 'Exact person ID if known (e.g. "hendrik-van-der-meer")' },
        name: { type: 'string', description: 'Person full name if ID is not yet known' },
      },
    },
  },
  {
    name: 'trace_lineage',
    description:
      'Trace the exact kinship path between two people (shortest path up to 16 hops), OR list ancestors/descendants of a single person up to 16 generations.',
    input_schema: {
      type: 'object',
      properties: {
        from_person: { type: 'string', description: 'Starting person ID or full name' },
        to_person: { type: 'string', description: 'Optional target person ID or full name to compute exact kinship path' },
        direction: { type: 'string', enum: ['ancestors', 'descendants', 'both'], description: 'Used when to_person is omitted (default ancestors)' },
        max_generations: { type: 'integer', description: 'Max generations to walk (default 6, max 16)' },
      },
      required: ['from_person'],
    },
  },
  {
    name: 'search_sources_and_documents',
    description:
      'Deep search across institutional sources, PDF dossiers, artifacts, and transcribed documents and audio (D1 FTS5). Returns IDs & titles you can pass to read_document_content.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keywords, document title, archive name, or verbatim phrase' },
        limit: { type: 'integer', description: 'Max passages to return (default 8, max 12)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'read_document_content',
    description:
      'Read the full text content (up to 8,000 chars per call, with offset pagination) of an archived HTML institutional source (source_id or /sources/*.html url), an artifact transcription (artifact_id), a full story body (story_id), a chronicle chapter (chapter_id), or a multi-chunk D1 transcript (doc_title).',
    input_schema: {
      type: 'object',
      properties: {
        source_id: { type: 'string', description: 'Institutional source ID (e.g. from get_person_dossier or search_sources_and_documents)' },
        artifact_id: { type: 'string', description: 'Artifact ID to read full parsedText & summary' },
        story_id: { type: 'string', description: 'Story ID to read full story body' },
        chapter_id: { type: 'string', description: 'Chronicle chapter ID to read full chapter text' },
        doc_title: { type: 'string', description: 'Title (or substring) of a transcribed PDF/book/audio doc in D1' },
        url: { type: 'string', description: 'Archived local copy path (e.g. /sources/src-....html)' },
        offset: { type: 'integer', description: 'Character offset for reading further pages (default 0)' },
      },
    },
  },
  {
    name: 'query_family_tree',
    description:
      'Run exact structured analytical queries over the authorized family tree: counts per branch ("summary"), list all chronicle chapters ("chapters"), top places ("places_summary"), or filter people by branch, surname, occupation, place, birth/death year range, former spouses/divorces, living status, or portrait presence ("people_filter").',
    input_schema: {
      type: 'object',
      properties: {
        query_type: { type: 'string', enum: ['summary', 'people_filter', 'chapters', 'places_summary'], description: 'Type of structured query (default people_filter)' },
        branch: { type: 'string', description: 'Filter by branch name' },
        surname: { type: 'string', description: 'Filter by surname' },
        occupation: { type: 'string', description: 'Filter by occupation keyword (e.g. bakker, predikant, kunsthandelaar)' },
        place: { type: 'string', description: 'Filter by birth or death place' },
        birthYearFrom: { type: 'integer', description: 'Minimum birth year' },
        birthYearTo: { type: 'integer', description: 'Maximum birth year (e.g. 1750 for everyone born before 1750)' },
        deathYearFrom: { type: 'integer', description: 'Minimum death year' },
        deathYearTo: { type: 'integer', description: 'Maximum death year' },
        hasFormerSpouse: { type: 'boolean', description: 'True to find people with an earlier marriage / divorce' },
        isLiving: { type: 'boolean', description: 'Filter living vs deceased' },
        hasPortrait: { type: 'boolean', description: 'Filter people with/without verified portrait' },
        limit: { type: 'integer', description: 'Max rows to return (default 25, max 60)' },
      },
    },
  },
  {
    name: 'get_place_history',
    description:
      'Retrieve all authorized family history tied to a city, town, or region: place summary, people born/died there, stories, and events.',
    input_schema: {
      type: 'object',
      properties: {
        place: { type: 'string', description: 'City, village, or region name (e.g. "Haarlem", "Delft", "Zwolle")' },
        limit: { type: 'integer', description: 'Max people to list (default 12, max 20)' },
      },
      required: ['place'],
    },
  },
  {
    name: 'submit_archive_suggestion',
    description:
      'Queue a family member’s correction, new fact, memory, new relative, or uploaded photo/document into the admin review inbox (status=pending). NEVER modifies the live archive directly.',
    input_schema: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          enum: ['correction', 'new_fact', 'new_story', 'new_person', 'document', 'photo', 'other'],
          description: 'Type of contribution',
        },
        title: { type: 'string', description: 'Clear concise title for the admin review card' },
        summary: { type: 'string', description: 'Detailed description of the correction, memory, or document contents' },
        tree_scope: { type: 'string', description: 'Authorized tree scope (van-der-meer, de-vries, bakker, jansen)' },
        person_id: { type: 'string', description: 'Optional exact person ID if about an existing person' },
        person_name: { type: 'string', description: 'Optional person name' },
        proposed_changes: { type: 'object', description: 'Optional structured key-value fields proposed (e.g. birthDate, deathPlace, spouseName)' },
        source_context: { type: 'string', description: 'Optional source or family memory provenance' },
        attachment_id: { type: 'string', description: 'Optional verified attachmentId uploaded by the user in this message' },
      },
      required: ['category', 'title', 'summary'],
    },
  },
];

export const GEMINI_TOOL_DECLARATIONS = [
  {
    functionDeclarations: [
      {
        name: 'hybrid_search_archive',
        description:
          'Hybrid semantic vector + BM25 + D1 FTS5 search across the authorized family archive (people, stories, places, artifacts, chapters, PDF dossiers, and transcribed documents).',
        parameters: {
          type: 'OBJECT',
          properties: {
            query: { type: 'STRING', description: 'Search query (names, topics, places, years, events)' },
            types: {
              type: 'ARRAY',
              items: { type: 'STRING' },
              description: 'Optional filter: person, story, place, artifact, chapter, document',
            },
            kind: { type: 'STRING', description: 'Optional single kind filter' },
            branch: { type: 'STRING', description: 'Optional branch filter' },
            yearFrom: { type: 'INTEGER', description: 'Optional earliest year' },
            yearTo: { type: 'INTEGER', description: 'Optional latest year' },
            limit: { type: 'INTEGER', description: 'Max entities to return (default 10)' },
          },
          required: ['query'],
        },
      },
      {
        name: 'get_person_dossier',
        description:
          'Retrieve the complete verified dossier of a specific person: bio, dates, places, occupation, parents, spouses, former spouses, children, siblings, events, linked stories, artifacts, and sources.',
        parameters: {
          type: 'OBJECT',
          properties: {
            person_id: { type: 'STRING', description: 'Exact person ID if known' },
            name: { type: 'STRING', description: 'Person full name if ID is not known' },
          },
        },
      },
      {
        name: 'trace_lineage',
        description:
          'Trace the exact kinship path between two people (up to 16 hops), or list ancestors/descendants of one person up to 16 generations.',
        parameters: {
          type: 'OBJECT',
          properties: {
            from_person: { type: 'STRING', description: 'Starting person ID or full name' },
            to_person: { type: 'STRING', description: 'Optional target person ID or full name' },
            direction: { type: 'STRING', description: 'ancestors, descendants, or both' },
            max_generations: { type: 'INTEGER', description: 'Max generations (default 6, max 16)' },
          },
          required: ['from_person'],
        },
      },
      {
        name: 'search_sources_and_documents',
        description:
          'Deep search across institutional sources, PDF dossiers, artifacts, and transcribed documents and audio (D1 FTS5).',
        parameters: {
          type: 'OBJECT',
          properties: {
            query: { type: 'STRING', description: 'Keywords, document title, archive name, or phrase' },
            limit: { type: 'INTEGER', description: 'Max passages to return (default 8)' },
          },
          required: ['query'],
        },
      },
      {
        name: 'read_document_content',
        description:
          'Read the full text (up to 8,000 chars per call, with offset pagination) of an archived HTML source, artifact transcription, story body, chronicle chapter, or D1 transcribed document.',
        parameters: {
          type: 'OBJECT',
          properties: {
            source_id: { type: 'STRING', description: 'Institutional source ID' },
            artifact_id: { type: 'STRING', description: 'Artifact ID' },
            story_id: { type: 'STRING', description: 'Story ID' },
            chapter_id: { type: 'STRING', description: 'Chronicle chapter ID' },
            doc_title: { type: 'STRING', description: 'Transcribed D1 document title' },
            url: { type: 'STRING', description: 'Archived local copy path (/sources/*.html)' },
            offset: { type: 'INTEGER', description: 'Character offset for pagination (default 0)' },
          },
        },
      },
      {
        name: 'query_family_tree',
        description:
          'Run exact structured analytical queries over the authorized family tree (summary counts, chronicle chapters, top places, or filter people by branch, surname, occupation, place, birth/death year range, former spouses, living status, portrait).',
        parameters: {
          type: 'OBJECT',
          properties: {
            query_type: { type: 'STRING', description: 'summary, people_filter, chapters, or places_summary' },
            branch: { type: 'STRING', description: 'Branch filter' },
            surname: { type: 'STRING', description: 'Surname filter' },
            occupation: { type: 'STRING', description: 'Occupation keyword' },
            place: { type: 'STRING', description: 'Birth or death place' },
            birthYearFrom: { type: 'INTEGER', description: 'Min birth year' },
            birthYearTo: { type: 'INTEGER', description: 'Max birth year' },
            deathYearFrom: { type: 'INTEGER', description: 'Min death year' },
            deathYearTo: { type: 'INTEGER', description: 'Max death year' },
            hasFormerSpouse: { type: 'BOOLEAN', description: 'Filter people with earlier marriages / divorces' },
            isLiving: { type: 'BOOLEAN', description: 'Filter living vs deceased' },
            hasPortrait: { type: 'BOOLEAN', description: 'Filter portrait presence' },
            limit: { type: 'INTEGER', description: 'Max rows (default 25, max 60)' },
          },
        },
      },
      {
        name: 'get_place_history',
        description:
          'Retrieve all authorized family history tied to a city, village, or region (people, stories, events).',
        parameters: {
          type: 'OBJECT',
          properties: {
            place: { type: 'STRING', description: 'City, village, or region name' },
            limit: { type: 'INTEGER', description: 'Max people to list (default 12)' },
          },
          required: ['place'],
        },
      },
      {
        name: 'submit_archive_suggestion',
        description:
          'Queue a family member’s correction, new fact, memory, new relative, or uploaded photo/document into the admin review inbox (status=pending).',
        parameters: {
          type: 'OBJECT',
          properties: {
            category: { type: 'STRING', description: 'correction, new_fact, new_story, new_person, document, photo, or other' },
            title: { type: 'STRING', description: 'Clear concise title for the admin review card' },
            summary: { type: 'STRING', description: 'Detailed description of the correction, memory, or document' },
            tree_scope: { type: 'STRING', description: 'Authorized tree scope' },
            person_id: { type: 'STRING', description: 'Optional exact person ID' },
            person_name: { type: 'STRING', description: 'Optional person name' },
            source_context: { type: 'STRING', description: 'Optional provenance / family context' },
            attachment_id: { type: 'STRING', description: 'Optional attachmentId uploaded by the user' },
          },
          required: ['category', 'title', 'summary'],
        },
      },
    ],
  },
];
