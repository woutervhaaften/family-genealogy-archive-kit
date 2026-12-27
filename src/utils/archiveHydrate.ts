import { useEffect, useState } from 'react';
import type {
  Artifact, FamilyArchiveDataset, LifeEvent, Person, PlaceNode, TimelineStory, VerificationDetails,
} from '../types/genealogy';
import type { ArchiveSiteConfig } from './archiveConfig';

export interface DeferredArchiveFlags {
  sources?: boolean;
  films?: boolean;
  storyBodies?: boolean;
  artifactTexts?: boolean;
}

export interface FilmPayloadBundle {
  curatedFilms: Record<string, unknown>;
  filmAudioManifest: Record<string, unknown>;
}

export interface HydratedArchiveDataset extends FamilyArchiveDataset, Partial<FilmPayloadBundle> {
  config?: Partial<ArchiveSiteConfig> | null;
  deferred?: DeferredArchiveFlags;
}

// The Worker omits a base field only when its translation reproduces it exactly.
const bilingualFields = ['bio', 'title', 'summary', 'body', 'description', 'name', 'occupation'] as const;
type BaseField = typeof bilingualFields[number];
type CompactRow<T> = Omit<T, BaseField> & Partial<Pick<T, Extract<keyof T, BaseField>>>;
type WireArtifact = Omit<Artifact, 'parsedTextNl' | 'parsedTextEn'> &
  Partial<Pick<Artifact, 'parsedTextNl' | 'parsedTextEn'>>;
type TierSummary = Pick<VerificationDetails, 'summaryNl' | 'summaryEn'>;
type CompactPerson = Omit<CompactRow<Person>, 'events' | 'verificationDetails'> & {
  events: (CompactRow<LifeEvent> | string)[];
  verificationDetails?: Omit<VerificationDetails, keyof TierSummary> & Partial<TierSummary>;
};

export interface CompactWireArchive extends Omit<HydratedArchiveDataset,
  'people' | 'events' | 'artifacts' | 'stories' | 'places' | 'sources'> {
  wireFormat?: 'core-v1' | 'core-v2';
  verificationSummaries?: Record<string, TierSummary>;
  personEventsDict?: Record<string, CompactRow<LifeEvent>>;
  people: CompactPerson[];
  events: CompactRow<LifeEvent>[];
  artifacts: CompactRow<WireArtifact>[];
  stories: CompactRow<TimelineStory>[];
  places: CompactRow<PlaceNode>[];
  sources?: FamilyArchiveDataset['sources'];
}

function restoreBilingual<T extends object>(row: CompactRow<T>): T {
  const restored: Record<string, unknown> = { ...row };
  for (const field of bilingualFields) {
    if (restored[field] !== undefined) continue;
    const value = restored[`${field}En`] ?? restored[`${field}Nl`];
    if (typeof value === 'string') restored[field] = value;
  }
  return restored as T;
}

/** Source-style records can use repository and description instead of the artifact fields. */
export function normalizeArtifactRecord(raw: WireArtifact): Artifact {
  const a = raw as Partial<Artifact> & {
    repository?: string;
    description?: string;
    descriptionNl?: string;
    descriptionEn?: string;
  };
  return {
    ...raw,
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

export function hydrateArchiveDataset(raw: CompactWireArchive): HydratedArchiveDataset {
  // Only core-v2 can defer heavy text. An empty field in a full archive is final.
  const v2 = raw.wireFormat === 'core-v2';
  const stories = (raw.stories ?? []).map((row) => {
    const story = restoreBilingual<TimelineStory>(row);
    story.body ??= '';
    story.bodyLoaded = !v2 || !raw.deferred?.storyBodies || !story.hasBody ||
      Boolean(story.bodyLoaded || story.body || story.bodyNl || story.bodyEn);
    return story;
  });
  const artifacts = (raw.artifacts ?? []).map((row) => {
    const art = normalizeArtifactRecord(restoreBilingual<WireArtifact>(row));
    art.parsedTextLoaded = !v2 || !raw.deferred?.artifactTexts || !art.hasParsedText ||
      Boolean(art.parsedTextLoaded || art.parsedTextNl || art.parsedTextEn || art.parsedText || art.ocrText);
    return art;
  });
  if (!v2 && raw.wireFormat !== 'core-v1') {
    const full = raw as HydratedArchiveDataset;
    return { ...full, sources: raw.sources ?? [], artifacts, stories };
  }

  const { personEventsDict, verificationSummaries, ...dataset } = raw;
  const events = (raw.events ?? []).map(restoreBilingual<LifeEvent>);
  const byId = new Map(events.map((event) => [event.id, event]));
  for (const [id, event] of Object.entries(personEventsDict ?? {})) {
    if (!byId.has(id)) byId.set(id, restoreBilingual<LifeEvent>(event));
  }

  const people = raw.people.map((row): Person => {
    const { events, verificationDetails, ...fields } = row;
    const personEvents: LifeEvent[] = [];
    for (const item of events ?? []) {
      const event = typeof item === 'string' ? byId.get(item) : restoreBilingual<LifeEvent>(item);
      if (event) personEvents.push(event);
    }
    const person = restoreBilingual<Person>({ ...fields, events: personEvents });
    if (verificationDetails) {
      const template = verificationSummaries?.[verificationDetails.tier];
      person.verificationDetails = {
        ...verificationDetails,
        summaryNl: verificationDetails.summaryNl ?? template?.summaryNl ?? '',
        summaryEn: verificationDetails.summaryEn ?? template?.summaryEn ?? '',
      };
    }
    return person;
  });

  return {
    ...dataset,
    people,
    events,
    artifacts,
    stories,
    places: (raw.places ?? []).map(restoreBilingual<PlaceNode>),
    sources: raw.sources ?? [],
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
