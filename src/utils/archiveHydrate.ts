import { useEffect, useState } from 'react';
import type {
  Artifact, FamilyArchiveDataset, Lang, LifeEvent, Person, PlaceNode, TimelineStory,
  VerificationDetails, VerificationFactor,
} from '../types/genealogy';
import type { ArchiveSiteConfig } from './archiveConfig';

export interface DeferredArchiveFlags {
  sources?: boolean;
  films?: boolean;
  storyBodies?: boolean;
  artifactTexts?: boolean;
  fullCore?: boolean;
  altLang?: Lang;
}

export interface FilmPayloadBundle {
  curatedFilms: Record<string, unknown>;
  filmAudioManifest: Record<string, unknown>;
}

export interface HydratedArchiveDataset extends FamilyArchiveDataset, Partial<FilmPayloadBundle> {
  config?: Partial<ArchiveSiteConfig> | null;
  wireLang?: Lang | 'both';
  deferred?: DeferredArchiveFlags;
}

// Fields omitted by the compact representation become required again after hydration.
type Sparse<T, K extends keyof T> = Omit<T, K> & Partial<Pick<T, K>>;
type WireArtifact = Sparse<Artifact,
  'title' | 'summary' | 'date' | 'imageUrl' | 'archiveSource' | 'parsedTextNl' | 'parsedTextEn' |
  'callouts' | 'compareIds' | 'linkedPersonIds'>;
type WireStory = Sparse<TimelineStory, 'title' | 'summary' | 'body' | 'sourceCitation' | 'yearLabel' | 'linkedPersonIds'>;
type WirePlace = Sparse<PlaceNode, 'name' | 'region' | 'country' | 'personIds' | 'eventIds' | 'artifactIds'>;
type WireEvent = string | [string, Partial<LifeEvent>] | Partial<LifeEvent>;
type WirePerson = Omit<Partial<Person>, 'events' | 'verificationDetails'> & {
  events?: WireEvent[];
  verificationDetails?: Omit<Partial<VerificationDetails>, 'factors'> & {
    factors?: (VerificationFactor | number)[];
    noSummary?: boolean;
  };
};

export interface CompactWireArchive extends Omit<HydratedArchiveDataset,
  'people' | 'events' | 'sources' | 'stories' | 'places' | 'artifacts'> {
  artifacts: WireArtifact[];
  stories: WireStory[];
  places: WirePlace[];
  wireFormat?: 'boot-v1' | 'core-v1' | 'core-v2' | 'core-v3';
  sources?: FamilyArchiveDataset['sources'];
  people: WirePerson[];
  events: Partial<LifeEvent>[];
  verificationSummaries?: Record<string, { summaryNl?: string; summaryEn?: string }>;
  verificationFactorDict?: Partial<VerificationFactor>[];
  personEventsDict?: Record<string, Partial<LifeEvent>>;
}

type Row = Record<string, unknown>;
const BILINGUAL_TRIPLES = [
  'bio', 'title', 'summary', 'body', 'description', 'name', 'occupation', 'subtitle',
  'familyRelevance', 'relevance', 'history', 'heroCaption', 'photoCaption', 'epigraph',
  'familyLabel', 'paragraphs', 'label', 'detail', 'region', 'country', 'caption', 'text', 'note',
].map(base => [base, base + 'Nl', base + 'En'] as const);

function restoreBilingualFallbacks<T extends object>(input: T, bilingualV3: boolean): T {
  const copy = { ...input };
  const row = copy as Row;
  for (const [base, nl, en] of BILINGUAL_TRIPLES) {
    const value = row[base];
    if (bilingualV3 && value === '@nl') row[base] = row[nl];
    else if (bilingualV3 && typeof value === 'string' && /^@@+nl$/.test(value)) row[base] = value.slice(1);
    else if (value == null && (row[en] ?? row[nl]) != null) row[base] = row[en] ?? row[nl];
  }
  for (const key of ['callouts', 'gallery', 'stops']) {
    if (Array.isArray(row[key])) {
      row[key] = row[key].map(child => child && typeof child === 'object'
        ? restoreBilingualFallbacks(child, bilingualV3) : child);
    }
  }
  for (const key of ['pullQuote', 'routeMap']) {
    if (row[key] && typeof row[key] === 'object') {
      row[key] = restoreBilingualFallbacks(row[key], bilingualV3);
    }
  }
  return copy;
}

/** Fill in any missing fields that the artifact views expect. */
export function normalizeArtifactRecord(raw: WireArtifact): Artifact {
  const a = raw as Partial<Artifact> & {
    repository?: string;
    description?: string;
    descriptionNl?: string;
    descriptionEn?: string;
  };
  return {
    ...raw,
    title: raw.title ?? '',
    date: raw.date ?? '',
    imageUrl: raw.imageUrl ?? '',
    archiveSource: a.archiveSource ?? a.repository ?? '',
    summary: a.summary ?? a.description ?? '',
    summaryNl: a.summaryNl ?? a.descriptionNl,
    summaryEn: a.summaryEn ?? a.descriptionEn,
    parsedTextNl: a.parsedTextNl ?? '',
    parsedTextEn: a.parsedTextEn ?? '',
    callouts: a.callouts ?? [],
    compareIds: a.compareIds ?? [],
    linkedPersonIds: a.linkedPersonIds ?? [],
  };
}

