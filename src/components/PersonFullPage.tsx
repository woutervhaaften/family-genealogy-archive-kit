import { useArchiveConfig } from '../utils/archiveConfig';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Crosshair,
  ExternalLink,
  Eye,
  FileText,
  GitBranch,
  Link2,
  Minimize2,
  Play,
  TriangleAlert,
  X,
} from 'lucide-react';
import { Artifact, Lang, LifeEvent, Person, SourceRecord, TimelineStory } from '../types/genealogy';
import {
  describeRelationToRoot,
  formatDynamicAge,
  formatLifespanWithAge,
  getBranchColor,
  getBranchLabel,
  getInitials,
  getLinkedSources,
  isFormerCouple,
} from '../utils/treeLayout';
import { translateArtifactCategory, useLanguage } from '../utils/i18n';
import {
  artifactTitle,
  eventText,
  eventTitle,
  findLinkedArtifactForSource,
  formatRecordDate,
  GalleryPhoto,
  getDisplayYear,
  getImmediateFamily,
  getPersonShareUrl,
  HALF_SIBLING,
  isGenerated,
  isHalfSibling,
  localizeName,
  localizePlace,
  PersonAvatar,
  personName,
  photoCaption,
  PhotoModal,
  photoYear,
  pickRecordText,
  PortraitProvenanceNote,
  recordCardName,
  recordText,
  rowLifespan,
  SourceBadge,
  SourcePreviewSheet,
  SubstantiatedBio,
  useCopyShareUrl,
  validGallery,
  VerificationBadge,
  PersonCertainty,
  withTextDates,
} from './PersonDrawer';
import { RichStoryText } from './RichStoryText';
import { useStoryBody } from '../utils/archiveHydrate';

export interface PersonFullPageProps {
  person: Person;
  rootId: string;
  peopleById: Map<string, Person>;
  artifactsById: Map<string, Artifact>;
  sourcesById: Map<string, SourceRecord>;
  stories?: TimelineStory[];
  onEnsureStoryLoaded?: (id: string) => Promise<void>;
  prefetchStory?: (id: string) => void;
  events?: LifeEvent[];
  onClose: () => void;
  onCollapseToDrawer?: () => void;
  onSelectPerson: (id: string) => void;
  onShowInTree: (id: string) => void;
  onSetAsRoot: (id: string) => void;
  onPlayFilm?: (id: string) => void;
  onOpenArtifact?: (id: string, list?: Artifact[]) => void;
  onCopyShareUrl?: (id: string) => void;
}

/* ------------------------------------------------------------------ */
/* Life line                                                           */
/* ------------------------------------------------------------------ */

interface LifeEntry {
  id: string;
  kind: 'birth' | 'marriage' | 'death' | 'family' | 'event';
  year?: number;
  date?: string;
  title: string;
  place?: string;
  description?: string;
  artifactId?: string;
  /** Clickable linked relative (partner, child, or parent). */
  relatedPerson?: Person;
  sort: string;
}

