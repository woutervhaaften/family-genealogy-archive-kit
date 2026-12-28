import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  BookOpen,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  ExternalLink,
  FileText,
  Flame,
  GitBranch,
  Landmark,
  MapPin,
  Palette,
  RotateCcw,
  ScrollText,
  Search,
  SlidersHorizontal,
  Sparkles,
  UserRound,
  X,
} from 'lucide-react';
import { Artifact, Lang, LineageBranch, Person, PlaceNode, TimelineStory } from '../types/genealogy';
import { formatLifespan } from '../utils/treeLayout';
import { TREE_SCOPES, pickLang, useLanguage } from '../utils/i18n';
import { formatRecordDate, PersonAvatar, personName } from './PersonDrawer';
import { useStoryBody } from '../utils/archiveHydrate';
import { useArchiveConfig } from '../utils/archiveConfig';
import { storyBranch, estimateReadingMinutes, RichStoryText, stripStoryMarkdown } from './RichStoryText';
import {
  FilterActiveChip,
  FilterDropdown,
  type FilterDropdownOption,
  MobileActiveChipsBar,
  MobileFilterSearch,
  MobileFilterSheet,
  MobileFilterTrigger,
  useLoadMoreSentinel,
} from './FilterDropdown';
import { HoverPreviewCard } from './chat/HoverPreviewCard';
import { ArchiveLookupContext } from './chat/types';

export interface StoriesViewProps {
  stories: TimelineStory[];
  onEnsureStoryLoaded?: (id: string) => Promise<void>;
  prefetchStory?: (id: string) => void;
  places: PlaceNode[];
  peopleById: Map<string, Person>;
  artifactsById: Map<string, Artifact>;
  onSelectPerson: (id: string) => void;
  onOpenArtifact: (id: string, list?: Artifact[]) => void;
  initialStoryId?: string | null;
  /** The person drawer sits below the reader, so opening a person closes the reader. */
  selectedPersonId?: string | null;
  onReaderOpenChange?: (open: boolean) => void;
}

type StoryCategory =
  | 'all'
  | 'war-resistance'
  | 'origins-migration'
  | 'art-music-science'
  | 'craft-enterprise'
  | 'discoveries-mysteries'
  | 'life-portraits';

type BranchGroupKey = 'all' | Exclude<LineageBranch, 'core'>;

type PeriodKey =
  | 'all'
  | '16-17c'
  | '18c'
  | '19c'
  | '1900-1939'
  | '1940-1945'
  | '1946-present';

type TraitFilterKey = 'all' | 'long' | 'with-artifact' | 'primary-sources';
type SortKey = 'featured' | 'oldest' | 'newest' | 'longest';

type ExtendedStory = TimelineStory & {
  imageUrl?: string;
  sourceIds?: string[];
};

type ExtendedPlace = PlaceNode & {
  imageUrl?: string;
  photoUrl?: string;
};

interface ResolvedVisual {
  url: string;
  kind: 'artifact' | 'portrait' | 'place';
  tier: 'explicit' | 'source-artifact' | 'place' | 'portrait';
  caption: string;
  artifactId?: string;
  personId?: string;
}

interface EnrichedStory {
  story: ExtendedStory;
  canonicalBranch: LineageBranch;
  category: Exclude<StoryCategory, 'all'>;
  readingMinutes: number;
  wordCount: number;
  hasArtifact: boolean;
  hasPrimarySource: boolean;
  sourceCountHint: number;
  featuredScore: number;
  linkedPeople: Person[];
  visualCandidates: ResolvedVisual[];
  readerVisual: ResolvedVisual | null;
  searchHaystack: string;
}

const PAGE_SIZE = 24;

const PERIOD_OPTIONS: {
  key: PeriodKey;
  labelNl: string;
  labelEn: string;
  matches: (year: number) => boolean;
}[] = [
  { key: 'all', labelNl: 'Alle periodes', labelEn: 'All eras', matches: () => true },
  {
    key: '16-17c',
    labelNl: '16e–17e eeuw',
    labelEn: '16th–17th century',
    matches: (y) => y > 0 && y <= 1699,
  },
  {
    key: '18c',
    labelNl: '18e eeuw',
    labelEn: '18th century',
    matches: (y) => y >= 1700 && y <= 1799,
  },
  {
    key: '19c',
    labelNl: '19e eeuw',
    labelEn: '19th century',
    matches: (y) => y >= 1800 && y <= 1899,
  },
  {
    key: '1900-1939',
    labelNl: '1900–1939',
    labelEn: '1900–1939',
    matches: (y) => y >= 1900 && y <= 1939,
  },
  {
    key: '1940-1945',
    labelNl: '1940–1945 (WOII)',
    labelEn: '1940–1945 (WWII)',
    matches: (y) => y >= 1940 && y <= 1945,
  },
  {
    key: '1946-present',
    labelNl: '1946–heden',
    labelEn: '1946–present',
    matches: (y) => y >= 1946,
  },
];

const PERIOD_BY_KEY = new Map(PERIOD_OPTIONS.map((p) => [p.key, p]));

const CATEGORIES: {
  key: StoryCategory;
  labelNl: string;
  labelEn: string;
  shortNl: string;
  shortEn: string;
  accent: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  {
    key: 'all',
    labelNl: "Alle thema's",
    labelEn: 'All themes',
    shortNl: 'Alle',
    shortEn: 'All',
    accent: '#1C1A17',
    icon: BookOpen,
  },
  {
    key: 'war-resistance',
    labelNl: 'Oorlog & Verzet',
    labelEn: 'War & Resistance',
    shortNl: 'Oorlog & Verzet',
    shortEn: 'War & Resistance',
    accent: '#8B3E2F',
    icon: Flame,
  },
  {
    key: 'origins-migration',
    labelNl: 'Herkomst & Migratie',
    labelEn: 'Origins & Migration',
    shortNl: 'Herkomst & Migratie',
    shortEn: 'Origins & Migration',
    accent: '#2B5F66',
    icon: Compass,
  },
  {
    key: 'art-music-science',
    labelNl: 'Kunst, Muziek & Wetenschap',
    labelEn: 'Art, Music & Science',
    shortNl: 'Kunst & Wetenschap',
    shortEn: 'Art & Science',
    accent: '#7C4D63',
    icon: Palette,
  },
  {
    key: 'craft-enterprise',
    labelNl: 'Vakmanschap & Ondernemen',
    labelEn: 'Craft & Enterprise',
    shortNl: 'Vakmanschap',
    shortEn: 'Craft & Enterprise',
    accent: '#8C6239',
    icon: Landmark,
  },
  {
    key: 'discoveries-mysteries',
    labelNl: 'Ontdekkingen & Mysteries',
    labelEn: 'Discoveries & Mysteries',
    shortNl: 'Ontdekkingen',
    shortEn: 'Discoveries',
    accent: '#3F5D7D',
    icon: Sparkles,
  },
  {
    key: 'life-portraits',
    labelNl: 'Levensportretten',
    labelEn: 'Life Portraits',
    shortNl: 'Levensportretten',
    shortEn: 'Life Portraits',
    accent: '#576B53',
    icon: UserRound,
  },
];

const CATEGORY_BY_KEY = new Map(CATEGORIES.map((c) => [c.key, c]));

const PRIMARY_SOURCE_CITATION_RE =
  /\b(archief|stadsarchief|nationaal archief|rijksarchief|tresoar|rkd|niod|delpher|hga|saa|rad|hco|akte|huwelijksakte|geboorteakte|overlijdensakte|doopboek|doopakte|bevolkingsregister|register|notaris|notarieel|inventaris|dossier|collectie|koninklijk besluit|staatscourant|wiewaswie|openarchieven|militie|testament|transcript|interview|brief|letter|record|certificate)\b/i;

// Score subjects using bilingual vocabulary, independent of names, locations or story IDs.
const CATEGORY_RULES: Record<Exclude<StoryCategory, 'all' | 'life-portraits'>, RegExp> = {
  'war-resistance':
    /\b(woii|wwii|wereldoorlog|world war|oorlog|war|wartime|verzet|resistance|razzia|onderduik\w*|bezetting|deportat\w*|gevangene|prisoner|soldaat|soldier|vluchteling|refugee|bombardement|bombing|bevrijding|liberation|vervolging|persecution)\b/gi,
  'art-music-science':
    /\b(kunst|art|schilder\w*|painter|painting|aquarel|watercolou?r|gallery|museum|architect\w*|muziek|music|viool|violin|piano|componist|composer|liederen|songs|wetenschap|science|onderzoeker|scientist|hoogleraar|professor|wiskunde|mathematics|gedicht|poem|concert|literatuur|tentoonstelling|exhibition|universiteit|university)\b/gi,
  'origins-migration':
    /\b(herkomst|origins?|migrat\w*|emigr\w*|immigr\w*|verhui\w*|oversteek|crossing|geboorteplaats|birthplace|buitenland|abroad|reisroute|journey|reisbeschrijving|travel\w*)\b/gi,
  'craft-enterprise':
    /\b(waterbouw|waterschap|dijk|dyke|aannemer|contractor|schipper|skipper|koopvaardij|merchant|kapitein|captain|schip|schepen|ships?|scheepswerf|werf|shipyard|haven|harbou?r|timmerman|carpenter|boerderij|farm|fabriek|factory|ambacht|craft|gilde|guild|handel|trade|winkel|shop|werkplaats|workshop|ondernem\w*|enterprise|polder)\b/gi,
  'discoveries-mysteries':
    /\b(doorgestreept|doorgehaald|cancelled|teruggevonden|naamswijziging|name change|open vragen|open questions|spelling|raadsel|myster\w*|bewijs|proof|ontdek\w*|discover\w*|reconstruct\w*|achternaam|surname|vondst|verborgen|onbekend|unknown|identiteit|identity|vervalst|forged|alias|schuilnaam)\b/gi,
};