/** Expand references before providing safe defaults for sparse wire records. */
export function hydrateArchiveDataset(raw: CompactWireArchive): HydratedArchiveDataset {
  const { wireFormat, personEventsDict, verificationSummaries, verificationFactorDict, ...dataset } = raw;
  const boot = wireFormat === 'boot-v1';
  const v3 = wireFormat === 'core-v3';
  const lazyDetails = boot || v3 || wireFormat === 'core-v2';
  const bilingualV3 = v3 && (!raw.wireLang || raw.wireLang === 'both');
  function restore<T extends object>(row: T): T {
    return restoreBilingualFallbacks(row, bilingualV3);
  }

  function expandEvent(input: Partial<LifeEvent>): LifeEvent {
    const event = restore(input) as LifeEvent;
    event.type ||= 'Other';
    event.sourceIds ??= [];
    event.personIds ??= [];
    event.title ??= '';
    event.description ??= '';
    return event;
  }

  // Keep the unexpanded wire form for patches. A derived base (e.g. title)
  // must be computed from the patched translation, never the top-level one.
  const eventRows = new Map<string, Partial<LifeEvent>>(Object.entries(personEventsDict ?? {}));
  const eventsById = new Map<string, LifeEvent>();
  const events = (raw.events ?? []).map(row => {
    const event = expandEvent(row);
    eventRows.set(event.id, row);
    eventsById.set(event.id, event);
    return event;
  });
  function expandPersonEvent(item: WireEvent): LifeEvent | undefined {
    if (typeof item === 'string') {
      const known = eventsById.get(item);
      if (known) return known;
      const row = eventRows.get(item);
      if (!row) return;
      const event = expandEvent(row);
      eventsById.set(item, event);
      return event;
    }
    if (Array.isArray(item)) {
      const base = eventRows.get(item[0]);
      if (base) return expandEvent({ ...base, ...item[1] });
      return;
    }
    if (item) return expandEvent(item);
  }

  const factorDict = (verificationFactorDict ?? []).map(restore);
  const people = (raw.people ?? []).map(row => {
    const person = restore(row) as Person & { parentIds?: string[] };
    person.parentIds ??= [];
    person.spouseIds ??= [];
    person.childrenIds ??= [];
    person.sourceIds ??= [];
    person.artifactIds ??= [];
    person.firstName ??= '';
    person.lastName ??= '';
    person.displayName ??= '';
    person.bio ??= '';
    person.isLiving ??= false;
    if (boot) person.linkedToFamily ??= true;
    if (row.verificationDetails) {
      const vd = { ...row.verificationDetails };
      const template = vd.tier && verificationSummaries?.[vd.tier];
      if (!vd.noSummary && template && (!v3 || (vd.summaryNl == null && vd.summaryEn == null))) {
        vd.summaryNl ??= template.summaryNl;
        vd.summaryEn ??= template.summaryEn;
      }
      delete vd.noSummary;
      const factors: VerificationFactor[] = [];
      for (const entry of vd.factors ?? []) {
        const factor = typeof entry === 'number' ? factorDict[entry] : restore(entry);
        if (factor) factors.push(factor as VerificationFactor);
      }
      person.verificationDetails = {
        ...vd, summaryNl: vd.summaryNl ?? '', summaryEn: vd.summaryEn ?? '', factors,
      } as VerificationDetails;
    }
    const expanded: LifeEvent[] = [];
    for (const item of row.events ?? []) {
      const event = expandPersonEvent(item);
      if (event) expanded.push(event);
    }
    person.events = expanded;
    return person;
  });

  const artifacts = (raw.artifacts ?? []).map(row => {
    const art = normalizeArtifactRecord(restore(row));
    for (const callout of art.callouts) {
      callout.label ??= '';
      callout.detail ??= '';
    }
    art.parsedTextLoaded = !lazyDetails || !raw.deferred?.artifactTexts || !art.hasParsedText ||
      Boolean(art.parsedTextLoaded || art.parsedTextNl || art.parsedTextEn || art.parsedText || art.ocrText);
    return art;
  });
  const stories = (raw.stories ?? []).map(row => {
    const story = restore(row) as TimelineStory;
    story.linkedPersonIds ??= [];
    story.body ??= '';
    story.bodyLoaded = !lazyDetails || !raw.deferred?.storyBodies || !story.hasBody ||
      Boolean(story.bodyLoaded || story.body || story.bodyNl || story.bodyEn);
    story.summary ??= '';
    story.title ??= '';
    story.sourceCitation ??= '';
    story.yearLabel ??= '';
    return story;
  });
  const places = (raw.places ?? []).map(row => {
    const place = restore(row) as PlaceNode;
    place.personIds ??= [];
    place.eventIds ??= [];
    place.artifactIds ??= [];
    place.name ??= '';
    place.region ??= '';
    place.country ??= '';
    return place;
  });
  const chapters = (raw.chapters ?? []).map(restore);
  for (const chapter of chapters) {
    chapter.paragraphs ??= [];
    chapter.familyLabel ??= '';
    chapter.title ??= '';
    if (chapter.routeMap) chapter.routeMap.stops ??= [];
  }
  const pdfDossiers = (raw.pdfDossiers ?? []).map(restore);
  for (const pdf of pdfDossiers) {
    pdf.linkedPersonIds ??= [];
    pdf.title ??= '';
    pdf.archiveSource ??= '';
  }
  const footnotes = (raw.footnotes ?? []).map(restore);
  for (const note of footnotes) {
    note.text ??= '';
  }
  return {
    ...dataset, people, events, artifacts, stories, places, chapters,
    pdfDossiers, footnotes, sources: raw.sources ?? [], researchGaps: raw.researchGaps ?? [],
  };
}

