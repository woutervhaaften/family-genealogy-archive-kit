import type {
  Artifact, FamilyArchiveDataset, LifeEvent, Person, PlaceNode, TimelineStory, VerificationDetails,
} from '../types/genealogy';
import type { ArchiveSiteConfig } from './archiveConfig';

export interface DeferredArchiveFlags {
  sources?: boolean;
  films?: boolean;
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
type TierSummary = Pick<VerificationDetails, 'summaryNl' | 'summaryEn'>;
type CompactPerson = Omit<CompactRow<Person>, 'events' | 'verificationDetails'> & {
  events: (CompactRow<LifeEvent> | string)[];
  verificationDetails?: Omit<VerificationDetails, keyof TierSummary> & Partial<TierSummary>;
};

export interface CompactWireArchive extends Omit<HydratedArchiveDataset,
  'people' | 'events' | 'artifacts' | 'stories' | 'places' | 'sources'> {
  wireFormat?: string;
  verificationSummaries?: Record<string, TierSummary>;
  personEventsDict?: Record<string, CompactRow<LifeEvent>>;
  people: CompactPerson[];
  events: CompactRow<LifeEvent>[];
  artifacts: CompactRow<Artifact>[];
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
export function normalizeArtifactRecord(raw: Artifact): Artifact {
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
  if (raw.wireFormat !== 'core-v1') {
    // The local demo and older Workers already provide full records.
    const full = raw as HydratedArchiveDataset;
    return { ...full, sources: full.sources ?? [], artifacts: (full.artifacts ?? []).map(normalizeArtifactRecord) };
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
    artifacts: (raw.artifacts ?? []).map((row) => normalizeArtifactRecord(restoreBilingual<Artifact>(row))),
    stories: (raw.stories ?? []).map(restoreBilingual<TimelineStory>),
    places: (raw.places ?? []).map(restoreBilingual<PlaceNode>),
    sources: raw.sources ?? [],
  };
}