function normToken(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function countMatches(re: RegExp, text: string): number {
  if (!text) return 0;
  re.lastIndex = 0;
  let count = 0;
  while (re.exec(text) !== null) {
    count += 1;
    if (count >= 25) break;
  }
  return count;
}

/** Deterministic thematic classification across bilingual title, subtitle, summary, body, and place. */
function classifyStoryCategory(story: TimelineStory): Exclude<StoryCategory, 'all'> {
  const category = (story as TimelineStory & { category?: string }).category;
  if (category) {
    const match = CATEGORIES.find((c) =>
      [c.key, c.labelNl, c.labelEn].some((label) => normToken(label) === normToken(category))
    );
    if (match && match.key !== 'all') return match.key;
  }
  const titleText = [
    story.title,
    story.titleNl,
    story.titleEn,
    story.subtitle,
    story.subtitleNl,
    story.subtitleEn,
  ]
    .filter(Boolean)
    .join(' ');
  const summaryText = [story.summary, story.summaryNl, story.summaryEn, story.place]
    .filter(Boolean)
    .join(' ');
  // Loading a deferred body must not change its theme or drop it from an active filter.
  const bodyText = story.hasBody ? '' : [story.body, story.bodyNl, story.bodyEn].filter(Boolean).join(' ');

  const scores: Record<Exclude<StoryCategory, 'all' | 'life-portraits'>, number> = {
    'war-resistance': 0,
    'origins-migration': 0,
    'art-music-science': 0,
    'craft-enterprise': 0,
    'discoveries-mysteries': 0,
  };

  for (const cat of Object.keys(CATEGORY_RULES) as (keyof typeof CATEGORY_RULES)[]) {
    const re = CATEGORY_RULES[cat];
    scores[cat] =
      countMatches(re, titleText) * 6 +
      countMatches(re, summaryText) * 2.5 +
      Math.min(5, countMatches(re, bodyText)) * 1;
  }

  if (story.year >= 1940 && story.year <= 1945 && scores['war-resistance'] >= 3) {
    scores['war-resistance'] += 4.5;
  }

  let bestCat: Exclude<StoryCategory, 'all' | 'life-portraits'> = 'war-resistance';
  let bestScore = -1;
  for (const [cat, score] of Object.entries(scores) as [
    Exclude<StoryCategory, 'all' | 'life-portraits'>,
    number,
  ][]) {
    if (score > bestScore) {
      bestScore = score;
      bestCat = cat;
    }
  }

  if (bestScore < 4) return 'life-portraits';
  return bestCat;
}

function formatCompactEra(story: TimelineStory, lang: Lang): string {
  const label = (story.yearLabel || '').trim();
  if (label) return formatRecordDate(label, lang);
  return story.year ? String(story.year) : '';
}

/* ------------------------------------------------------------------ */
/* Museum-Editorial Typographic Card Cover (zero recycled portraits!)  */
/* ------------------------------------------------------------------ */

const EditorialCardPlate: React.FC<{
  entry: EnrichedStory;
  lang: Lang;
  t: (nl: string, en: string) => string;
}> = ({ entry, lang, t }) => {
  const { getBranchMeta } = useArchiveConfig();
  const { story, canonicalBranch, category, hasPrimarySource, sourceCountHint, linkedPeople } = entry;
  const catMeta = CATEGORY_BY_KEY.get(category);
  const CatIcon = catMeta?.icon ?? BookOpen;
  const branchColor = getBranchMeta(canonicalBranch, lang).color;
  const catAccent = catMeta?.accent ?? '#4C4840';
  const branchShort = getBranchMeta(canonicalBranch, lang).shortLabel;
  const displayYear = story.year ? String(story.year) : formatCompactEra(story, lang);
  const eraDetail = formatCompactEra(story, lang);

  return (
    <div
      className="relative flex h-full w-full flex-col justify-between overflow-hidden p-4 select-none"
      style={{
        background: `linear-gradient(140deg, ${branchColor}22 0%, #F5F2EA 54%, ${catAccent}16 100%)`,
      }}
    >
      {/* Subtle museum-monograph inner hairline frame */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-2.5 rounded-xl border border-[#1C1A17]/[0.08]"
      />

      {/* Top micro-row: Theme icon + subtle era detail */}
      <div className="relative z-10 flex items-center justify-between gap-2 px-1">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/75 px-2.5 py-0.5 text-[11px] font-medium text-[#3D3A34] ring-1 ring-[#1C1A17]/[0.07] backdrop-blur-xs">
          <CatIcon className="h-3 w-3 shrink-0 text-[#5C5850]" />
          <span className="truncate">{lang === 'nl' ? catMeta?.shortNl : catMeta?.shortEn}</span>
        </span>
        {hasPrimarySource && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#FAF9F5]/80 px-2 py-0.5 text-[11px] font-medium text-[#5C5850] ring-1 ring-[#1C1A17]/[0.06]">
            <ScrollText className="h-2.5 w-2.5 text-[#8C5E3C]" />
            {sourceCountHint > 1
              ? t(`${sourceCountHint} bronnen`, `${sourceCountHint} sources`)
              : t('Oorspronkelijke bron', 'Primary source')}
          </span>
        )}
      </div>

      {/* Centerpiece: monumental archival Newsreader year + place */}
      <div className="relative z-10 flex flex-col items-center justify-center px-3 text-center">
        <span className="font-serif-editorial text-[42px] leading-none font-light tracking-[-0.025em] text-[#1C1A17]/82 tabular-nums">
          {displayYear || '—'}
        </span>
        {(story.place || (eraDetail && eraDetail !== displayYear)) && (
          <span className="mt-1.5 max-w-[85%] truncate text-[11px] font-medium tracking-wide text-[#5C5850]">
            {story.place || eraDetail}
          </span>
        )}
      </div>

      {/* Bottom footer line: branch tint + people count */}
      <div className="relative z-10 flex items-center justify-between gap-2 px-1 text-[11px] text-[#5C5850]">
        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: branchColor }}
          />
          <span className="truncate">{branchShort}</span>
        </span>
        {linkedPeople.length > 0 && (
          <span className="shrink-0 tabular-nums text-[#6B665D]">
            {linkedPeople.length} {linkedPeople.length === 1 ? t('persoon', 'person') : t('personen', 'people')}
          </span>
        )}
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Editorial Story Reader Modal                                        */
/* ------------------------------------------------------------------ */

interface StoryReaderModalProps extends Pick<StoriesViewProps, 'onEnsureStoryLoaded' | 'prefetchStory'> {
  entry: EnrichedStory;
  positionIndex: number;
  totalCount: number;
  prevEntry: EnrichedStory | null;
  nextEntry: EnrichedStory | null;
  peopleById: Map<string, Person>;
  artifactsById: Map<string, Artifact>;
  archiveLookup: ArchiveLookupContext;
  onClose: () => void;
  onNavigate: (storyId: string) => void;
  onSelectPerson: (personId: string) => void;
  onOpenArtifact: (artifactId: string) => void;
}

const StoryReaderModal: React.FC<StoryReaderModalProps> = ({
  entry,
  onEnsureStoryLoaded,
  prefetchStory,
  positionIndex,
  totalCount,
  prevEntry,
  nextEntry,
  peopleById,
  artifactsById,
  archiveLookup,
  onClose,
  onNavigate,
  onSelectPerson,
  onOpenArtifact,
}) => {
  const { lang, setLang, t } = useLanguage();
  const { getBranchMeta } = useArchiveConfig();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

  const { story, canonicalBranch, category, readingMinutes, linkedPeople, readerVisual: visual } =
    entry;
  const title = pickLang(lang, story.titleNl, story.titleEn, story.title);
  const subtitle = pickLang(lang, story.subtitleNl, story.subtitleEn, story.subtitle);
  const body = pickLang(lang, story.bodyNl, story.bodyEn, story.body);
  const summary = pickLang(lang, story.summaryNl, story.summaryEn, story.summary);
  const fullText = body || summary;
  const { pending: bodyPending, failed, retry } = useStoryBody(story, true, onEnsureStoryLoaded);
  const prevId = prevEntry?.story.id;
  const nextId = nextEntry?.story.id;
  useEffect(() => {
    if (prevId) prefetchStory?.(prevId);
    if (nextId) prefetchStory?.(nextId);
  }, [prevId, nextId, prefetchStory]);
  const catMeta = CATEGORY_BY_KEY.get(category);
  const era = formatCompactEra(story, lang);
  const branchColor = getBranchMeta(canonicalBranch, lang).color;
  const branchShort = getBranchMeta(canonicalBranch, lang).shortLabel;

  const backedArtifactId = story.artifactId || visual?.artifactId;
  const backedArtifact = backedArtifactId ? artifactsById.get(backedArtifactId) : undefined;
  const showVisual = !!visual && !imageFailed;

  const handleOpenPersonFromReader = useCallback(
    (pid: string) => {
      onClose();
      onSelectPerson(pid);
    },
    [onClose, onSelectPerson],
  );

  useEffect(() => {
    setImageFailed(false);
    scrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  }, [story.id]);

  useEffect(() => {
    const opener = document.activeElement;
    scrollRef.current?.focus({ preventScroll: true });
    return () => {
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!['Escape', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      const top = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
      if (top && scrollRef.current && !scrollRef.current.contains(top)) return;

      e.stopImmediatePropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        if (e.repeat) return;
        onClose();
      } else if (e.key === 'ArrowLeft' && prevEntry) {
        e.preventDefault();
        onNavigate(prevEntry.story.id);
      } else if (e.key === 'ArrowRight' && nextEntry) {
        e.preventDefault();
        onNavigate(nextEntry.story.id);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, onNavigate, prevEntry, nextEntry]);

  return (
    <div
      ref={scrollRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[35] overflow-y-auto overscroll-contain bg-[#FAF8F3] text-[#1C1A17] outline-none"
    >
      {/* Serene Sticky Reading Bar */}
      <div className="sticky top-0 z-20 border-b border-[#E6E2D8] bg-[#FAF8F3]/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between gap-1 px-2 sm:gap-3 sm:px-8">
          <button
            onClick={onClose}
            aria-label={t('Alle verhalen', 'All stories')}
            className="inline-flex min-h-10 min-w-10 items-center justify-center gap-2 rounded-full px-2.5 text-[12px] font-medium text-[#4C4840] transition hover:bg-[#EFECE4] hover:text-[#1C1A17] sm:text-[12px]"
          >
            <ArrowLeft className="h-4 w-4 shrink-0" />
            <span className="hidden min-[380px]:inline">{t('Alle verhalen', 'All stories')}</span>
          </button>

          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <div
              role="group"
              aria-label={t('Taalkeuze', 'Language')}
              className="inline-flex rounded-full border border-[#E6E2D8] bg-white p-0.5 text-[11px] font-semibold"
            >
              {(['nl', 'en'] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  lang={code}
                  aria-pressed={lang === code}
                  onClick={() => setLang(code)}
                  className={`min-h-10 min-w-10 rounded-full transition sm:min-h-8 sm:min-w-9 ${
                    lang === code ? 'bg-[#1C1A17] text-[#FAF9F5]' : 'text-[#6B665D] hover:bg-[#EFECE4]'
                  }`}
                >
                  {code.toUpperCase()}
                </button>
              ))}
            </div>
            {totalCount > 1 && positionIndex >= 0 && (
              <span className="hidden pr-1.5 text-[11px] font-medium text-[#6B665D] tabular-nums sm:inline">
                {positionIndex + 1} / {totalCount}
              </span>
            )}
            <button
              onClick={() => prevEntry && onNavigate(prevEntry.story.id)}
              disabled={!prevEntry}
              aria-label={t('Vorig verhaal', 'Previous story')}
              title={
                prevEntry
                  ? pickLang(lang, prevEntry.story.titleNl, prevEntry.story.titleEn, prevEntry.story.title)
                  : undefined
              }
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#E6E2D8] bg-white text-[#4C4840] transition hover:border-[#C9C2B4] hover:text-[#1C1A17] disabled:opacity-30"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              onClick={() => nextEntry && onNavigate(nextEntry.story.id)}
              disabled={!nextEntry}
              aria-label={t('Volgend verhaal', 'Next story')}
              title={
                nextEntry
                  ? pickLang(lang, nextEntry.story.titleNl, nextEntry.story.titleEn, nextEntry.story.title)
                  : undefined
              }
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#E6E2D8] bg-white text-[#4C4840] transition hover:border-[#C9C2B4] hover:text-[#1C1A17] disabled:opacity-30"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <button
              onClick={onClose}
              aria-label={t('Sluiten', 'Close')}
              title={`${t('Sluiten', 'Close')} (Esc)`}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[#5C5850] transition hover:bg-[#EFECE4] hover:text-[#1C1A17]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Book-like Editorial Column */}
      <article className="mx-auto max-w-[740px] px-5 pt-8 pb-28 sm:px-8 sm:pt-12 sm:pb-32">
        {/* Category, Branch, Era, Place & Reading Time */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[12px] text-[#6B665D]">
          {catMeta && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E6E2D8] bg-white px-3 py-1 font-medium text-[#1C1A17]">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: catMeta.accent }}
              />
              {lang === 'nl' ? catMeta.labelNl : catMeta.labelEn}
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 font-medium text-[#4C4840]">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: branchColor }}
            />
            {branchShort}
          </span>
          {era && (
            <>
              <span aria-hidden="true" className="hidden text-[#CBC4B6] sm:inline">·</span>
              <span className="font-medium text-[#9B563A] tabular-nums">{era}</span>
            </>
          )}
          {story.place && (
            <>
              <span aria-hidden="true" className="hidden text-[#CBC4B6] sm:inline">·</span>
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5 text-[#8C867B]" />
                {story.place}
              </span>
            </>
          )}
          <span aria-hidden="true" className="hidden text-[#CBC4B6] sm:inline">·</span>
          <span className="inline-flex items-center gap-1 text-[#6B665D]">
            <Clock className="h-3.5 w-3.5" />
            {readingMinutes} {t('min lezen', 'min read')}
          </span>
        </div>

        {/* Title & Subtitle */}
        <h1 className="mt-5 font-serif-editorial text-[2rem] leading-[1.14] font-normal tracking-[-0.015em] text-balance text-[#1C1A17] sm:text-[2.65rem]">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-3 font-serif-editorial text-xl leading-relaxed text-[#5C5850] italic">
            {subtitle}
          </p>
        )}

        {/* Historical Visual Plate (clickable to ArtifactLightbox if artifact-backed) */}
        {showVisual && (
          <figure className="mt-6 overflow-hidden rounded-2xl border border-[#E6E2D8] bg-white p-2 shadow-[0_6px_24px_rgba(28,25,20,0.06)]">
            {backedArtifact ? (
              <button
                type="button"
                onClick={() => onOpenArtifact(backedArtifact.id)}
                className="group relative flex h-[min(70vw,380px)] w-full items-center justify-center overflow-hidden rounded-xl bg-[#F2EFE8] text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1F514C]"
              >
                <img
                  src={visual.url}
                  alt={visual.caption}
                  decoding="async"
                  onError={() => setImageFailed(true)}
                  className={`h-full w-full transition duration-500 group-hover:scale-[1.015] ${
                    visual.kind === 'artifact'
                      ? 'object-contain p-2'
                      : visual.kind === 'portrait'
                      ? 'object-contain py-3'
                      : 'object-cover object-center'
                  }`}
                />
                <span className="absolute right-3 bottom-3 inline-flex items-center gap-1.5 rounded-full bg-[#1C1A17]/82 px-3 py-1.5 text-[11px] font-medium text-[#FAF9F5] backdrop-blur-xs transition group-hover:bg-[#1F514C]">
                  <ExternalLink className="h-3 w-3" />
                  {t('Open archiefstuk', 'Inspect document')}
                </span>
              </button>
            ) : visual.kind === 'portrait' ? (
              <div className="flex h-[min(68vw,320px)] w-full items-center justify-center rounded-xl bg-[#F4F1EA] px-4 py-4">
                <img
                  src={visual.url}
                  alt={visual.caption}
                  decoding="async"
                  onError={() => setImageFailed(true)}
                  className="max-h-full max-w-full rounded-lg bg-white object-contain shadow-[0_8px_22px_rgba(28,25,20,0.12)] ring-4 ring-white"
                />
              </div>
            ) : (
              <div className="flex h-[min(66vw,340px)] w-full items-center justify-center overflow-hidden rounded-xl bg-[#F2EFE8]">
                <img
                  src={visual.url}
                  alt={visual.caption}
                  decoding="async"
                  onError={() => setImageFailed(true)}
                  className={`h-full w-full ${
                    visual.kind === 'artifact'
                      ? 'object-contain p-2'
                      : 'object-cover object-center'
                  }`}
                />
              </div>
            )}
            <figcaption className="flex flex-wrap items-center justify-between gap-2 px-2.5 pt-2.5 pb-1 text-[12px] text-[#6B665D]">
              <span>{visual.caption}</span>
              {backedArtifact && (
                <button
                  type="button"
                  onClick={() => onOpenArtifact(backedArtifact.id)}
                  className="inline-flex items-center gap-1 font-medium text-[#1F514C] hover:underline max-sm:min-h-10"
                >
                  <FileText className="h-3.5 w-3.5" />
                  {t('Bekijk origineel archiefstuk', 'View archival document')}
                </button>
              )}
            </figcaption>
          </figure>
        )}

        {/* Formatted Editorial Prose with Hover-Portrait Person Linking */}
        <div
          className="mt-8 border-t border-[#E6E2D8] pt-7 max-sm:[&_button]:inline-block max-sm:[&_button]:min-h-10 max-sm:[&_button]:min-w-10"
          aria-busy={bodyPending}
        >
          {failed ? (
            <div role="alert" className="min-h-[65vh] text-sm text-[#4C4840]">
              <p>{t('Het verhaal kon niet worden geladen.', 'The story could not be loaded.')}</p>
              <button type="button" onClick={retry} className="min-h-10 text-[#1F514C] underline">
                {t('Opnieuw proberen', 'Try again')}
              </button>
            </div>
          ) : bodyPending ? (
            <div role="status" className="min-h-[65vh] space-y-8 py-2 motion-safe:animate-pulse">
              <span className="sr-only">{t('Verhaal laden…', 'Loading story…')}</span>
              {['w-2/3', 'w-4/5', 'w-3/4', 'w-5/6', 'w-1/2'].map((width, idx) => (
                <div key={`${width}-${idx}`} className="space-y-4">
                  <div className="h-3 rounded-full bg-[#ECE6DB]" />
                  <div className="h-3 w-11/12 rounded-full bg-[#ECE6DB]" />
                  <div className={`h-3 rounded-full bg-[#ECE6DB] ${width}`} />
                </div>
              ))}
            </div>
          ) : (
            <RichStoryText
              text={fullText}
              variant="reader"
              leadFirstParagraph
              peopleById={peopleById}
              priorityPeople={linkedPeople}
              archiveLookup={archiveLookup}
              lang={lang}
              onSelectPerson={handleOpenPersonFromReader}
            />
          )}
        </div>

        {/* Linked People Portrait Pills with HoverPreviewCard */}
        {linkedPeople.length > 0 && (
          <section className="mt-10 border-t border-[#E6E2D8] pt-7">
            <h2 className="text-[11px] font-semibold tracking-[0.12em] text-[#7B756A] uppercase">
              {t('Personen in dit verhaal', 'People in this story')} ({linkedPeople.length})
            </h2>
            <div className="mt-3.5 flex flex-wrap gap-2.5">
              {linkedPeople.map((p) => {
                const life = formatLifespan(p, lang);
                return (
                  <HoverPreviewCard
                    key={p.id}
                    target={{ kind: 'person', id: p.id, personId: p.id, title: personName(p, lang) }}
                    archive={archiveLookup}
                    lang={lang}
                    onActivate={() => handleOpenPersonFromReader(p.id)}
                  >
                    <button
                      type="button"
                      onClick={() => handleOpenPersonFromReader(p.id)}
                      className="group inline-flex items-center gap-2.5 rounded-full border border-[#E6E2D8] bg-white py-1.5 pr-3.5 pl-1.5 text-left transition hover:border-[#1F514C]/45 hover:bg-[#F5F2EB] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1F514C]"
                    >
                      <PersonAvatar
                        person={p}
                        className="h-8 w-8 ring-1 ring-[#E6E2D8]"
                        textClassName="text-[11px] font-semibold"
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-[12px] font-medium text-[#1C1A17] group-hover:text-[#1F514C]">
                          {personName(p, lang)}
                        </span>
                        {life && (
                          <span className="block text-[11px] text-[#7B756A] tabular-nums">
                            {life}
                          </span>
                        )}
                      </span>
                    </button>
                  </HoverPreviewCard>
                );
              })}
            </div>
          </section>
        )}

        {/* Primary Source Citation */}
        {story.sourceCitation && (
          <aside className="mt-8 rounded-xl border border-[#E6E2D8] bg-[#F2EFE8]/85 px-5 py-4">
            <div className="flex items-start gap-2.5">
              <ScrollText className="mt-0.5 h-4 w-4 shrink-0 text-[#7B756A]" />
              <div className="min-w-0">
                <div className="text-[11px] font-semibold tracking-[0.1em] text-[#7B756A] uppercase">
                  {t('Bronvermelding', 'Primary source')}
                </div>
                <p className="mt-1 text-[12px] leading-relaxed break-words text-[#4C4840]">
                  {story.sourceCitation}
                </p>
              </div>
            </div>
          </aside>
        )}

        {/* Prev / Next Story Page-Turner */}
        {(prevEntry || nextEntry) && (
          <nav
            aria-label={t('Verhaalnavigatie', 'Story navigation')}
            className="mt-10 grid grid-cols-1 gap-3 border-t border-[#E6E2D8] pt-7 sm:grid-cols-2"
          >
            {prevEntry ? (
              <button
                type="button"
                onClick={() => onNavigate(prevEntry.story.id)}
                className="group flex flex-col items-start rounded-xl border border-[#E6E2D8] bg-white p-4 text-left transition hover:border-[#C9C2B4] hover:bg-[#FCFBF8]"
              >
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#7B756A]">
                  <ArrowLeft className="h-3.5 w-3.5 transition group-hover:-translate-x-0.5" />
                  {t('Vorig verhaal', 'Previous story')}
                </span>
                <span className="mt-1.5 line-clamp-2 font-serif-editorial text-[16px] leading-snug text-[#1C1A17] group-hover:text-[#1F514C]">
                  {pickLang(
                    lang,
                    prevEntry.story.titleNl,
                    prevEntry.story.titleEn,
                    prevEntry.story.title,
                  )}
                </span>
              </button>
            ) : (
              <div className="hidden sm:block" />
            )}

            {nextEntry && (
              <button
                type="button"
                onClick={() => onNavigate(nextEntry.story.id)}
                className="group flex flex-col items-end rounded-xl border border-[#E6E2D8] bg-white p-4 text-right transition hover:border-[#C9C2B4] hover:bg-[#FCFBF8]"
              >
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#7B756A]">
                  {t('Volgend verhaal', 'Next story')}
                  <ArrowRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" />
                </span>
                <span className="mt-1.5 line-clamp-2 font-serif-editorial text-[16px] leading-snug text-[#1C1A17] group-hover:text-[#1F514C]">
                  {pickLang(
                    lang,
                    nextEntry.story.titleNl,
                    nextEntry.story.titleEn,
                    nextEntry.story.title,
                  )}
                </span>
              </button>
            )}
          </nav>
        )}
      </article>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Main Stories Reading Room                                           */
/* ------------------------------------------------------------------ */

export const StoriesView: React.FC<StoriesViewProps> = ({
  stories,
  onEnsureStoryLoaded,
  prefetchStory,
  places,
  peopleById,
  artifactsById,
  onSelectPerson,
  onOpenArtifact,
  initialStoryId,
  selectedPersonId,
  onReaderOpenChange,
}) => {
  const { lang, t } = useLanguage();
  const { getBranchMeta } = useArchiveConfig();
  const [category, setCategory] = useState<StoryCategory>('all');
  const [branchFilter, setBranchFilter] = useState<BranchGroupKey>('all');
  const [periodFilter, setPeriodFilter] = useState<PeriodKey>('all');
  const [traitFilter, setTraitFilter] = useState<TraitFilterKey>('all');
  const [sortBy, setSortBy] = useState<SortKey>('featured');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [activeStoryId, setActiveStoryId] = useState<string | null>(initialStoryId ?? null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const catalogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (selectedPersonId) setActiveStoryId(null);
  }, [selectedPersonId]);

  const safeStories = useMemo(() => (stories ?? []) as ExtendedStory[], [stories]);
  const safePlaces = useMemo(() => (places ?? []) as ExtendedPlace[], [places]);

  const archiveLookup = useMemo<ArchiveLookupContext>(
    () => ({ peopleById, artifactsById }),
    [peopleById, artifactsById],
  );

  const markImageFailed = useCallback((url: string) => {
    setFailedImages((prev) => (prev[url] ? prev : { ...prev, [url]: true }));
  }, []);

  // Index all places with real historical images (heroImageUrl / imageUrl / photoUrl)
  const placesWithImages = useMemo(() => {
    return safePlaces
      .map((pl) => {
        const urls = Array.from(
          new Set([pl.heroImageUrl, pl.imageUrl, pl.photoUrl].filter((u): u is string => Boolean(u))),
        );
        if (urls.length === 0) return null;
        const tokens = [pl.name, pl.nameNl, pl.nameEn, pl.region]
          .filter((x): x is string => !!x)
          .map((x) => normToken(x.split('(')[0]))
          .filter((x) => x.length >= 4);
        return {
          place: pl,
          urls,
          tokens: Array.from(new Set(tokens)),
          personSet: new Set(pl.personIds ?? []),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [safePlaces]);

  // Index artifacts by personId and by sourceId token for smart story matching
  const { artifactsByPersonId, artifactsBySourceToken } = useMemo(() => {
    const byPerson = new Map<string, Artifact[]>();
    const bySource = new Map<string, Artifact[]>();
    for (const art of artifactsById.values()) {
      if (!art.imageUrl) continue;
      for (const pid of art.linkedPersonIds ?? []) {
        const list = byPerson.get(pid);
        if (list) list.push(art);
        else byPerson.set(pid, [art]);
      }
      // Map `scan-src-...` -> `src-...` sourceId linkage when present
      if (art.id.startsWith('scan-')) {
        const srcKey = art.id.slice(5);
        const list = bySource.get(srcKey);
        if (list) list.push(art);
        else bySource.set(srcKey, [art]);
      }
      if (art.sourceUrl) {
        const list = bySource.get(art.sourceUrl);
        if (list) list.push(art);
        else bySource.set(art.sourceUrl, [art]);
      }
    }
    return { artifactsByPersonId: byPerson, artifactsBySourceToken: bySource };
  }, [artifactsById]);

  // Reuse scores and visual matches for stories untouched by a detail response.
  const enrichStory = useMemo(() => {
    const cache = new WeakMap<ExtendedStory, EnrichedStory>();
    return (story: ExtendedStory): EnrichedStory => {
      const cached = cache.get(story);
      if (cached) return cached;
      const canonicalBranch = storyBranch(story, peopleById);
      const linkedPeople = (story.linkedPersonIds ?? [])
        .map((id) => peopleById.get(id))
        .filter((p): p is Person => !!p);
      const category = classifyStoryCategory(story);

      const localizedBody = pickLang(lang, story.bodyNl, story.bodyEn, story.body);
      const localizedSummary = pickLang(lang, story.summaryNl, story.summaryEn, story.summary);
      const plainBody = story.hasBody ? '' : stripStoryMarkdown(localizedBody || localizedSummary);
      const wordCount = story.wordCount ?? (plainBody ? plainBody.split(/\s+/).length : 0);
      const readingMinutes = story.readMinutes ?? estimateReadingMinutes(localizedBody || localizedSummary);

      // Build ordered visual candidates:
      // 1. Explicit story.artifactId / story.imageUrl / story.thumbnailUrl
      // 2. Artifacts matched via story.sourceIds or linked people (closest year, curated first)
      // 3. Linked place historical images (matched by place/title tokens, then person places)
      // 4. Verified linked-person portraits (only used in grid if not already shown!)
      const candidates: ResolvedVisual[] = [];
      const seenCandidateUrls = new Set<string>();
      const pushCandidate = (cand: ResolvedVisual) => {
        if (!cand.url || seenCandidateUrls.has(cand.url)) return;
        seenCandidateUrls.add(cand.url);
        candidates.push(cand);
      };

      // Tier 1: Explicit artifact or story image
      if (story.artifactId) {
        const art = artifactsById.get(story.artifactId);
        if (art?.imageUrl) {
          pushCandidate({
            url: art.imageUrl,
            kind: 'artifact',
            tier: 'explicit',
            caption: pickLang(lang, art.titleNl, art.titleEn, art.title),
            artifactId: art.id,
          });
        }
      }
      if (story.imageUrl) {
        pushCandidate({
          url: story.imageUrl,
          kind: 'artifact',
          tier: 'explicit',
          caption: pickLang(lang, story.titleNl, story.titleEn, story.title),
        });
      }
      if (story.thumbnailUrl) {
        pushCandidate({
          url: story.thumbnailUrl,
          kind: 'artifact',
          tier: 'explicit',
          caption: pickLang(lang, story.titleNl, story.titleEn, story.title),
        });
      }

      // Tier 2: Source-matched artifacts & closely dated person-linked artifacts
      const matchedArtifacts: Artifact[] = [];
      const seenArtIds = new Set<string>(story.artifactId ? [story.artifactId] : []);
      for (const sid of story.sourceIds ?? []) {
        const direct = artifactsById.get(sid);
        if (direct?.imageUrl && !seenArtIds.has(direct.id)) {
          seenArtIds.add(direct.id);
          matchedArtifacts.push(direct);
        }
        for (const a of artifactsBySourceToken.get(sid) ?? []) {
          if (a.imageUrl && !seenArtIds.has(a.id)) {
            seenArtIds.add(a.id);
            matchedArtifacts.push(a);
          }
        }
      }
      const personLinkedArtifacts: Artifact[] = [];
      for (const p of linkedPeople) {
        for (const aid of p.artifactIds ?? []) {
          const art = artifactsById.get(aid);
          if (art?.imageUrl && !seenArtIds.has(art.id)) {
            seenArtIds.add(art.id);
            personLinkedArtifacts.push(art);
          }
        }
        for (const art of artifactsByPersonId.get(p.id) ?? []) {
          if (art.imageUrl && !seenArtIds.has(art.id)) {
            seenArtIds.add(art.id);
            personLinkedArtifacts.push(art);
          }
        }
      }
      // Prefer artifacts closely dated to the story year (<= 15 years gap) and curated tier first
      personLinkedArtifacts.sort((a, b) => {
        const aGap = story.year && a.year ? Math.abs(a.year - story.year) : 999;
        const bGap = story.year && b.year ? Math.abs(b.year - story.year) : 999;
        const aClose = aGap <= 8 ? 0 : aGap <= 25 ? 1 : 2;
        const bClose = bGap <= 8 ? 0 : bGap <= 25 ? 1 : 2;
        if (aClose !== bClose) return aClose - bClose;
        const aCur = a.tier !== 'scan' ? 0 : 1;
        const bCur = b.tier !== 'scan' ? 0 : 1;
        if (aCur !== bCur) return aCur - bCur;
        return aGap - bGap;
      });

      for (const art of [...matchedArtifacts, ...personLinkedArtifacts.filter((a) => {
        if (!story.year || !a.year) return a.tier !== 'scan';
        return Math.abs(a.year - story.year) <= 25;
      })]) {
        pushCandidate({
          url: art.imageUrl,
          kind: 'artifact',
          tier: 'source-artifact',
          caption: pickLang(lang, art.titleNl, art.titleEn, art.title),
          artifactId: art.id,
        });
      }

      // Tier 3: Linked place historical images (place/title token match first, then person places)
      const placeProbe = normToken(
        `${story.place || ''} ${story.titleNl || story.title} ${story.summaryNl || story.summary}`,
      );
      if (placeProbe) {
        for (const item of placesWithImages) {
          if (item.tokens.some((tok) => placeProbe.includes(tok))) {
            const cap = pickLang(lang, item.place.nameNl, item.place.nameEn, item.place.name);
            for (const url of item.urls) {
              pushCandidate({ url, kind: 'place', tier: 'place', caption: cap });
            }
          }
        }
      }
      for (const p of linkedPeople) {
        for (const item of placesWithImages) {
          if (item.personSet.has(p.id)) {
            const cap = pickLang(lang, item.place.nameNl, item.place.nameEn, item.place.name);
            for (const url of item.urls) {
              pushCandidate({ url, kind: 'place', tier: 'place', caption: cap });
            }
          }
        }
      }

      // Tier 4: Verified portraits of linked people (strictly deduplicated at grid time!)
      for (const p of linkedPeople) {
        if (p.portrait && p.portraitProvenance?.status !== 'inferred') {
          pushCandidate({
            url: p.portrait,
            kind: 'portrait',
            tier: 'portrait',
            caption: personName(p, lang),
            personId: p.id,
          });
        }
      }

      const hasArtifact = Boolean(
        (story.artifactId && artifactsById.has(story.artifactId)) || matchedArtifacts.length > 0,
      );
      const sourceIdsCount = (story.sourceIds ?? []).length;
      const citationText = (story.sourceCitation ?? '').trim();
      const hasPrimarySource =
        sourceIdsCount > 0 || (Boolean(citationText) && PRIMARY_SOURCE_CITATION_RE.test(citationText));
      const sourceCountHint =
        sourceIdsCount > 0
          ? sourceIdsCount
          : citationText
          ? Math.max(1, citationText.split(/[;·]/).filter((seg) => seg.trim().length > 6).length)
          : 0;

      const readerVisual = candidates[0] ?? null;
      const hasMultiParagraph = story.hasMultiParagraph ?? /\n\n|\*\*|^#{1,4}\s/m.test(story.bodyNl || story.body || '');
      const featuredScore =
        (hasArtifact ? 140 : 0) +
        (hasPrimarySource ? 50 : 0) +
        (readerVisual?.tier === 'explicit'
          ? 70
          : readerVisual?.tier === 'source-artifact'
          ? 50
          : readerVisual?.tier === 'place'
          ? 30
          : readerVisual
          ? 15
          : 0) +
        (hasMultiParagraph ? 60 : 0) +
        Math.min(240, Math.round(wordCount * 0.4)) +
        Math.min(40, linkedPeople.length * 6);

      const searchHaystack = normToken(
        [
          story.title,
          story.titleNl,
          story.titleEn,
          story.subtitle,
          story.subtitleNl,
          story.subtitleEn,
          story.summary,
          story.summaryNl,
          story.summaryEn,
          plainBody,
          story.place,
          story.yearLabel,
          story.year ? String(story.year) : '',
          story.sourceCitation,
          ...linkedPeople.map((p) => p.displayName),
        ]
          .filter(Boolean)
          .join(' '),
      );

      const entry: EnrichedStory = {
        story,
        canonicalBranch,
        category,
        readingMinutes,
        wordCount,
        hasArtifact,
        hasPrimarySource,
        sourceCountHint,
        featuredScore,
        linkedPeople,
        visualCandidates: candidates,
        readerVisual,
        searchHaystack,
      };
      cache.set(story, entry);
      return entry;
    };
  }, [
    peopleById,
    artifactsById,
    artifactsByPersonId,
    artifactsBySourceToken,
    placesWithImages,
    lang,
  ]);

  const enrichedStories = useMemo(() => safeStories.map(enrichStory), [safeStories, enrichStory]);

  // Visible canonical branches (respects allowedTrees: only show branches with visible stories)
  const availableBranchOptions = useMemo(() => {
    const present = new Set(enrichedStories.map((item) => item.canonicalBranch));
    return TREE_SCOPES.filter((key) => present.has(key)).map((key) => ({
      key,
      ...getBranchMeta(key, lang),
    }));
  }, [enrichedStories, getBranchMeta, lang]);

  const matchesSearch = useCallback(
    (item: EnrichedStory, terms: string[]) =>
      terms.length === 0 || terms.every((term) => item.searchHaystack.includes(term)),
    [],
  );

  const matchesTrait = useCallback((item: EnrichedStory, trait: TraitFilterKey) => {
    if (trait === 'all') return true;
    if (trait === 'long') return item.readingMinutes >= 4;
    if (trait === 'with-artifact') return item.hasArtifact;
    if (trait === 'primary-sources') return item.hasPrimarySource;
    return true;
  }, []);

  const searchTerms = useMemo(() => {
    const q = normToken(deferredQuery);
    return q ? q.split(' ').filter(Boolean) : [];
  }, [deferredQuery]);

  // Search applies everywhere; each facet counts matches against the other three only.
  const { categoryCounts, branchCounts, periodCounts, traitCounts, matchingStories } = useMemo(() => {
    const categoryCounts = new Map<StoryCategory, number>();
    const branchCounts = new Map<BranchGroupKey, number>();
    const periodCounts = new Map<PeriodKey, number>();
    const traitCounts = new Map<TraitFilterKey, number>();
    const matchingStories: EnrichedStory[] = [];
    const periodFn = PERIOD_BY_KEY.get(periodFilter)?.matches ?? (() => true);
    function increment<K>(counts: Map<K, number>, key: K) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    for (const item of enrichedStories) {
      if (!matchesSearch(item, searchTerms)) continue;
      const themeMatches = category === 'all' || item.category === category;
      const branchMatches = branchFilter === 'all' || item.canonicalBranch === branchFilter;
      const periodMatches = periodFn(item.story.year);
      const traitMatches = matchesTrait(item, traitFilter);

      if (branchMatches && periodMatches && traitMatches) {
        increment(categoryCounts, 'all');
        increment(categoryCounts, item.category);
        if (themeMatches) matchingStories.push(item);
      }
      if (themeMatches && periodMatches && traitMatches) {
        increment(branchCounts, 'all');
        if (item.canonicalBranch !== 'core') increment(branchCounts, item.canonicalBranch);
      }
      if (themeMatches && branchMatches && traitMatches) {
        for (const period of PERIOD_OPTIONS) {
          if (period.matches(item.story.year)) increment(periodCounts, period.key);
        }
      }
      if (themeMatches && branchMatches && periodMatches) {
        increment(traitCounts, 'all');
        if (matchesTrait(item, 'long')) increment(traitCounts, 'long');
        if (item.hasArtifact) increment(traitCounts, 'with-artifact');
        if (item.hasPrimarySource) increment(traitCounts, 'primary-sources');
      }
    }
    return { categoryCounts, branchCounts, periodCounts, traitCounts, matchingStories };
  }, [enrichedStories, category, branchFilter, periodFilter, traitFilter, searchTerms, matchesTrait, matchesSearch]);

  // Sorting does not affect facet counts.
  const filteredStories = useMemo(() => {
    const list = [...matchingStories];

    list.sort((a, b) => {
      if (sortBy === 'featured') {
        if (b.featuredScore !== a.featuredScore) return b.featuredScore - a.featuredScore;
        return b.wordCount - a.wordCount;
      }
      if (sortBy === 'longest') {
        if (b.wordCount !== a.wordCount) return b.wordCount - a.wordCount;
        return b.featuredScore - a.featuredScore;
      }
      if (sortBy === 'oldest') {
        const ay = a.story.year || 9999;
        const by = b.story.year || 9999;
        if (ay !== by) return ay - by;
        return b.featuredScore - a.featuredScore;
      }
      const ay = a.story.year || 0;
      const by = b.story.year || 0;
      if (ay !== by) return by - ay;
      return b.featuredScore - a.featuredScore;
    });

    return list;
  }, [matchingStories, sortBy]);

  // Lead with the strongest visible story, then favor distinct themes.
  const spotlight = useMemo(() => {
    if (enrichedStories.length === 0) {
      return { hero: null as EnrichedStory | null, picks: [] as EnrichedStory[] };
    }
    const ranked = [...enrichedStories].sort(
      (a, b) => b.featuredScore - a.featuredScore || b.wordCount - a.wordCount,
    );

    const hero = ranked[0] ?? null;
    const picks: EnrichedStory[] = [];
    const usedIds = new Set<string>(hero ? [hero.story.id] : []);
    const usedCategories = new Set<string>(hero ? [hero.category] : []);

    for (const item of ranked) {
      if (picks.length >= 3) break;
      if (usedIds.has(item.story.id)) continue;
      if (!usedCategories.has(item.category)) {
        picks.push(item);
        usedIds.add(item.story.id);
        usedCategories.add(item.category);
      }
    }
    for (const item of ranked) {
      if (picks.length >= 3) break;
      if (usedIds.has(item.story.id)) continue;
      picks.push(item);
      usedIds.add(item.story.id);
    }

    return { hero, picks };
  }, [enrichedStories]);

  // Reset pagination when filters change
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [category, branchFilter, periodFilter, traitFilter, sortBy, deferredQuery]);

  const activeCount = [
    category !== 'all',
    branchFilter !== 'all',
    periodFilter !== 'all',
    traitFilter !== 'all',
    sortBy !== 'featured',
  ].filter(Boolean).length;
  const hasActiveFilter = activeCount > 0 || Boolean(query.trim());
  const showSpotlight = !hasActiveFilter && spotlight.hero !== null;

  const spotlightIds = useMemo(() => {
    if (!showSpotlight) return new Set<string>();
    const s = new Set<string>();
    if (spotlight.hero) s.add(spotlight.hero.story.id);
    for (const p of spotlight.picks) s.add(p.story.id);
    return s;
  }, [showSpotlight, spotlight]);

  const gridStories = useMemo(() => {
    if (!showSpotlight) return filteredStories;
    return filteredStories.filter((item) => !spotlightIds.has(item.story.id));
  }, [filteredStories, showSpotlight, spotlightIds]);

  const hasMore = visibleCount < gridStories.length;
  const loadMore = () => setVisibleCount((n) => n + PAGE_SIZE);
  const loadMoreRef = useLoadMoreSentinel(hasMore, loadMore);
  const displayedStories = useMemo(
    () => gridStories.slice(0, visibleCount),
    [gridStories, visibleCount],
  );

  /**
   * Grid-wide cover deduplication
   * Assigns every visible Spotlight + Grid card the highest-priority candidate URL not
   * yet used on an earlier card (explicit artifact > source/person artifact > place > portrait).
   * Use a typographic plate when no unused image remains.
   */
  const cardVisualById = useMemo(() => {
    const map = new Map<string, ResolvedVisual | null>();
    const usedUrls = new Set<string>();
    const ordered: EnrichedStory[] = [];
    if (showSpotlight && spotlight.hero) {
      ordered.push(spotlight.hero, ...spotlight.picks);
    }
    ordered.push(...displayedStories);

    for (const item of ordered) {
      let chosen: ResolvedVisual | null = null;
      for (const cand of item.visualCandidates) {
        if (failedImages[cand.url]) continue;
        if (usedUrls.has(cand.url)) continue;
        chosen = cand;
        break;
      }
      if (chosen) {
        usedUrls.add(chosen.url);
      }
      map.set(item.story.id, chosen);
    }
    return map;
  }, [showSpotlight, spotlight, displayedStories, failedImages]);

  // Dropdown options (uniform shared FilterDropdown)
  const themeOptions = useMemo<FilterDropdownOption[]>(
    () =>
      CATEGORIES.map((c) => ({
        value: c.key,
        label: lang === 'nl' ? c.labelNl : c.labelEn,
        dotColor: c.key === 'all' ? undefined : c.accent,
        count: categoryCounts.get(c.key) ?? 0,
      })),
    [lang, categoryCounts],
  );

  const branchOptions = useMemo<FilterDropdownOption[]>(
    () => [
      {
        value: 'all',
        label: t('Alle takken', 'All branches'),
        count: branchCounts.get('all') ?? 0,
      },
      ...availableBranchOptions.map((b) => ({
        value: b.key,
        label: b.shortLabel,
        dotColor: b.color,
        count: branchCounts.get(b.key) ?? 0,
      })),
    ],
    [availableBranchOptions, branchCounts, lang, t],
  );

  const periodOptions = useMemo<FilterDropdownOption[]>(
    () =>
      PERIOD_OPTIONS.map((p) => ({
        value: p.key,
        label: lang === 'nl' ? p.labelNl : p.labelEn,
        count: periodCounts.get(p.key) ?? 0,
      })),
    [lang, periodCounts],
  );

  const traitOptions = useMemo<FilterDropdownOption[]>(
    () => [
      {
        value: 'all',
        label: t('Alle verhalen', 'All stories'),
        count: traitCounts.get('all') ?? 0,
      },
      {
        value: 'long',
        label: t('Uitgebreide verhalen (4+ min)', 'Long-form stories (4+ min)'),
        count: traitCounts.get('long') ?? 0,
      },
      {
        value: 'with-artifact',
        label: t('Met archiefstuk', 'With archival document'),
        count: traitCounts.get('with-artifact') ?? 0,
      },
      {
        value: 'primary-sources',
        label: t('Met oorspronkelijke bronnen', 'With primary sources'),
        count: traitCounts.get('primary-sources') ?? 0,
      },
    ],
    [traitCounts, t],
  );

  const sortOptions = useMemo<FilterDropdownOption[]>(
    () => [
      { value: 'featured', label: t('Uitgelicht', 'Featured') },
      { value: 'oldest', label: t('Chronologisch (oud → nieuw)', 'Chronological (oldest → newest)') },
      { value: 'newest', label: t('Chronologisch (nieuw → oud)', 'Chronological (newest → oldest)') },
      { value: 'longest', label: t('Langste verhalen eerst', 'Longest stories first') },
    ],
    [t],
  );

  // Reader modal navigation list & current story
  const allById = useMemo(
    () => new Map(enrichedStories.map((item) => [item.story.id, item])),
    [enrichedStories],
  );

  const activeEntry = activeStoryId ? allById.get(activeStoryId) ?? null : null;
  const readerOpen = activeEntry !== null;
  // Hydrating the current story or its neighbours can replace the parent's callback.
  // Notify it only when the reader actually opens or closes.
  const notifyReader = useRef(onReaderOpenChange);
  useEffect(() => {
    notifyReader.current = onReaderOpenChange;
  }, [onReaderOpenChange]);
  useEffect(() => {
    if (!readerOpen) return;
    notifyReader.current?.(true);
    return () => notifyReader.current?.(false);
  }, [readerOpen]);

  const activeNavIndex = useMemo(() => {
    if (!activeEntry) return -1;
    return filteredStories.findIndex((item) => item.story.id === activeEntry.story.id);
  }, [activeEntry, filteredStories]);

  const prevEntry = activeNavIndex > 0 ? filteredStories[activeNavIndex - 1] : null;
  const nextEntry =
    activeNavIndex >= 0 && activeNavIndex < filteredStories.length - 1
      ? filteredStories[activeNavIndex + 1]
      : null;

  const yearSpan = useMemo(() => {
    const years = enrichedStories.map((e) => e.story.year).filter((y) => y > 0);
    if (years.length === 0) return '';
    const min = Math.min(...years);
    const max = Math.max(...years);
    return min === max ? String(min) : `${min} – ${max}`;
  }, [enrichedStories]);

  const resetFilters = () => {
    setCategory('all');
    setBranchFilter('all');
    setPeriodFilter('all');
    setTraitFilter('all');
    setQuery('');
    setSortBy('featured');
  };

  const activeChips = (
    <>
      {category !== 'all' && (
        <FilterActiveChip
          label={themeOptions.find((o) => o.value === category)?.label || category}
          dotColor={CATEGORY_BY_KEY.get(category)?.accent}
          removeLabel={t('Verwijder themafilter', 'Remove theme filter')}
          onRemove={() => setCategory('all')}
        />
      )}
      {branchFilter !== 'all' && (
        <FilterActiveChip
          label={getBranchMeta(branchFilter, lang).shortLabel}
          dotColor={getBranchMeta(branchFilter, lang).color}
          removeLabel={t('Verwijder takfilter', 'Remove branch filter')}
          onRemove={() => setBranchFilter('all')}
        />
      )}
      {periodFilter !== 'all' && (
        <FilterActiveChip
          label={periodOptions.find((o) => o.value === periodFilter)?.label || periodFilter}
          removeLabel={t('Verwijder periodefilter', 'Remove era filter')}
          onRemove={() => setPeriodFilter('all')}
        />
      )}
      {traitFilter !== 'all' && (
        <FilterActiveChip
          label={traitOptions.find((o) => o.value === traitFilter)?.label || traitFilter}
          removeLabel={t('Verwijder kenmerkfilter', 'Remove type filter')}
          onRemove={() => setTraitFilter('all')}
        />
      )}
      {query.trim() && (
        <FilterActiveChip
          label={`“${query.trim()}”`}
          removeLabel={t('Wis zoekopdracht', 'Clear search')}
          onRemove={() => setQuery('')}
        />
      )}
      {sortBy !== 'featured' && (
        <FilterActiveChip
          label={sortOptions.find((o) => o.value === sortBy)?.label || sortBy}
          removeLabel={t('Herstel sortering', 'Reset sort order')}
          onRemove={() => setSortBy('featured')}
        />
      )}
    </>
  );

  const storyCardProps = (id: string): React.HTMLAttributes<HTMLElement> => ({
    role: 'button',
    tabIndex: 0,
    onMouseEnter: () => prefetchStory?.(id),
    onFocus: () => prefetchStory?.(id),
    onClick: () => setActiveStoryId(id),
    onKeyDown: (event) => {
      if (event.target !== event.currentTarget) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        setActiveStoryId(id);
      }
    },
  });

  /** Reusable interactive person strip for story cards with HoverPreviewCard + click-through. */
  const renderCardPeople = (
    linkedPeople: Person[],
    canonicalBranch: LineageBranch,
    maxShown: number,
  ) => {
    if (linkedPeople.length === 0) {
      return (
        <span className="inline-flex items-center gap-1.5 truncate text-[12px] text-[#7B756A]">
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: getBranchMeta(canonicalBranch, lang).color }}
          />
          {getBranchMeta(canonicalBranch, lang).shortLabel}
        </span>
      );
    }

    const shown = linkedPeople.slice(0, maxShown);
    const extra = linkedPeople.length - shown.length;

    return (
      <div className="flex min-w-0 items-center gap-1.5">
        <div className="flex shrink-0 sm:-space-x-1.5">
          {shown.map((p) => (
            <HoverPreviewCard
              key={p.id}
              target={{ kind: 'person', id: p.id, personId: p.id, title: personName(p, lang) }}
              archive={archiveLookup}
              lang={lang}
              onActivate={() => onSelectPerson(p.id)}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectPerson(p.id);
                }}
                aria-label={personName(p, lang)}
                className="relative flex items-center justify-center rounded-full transition hover:z-10 hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1F514C]"
              >
                <PersonAvatar
                  person={p}
                  className="h-8 w-8 border-2 border-white sm:h-6 sm:w-6"
                  textClassName="text-[9px] font-semibold"
                />
              </button>
            </HoverPreviewCard>
          ))}
        </div>
        <div className="flex min-w-0 items-center truncate text-[12px] text-[#6B665D]">
          {shown.map((p, idx) => (
            <React.Fragment key={p.id}>
              {idx > 0 && <span aria-hidden="true" className="shrink-0 pr-1">,</span>}
              <HoverPreviewCard
                target={{ kind: 'person', id: p.id, personId: p.id, title: personName(p, lang) }}
                archive={archiveLookup}
                lang={lang}
                onActivate={() => onSelectPerson(p.id)}
                className="min-w-0 truncate"
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectPerson(p.id);
                  }}
                  className="max-w-full truncate text-left transition hover:text-[#1F514C] hover:underline"
                >
                  {personName(p, lang)}
                </button>
              </HoverPreviewCard>
            </React.Fragment>
          ))}
          {extra > 0 && <span className="ml-1 shrink-0 text-[#8C867B]">+{extra}</span>}
        </div>
      </div>
    );
  };

  return (
    <div className="relative h-full w-full overflow-y-auto bg-[#F9F8F4] pt-20 pb-32 text-[#1C1A17] sm:pt-24">
      <div className="mx-auto max-w-6xl px-4 sm:px-8 max-sm:[&_button]:min-h-10 max-sm:[&_button]:min-w-10">
        {/* Museum Reading-Room Masthead */}
        <header className="pb-4 sm:pb-8">
          <p className="text-[11px] font-semibold tracking-[0.16em] text-[#6B665D] uppercase">
            {t('Familieverhalen · Leeszaal', 'Family Stories · Reading Room')}
          </p>
          <div className="mt-1.5 flex flex-col gap-2 sm:mt-2 sm:flex-row sm:items-end sm:justify-between sm:gap-3">
            <div>
              <h1 className="font-serif-editorial text-[2rem] leading-[1.08] font-normal tracking-[-0.015em] text-[#1C1A17] sm:text-[2.75rem]">
                {t('Verhalen uit het familiearchief', 'Stories from the Family Archive')}
              </h1>
              <p className="mt-1.5 max-w-2xl text-[14px] leading-relaxed text-[#5C5850] sm:mt-2 sm:text-[15px]">
                {t(
                  'Verken de verhalen per thema of familietak en bekijk de bronnen achter elk verhaal.',
                  'Explore stories by theme or family branch and follow the sources behind each one.',
                )}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2.5 text-[12px] text-[#7B756A] tabular-nums">
              <span className="rounded-full border border-[#E6E2D8] bg-white px-3 py-1 font-medium text-[#4C4840]">
                {enrichedStories.length} {t('verhalen', 'stories')}
              </span>
              {yearSpan && (
                <span className="hidden rounded-full border border-[#E6E2D8] bg-white px-3 py-1 sm:inline">
                  {yearSpan}
                </span>
              )}
            </div>
          </div>
        </header>

        {/* Uniform Sleek Dropdown Filter Toolbar */}
        <section
          ref={catalogRef}
          aria-label={t('Filter en zoek verhalen', 'Filter and search stories')}
          className="mb-5 sm:mb-10"
        >
          <div className="md:hidden">
            <div className="flex h-12 items-center gap-2 rounded-2xl border border-[#E6E2D8] bg-white/95 p-1 shadow-[0_2px_14px_rgba(28,25,20,0.04)]">
              <MobileFilterSearch
                value={query}
                onChange={setQuery}
                placeholder={t('Zoek verhalen…', 'Search stories…')}
                isDutch={lang === 'nl'}
              />
              <MobileFilterTrigger activeCount={activeCount} onClick={() => setFiltersOpen(true)} />
            </div>
            {hasActiveFilter && (
              <MobileActiveChipsBar onReset={resetFilters} resetLabel={t('Wis filters', 'Clear filters')}>
                {activeChips}
              </MobileActiveChipsBar>
            )}
            <MobileFilterSheet
              open={filtersOpen}
              onClose={() => setFiltersOpen(false)}
              activeCount={activeCount}
              hasActiveFilters={hasActiveFilter}
              onReset={resetFilters}
              resetLabel={t('Wis filters', 'Clear filters')}
              resultCount={filteredStories.length}
              resultNoun={filteredStories.length === 1 ? t('verhaal', 'story') : t('verhalen', 'stories')}
              isDutch={lang === 'nl'}
              sections={[
                {
                  type: 'single',
                  label: t('Thema', 'Theme'),
                  options: themeOptions,
                  value: category,
                  onChange: (v) => setCategory(v as StoryCategory),
                },
                ...(availableBranchOptions.length > 0
                  ? [{
                      type: 'single' as const,
                      label: t('Familietak', 'Family branch'),
                      options: branchOptions,
                      value: branchFilter,
                      onChange: (v: string) => setBranchFilter(v as BranchGroupKey),
                    }]
                  : []),
                {
                  type: 'single',
                  label: t('Periode', 'Time period'),
                  options: periodOptions,
                  value: periodFilter,
                  onChange: (v) => setPeriodFilter(v as PeriodKey),
                },
                {
                  type: 'single',
                  label: t('Kenmerk', 'Story type'),
                  options: traitOptions,
                  value: traitFilter,
                  onChange: (v) => setTraitFilter(v as TraitFilterKey),
                },
                {
                  type: 'single',
                  label: t('Sorteren', 'Sort by'),
                  options: sortOptions,
                  value: sortBy,
                  onChange: (v) => setSortBy(v as SortKey),
                },
              ]}
            />
          </div>

          <div className="hidden rounded-2xl border border-[#E6E2D8] bg-white/95 p-3 shadow-[0_2px_14px_rgba(28,25,20,0.04)] md:block">
            <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
              {/* Live Search Input */}
              <div className="relative flex-1 lg:min-w-[220px]">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8C867B]" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t(
                    'Zoek titel, persoon, plaats of bron…',
                    'Search title, person, place or source…',
                  )}
                  aria-label={t('Zoek verhalen', 'Search stories')}
                  className="h-10 w-full rounded-xl border border-[#E4DFD5] bg-[#FDFCF9] pr-10 pl-9 text-[16px] placeholder:text-[12px] sm:text-[14px] text-[#1C1A17] placeholder:text-[#7B756A] [&::-webkit-search-cancel-button]:hidden focus:border-[#1F514C] focus:bg-white focus:outline-none sm:h-9"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label={t('Wis zoekopdracht', 'Clear search')}
                    className="absolute top-1/2 right-0 inline-flex -translate-y-1/2 items-center justify-center rounded-full p-1.5 sm:right-1.5 text-[#6B665D] hover:bg-[#EFECE4] hover:text-[#1C1A17]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* 5 Uniform FilterDropdown Controls */}
              <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
                <FilterDropdown
                  label={t('Thema', 'Theme')}
                  ariaLabel={t('Filter op thema', 'Filter by theme')}
                  icon={<BookOpen className="h-3.5 w-3.5" />}
                  options={themeOptions}
                  value={category}
                  onChange={(v) => setCategory(v as StoryCategory)}
                  allValue="all"
                  panelTitle={t('Thema', 'Theme')}
                  clearLabel={t('Alle', 'All')}
                  className="sm:w-auto sm:max-w-[195px]"
                />

                {availableBranchOptions.length > 0 && (
                  <FilterDropdown
                    label={t('Familietak', 'Branch')}
                    ariaLabel={t('Filter op familietak', 'Filter by family branch')}
                    icon={<GitBranch className="h-3.5 w-3.5" />}
                    options={branchOptions}
                    value={branchFilter}
                    onChange={(v) => setBranchFilter(v as BranchGroupKey)}
                    allValue="all"
                    panelTitle={t('Familietak', 'Family branch')}
                    clearLabel={t('Alle', 'All')}
                    className="sm:w-auto sm:max-w-[195px]"
                  />
                )}

                <FilterDropdown
                  label={t('Periode', 'Era')}
                  ariaLabel={t('Filter op periode', 'Filter by era')}
                  icon={<Calendar className="h-3.5 w-3.5" />}
                  options={periodOptions}
                  value={periodFilter}
                  onChange={(v) => setPeriodFilter(v as PeriodKey)}
                  allValue="all"
                  panelTitle={t('Periode', 'Time period')}
                  clearLabel={t('Alle', 'All')}
                  className="sm:w-auto sm:max-w-[175px]"
                />

                <FilterDropdown
                  label={t('Kenmerk', 'Type')}
                  ariaLabel={t('Filter op kenmerk', 'Filter by story type')}
                  icon={<SlidersHorizontal className="h-3.5 w-3.5" />}
                  options={traitOptions}
                  value={traitFilter}
                  onChange={(v) => setTraitFilter(v as TraitFilterKey)}
                  allValue="all"
                  panelTitle={t('Kenmerk / type', 'Story type')}
                  clearLabel={t('Alle', 'All')}
                  align="right"
                  className="sm:w-auto sm:max-w-[195px]"
                />

                <FilterDropdown
                  label={t('Sorteren', 'Sort')}
                  ariaLabel={t('Sorteer verhalen', 'Sort stories')}
                  icon={<ArrowUpDown className="h-3.5 w-3.5" />}
                  options={sortOptions}
                  value={sortBy}
                  onChange={(v) => setSortBy(v as SortKey)}
                  allValue="featured"
                  panelTitle={t('Sorteren', 'Sort by')}
                  clearLabel={t('Uitgelicht', 'Featured')}
                  align="right"
                  className="col-span-2 sm:col-span-1 sm:w-auto sm:max-w-[205px]"
                />
              </div>
            </div>

            {/* Active Removable Filter Chips + 1-Click Reset */}
            {hasActiveFilter && (
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[#F0ECE3] pt-2.5">
                {activeChips}
                <button
                  type="button"
                  onClick={resetFilters}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium text-[#1F514C] transition hover:bg-[#F1F5F2]"
                >
                  <RotateCcw className="h-3 w-3" />
                  {t('Wis filters', 'Clear filters')}
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Featured / Uitgelicht Editorial Spotlight (default view) */}
        {showSpotlight && spotlight.hero && (
          <section
            aria-label={t('Uitgelichte verhalen', 'Featured stories')}
            className="mb-10 sm:mb-12"
          >
            <div className="mb-3.5 flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.14em] text-[#8C5E3C] uppercase">
                <Sparkles className="h-3.5 w-3.5" />
                {t('Uitgelicht', 'Featured Spotlight')}
              </span>
              <span className="text-[11px] text-[#6B665D]">
                {t('Geselecteerd uit het familiearchief', 'Selected from the family archive')}
              </span>
            </div>

            {/* #1 Hero Spotlight Feature Card */}
            {(() => {
              const hero = spotlight.hero;
              const hTitle = pickLang(lang, hero.story.titleNl, hero.story.titleEn, hero.story.title);
              const hSummary = stripStoryMarkdown(
                pickLang(lang, hero.story.summaryNl, hero.story.summaryEn, hero.story.summary) ||
                  pickLang(lang, hero.story.bodyNl, hero.story.bodyEn, hero.story.body),
              );
              const hCat = CATEGORY_BY_KEY.get(hero.category);
              const hEra = formatCompactEra(hero.story, lang);
              const hVisual = cardVisualById.get(hero.story.id) ?? null;
              const hIsPortrait = hVisual?.kind === 'portrait';
              return (
                <article
                  {...storyCardProps(hero.story.id)}
                  className={`group grid cursor-pointer grid-cols-1 overflow-hidden rounded-2xl border border-[#E6E2D8] bg-white shadow-[0_6px_26px_rgba(28,25,20,0.06)] transition hover:-translate-y-0.5 hover:border-[#D4CCBD] hover:shadow-[0_12px_34px_rgba(28,25,20,0.09)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1F514C] ${
                    hIsPortrait
                      ? 'md:grid-cols-[minmax(0,0.8fr)_minmax(0,1.25fr)]'
                      : 'lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1.25fr)]'
                  }`}
                >
                  <div
                    className={`relative w-full overflow-hidden bg-[#EFECE4] ${
                      hIsPortrait
                        ? 'aspect-square sm:aspect-[5/4] md:aspect-auto md:min-h-[380px]'
                        : 'aspect-[4/3] sm:aspect-[16/10] lg:aspect-auto lg:min-h-[340px]'
                    }`}
                  >
                    {hVisual ? (
                      <img
                        src={hVisual.url}
                        alt={hVisual.caption}
                        decoding="async"
                        onError={() => markImageFailed(hVisual.url)}
                        className={`absolute inset-0 h-full w-full object-cover transition duration-700 group-hover:scale-[1.03] ${
                          hVisual.kind === 'portrait' ? 'object-[center_32%]' : 'object-center'
                        }`}
                      />
                    ) : (
                      <div className="absolute inset-0">
                        <EditorialCardPlate entry={hero} lang={lang} t={t} />
                      </div>
                    )}
                    {hVisual && (
                      <>
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-[#1C1A17]/40 to-transparent" />
                        <span className="absolute top-3.5 left-3.5 inline-flex items-center gap-1.5 rounded-full bg-[#FAF9F5]/94 px-3 py-1 text-[11px] font-semibold text-[#1C1A17] backdrop-blur-xs">
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: hCat?.accent || '#1C1A17' }}
                          />
                          {lang === 'nl' ? hCat?.labelNl : hCat?.labelEn}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex flex-col justify-between p-6 sm:p-8">
                    <div>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[#7B756A]">
                        <span className="inline-flex items-center gap-1.5 font-medium text-[#4C4840]">
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: getBranchMeta(hero.canonicalBranch, lang).color }}
                          />
                          {getBranchMeta(hero.canonicalBranch, lang).shortLabel}
                        </span>
                        {hEra && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-medium text-[#9B563A] tabular-nums">{hEra}</span>
                          </>
                        )}
                        {hero.story.place && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3 w-3" />
                              {hero.story.place}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Clock className="h-3 w-3" />
                          {hero.readingMinutes} {t('min lezen', 'min read')}
                        </span>
                      </div>

                      <h2 className="mt-3 font-serif-editorial text-[26px] leading-[1.18] font-normal text-balance text-[#1C1A17] transition group-hover:text-[#1F514C] sm:text-[32px]">
                        {hTitle}
                      </h2>

                      <p className="mt-3 line-clamp-4 text-[14.5px] leading-relaxed text-[#4C4840]">
                        {hSummary}
                      </p>
                    </div>

                    <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[#F0ECE3] pt-4">
                      <div className="min-w-0 basis-full sm:flex-1">
                        {renderCardPeople(hero.linkedPeople, hero.canonicalBranch, 2)}
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#1F514C] max-sm:min-h-10 px-4 py-2 text-[12px] font-medium text-white transition group-hover:bg-[#173E3A]">
                        {t('Lees verhaal', 'Read story')}
                        <ArrowRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" />
                      </span>
                    </div>
                  </div>
                </article>
              );
            })()}

            {/* 3 Secondary Spotlight Cards */}
            {spotlight.picks.length > 0 && (
              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
                {spotlight.picks.map((item) => {
                  const sTitle = pickLang(lang, item.story.titleNl, item.story.titleEn, item.story.title);
                  const sSummary = stripStoryMarkdown(
                    pickLang(lang, item.story.summaryNl, item.story.summaryEn, item.story.summary) ||
                      pickLang(lang, item.story.bodyNl, item.story.bodyEn, item.story.body),
                  );
                  const sCat = CATEGORY_BY_KEY.get(item.category);
                  const sEra = formatCompactEra(item.story, lang);
                  const sVisual = cardVisualById.get(item.story.id) ?? null;
                  return (
                    <article
                      key={item.story.id}
                      {...storyCardProps(item.story.id)}
                      className="group flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-[#E6E2D8] bg-white shadow-[0_3px_14px_rgba(28,25,20,0.04)] transition hover:-translate-y-0.5 hover:border-[#D4CCBD] hover:shadow-[0_8px_22px_rgba(28,25,20,0.08)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1F514C]"
                    >
                      <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#EFECE4]">
                        {sVisual ? (
                          <img
                            src={sVisual.url}
                            alt={sVisual.caption}
                            loading="lazy"
                            decoding="async"
                            onError={() => markImageFailed(sVisual.url)}
                            className={`h-full w-full object-cover transition duration-500 group-hover:scale-[1.03] ${
                              sVisual.kind === 'portrait' ? 'object-[center_25%]' : 'object-center'
                            }`}
                          />
                        ) : (
                          <EditorialCardPlate entry={item} lang={lang} t={t} />
                        )}
                      </div>
                      <div className="flex flex-1 flex-col justify-between p-4 sm:p-5">
                        <div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#7B756A]">
                            <span className="inline-flex items-center gap-1 font-medium text-[#4C4840]">
                              <span
                                className="h-1.5 w-1.5 rounded-full"
                                style={{ backgroundColor: sCat?.accent || '#1C1A17' }}
                              />
                              {lang === 'nl' ? sCat?.shortNl : sCat?.shortEn}
                            </span>
                            {sEra && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums">{sEra}</span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span>{item.readingMinutes} min</span>
                          </div>
                          <h3 className="mt-2 line-clamp-2 font-serif-editorial text-[19px] leading-snug text-[#1C1A17] transition group-hover:text-[#1F514C]">
                            {sTitle}
                          </h3>
                          <p className="mt-1.5 line-clamp-2 text-[12px] leading-relaxed text-[#5C5850]">
                            {sSummary}
                          </p>
                        </div>
                        <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-[#F2EFE8] pt-3">
                          <div className="min-w-0 flex-1">
                            {renderCardPeople(item.linkedPeople, item.canonicalBranch, 1)}
                          </div>
                          <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-[#1F514C]">
                            {t('Lezen', 'Read')}
                            <ArrowRight className="h-3 w-3 transition group-hover:translate-x-0.5" />
                          </span>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Section Result Header */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#7B756A]">
          <p>
            {showSpotlight
              ? t(
                  `Meer verhalen uit het archief (${gridStories.length})`,
                  `More stories from the archive (${gridStories.length})`,
                )
              : t(
                  `${filteredStories.length} ${filteredStories.length === 1 ? 'verhaal' : 'verhalen'} gevonden`,
                  `${filteredStories.length} ${filteredStories.length === 1 ? 'story' : 'stories'} found`,
                )}
          </p>
        </div>

        {/* Story Cards Editorial Grid */}
        {displayedStories.length === 0 ? (
          <div className="rounded-2xl border border-[#E6E2D8] bg-white px-6 py-16 text-center">
            <BookOpen className="mx-auto h-8 w-8 text-[#B5AEA0]" />
            <p className="mt-3 font-serif-editorial text-xl text-[#4C4840] italic">
              {t(
                'Geen verhalen gevonden voor deze selectie.',
                'No stories match your current filters.',
              )}
            </p>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={resetFilters}
                className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#1C1A17] px-4 py-2 text-[12px] font-medium text-[#FAF9F5] transition hover:bg-[#2F2B25]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {t('Toon alle verhalen', 'Show all stories')}
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
              {displayedStories.map((item) => {
                const { story, canonicalBranch, category: itemCat, readingMinutes, linkedPeople } = item;
                const title = pickLang(lang, story.titleNl, story.titleEn, story.title);
                const teaser = stripStoryMarkdown(
                  pickLang(lang, story.summaryNl, story.summaryEn, story.summary) ||
                    pickLang(lang, story.bodyNl, story.bodyEn, story.body),
                );
                const catMeta = CATEGORY_BY_KEY.get(itemCat);
                const era = formatCompactEra(story, lang);
                const visual = cardVisualById.get(story.id) ?? null;
                const branchColor = getBranchMeta(canonicalBranch, lang).color;

                return (
                  <article
                    key={story.id}
                    {...storyCardProps(story.id)}
                    className="group flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-[#E6E2D8] bg-white shadow-[0_2px_12px_rgba(28,25,20,0.035)] transition [content-visibility:auto] [contain-intrinsic-size:auto_380px] hover:-translate-y-0.5 hover:border-[#D4CCBD] hover:shadow-[0_10px_26px_rgba(28,25,20,0.075)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1F514C]"
                  >
                    {/* Unique Visual Thumbnail OR Museum-Editorial Typographic Cover Plate */}
                    <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#F2EFE8]">
                      {visual ? (
                        <img
                          src={visual.url}
                          alt={visual.caption}
                          loading="lazy"
                          decoding="async"
                          onError={() => markImageFailed(visual.url)}
                          className={`h-full w-full object-cover transition duration-500 group-hover:scale-[1.03] ${
                            visual.kind === 'portrait' ? 'object-[center_25%]' : 'object-center'
                          }`}
                        />
                      ) : (
                        <EditorialCardPlate entry={item} lang={lang} t={t} />
                      )}
                      {visual && (story.artifactId || visual.kind === 'artifact') && (
                        <span className="pointer-events-none absolute top-2.5 right-2.5 inline-flex items-center gap-1 rounded-full bg-[#1C1A17]/75 px-2 py-0.5 text-[11px] font-medium text-[#FAF9F5] backdrop-blur-xs">
                          <FileText className="h-2.5 w-2.5" />
                          {t('Archiefstuk', 'Document')}
                        </span>
                      )}
                    </div>

                    {/* Editorial Card Body */}
                    <div className="flex flex-1 flex-col justify-between p-5">
                      <div>
                        {/* Category + Subtle Era / Place + Reading Time */}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[#7B756A]">
                          <span className="inline-flex items-center gap-1.5 font-medium text-[#4C4840]">
                            <span
                              className="h-1.5 w-1.5 rounded-full"
                              style={{ backgroundColor: catMeta?.accent || branchColor }}
                            />
                            {lang === 'nl' ? catMeta?.shortNl : catMeta?.shortEn}
                          </span>
                          {era && (
                            <>
                              <span aria-hidden="true" className="text-[#CBC4B6]">·</span>
                              <span className="tabular-nums">{era}</span>
                            </>
                          )}
                          {story.place && (
                            <>
                              <span aria-hidden="true" className="text-[#CBC4B6]">·</span>
                              <span className="max-w-[130px] truncate">{story.place}</span>
                            </>
                          )}
                          <span aria-hidden="true" className="text-[#CBC4B6]">·</span>
                          <span className="inline-flex items-center gap-0.5 tabular-nums">
                            <Clock className="h-2.5 w-2.5" />
                            {readingMinutes} min
                          </span>
                        </div>

                        <h3 className="mt-2.5 line-clamp-2 font-serif-editorial text-[20px] leading-[1.24] font-normal text-[#1C1A17] transition group-hover:text-[#1F514C]">
                          {title}
                        </h3>

                        <p className="mt-2 line-clamp-3 text-[14px] leading-relaxed text-[#5C5850]">
                          {teaser}
                        </p>
                      </div>

                      {/* Linked People (HoverPreviewCard + Click-Through) + Read Cue */}
                      <div className="mt-4 flex items-center justify-between gap-2 border-t border-[#F2EFE8] pt-3.5">
                        <div className="min-w-0 flex-1">
                          {renderCardPeople(linkedPeople, canonicalBranch, 2)}
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-[#1F514C]">
                          {t('Lezen', 'Read')}
                          <ArrowRight className="h-3 w-3 transition group-hover:translate-x-0.5" />
                        </span>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>

            {/* Progressive Load More */}
            {hasMore && (
              <div ref={loadMoreRef} className="mt-9 flex justify-center">
                <button
                  type="button"
                  onClick={loadMore}
                  className="inline-flex items-center gap-2 rounded-full border border-[#D8D2C5] bg-white px-6 py-2.5 text-[12px] font-medium text-[#1C1A17] shadow-xs transition hover:border-[#1C1A17] hover:bg-[#FAF9F5]"
                >
                  {t(
                    `Toon meer verhalen (${gridStories.length - visibleCount} over)`,
                    `Show more stories (${gridStories.length - visibleCount} remaining)`,
                  )}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Serene Book-Like Story Reader Modal */}
      {activeEntry && (
        <StoryReaderModal
          entry={activeEntry}
          onEnsureStoryLoaded={onEnsureStoryLoaded}
          prefetchStory={prefetchStory}
          positionIndex={activeNavIndex}
          totalCount={filteredStories.length}
          prevEntry={prevEntry}
          nextEntry={nextEntry}
          peopleById={peopleById}
          artifactsById={artifactsById}
          archiveLookup={archiveLookup}
          onClose={() => setActiveStoryId(null)}
          onNavigate={setActiveStoryId}
          onSelectPerson={onSelectPerson}
          onOpenArtifact={onOpenArtifact}
        />
      )}
    </div>
  );
};