/** Year, month and day as one comparable string; unknown parts sort before (or, for a death, after) known ones. */
function sortKey(kind: LifeEntry['kind'], year?: number, date?: string): string {
  const iso = recordText(date).match(/(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/);
  const gap = kind === 'death' ? '99' : '00';
  const order = { birth: 0, event: 1, marriage: 1, family: 1, death: 2 }[kind];
  return `${String(year ?? iso?.[1] ?? 9999).padStart(4, '0')}-${iso?.[2] ?? gap}-${iso?.[3] ?? gap}-${order}`;
}

function yearFromDate(date?: string): number | undefined {
  const m = recordText(date).match(/\b(1\d{3}|20\d{2})\b/);
  return m ? Number(m[1]) : undefined;
}

const titles = (e: LifeEvent) => [e.titleNl, e.titleEn, e.title].map(recordText).filter(Boolean);
const givenName = (p: Person) => recordText(p.firstName).trim().split(/\s+/)[0] || recordText(p.displayName);
const BIRTH_TITLE = /^(birth of|geboorte van)\b|\b(is born|born|geboren)\b/i;
const DEATH_TITLE = /^(death of|overlijden van)\b|\b(dies|died|overlijdt|overleden)\b/i;
const MARRIAGE_TITLE = /\b(marr(y|ies|iage)|wedding|huwelijk|trouwen|trouwt|getrouwd)\b/i;

/**
 * One line through a life: birth, marriages/partners, children's births, parent deaths during
 * this person's lifetime, death, and everything in between — deduplicated cleanly across sources.
 */
function buildLifeLine(
  person: Person,
  events: LifeEvent[],
  peopleById: Map<string, Person>,
  lang: Lang
): LifeEntry[] {
  const lookup = new Map(events.map((e) => [e.id, e]));
  const own = new Map<string, LifeEvent>();
  // Some person records in the archive list event ids instead of whole events.
  for (const raw of (person.events ?? []) as (LifeEvent | string)[]) {
    const e = typeof raw === 'string' ? lookup.get(raw) : raw;
    if (e) own.set(e.id, e);
  }
  for (const e of events) if ((e.personIds ?? []).includes(person.id)) own.set(e.id, e);
  const rest = new Set(own.values());

  const firstName = givenName(person);
  const take = (match: (e: LifeEvent) => boolean) => {
    const found = [...rest].filter(match);
    found.forEach((e) => rest.delete(e));
    return found;
  };
  /** Text written for this event in the current language, never the English fallback. */
  const bestText = (list: LifeEvent[]) =>
    list
      .filter((e) => lang === 'en' || e.descriptionNl)
      .map((e) => eventText(e, lang))
      .filter((d): d is string => !!d && !/^(birth|death|geboorte|overlijden) (of|van) /i.test(d))
      .sort((a, b) => b.length - a.length)[0];

  const entries: LifeEntry[] = [];
  const vital = (kind: 'birth' | 'death', year?: number, date?: string, place?: string) => {
    const records = take((e) => {
      const alone = (e.personIds ?? []).length <= 1;
      if (recordText(e.type).toLowerCase() === kind && alone && (!year || e.year === year)) return true;
      const pattern = kind === 'birth' ? BIRTH_TITLE : DEATH_TITLE;
      return !!date && e.date === date && titles(e).some((x) => pattern.test(x) && x.includes(firstName));
    });
    if (!year && !date && !place && records.length === 0) return;
    const at = date ?? records[0]?.date;
    const inYear = year ?? records[0]?.year;
    entries.push({
      id: `${kind}-${person.id}`,
      kind,
      year: inYear,
      date: at,
      title:
        kind === 'birth' ? (lang === 'nl' ? 'Geboren' : 'Born') : lang === 'nl' ? 'Overleden' : 'Died',
      place: place ?? records.find((e) => e.place)?.place,
      description: bestText(records),
      artifactId: records.find((e) => e.artifactId)?.artifactId,
      sort: sortKey(kind, inYear, at),
    });
  };
  vital('birth', person.birthYear, person.birthDate, person.birthPlace);
  if (!person.isLiving) vital('death', person.deathYear, person.deathDate, person.deathPlace);

  const family = getImmediateFamily(person, peopleById);
  const allPartners = [...family.partners, ...family.formerPartners];
  const partnerById = new Map(allPartners.map((p) => [p.id, p]));

  // 1. Marriages & partners (uses dated Marriage events when recorded, or synthesizes a clean partner milestone)
  for (const partner of allPartners) {
    const partnerId = partner.id;
    const partnerFirst = givenName(partner);
    const weddings = [...rest]
      .filter(
        (e) =>
          (e.type === 'Marriage' || titles(e).some((x) => MARRIAGE_TITLE.test(x))) &&
          ((e.personIds ?? []).includes(partnerId) ||
            titles(e).some((x) => partnerFirst.length >= 3 && x.toLowerCase().includes(partnerFirst.toLowerCase())))
      )
      .sort((a, b) => (b.date?.length ?? 0) - (a.date?.length ?? 0));
    const main = weddings[0];
    const former = isFormerCouple(person, partner);
    const partnerDisplay = localizeName(recordCardName(partner), lang);

    if (main) {
      const mainYear = main.year ?? yearFromDate(main.date);
      const records = take(
        (e) =>
          e === main ||
          (weddings.includes(e) && (!mainYear || !e.year || e.year === mainYear)) ||
          (!!main.date && e.date === main.date && (e.type === 'Marriage' || titles(e).some((x) => MARRIAGE_TITLE.test(x))))
      );
      entries.push({
        id: main.id,
        kind: 'marriage',
        year: mainYear,
        date: main.date,
        title: `${lang === 'nl' ? 'Getrouwd met' : 'Married'} ${partnerDisplay}${
          former ? (lang === 'nl' ? ' (gescheiden)' : ' (divorced)') : ''
        }`,
        place: records.find((e) => e.place)?.place,
        description: bestText(records),
        artifactId: records.find((e) => e.artifactId)?.artifactId,
        relatedPerson: partner,
        sort: sortKey('marriage', mainYear, main.date),
      });
    } else {
      const bothDeceased = !person.isLiving && !partner.isLiving;
      const title = former
        ? lang === 'nl'
          ? `Voormalig partner: ${partnerDisplay} (gescheiden)`
          : `Former partner: ${partnerDisplay} (divorced)`
        : bothDeceased
        ? lang === 'nl'
          ? `Getrouwd met ${partnerDisplay}`
          : `Married ${partnerDisplay}`
        : `Partner: ${partnerDisplay}`;
      entries.push({
        id: `partner-${person.id}-${partnerId}`,
        kind: 'marriage',
        title,
        relatedPerson: partner,
        sort: sortKey('marriage', undefined, undefined),
      });
    }
  }

  // 2. Births of children (synthesized from child records and deduplicated against explicit birth events)
  for (const child of family.children) {
    const childYear = child.birthYear ?? yearFromDate(child.birthDate);
    if (!childYear && !child.birthDate) continue;
    const childFirst = givenName(child).toLowerCase();
    const matched = take((e) => {
      const isBirthLike =
        recordText(e.type).toLowerCase() === 'birth' || titles(e).some((t) => BIRTH_TITLE.test(t));
      if (!isBirthLike) return false;
      const matchesChild =
        (e.personIds ?? []).includes(child.id) ||
        (childFirst.length >= 3 && titles(e).some((t) => t.toLowerCase().includes(childFirst)));
      if (!matchesChild) return false;
      const eYear = e.year ?? yearFromDate(e.date);
      return !childYear || !eYear || Math.abs(eYear - childYear) <= 1;
    });
    const childLabel =
      lang === 'nl'
        ? child.gender === 'M'
          ? 'zoon'
          : child.gender === 'F'
          ? 'dochter'
          : 'kind'
        : child.gender === 'M'
        ? 'son'
        : child.gender === 'F'
        ? 'daughter'
        : 'child';
    const otherParentId = child.fatherId === person.id ? child.motherId : child.fatherId;
    const otherParent = otherParentId ? partnerById.get(otherParentId) ?? peopleById.get(otherParentId) : undefined;
    const multiPartnerNote =
      allPartners.length >= 2 && otherParent
        ? `${lang === 'nl' ? 'Met' : 'With'} ${localizeName(recordCardName(otherParent), lang)}`
        : undefined;
    const childDate = child.birthDate ?? matched[0]?.date;
    entries.push({
      id: `child-birth-${person.id}-${child.id}`,
      kind: 'family',
      year: childYear ?? matched[0]?.year,
      date: childDate,
      title:
        lang === 'nl'
          ? `Geboorte van ${childLabel} ${localizeName(recordCardName(child), lang)}`
          : `Birth of ${childLabel} ${localizeName(recordCardName(child), lang)}`,
      place: child.birthPlace ?? matched.find((e) => e.place)?.place,
      description: bestText(matched) ?? multiPartnerNote,
      artifactId: matched.find((e) => e.artifactId)?.artifactId,
      relatedPerson: child,
      sort: sortKey('family', childYear ?? matched[0]?.year, childDate),
    });
  }

  // 3. Deaths of parents during this person's lifetime (deduplicated against explicit events)
  const ownBirthYear = person.birthYear ?? yearFromDate(person.birthDate);
  const ownDeathYear = !person.isLiving ? person.deathYear ?? yearFromDate(person.deathDate) : undefined;
  for (const parent of family.parents) {
    if (parent.isLiving) continue;
    const pDeathYear = parent.deathYear ?? yearFromDate(parent.deathDate);
    if (!pDeathYear) continue;
    if (ownBirthYear !== undefined && pDeathYear < ownBirthYear) continue;
    if (ownDeathYear !== undefined && pDeathYear > ownDeathYear) continue;

    const pFirst = givenName(parent).toLowerCase();
    const matched = take((e) => {
      const isDeathLike =
        recordText(e.type).toLowerCase() === 'death' || titles(e).some((t) => DEATH_TITLE.test(t));
      if (!isDeathLike) return false;
      const matchesParent =
        (e.personIds ?? []).includes(parent.id) ||
        (pFirst.length >= 3 && titles(e).some((t) => t.toLowerCase().includes(pFirst)));
      if (!matchesParent) return false;
      const eYear = e.year ?? yearFromDate(e.date);
      return !eYear || Math.abs(eYear - pDeathYear) <= 1;
    });
    const role =
      parent.id === person.fatherId
        ? lang === 'nl'
          ? 'vader'
          : 'father'
        : parent.id === person.motherId
        ? lang === 'nl'
          ? 'moeder'
          : 'mother'
        : lang === 'nl'
        ? 'ouder'
        : 'parent';
    const pDeathDate = parent.deathDate ?? matched[0]?.date;
    entries.push({
      id: `parent-death-${person.id}-${parent.id}`,
      kind: 'family',
      year: pDeathYear,
      date: pDeathDate,
      title:
        lang === 'nl'
          ? `Overlijden van ${role} ${localizeName(recordCardName(parent), lang)}`
          : `Death of ${role} ${localizeName(recordCardName(parent), lang)}`,
      place: parent.deathPlace ?? matched.find((e) => e.place)?.place,
      description: bestText(matched),
      artifactId: matched.find((e) => e.artifactId)?.artifactId,
      relatedPerson: parent,
      sort: sortKey('family', pDeathYear, pDeathDate),
    });
  }

  const seen = new Set<string>();
  for (const e of rest) {
    const title = eventTitle(e, lang);
    const key = `${e.date ?? e.year}|${title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({
      id: e.id,
      kind: 'event',
      year: e.year,
      date: e.date,
      title,
      place: e.place,
      description: eventText(e, lang),
      artifactId: e.artifactId,
      sort: sortKey('event', e.year, e.date),
    });
  }
  return entries.sort((a, b) => a.sort.localeCompare(b.sort));
}

const COUNTRY = /^(the )?(netherlands|nederland|england|engeland|spain|spanje|france|frankrijk|belgium|belgië|international)$/i;

/** The towns that return most often in the life line, in the order they first appear. */
function mainPlaces(entries: LifeEntry[], lang: Lang, max = 8): string[] {
  const count = new Map<string, number>();
  for (const { place } of entries) {
    // Skip routes and combined place names.
    if (!place || /\s[-–/]\s|\/|\s(en|and)\s\p{Lu}/u.test(place)) continue;
    const parts = recordText(place).replace(/\s*\(.*\)/, '').split(',').map((x) => x.trim());
    // For a street address, use the town after the first comma.
    const raw = /\d/.test(parts[0]) && parts[1] ? parts[1] : parts[0];
    const town = localizePlace(raw, lang);
    if (town && !COUNTRY.test(town)) count.set(town, (count.get(town) ?? 0) + 1);
  }
  const top = new Set([...count].sort((a, b) => b[1] - a[1]).slice(0, max).map(([town]) => town));
  return [...count.keys()].filter((town) => top.has(town));
}

/* ------------------------------------------------------------------ */
/* Building blocks                                                     */
/* ------------------------------------------------------------------ */

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1F514C]';
const TEXT_LINK = `font-medium text-[#1F514C] underline decoration-[#1F514C]/30 underline-offset-[3px] transition hover:decoration-[#1F514C] ${FOCUS}`;

const Section: React.FC<{ title: string; count?: number; children: React.ReactNode }> = ({
  title,
  count,
  children,
}) => (
  <section className="border-t border-[#E3DDCF] pt-7">
    <h2 className="mb-5 flex items-baseline gap-2.5 font-serif-editorial text-[26px] leading-tight text-[#1B1917]">
      {title}
      {count !== undefined && <span className="font-sans text-sm text-[#6B665D] tabular-nums">{count}</span>}
    </h2>
    {children}
  </section>
);

const MoreButton: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({ onClick, children }) => (
  <button
    onClick={onClick}
    className={`inline-flex min-h-11 items-center gap-1.5 text-sm sm:min-h-0 ${TEXT_LINK}`}
  >
    {children}
    <ChevronDown className="h-4 w-4" />
  </button>
);

const CopyIcon: React.FC<{ copied: boolean; failed: boolean }> = ({ copied, failed }) => {
  const Icon = copied ? Check : failed ? TriangleAlert : Link2;
  return <Icon className="h-4 w-4 shrink-0" />;
};

const StoryCard: React.FC<Pick<PersonFullPageProps, 'onEnsureStoryLoaded' | 'prefetchStory'> & {
  story: TimelineStory;
  artifact?: Artifact;
  onOpenArtifact?: (id: string) => void;
}> = ({ story, artifact, onOpenArtifact, onEnsureStoryLoaded, prefetchStory }) => {
  const { lang, t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const summary = pickRecordText(lang, story.summaryNl, story.summaryEn, story.summary);
  const body = pickRecordText(lang, story.bodyNl, story.bodyEn, story.body);
  const subtitle = pickRecordText(lang, story.subtitleNl, story.subtitleEn, story.subtitle);
  const image = imageFailed ? undefined : story.thumbnailUrl ?? artifact?.imageUrl;
  const hasMore = story.hasBody || (!!body && body !== summary);
  const { pending: bodyPending, failed: bodyFailed, retry } = useStoryBody(story, open, onEnsureStoryLoaded);
  return (
    <article
      onMouseEnter={() => story.hasBody && !story.bodyLoaded && prefetchStory?.(story.id)}
      onFocus={() => story.hasBody && !story.bodyLoaded && prefetchStory?.(story.id)}
      className="overflow-hidden rounded-lg border border-[#E3DDCF] bg-white sm:flex"
    >
      {image && (
        <img
          src={image}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setImageFailed(true)}
          className="h-44 w-full shrink-0 bg-[#F1ECE0] object-cover object-top sm:h-auto sm:min-h-44 sm:max-h-72 sm:w-44"
        />
      )}
      <div className="min-w-0 flex-1 p-5 sm:p-6">
        <p className="text-[13px] text-[#6B665D]">
          <span className="font-medium text-[#A3583B] tabular-nums">{formatRecordDate(story.yearLabel, lang)}</span>
          {story.place ? `, ${localizePlace(story.place, lang)}` : ''}
        </p>
        <h3 className="mt-1 font-serif-editorial text-[21px] leading-snug text-balance text-[#1B1917]">
          {pickRecordText(lang, story.titleNl, story.titleEn, story.title)}
        </h3>
        {subtitle && <p className="mt-1 font-serif-editorial text-base text-[#5C5850] italic">{subtitle}</p>}
        {bodyFailed ? (
          <button type="button" onClick={retry} className="min-h-10 text-sm text-[#1F514C] underline">
            {t('Verhaal opnieuw laden', 'Retry loading story')}
          </button>
        ) : bodyPending ? (
          <div role="status" className="mt-2.5 space-y-2.5 py-1.5 motion-safe:animate-pulse">
            <span className="sr-only">{t('Verhaal laden…', 'Loading story…')}</span>
            <div className="h-2.5 rounded-full bg-[#ECE6DB]" />
            <div className="h-2.5 w-2/3 rounded-full bg-[#ECE6DB]" />
          </div>
        ) : (
          <RichStoryText
            text={open ? body || summary : summary || body}
            variant="card"
            className="mt-2.5"
          />
        )}
        {open && story.sourceCitation && (
          <p className="mt-3 text-[13px] leading-snug text-[#6B665D]">
            {t('Bron', 'Source')}: {story.sourceCitation}
          </p>
        )}
        {(hasMore || (artifact && onOpenArtifact)) && (
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
            {hasMore && (
              <button
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
                className={`min-h-11 sm:min-h-0 ${TEXT_LINK}`}
              >
                {open ? t('Toon minder', 'Show less') : t('Lees het hele verhaal', 'Read the full story')}
              </button>
            )}
            {artifact && onOpenArtifact && (
              <button onClick={() => onOpenArtifact(artifact.id)} className={`min-h-11 sm:min-h-0 ${TEXT_LINK}`}>
                {t('Bekijk archiefstuk', 'View document')}
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
};

const LifeLineRow: React.FC<{
  entry: LifeEntry;
  showYear: boolean;
  artifact?: Artifact;
  onOpenArtifact?: (id: string) => void;
  onSelectPerson: (id: string) => void;
}> = ({ entry, showYear, artifact, onOpenArtifact, onSelectPerson }) => {
  const { lang } = useLanguage();
  // The year already stands in the margin, so the date line only adds what is more precise.
  const date = entry.date && recordText(entry.date) !== String(entry.year) ? formatRecordDate(entry.date, lang) : '';
  const isVital = entry.kind === 'birth' || entry.kind === 'death' || entry.kind === 'marriage';
  return (
    <li className="grid grid-cols-[3.25rem_1fr] gap-x-4 sm:grid-cols-[4.5rem_1fr] sm:gap-x-6">
      <div className="pt-px text-right font-serif-editorial text-lg leading-6 text-[#A3583B] tabular-nums sm:text-xl">
        {showYear && (entry.year ?? '–')}
      </div>
      <div className="relative border-l border-[#DDD5C4] pb-6 pl-5 sm:pl-6">
        <span
          className={`absolute top-[7px] rounded-full ring-4 ring-[#FAF8F3] ${
            isVital ? '-left-[5.5px] h-2.5 w-2.5 bg-[#1F514C]' : '-left-[4px] h-[7px] w-[7px] bg-[#C49A45]'
          }`}
        />
        <h3 className="text-[15px] leading-6 font-semibold text-[#1B1917]">
          {entry.relatedPerson ? (
            <button
              onClick={() => onSelectPerson(entry.relatedPerson!.id)}
              className={`text-left decoration-[#1B1917]/30 underline-offset-[3px] hover:underline ${FOCUS}`}
            >
              {entry.title}
            </button>
          ) : (
            entry.title
          )}
        </h3>
        {(date || entry.place) && (
          <p className="text-[13px] leading-5 text-[#6B665D]">{[date, localizePlace(entry.place, lang)].filter(Boolean).join(', ')}</p>
        )}
        {entry.description && (
          <p className="mt-1 max-w-[62ch] text-[15px] leading-relaxed text-[#3D3A34]">{entry.description}</p>
        )}
        {artifact && onOpenArtifact && (
          <button
            onClick={() => onOpenArtifact(artifact.id)}
            className={`mt-1.5 inline-flex max-w-full items-start gap-1.5 text-left text-[13px] ${TEXT_LINK}`}
          >
            <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {artifactTitle(artifact, lang)}
          </button>
        )}
      </div>
    </li>
  );
};

const LONG_LIFE_LINE = 24;
const PER_DECADE = 4;

const LifeLine: React.FC<{
  entries: LifeEntry[];
  artifactsById: Map<string, Artifact>;
  onOpenArtifact?: (id: string) => void;
  onSelectPerson: (id: string) => void;
}> = ({ entries, artifactsById, onOpenArtifact, onSelectPerson }) => {
  const { t } = useLanguage();
  const [openDecades, setOpenDecades] = useState<string[]>([]);
  const rows = (list: LifeEntry[]) => (
    <ol>
      {list.map((e, i) => (
        <LifeLineRow
          key={e.id}
          entry={e}
          showYear={i === 0 || list[i - 1].year !== e.year}
          artifact={e.artifactId ? artifactsById.get(e.artifactId) : undefined}
          onOpenArtifact={onOpenArtifact}
          onSelectPerson={onSelectPerson}
        />
      ))}
    </ol>
  );
  if (entries.length <= LONG_LIFE_LINE) return rows(entries);

  // A well-documented life has well over a hundred entries; per decade the whole life stays in view.
  const decades = new Map<string, LifeEntry[]>();
  for (const e of entries) {
    const from = e.year ? Math.floor(e.year / 10) * 10 : undefined;
    const label = from === undefined ? t('Zonder jaartal', 'Undated') : `${from}–${from + 9}`;
    decades.set(label, [...(decades.get(label) ?? []), e]);
  }
  return (
    <div className="space-y-3">
      {[...decades].map(([label, list]) => {
        const open = openDecades.includes(label) || list.length <= PER_DECADE + 1;
        // Birth, marriage, family milestones and death always show; other events fill the remaining places in order.
        const isMilestone = (e: LifeEntry) => e.kind !== 'event';
        const slots = PER_DECADE - list.filter(isMilestone).length;
        let used = 0;
        const shown = open ? list : list.filter((e) => isMilestone(e) || used++ < slots);
        return (
          <div key={label}>
            <h3 className="mb-3 text-sm font-medium text-[#5C5850] tabular-nums">{label}</h3>
            {rows(shown)}
            {shown.length < list.length && (
              <div className="mb-5 pl-[4.25rem] sm:pl-24">
                <MoreButton onClick={() => setOpenDecades((d) => [...d, label])}>
                  {t(
                    `Nog ${list.length - shown.length} uit ${label}`,
                    `${list.length - shown.length} more from ${label}`
                  )}
                </MoreButton>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

const SOURCES_SHOWN = 10;

const SourceTable: React.FC<{ sources: SourceRecord[]; onPreviewSource: (source: SourceRecord) => void }> = ({
  sources,
  onPreviewSource,
}) => {
  const { t } = useLanguage();
  const [showAll, setShowAll] = useState(false);
  const shown = showAll || sources.length <= SOURCES_SHOWN + 2 ? sources : sources.slice(0, SOURCES_SHOWN);
  const linkCls = `inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap sm:min-h-0 ${TEXT_LINK}`;
  return (
    <>
      <table className="block w-full border-collapse text-left text-[14px] sm:table">
        <thead className="hidden sm:table-header-group">
          <tr className="border-b border-[#D8CFBC] text-[12px] text-[#6B665D]">
            <th className="pr-4 pb-2 font-medium">{t('Bron', 'Source')}</th>
            <th className="w-16 pr-4 pb-2 font-medium">{t('Jaar', 'Year')}</th>
            <th className="w-32 pb-2 font-medium">{t('Raadplegen', 'Consult')}</th>
          </tr>
        </thead>
        <tbody className="block sm:table-row-group">
          {shown.map((s) => {
            const copy = s.archivedCopyUrl && s.archivedCopyUrl !== s.url ? s.archivedCopyUrl : undefined;
            return (
              <tr key={s.id} className="block border-b border-[#E9E4D8] py-3 align-top sm:table-row sm:py-0">
                <td className="block sm:table-cell sm:py-3 sm:pr-4">
                  <button
                    type="button"
                    onClick={() => onPreviewSource(s)}
                    className={`block min-h-11 w-full cursor-pointer text-left leading-snug font-medium break-words text-[#1B1917] underline decoration-transparent underline-offset-[3px] transition hover:text-[#1F514C] hover:decoration-[#1F514C]/40 sm:min-h-0 ${FOCUS}`}
                  >
                    {s.title}
                  </button>
                  <div className="mt-0.5 text-[12px] leading-snug break-words text-[#6B665D]">
                    {[s.repository, s.reference].filter(Boolean).join(', ')}
                  </div>
                  <div className="mt-1.5 flex">
                    <SourceBadge source={s} />
                  </div>
                </td>
                <td className="hidden text-[#5C5850] tabular-nums sm:table-cell sm:py-3 sm:pr-4">
                  {getDisplayYear(s) ?? ''}
                </td>
                <td className="mt-1.5 block text-[12px] sm:mt-0 sm:table-cell sm:py-3">
                  <div className="flex flex-wrap gap-x-5 sm:flex-col sm:items-start sm:gap-y-1.5">
                    <button
                      type="button"
                      onClick={() => onPreviewSource(s)}
                      aria-label={`${t('Voorbeeld', 'Preview')}: ${s.title}`}
                      className={`${linkCls} cursor-pointer`}
                    >
                      <Eye className="h-3.5 w-3.5 shrink-0" />
                      {t('Voorbeeld', 'Preview')}
                    </button>
                    {s.url && (
                      <a href={s.url} target="_blank" rel="noopener noreferrer" className={linkCls}>
                        <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                        {t('Origineel', 'Original')}
                      </a>
                    )}
                    {copy && (
                      <a
                        href={copy}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={linkCls}
                        title={t('Kopie opgeslagen in dit archief', 'Copy stored in this archive')}
                      >
                        <FileText className="h-3.5 w-3.5 shrink-0" />
                        {t('Archiefkopie', 'Archived copy')}
                      </a>
                    )}
                    {!s.url && !copy && <span className="text-[#6B665D]">{t('Niet online', 'Not online')}</span>}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {shown.length < sources.length && (
        <div className="mt-4">
          <MoreButton onClick={() => setShowAll(true)}>
            {t(`Toon alle ${sources.length} bronnen`, `Show all ${sources.length} sources`)}
          </MoreButton>
        </div>
      )}
    </>
  );
};

const RELATIVES_SHOWN = 8;

const RelativeGroup: React.FC<{
  title: string;
  people: Person[];
  noteFor?: (p: Person) => string | undefined;
  onSelectPerson: (id: string) => void;
}> = ({ title, people, noteFor, onSelectPerson }) => {
  const { lang, t } = useLanguage();
  const [showAll, setShowAll] = useState(false);
  if (people.length === 0) return null;
  const shown = showAll || people.length <= RELATIVES_SHOWN + 1 ? people : people.slice(0, RELATIVES_SHOWN);
  return (
    <div>
      <h3 className="mb-1.5 text-[13px] font-medium text-[#5C5850]">
        {title}
        {people.length > 2 ? ` (${people.length})` : ''}
      </h3>
      <ul className="-mx-2 grid sm:grid-cols-2 lg:grid-cols-1">
        {shown.map((p) => {
          const detail = [noteFor?.(p), rowLifespan(p, lang)].filter(Boolean).join(', ');
          return (
            <li key={p.id} className="min-w-0">
              <button
                onClick={() => onSelectPerson(p.id)}
                className={`group flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition hover:bg-[#F1ECE0] ${FOCUS}`}
              >
                <PersonAvatar person={p} className="h-12 w-12 ring-1 ring-[#E3DDCF]" textClassName="font-serif-display text-lg" />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 text-sm leading-snug font-medium text-[#1B1917]">{personName(p, lang)}</span>
                  {detail && <span className="block text-[13px] leading-snug text-[#6B665D]">{detail}</span>}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-[#8C867B] transition group-hover:text-[#1F514C]" />
              </button>
            </li>
          );
        })}
      </ul>
      {shown.length < people.length && (
        <MoreButton onClick={() => setShowAll(true)}>
          {t(`Toon alle ${people.length}`, `Show all ${people.length}`)}
        </MoreButton>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

const STORIES_SHOWN = 4;

/** Everything below the top bar. Mounted per person, so expanded lists reset when navigating. */
const PersonArticle: React.FC<PersonFullPageProps> = ({
  person,
  rootId,
  peopleById,
  artifactsById,
  sourcesById,
  stories,
  onEnsureStoryLoaded,
  prefetchStory,
  events,
  onClose,
  onCollapseToDrawer,
  onSelectPerson,
  onShowInTree,
  onSetAsRoot,
  onPlayFilm,
  onOpenArtifact,
  onCopyShareUrl,
}) => {
  const { lang, t } = useLanguage();
  const name = personName(person, lang);
  const { branches } = useArchiveConfig();
  const { copy, copied, failed } = useCopyShareUrl(person.id, onCopyShareUrl);
  const [showAllStories, setShowAllStories] = useState(false);
  const [openPhotoUrl, setOpenPhotoUrl] = useState<string | null>(null);
  const [failedUrls, setFailedUrls] = useState<string[]>([]);
  const markFailed = (url: string) => setFailedUrls((urls) => (urls.includes(url) ? urls : [...urls, url]));

  const root = peopleById.get(rootId);
  const relation = useMemo(() => {
    if (!root || person.id === rootId) return t('Startpersoon van de boom', 'Root person of the tree');
    const label = isFormerCouple(root, person)
      ? t('Voormalig partner', 'Former partner')
      : describeRelationToRoot(rootId, person.id, peopleById, lang, branches);
    // Without a direct relation the helper returns the branch name, which already stands in the top bar.
    if (!label || label === getBranchLabel(person.branch, lang, branches)) return '';
    return `${label} ${t('van', 'of')} ${givenName(root)}`;
  }, [root, rootId, person, peopleById, lang, t, branches]);

  const family = useMemo(() => getImmediateFamily(person, peopleById), [person, peopleById]);
  const sources = useMemo(() => getLinkedSources(person, sourcesById), [person, sourcesById]);
  const lifeLine = useMemo(
    () => buildLifeLine(person, events ?? [], peopleById, lang),
    [person, events, peopleById, lang]
  );
  const personStories = useMemo(
    () => (stories ?? []).filter((s) => (s.linkedPersonIds ?? []).includes(person.id)).sort((a, b) => a.year - b.year),
    [stories, person.id]
  );
  const artifacts = useMemo(() => {
    const listed = new Set(person.artifactIds ?? []);
    return [...artifactsById.values()]
      .filter((a) => listed.has(a.id) || (a.linkedPersonIds ?? []).includes(person.id))
      .sort((a, b) => a.year - b.year);
  }, [person, artifactsById]);

  // The portrait opens in the same viewer; a gallery entry with the same url wins, it has a real caption.
  const provenance = person.portraitProvenance;
  const gallery = validGallery(person.gallery).filter((ph) => !failedUrls.includes(ph.url));
  const hasPortrait = !!person.portrait && !failedUrls.includes(person.portrait);
  const photos: GalleryPhoto[] =
    hasPortrait && !gallery.some((ph) => ph.url === person.portrait)
      ? [
          {
            url: person.portrait!,
            caption: name,
            captionNl: provenance?.sourceNl,
            captionEn: provenance?.sourceEn,
            year: provenance?.year ? String(provenance.year) : undefined,
          },
          ...gallery,
        ]
      : gallery;
  const openPhotoIdx = photos.findIndex((ph) => ph.url === openPhotoUrl);

  const openArtifact = onOpenArtifact
    ? (id: string) => onOpenArtifact(id, artifacts.some((a) => a.id === id) ? artifacts : undefined)
    : undefined;

  /** The page covers the tree, so it makes way: for the drawer where that leaves the tree visible. */
  const revealTree = (action: (id: string) => void) => {
    action(person.id);
    if (onCollapseToDrawer && window.innerWidth >= 640) onCollapseToDrawer();
    else onClose();
  };

  const color = getBranchColor(person.branch, branches);
  const datedPerson = withTextDates(person);
  const lifespan = formatLifespanWithAge(datedPerson, lang);
  const age = formatDynamicAge(datedPerson, new Date(), lang);
  const hasBio = !!pickRecordText(lang, person.bioNl, person.bioEn, person.bio).trim();
  const [openSource, setOpenSource] = useState<{ source: SourceRecord; artifact?: Artifact } | null>(null);
  useEffect(() => setOpenSource(null), [person.id]);
  const previewSource = (
    source: SourceRecord,
    artifact = findLinkedArtifactForSource(source, artifactsById.values())
  ) => setOpenSource({ source, artifact });
  const occupation = pickRecordText(lang, person.occupationNl, person.occupationEn, person.occupation);
  const places = useMemo(() => mainPlaces(lifeLine, lang), [lifeLine, lang]);
  const verification = person.verificationDetails;
  const warnings =
    (lang === 'nl' ? verification?.warningsNl : verification?.warningsEn ?? verification?.warningsNl) ?? [];

  const born = [person.birthDate ? formatRecordDate(person.birthDate, lang) : person.birthYear, localizePlace(person.birthPlace, lang)];
  const died = [person.deathDate ? formatRecordDate(person.deathDate, lang) : person.deathYear, localizePlace(person.deathPlace, lang)];
  const facts: [string, string][] = (
    [
      [t('Geboren', 'Born'), born.filter(Boolean).join(', ')],
      [t('Leeftijd', 'Age'), person.isLiving ? age ?? '' : ''],
      [
        t('Overleden', 'Died'),
        person.isLiving ? '' : died.filter(Boolean).join(', ') + (died.some(Boolean) && age ? ` (${age})` : ''),
      ],
      [t('Beroep', 'Occupation'), occupation],
      [t('Plaatsen in dit leven', 'Places in this life'), places.length > 1 ? places.join(', ') : ''],
    ] as [string, string][]
  ).filter(([, value]) => value);

  const secondaryButton = `inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-[#1B1917]/20 bg-white/60 px-4 text-sm font-medium whitespace-nowrap text-[#1B1917] transition hover:border-[#1B1917]/50 hover:bg-white ${FOCUS}`;
  const hasFamily = Object.values(family).some((list) => list.length > 0);

  return (
    <article>
      {/* Hero */}
      <header className="border-b border-[#E3DDCF]" style={{ backgroundColor: `${color}2E` }}>
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-5 py-8 sm:flex-row sm:items-center sm:gap-10 sm:px-8 sm:py-12">
          {hasPortrait ? (
            <button
              onClick={() => setOpenPhotoUrl(person.portrait!)}
              className={`group h-36 w-36 shrink-0 overflow-hidden rounded-full border-[5px] border-white bg-white ring-1 ring-[#E6E2D8] shadow-[0_10px_30px_rgba(28,25,20,0.12)] sm:h-48 sm:w-48 ${FOCUS}`}
              aria-label={t(`Bekijk het portret van ${name}`, `View the portrait of ${name}`)}
            >
              <img
                src={person.portrait}
                alt=""
                decoding="async"
                onError={() => markFailed(person.portrait!)}
                className="h-full w-full object-cover object-top transition duration-300 group-hover:scale-[1.03] motion-reduce:transition-none"
              />
            </button>
          ) : (
            <div
              aria-hidden="true"
              className="flex h-36 w-36 shrink-0 items-center justify-center rounded-full border-[5px] border-white font-serif-display text-5xl text-[#1B1917] ring-1 ring-[#E6E2D8] sm:h-48 sm:w-48 sm:text-7xl"
              style={{ backgroundColor: `${color}40` }}
            >
              {getInitials(recordCardName(person))}
            </div>
          )}
          <div className="min-w-0 flex-1">
            {relation && <p className="text-[15px] text-[#3D3A34]">{relation}</p>}
            <h1 className="mt-1 font-serif-editorial text-[2.375rem] leading-[1.06] tracking-[-0.015em] text-balance break-words text-[#1B1917] sm:text-5xl lg:text-[3.5rem]">
              {name}
            </h1>
            {lifespan && (
              <p className="mt-2.5 font-serif-editorial text-xl text-[#3D3A34] tabular-nums sm:text-2xl">{lifespan}</p>
            )}
            <div className="mt-4 flex max-w-xl flex-col items-start gap-2">
              <VerificationBadge person={person} sources={sources} className="text-[12px]" />
              <PersonCertainty person={person} />
              {hasPortrait && provenance && <PortraitProvenanceNote provenance={provenance} className="text-[12px]" />}
            </div>
            <div className="mt-6 flex flex-wrap gap-2.5">
              {onPlayFilm && (
                <button
                  onClick={() => onPlayFilm(person.id)}
                  className={`inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-[#1F514C] px-5 text-sm font-semibold whitespace-nowrap text-white transition hover:bg-[#173F3B] sm:w-auto ${FOCUS}`}
                >
                  <Play className="h-4 w-4 shrink-0 fill-current" />
                  {t('Bekijk levensfilm', 'Watch life story film')}
                </button>
              )}
              <button onClick={() => revealTree(onShowInTree)} className={`${secondaryButton} flex-1 sm:flex-none`}>
                <GitBranch className="h-4 w-4 shrink-0" />
                {t('Toon in boom', 'Show in tree')}
              </button>
              <button onClick={() => revealTree(onSetAsRoot)} className={`${secondaryButton} flex-1 sm:flex-none`}>
                <Crosshair className="h-4 w-4 shrink-0" />
                {t('Als startpunt', 'Set as root')}
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* On phones the overview sits between the biography and the rest; on desktop it is the right column. */}
      <div className="mx-auto grid max-w-6xl gap-x-16 gap-y-10 px-5 pt-9 pb-[calc(7.5rem+env(safe-area-inset-bottom))] sm:px-8 sm:pt-12 sm:pb-28 lg:grid-cols-[minmax(0,1fr)_320px] lg:grid-rows-[auto_1fr]">
        <div className="max-w-[66ch] space-y-4 font-serif-editorial text-lg leading-[1.7] text-[#2B2823]">
          {hasBio ? (
            <SubstantiatedBio
              person={person}
              peopleById={peopleById}
              artifactsById={artifactsById}
              sources={sources}
              onSelectPerson={onSelectPerson}
              onPreviewSource={previewSource}
              className="space-y-4"
              leadClassName="text-[#1B1917] sm:text-[21px] sm:leading-[1.6]"
            />
          ) : (
            <p className="text-[#5C5850]">
              {t('Over deze persoon is nog geen levensverhaal geschreven.', 'No life story has been written for this person yet.')}
            </p>
          )}
        </div>

        <aside className="space-y-8 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          {facts.length > 0 && (
            <dl className="space-y-3.5 rounded-lg border border-[#E3DDCF] bg-white p-5">
              {facts.map(([label, value]) => (
                <div key={label}>
                  <dt className="text-[13px] text-[#6B665D]">{label}</dt>
                  <dd className="mt-0.5 text-[15px] leading-snug break-words text-[#1B1917]">{value}</dd>
                </div>
              ))}
            </dl>
          )}

          {hasFamily && (
            <div>
              <h2 className="mb-4 font-serif-editorial text-[22px] leading-tight text-[#1B1917]">
                {t('Familie', 'Family')}
              </h2>
              <div className="space-y-5">
                <RelativeGroup title={t('Ouders', 'Parents')} people={family.parents} onSelectPerson={onSelectPerson} />
                <RelativeGroup
                  title={family.partners.length > 1 ? 'Partners' : 'Partner'}
                  people={family.partners}
                  onSelectPerson={onSelectPerson}
                />
                <RelativeGroup
                  title={t('Voormalig partner', 'Former partner')}
                  people={family.formerPartners}
                  noteFor={() => t('gescheiden', 'divorced')}
                  onSelectPerson={onSelectPerson}
                />
                <RelativeGroup
                  title={t('Broers en zussen', 'Siblings')}
                  people={family.siblings}
                  noteFor={(p) => (isHalfSibling(person, p) ? HALF_SIBLING[p.gender ?? 'U'][lang] : undefined)}
                  onSelectPerson={onSelectPerson}
                />
                <RelativeGroup title={t('Kinderen', 'Children')} people={family.children} onSelectPerson={onSelectPerson} />
              </div>
            </div>
          )}

          <div className="rounded-lg bg-[#F1ECE0] p-5">
            <h2 className="text-[15px] font-semibold text-[#1B1917]">
              {t('Deel deze pagina met familie', 'Share this page with family')}
            </h2>
            <p className="mt-1 text-[13px] leading-snug text-[#5C5850]">
              {t('Alleen wie toegang heeft tot de stamboom kan de link openen.', 'Only people with access to the tree can open the link.')}
            </p>
            <p className="mt-3 rounded-md bg-white px-3 py-2 text-[13px] [overflow-wrap:anywhere] text-[#3D3A34] select-all">
              {getPersonShareUrl(person.id).replace(/^https?:\/\//, '')}
            </p>
            <button
              onClick={copy}
              className={`mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-[#1F514C] px-4 text-sm font-medium transition ${
                copied ? 'bg-[#1F514C] text-white' : 'text-[#1F514C] hover:bg-white'
              } ${FOCUS}`}
            >
              <CopyIcon copied={copied} failed={failed} />
              {copied
                ? t('Link gekopieerd', 'Link copied')
                : failed
                ? t('Kopiëren mislukt', 'Copy failed')
                : t('Kopieer link', 'Copy link')}
            </button>
          </div>
        </aside>

        <div className="min-w-0 space-y-12 lg:col-start-1">
          {personStories.length > 0 && (
            <Section title={t('Familieverhalen', 'Family stories')} count={personStories.length}>
              <div className="space-y-4">
                {(showAllStories ? personStories : personStories.slice(0, STORIES_SHOWN)).map((s) => (
                  <StoryCard
                    key={s.id}
                    story={s}
                    onEnsureStoryLoaded={onEnsureStoryLoaded}
                    prefetchStory={prefetchStory}
                    artifact={s.artifactId ? artifactsById.get(s.artifactId) : undefined}
                    onOpenArtifact={openArtifact}
                  />
                ))}
              </div>
              {!showAllStories && personStories.length > STORIES_SHOWN && (
                <div className="mt-5">
                  <MoreButton onClick={() => setShowAllStories(true)}>
                    {t(`Toon alle ${personStories.length} verhalen`, `Show all ${personStories.length} stories`)}
                  </MoreButton>
                </div>
              )}
            </Section>
          )}

          {lifeLine.length > 0 && (
            <Section title={t('Levenslijn', 'Life line')} count={lifeLine.length}>
              <LifeLine
                entries={lifeLine}
                artifactsById={artifactsById}
                onOpenArtifact={openArtifact}
                onSelectPerson={onSelectPerson}
              />
            </Section>
          )}

          {gallery.length > 0 && (
            <Section title={t("Foto's", 'Photos')} count={gallery.length}>
              <div className="columns-2 gap-4 sm:columns-3">
                {gallery.map((ph) => (
                  <button
                    key={ph.url}
                    onClick={() => setOpenPhotoUrl(ph.url)}
                    className={`group mb-5 block w-full break-inside-avoid text-left ${FOCUS}`}
                  >
                    <img
                      src={ph.url}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      onError={() => markFailed(ph.url)}
                      className="aspect-[4/3] w-full rounded-md bg-[#F1ECE0] object-cover transition group-hover:brightness-95"
                    />
                    <span className="mt-1.5 block text-[13px] leading-snug text-[#3D3A34]">{photoCaption(ph, lang)}</span>
                    {ph.year && <span className="block text-[13px] text-[#6B665D] tabular-nums">{photoYear(ph.year, lang)}</span>}
                  </button>
                ))}
              </div>
            </Section>
          )}

          {artifacts.length > 0 && (
            <Section title={t('Archiefstukken', 'Archive documents')} count={artifacts.length}>
              <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3">
                {artifacts.map((a) => (
                  <button
                    key={a.id}
                    onClick={() => openArtifact?.(a.id)}
                    disabled={!openArtifact}
                    className={`group block self-start text-left ${FOCUS}`}
                  >
                    <img
                      src={a.imageUrl}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="aspect-[4/5] w-full rounded-md border border-[#E3DDCF] bg-[#F1ECE0] object-contain p-2 transition group-enabled:group-hover:brightness-95"
                    />
                    <span className="mt-2 line-clamp-3 text-sm leading-snug font-medium text-[#1B1917]">
                      {artifactTitle(a, lang)}
                    </span>
                    <span className="mt-0.5 block text-[13px] leading-snug text-[#6B665D]">
                      {[a.date && formatRecordDate(a.date, lang), translateArtifactCategory(recordText(a.category), lang)].filter(Boolean).join(', ')}
                    </span>
                  </button>
                ))}
              </div>
            </Section>
          )}

          <Section title={t('Bronnen', 'Sources')} count={sources.length || undefined}>
            {verification && (
              <div className="mb-5 max-w-[66ch] space-y-2 text-[15px] leading-relaxed text-[#3D3A34]">
                <p>{lang === 'nl' ? verification.summaryNl : verification.summaryEn}</p>
                {warnings.map((w, i) => (
                  <p key={i} className="flex items-start gap-2 text-[#8A4429]">
                    <TriangleAlert className="mt-1 h-4 w-4 shrink-0" />
                    <span>{w}</span>
                  </p>
                ))}
              </div>
            )}
            {sources.length > 0 ? (
              <SourceTable sources={sources} onPreviewSource={previewSource} />
            ) : (
              <p className="text-[15px] text-[#5C5850]">
                {t('Aan deze persoon is nog geen bron gekoppeld.', 'No source has been linked to this person yet.')}
              </p>
            )}
            {person.notes && (
              <details className="group mt-6 rounded-lg bg-[#F1ECE0] px-5 py-3.5">
                <summary className={`flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium text-[#1B1917] [&::-webkit-details-marker]:hidden ${FOCUS}`}>
                  {t('Onderzoeksnotities', 'Research notes')}
                  <ChevronDown className="h-4 w-4 shrink-0 transition group-open:rotate-180" />
                </summary>
                <p className="mt-3 max-w-[66ch] pb-1 text-sm leading-relaxed [overflow-wrap:anywhere] whitespace-pre-line text-[#3D3A34]">
                  {person.notes}
                </p>
              </details>
            )}
          </Section>
        </div>
      </div>

      {openPhotoIdx >= 0 && (
        <PhotoModal
          photos={photos}
          index={openPhotoIdx}
          onIndex={(i) => setOpenPhotoUrl(photos[i].url)}
          onClose={() => setOpenPhotoUrl(null)}
        />
      )}
      {openSource && (
        <SourcePreviewSheet
          key={openSource.source.id}
          source={openSource.source}
          linkedArtifact={openSource.artifact}
          onClose={() => setOpenSource(null)}
          onOpenArtifact={openArtifact}
        />
      )}
    </article>
  );
};

/** Full-screen biography of one person. */
export const PersonFullPage: React.FC<PersonFullPageProps> = (props) => {
  const { person, onClose, onCollapseToDrawer, onCopyShareUrl } = props;
  const { lang, t } = useLanguage();
  const { branches } = useArchiveConfig();
  const { copy, copied, failed } = useCopyShareUrl(person.id, onCopyShareUrl);
  const pageRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    return () => opener?.focus?.();
  }, []);

  // A new person starts at the top, with focus on the page so the keyboard scrolls it.
  useEffect(() => {
    pageRef.current?.scrollTo(0, 0);
    pageRef.current?.focus({ preventScroll: true });
  }, [person.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // A photo, document, film or search on top of the page handles Escape itself.
      const top = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
      if (top && !pageRef.current?.contains(top)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) onCloseRef.current();
    };
    // Capture runs before those layers close, while they are still on top.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const branch = getBranchLabel(person.branch, lang, branches).replace(/\s*\(.*\)$/, '');
  const barButton = `inline-flex h-11 min-w-11 items-center justify-center gap-2 rounded-full px-3 text-sm font-medium whitespace-nowrap transition sm:h-9 sm:min-w-9 ${FOCUS}`;
  const copyLabel = copied
    ? t('Link gekopieerd', 'Link copied')
    : failed
    ? t('Kopiëren mislukt', 'Copy failed')
    : t('Kopieer link', 'Copy link');

  return (
    <div
      ref={pageRef}
      role="dialog"
      aria-modal="true"
      aria-label={personName(person, lang)}
      tabIndex={-1}
      className="fixed inset-0 z-40 overflow-y-auto overscroll-contain bg-[#FAF8F3] text-[#1B1917] outline-none"
    >
      <div className="sticky top-0 z-20 border-b border-[#E3DDCF] bg-[#FAF8F3]">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 sm:gap-3 px-3 sm:px-8">
          <nav aria-label={t('Kruimelpad', 'Breadcrumb')} className="min-w-0 pl-1 sm:pl-0">
            <ol className="flex min-w-0 items-center gap-1 sm:gap-2 text-[14px] text-[#6B665D]">
              <li className="shrink-0">
                <button onClick={onClose} className={`min-h-11 sm:min-h-0 ${TEXT_LINK}`}>
                  {t('Stamboom', 'Family tree')}
                </button>
              </li>
              <li className="hidden shrink-0 items-center gap-2 lg:flex">
                <span aria-hidden="true">/</span>
                {branch}
              </li>
              <li className="flex min-w-0 items-center gap-1 sm:gap-2" aria-current="page">
                <span aria-hidden="true">/</span>
                <span className="truncate text-[#1B1917]">{localizeName(recordCardName(person), lang)}</span>
              </li>
            </ol>
          </nav>
          <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
            <button
              onClick={copy}
              title={copyLabel}
              aria-label={copyLabel}
              className={`${barButton} ${
                copied ? 'bg-[#E3EDE9] text-[#1F514C]' : failed ? 'text-[#A3583B]' : 'text-[#3D3A34] hover:bg-[#F1ECE0]'
              }`}
            >
              <CopyIcon copied={copied} failed={failed} />
              <span className="hidden md:inline">{copyLabel}</span>
            </button>
            <span role="status" className="sr-only">
              {copied || failed ? copyLabel : ''}
            </span>
            {onCollapseToDrawer && (
              <button
                onClick={onCollapseToDrawer}
                title={t('Terug naar zijpaneel', 'Back to side panel')}
                aria-label={t('Zijpaneel', 'Side panel')}
                className={`${barButton} text-[#3D3A34] hover:bg-[#F1ECE0]`}
              >
                <Minimize2 className="h-4 w-4 shrink-0" />
                <span className="hidden md:inline">{t('Zijpaneel', 'Side panel')}</span>
              </button>
            )}
            <button
              onClick={onClose}
              title={`${t('Sluiten', 'Close')} (Esc)`}
              aria-label={t('Sluiten', 'Close')}
              className={`${barButton} text-[#3D3A34] hover:bg-[#F1ECE0]`}
            >
              <X className="h-[18px] w-[18px] shrink-0" />
              <span className="hidden md:inline">{t('Sluiten', 'Close')}</span>
            </button>
          </div>
        </div>
      </div>
      <PersonArticle key={person.id} {...props} />
    </div>
  );
};