// Only descend into localized children. Deferred resources and all membership,
// ordering and non-language fields belong to the current snapshot.
const LOCALIZED_CHILDREN = new Set([
  'events', 'verificationDetails', 'factors', 'callouts', 'gallery', 'portraitProvenance',
  'pullQuote', 'routeMap', 'stops', 'rootPresets', 'site', 'archivist', 'filmMeta',
  'branches', 'treeScopes', 'perspectives',
]);

export function mergeArchiveLanguage(
  current: HydratedArchiveDataset,
  incoming: HydratedArchiveDataset,
  targetLang: Lang,
): HydratedArchiveDataset {
  const suffix = targetLang === 'nl' ? 'Nl' : 'En';

  function mergeRows<T extends object>(rows: T[], translations: T[]): T[] {
    if (!rows.length || !translations.length) return rows;
    // Factors and route stops have no IDs and retain their original order.
    const byId = new Map<unknown, T>();
    for (const row of translations) {
      const id = (row as Row)?.id;
      if (id != null) byId.set(id, row);
    }
    return rows.map((row, i) => {
      const id = (row as Row)?.id;
      // A person may carry several patches of one event. Prefer the corresponding occurrence.
      const samePosition = translations[i];
      const match = id == null || (samePosition as Row)?.id === id ? samePosition : byId.get(id);
      return row && match ? mergeRow(row, match) : row;
    });
  }

  function mergeRow<T extends object>(row: T, translation: T): T {
    const merged = { ...row };
    const result = merged as Row;
    for (const key of Object.keys(translation)) {
      const value = (translation as Row)[key];
      if (value == null || value === '') continue;
      if (key.endsWith(suffix)) {
        if ((key === 'body' + suffix || key === 'parsedText' + suffix) && result[key]) continue;
        result[key] = value;
      } else if (LOCALIZED_CHILDREN.has(key)) {
        const original = result[key];
        if (Array.isArray(original) && Array.isArray(value)) {
          result[key] = mergeRows(original, value);
        } else if (original && typeof original === 'object' && typeof value === 'object') {
          result[key] = mergeRow(original, value);
        }
      }
    }
    return merged;
  }

  const deferred = { ...current.deferred };
  delete deferred.altLang;
  return {
    ...current,
    wireLang: 'both',
    deferred,
    meta: mergeRow(current.meta, incoming.meta),
    config: current.config && incoming.config ? mergeRow(current.config, incoming.config)
      : current.config ?? incoming.config,
    people: mergeRows(current.people, incoming.people),
    events: mergeRows(current.events, incoming.events),
    artifacts: mergeRows(current.artifacts, incoming.artifacts),
    stories: mergeRows(current.stories, incoming.stories),
    places: mergeRows(current.places, incoming.places),
    chapters: mergeRows(current.chapters, incoming.chapters),
    pdfDossiers: mergeRows(current.pdfDossiers ?? [], incoming.pdfDossiers ?? []),
    footnotes: mergeRows(current.footnotes, incoming.footnotes),
    researchGaps: mergeRows(current.researchGaps, incoming.researchGaps),
  };
}

export function canPrefetch(requireFast = false): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (!navigator.onLine) return false;
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return false;
  const conn = (navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  }).connection;
  if (conn?.saveData) return false;
  if (conn?.effectiveType === 'slow-2g' || conn?.effectiveType === '2g') return false;
  if (requireFast && conn?.effectiveType !== '4g') return false;
  return true;
}

/** Ignore failures from previous selections. The archive owns successful merges. */
export function useDeferredDetail(id: string | null, load?: (id: string) => Promise<void>) {
  const [failedId, setFailedId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setFailedId(null);
    if (!id || !load) return;
    let active = true;
    void load(id).catch(() => {
      if (active) setFailedId(id);
    });
    return () => { active = false; };
  }, [id, load, attempt]);
  return {
    pending: Boolean(id && load && failedId !== id),
    failed: Boolean(id && load && failedId === id),
    retry: () => setAttempt((n) => n + 1),
  };
}

export function useStoryBody(
  story: TimelineStory | undefined,
  expanded: boolean,
  load?: (id: string) => Promise<void>,
) {
  const id = expanded && story?.hasBody && !story.bodyLoaded ? story.id : null;
  return useDeferredDetail(id, load);
}
