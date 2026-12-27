import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  BookOpen,
  ChevronDown,
  Clock,
  Compass,
  ExternalLink,
  FileText,
  Flame,
  Landmark,
  MapPin,
  Palette,
  RotateCcw,
  ScrollText,
  Search,
  Sparkles,
  UserRound,
  X,
} from 'lucide-react';
import { Artifact, Lang, LineageBranch, Person, PlaceNode, TimelineStory } from '../types/genealogy';
import { formatLifespan } from '../utils/treeLayout';
import { BRANCH_LABELS, BRANCH_PALETTE, pickLang, useLanguage } from '../utils/i18n';
import { formatRecordDate, PersonAvatar, personName } from './PersonDrawer';
import { BRANCH_KEYS, parseBranch, estimateReadingMinutes, RichStoryText, stripStoryMarkdown } from './RichStoryText';

export interface StoriesViewProps {
  stories: TimelineStory[];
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

type BranchGroupKey = 'all' | LineageBranch;
type SortKey = 'featured' | 'longest' | 'oldest' | 'newest' | 'title';

interface ResolvedVisual {
  url: string;
  kind: 'artifact' | 'portrait' | 'place';
  caption: string;
  artifactId?: string;
  personId?: string;
}

interface EnrichedStory {
  story: TimelineStory;
  canonicalBranch: LineageBranch;
  branchGroups: Exclude<BranchGroupKey, 'all'>[];
  category: Exclude<StoryCategory, 'all'>;
  readingMinutes: number;
  wordCount: number;
  featuredScore: number;
  linkedPeople: Person[];
  visual: ResolvedVisual | null;
  searchHaystack: string;
}

const PAGE_SIZE = 24;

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
    labelNl: 'Alle verhalen',
    labelEn: 'All stories',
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

const CATEGORY_RULES: Record<Exclude<StoryCategory, 'all' | 'life-portraits'>, RegExp> = {
  'war-resistance':
    /\b(woii|wwii|wereldoorlog|oorlog|war|wartime|verzet|resistance|bezetting|occupation|soldaat|soldier|bevrijding|liberation)\b/gi,
  'art-music-science':
    /\b(kunst|art|schilderij|painting|museum|muziek|music|concert|wetenschap|science|onderzoek|research|waterverf|watercolour|keramiek|ceramics)\b/gi,
  'origins-migration':
    /\b(herkomst|origins?|migratie|migration|emigratie|emigration|verhuizing|relocation|oversteek|crossing|geboorteplaats|birthplace)\b/gi,
  'craft-enterprise':
    /\b(ambacht|craft|werf|shipyard|hout|timber|schip|ship|handel|trade|werkplaats|workshop|onderneming|enterprise|boekbinder|bookbinder)\b/gi,
  'discoveries-mysteries':
    /\b(vondst|discovery|raadsel|mystery|bewijs|proof|onbekend|unknown|verborgen|hidden|identiteit|identity|alias|open vragen|open questions)\b/gi,
};

function normToken(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeStoryBranch(raw?: string | null): LineageBranch {
  return parseBranch(raw) ?? 'core';
}

function resolveBranchGroups(branch: LineageBranch, linkedPeople: Person[]): LineageBranch[] {
  return [...new Set([branch, ...linkedPeople.map((person) => person.branch)])];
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
  const bodyText = [story.body, story.bodyNl, story.bodyEn].filter(Boolean).join(' ');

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

  // WWII era boost when war/resistance signals are present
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
/* Editorial Story Reader Modal                                        */
/* ------------------------------------------------------------------ */

interface StoryReaderModalProps {
  entry: EnrichedStory;
  positionIndex: number;
  totalCount: number;
  prevEntry: EnrichedStory | null;
  nextEntry: EnrichedStory | null;
  artifactsById: Map<string, Artifact>;
  onClose: () => void;
  onNavigate: (storyId: string) => void;
  onSelectPerson: (personId: string) => void;
  onOpenArtifact: (artifactId: string) => void;
}

const StoryReaderModal: React.FC<StoryReaderModalProps> = ({
  entry,
  positionIndex,
  totalCount,
  prevEntry,
  nextEntry,
  artifactsById,
  onClose,
  onNavigate,
  onSelectPerson,
  onOpenArtifact,
}) => {
  const { lang, t } = useLanguage();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

  const { story, canonicalBranch, category, readingMinutes, linkedPeople, visual } = entry;
  const title = pickLang(lang, story.titleNl, story.titleEn, story.title);
  const subtitle = pickLang(lang, story.subtitleNl, story.subtitleEn, story.subtitle);
  const body = pickLang(lang, story.bodyNl, story.bodyEn, story.body);
  const summary = pickLang(lang, story.summaryNl, story.summaryEn, story.summary);
  const fullText = body || summary;
  const catMeta = CATEGORY_BY_KEY.get(category);
  const era = formatCompactEra(story, lang);
  const branchColor = BRANCH_PALETTE[canonicalBranch].accent;
  const branchShort = BRANCH_LABELS[canonicalBranch][lang];

  const backedArtifactId = story.artifactId || visual?.artifactId;
  const backedArtifact = backedArtifactId ? artifactsById.get(backedArtifactId) : undefined;
  const showVisual = !!visual && !imageFailed;

  useEffect(() => {
    setImageFailed(false);
    scrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  }, [story.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // If ArtifactLightbox or another z-50 dialog is open above the reader, let it handle keys
      const top = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
      if (top && scrollRef.current && !scrollRef.current.contains(top)) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowLeft' && prevEntry) {
        e.preventDefault();
        onNavigate(prevEntry.story.id);
      } else if (e.key === 'ArrowRight' && nextEntry) {
        e.preventDefault();
        onNavigate(nextEntry.story.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onNavigate, prevEntry, nextEntry]);

  return (
    <div
      ref={scrollRef}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[35] overflow-y-auto overscroll-contain bg-[#FAF8F3] text-[#1C1A17]"
    >
      {/* Serene Sticky Reading Bar */}
      <div className="sticky top-0 z-20 border-b border-[#E6E2D8] bg-[#FAF8F3]/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between gap-3 px-4 sm:px-8">
          <button
            onClick={onClose}
            className="inline-flex min-h-10 items-center gap-2 rounded-full px-2.5 text-xs font-medium text-[#4C4840] transition hover:bg-[#EFECE4] hover:text-[#1C1A17] sm:text-[13px]"
          >
            <ArrowLeft className="h-4 w-4 shrink-0" />
            <span>{t('Alle verhalen', 'All stories')}</span>
          </button>

          <div className="flex items-center gap-1.5 sm:gap-2">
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
              <ArrowLeft className="h-4 w-4" />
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
              <ArrowRight className="h-4 w-4" />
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
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-[#6B665D]">
          {catMeta && (
            <span
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E6E2D8] bg-white px-3 py-1 font-medium text-[#1C1A17]"
            >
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
                className="group relative flex w-full items-center justify-center overflow-hidden rounded-xl bg-[#F2EFE8] text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1F514C]"
              >
                <img
                  src={visual.url}
                  alt={visual.caption}
                  onError={() => setImageFailed(true)}
                  className={`max-h-[380px] w-full transition duration-500 group-hover:scale-[1.015] ${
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
              <div className="flex items-center justify-center rounded-xl bg-[#F4F1EA] px-4 py-5">
                <img
                  src={visual.url}
                  alt={visual.caption}
                  onError={() => setImageFailed(true)}
                  className="max-h-[300px] w-auto max-w-full rounded-lg bg-white object-contain shadow-[0_8px_22px_rgba(28,25,20,0.12)] ring-4 ring-white"
                />
              </div>
            ) : (
              <div className="overflow-hidden rounded-xl bg-[#F2EFE8]">
                <img
                  src={visual.url}
                  alt={visual.caption}
                  onError={() => setImageFailed(true)}
                  className={`max-h-[340px] w-full ${
                    visual.kind === 'artifact'
                      ? 'object-contain p-2'
                      : 'object-cover object-center'
                  }`}
                />
              </div>
            )}
            <figcaption className="flex flex-wrap items-center justify-between gap-2 px-2.5 pt-2.5 pb-1 text-xs text-[#6B665D]">
              <span>{visual.caption}</span>
              {backedArtifact && (
                <button
                  type="button"
                  onClick={() => onOpenArtifact(backedArtifact.id)}
                  className="inline-flex items-center gap-1 font-medium text-[#1F514C] hover:underline"
                >
                  <FileText className="h-3.5 w-3.5" />
                  {t('Bekijk origineel archiefstuk', 'View archival document')}
                </button>
              )}
            </figcaption>
          </figure>
        )}

        {/* Formatted Editorial Prose — zero raw ** or # */}
        <div className="mt-8 border-t border-[#E6E2D8] pt-7">
          <RichStoryText text={fullText} variant="reader" leadFirstParagraph />
        </div>

        {/* Linked People Portrait Pills */}
        {linkedPeople.length > 0 && (
          <section className="mt-10 border-t border-[#E6E2D8] pt-7">
            <h2 className="text-[11px] font-semibold tracking-[0.12em] text-[#7B756A] uppercase">
              {t('Personen in dit verhaal', 'People in this story')} ({linkedPeople.length})
            </h2>
            <div className="mt-3.5 flex flex-wrap gap-2.5">
              {linkedPeople.map((p) => {
                const life = formatLifespan(p, lang);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      onSelectPerson(p.id);
                    }}
                    className="group inline-flex items-center gap-2.5 rounded-full border border-[#E6E2D8] bg-white py-1.5 pr-3.5 pl-1.5 text-left transition hover:border-[#1F514C]/45 hover:bg-[#F5F2EB] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1F514C]"
                  >
                    <PersonAvatar
                      person={p}
                      className="h-8 w-8 ring-1 ring-[#E6E2D8]"
                      textClassName="text-[11px] font-semibold"
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-medium text-[#1C1A17] group-hover:text-[#1F514C]">
                        {personName(p, lang)}
                      </span>
                      {life && (
                        <span className="block text-[10.5px] text-[#7B756A] tabular-nums">
                          {life}
                        </span>
                      )}
                    </span>
                  </button>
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
                <p className="mt-1 text-[13px] leading-relaxed break-words text-[#4C4840]">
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
  const [category, setCategory] = useState<StoryCategory>('all');
  const [branchFilter, setBranchFilter] = useState<BranchGroupKey>('all');
  const [sortBy, setSortBy] = useState<SortKey>('featured');
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [activeStoryId, setActiveStoryId] = useState<string | null>(initialStoryId ?? null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const catalogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (selectedPersonId) setActiveStoryId(null);
  }, [selectedPersonId]);

  const safeStories = useMemo(() => stories ?? [], [stories]);
  const safePlaces = useMemo(() => places ?? [], [places]);

  const markImageFailed = useCallback((url: string) => {
    setFailedImages((prev) => (prev[url] ? prev : { ...prev, [url]: true }));
  }, []);

  // Pre-index places with real historical hero images
  const placesWithHero = useMemo(() => {
    return safePlaces
      .filter((pl) => !!pl.heroImageUrl)
      .map((pl) => {
        const tokens = [pl.name, pl.nameNl, pl.nameEn, pl.region]
          .filter((x): x is string => !!x)
          .map((x) => normToken(x.split('(')[0]))
          .filter((x) => x.length >= 4);
        return {
          place: pl,
          tokens: Array.from(new Set(tokens)),
          personSet: new Set(pl.personIds ?? []),
        };
      });
  }, [safePlaces]);

  const branchHeroFallback = useMemo(() => {
    const map: Partial<Record<LineageBranch, { url: string; caption: string }>> = {};
    for (const { place } of placesWithHero) {
      if (place.primaryBranch && !map[place.primaryBranch]) {
        map[place.primaryBranch] = {
          url: place.heroImageUrl!,
          caption: pickLang(lang, place.nameNl, place.nameEn, place.name),
        };
      }
    }
    return map;
  }, [placesWithHero, lang]);

  // Enrich all visible stories deterministically
  const enrichedStories = useMemo<EnrichedStory[]>(() => {
    return safeStories.map((story) => {
      const canonicalBranch = normalizeStoryBranch(story.branch);
      const linkedPeople = (story.linkedPersonIds ?? [])
        .map((id) => peopleById.get(id))
        .filter((p): p is Person => !!p);
      const branchGroups = resolveBranchGroups(canonicalBranch, linkedPeople);
      const category = classifyStoryCategory(story);

      const localizedBody = pickLang(lang, story.bodyNl, story.bodyEn, story.body);
      const localizedSummary = pickLang(lang, story.summaryNl, story.summaryEn, story.summary);
      const plainBody = stripStoryMarkdown(localizedBody || localizedSummary);
      const wordCount = plainBody ? plainBody.split(/\s+/).filter(Boolean).length : 0;
      const readingMinutes = estimateReadingMinutes(localizedBody || localizedSummary);

      // Resolve real visual: explicit artifact > thumbnail > verified portrait > matching place > linked person artifact > linked person place > branch place
      let visual: ResolvedVisual | null = null;

      if (story.artifactId) {
        const art = artifactsById.get(story.artifactId);
        if (art?.imageUrl) {
          visual = {
            url: art.imageUrl,
            kind: 'artifact',
            caption: pickLang(lang, art.titleNl, art.titleEn, art.title),
            artifactId: art.id,
          };
        }
      }
      if (!visual && story.thumbnailUrl) {
        visual = {
          url: story.thumbnailUrl,
          kind: 'artifact',
          caption: pickLang(lang, story.titleNl, story.titleEn, story.title),
        };
      }
      if (!visual) {
        for (const p of linkedPeople) {
          if (p.portrait && p.portraitProvenance?.status !== 'inferred') {
            visual = {
              url: p.portrait,
              kind: 'portrait',
              caption: personName(p, lang),
              personId: p.id,
            };
            break;
          }
        }
      }
      if (!visual) {
        const placeProbe = normToken(
          `${story.place || ''} ${story.titleNl || story.title} ${story.summaryNl || story.summary}`,
        );
        if (placeProbe) {
          for (const item of placesWithHero) {
            if (item.tokens.some((tok) => placeProbe.includes(tok))) {
              visual = {
                url: item.place.heroImageUrl!,
                kind: 'place',
                caption: pickLang(lang, item.place.nameNl, item.place.nameEn, item.place.name),
              };
              break;
            }
          }
        }
      }
      if (!visual) {
        for (const p of linkedPeople) {
          for (const aid of p.artifactIds ?? []) {
            const art = artifactsById.get(aid);
            if (art?.imageUrl) {
              visual = {
                url: art.imageUrl,
                kind: 'artifact',
                caption: pickLang(lang, art.titleNl, art.titleEn, art.title),
                artifactId: art.id,
              };
              break;
            }
          }
          if (visual) break;
        }
      }
      if (!visual) {
        for (const p of linkedPeople) {
          for (const item of placesWithHero) {
            if (item.personSet.has(p.id)) {
              visual = {
                url: item.place.heroImageUrl!,
                kind: 'place',
                caption: pickLang(lang, item.place.nameNl, item.place.nameEn, item.place.name),
              };
              break;
            }
          }
          if (visual) break;
        }
      }
      if (!visual) {
        const fb = branchHeroFallback[canonicalBranch];
        if (fb) {
          visual = { url: fb.url, kind: 'place', caption: fb.caption };
        }
      }

      const hasMultiParagraph = /\n\s*\n/.test(localizedBody.trim());
      const featuredScore =
        (story.artifactId && artifactsById.has(story.artifactId) ? 100 : 0) +
        (hasMultiParagraph ? 60 : 0) +
        (visual ? 30 : 0) +
        Math.min(20, Math.floor(wordCount / 10)) +
        Math.min(8, linkedPeople.length * 2);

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

      return {
        story,
        canonicalBranch,
        branchGroups,
        category,
        readingMinutes,
        wordCount,
        featuredScore,
        linkedPeople,
        visual,
        searchHaystack,
      };
    });
  }, [safeStories, peopleById, artifactsById, placesWithHero, branchHeroFallback, lang]);

  // Visible branch pills (respects allowedTrees: only show branches with visible stories)
  const availableBranchGroups = useMemo(() => {
    const counts = new Map<Exclude<BranchGroupKey, 'all'>, number>();
    for (const item of enrichedStories) {
      for (const bg of item.branchGroups) {
        counts.set(bg, (counts.get(bg) ?? 0) + 1);
      }
    }
    return BRANCH_KEYS.filter((key) => counts.has(key));
  }, [enrichedStories]);

  // Stories filtered by branch + search (used for category pill counts)
  const baseFiltered = useMemo(() => {
    const q = normToken(deferredQuery);
    const terms = q ? q.split(' ').filter(Boolean) : [];
    return enrichedStories.filter((item) => {
      if (branchFilter !== 'all' && !item.branchGroups.includes(branchFilter)) return false;
      if (terms.length > 0 && !terms.every((term) => item.searchHaystack.includes(term))) {
        return false;
      }
      return true;
    });
  }, [enrichedStories, branchFilter, deferredQuery]);

  const categoryCounts = useMemo(() => {
    const map = new Map<StoryCategory, number>();
    map.set('all', baseFiltered.length);
    for (const item of baseFiltered) {
      map.set(item.category, (map.get(item.category) ?? 0) + 1);
    }
    return map;
  }, [baseFiltered]);

  // Final filtered & sorted catalog
  const filteredStories = useMemo(() => {
    const list =
      category === 'all'
        ? [...baseFiltered]
        : baseFiltered.filter((item) => item.category === category);

    list.sort((a, b) => {
      if (sortBy === 'featured') {
        if (b.featuredScore !== a.featuredScore) return b.featuredScore - a.featuredScore;
        return b.wordCount - a.wordCount;
      }
      if (sortBy === 'longest') {
        if (b.wordCount !== a.wordCount) return b.wordCount - a.wordCount;
        return (a.story.year || 9999) - (b.story.year || 9999);
      }
      if (sortBy === 'oldest') {
        const ay = a.story.year || 9999;
        const by = b.story.year || 9999;
        if (ay !== by) return ay - by;
        return b.featuredScore - a.featuredScore;
      }
      if (sortBy === 'newest') {
        const ay = a.story.year || 0;
        const by = b.story.year || 0;
        if (ay !== by) return by - ay;
        return b.featuredScore - a.featuredScore;
      }
      const at = pickLang(lang, a.story.titleNl, a.story.titleEn, a.story.title);
      const bt = pickLang(lang, b.story.titleNl, b.story.titleEn, b.story.title);
      return at.localeCompare(bt, lang === 'nl' ? 'nl' : 'en');
    });

    return list;
  }, [baseFiltered, category, sortBy, lang]);

  // The featured list is already ranked. Give each branch a turn before repeating one.
  const spotlight = useMemo(() => {
    const [hero, ...remaining] = filteredStories;
    const picks: EnrichedStory[] = [];
    if (!hero) return { hero: null, picks };
    const seen = new Set([hero.canonicalBranch]);
    for (const item of remaining) {
      if (seen.has(item.canonicalBranch)) continue;
      seen.add(item.canonicalBranch);
      picks.push(item);
      if (picks.length === 3) break;
    }
    for (const item of remaining) {
      if (picks.length === 3) break;
      if (!picks.includes(item)) picks.push(item);
    }
    return { hero, picks };
  }, [filteredStories]);

  // Reset pagination when filters change
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [category, branchFilter, sortBy, deferredQuery]);

  const showSpotlight =
    category === 'all' &&
    branchFilter === 'all' &&
    sortBy === 'featured' &&
    !deferredQuery.trim() &&
    spotlight.hero !== null;

  const spotlightIds = useMemo(() => {
    if (!showSpotlight) return new Set<string>();
    const s = new Set<string>();
    if (spotlight.hero) s.add(spotlight.hero.story.id);
    for (const p of spotlight.picks) s.add(p.story.id);
    return s;
  }, [showSpotlight, spotlight]);

  // Avoid repeating the 4 spotlight cards right below themselves in the default view
  const gridStories = useMemo(() => {
    if (!showSpotlight) return filteredStories;
    return filteredStories.filter((item) => !spotlightIds.has(item.story.id));
  }, [filteredStories, showSpotlight, spotlightIds]);

  const displayedStories = useMemo(
    () => gridStories.slice(0, visibleCount),
    [gridStories, visibleCount],
  );

  // Reader modal navigation list & current story
  const allById = useMemo(
    () => new Map(enrichedStories.map((item) => [item.story.id, item])),
    [enrichedStories],
  );

  const activeEntry = activeStoryId ? allById.get(activeStoryId) ?? null : null;
  const readerOpen = activeEntry !== null;
  useEffect(() => {
    onReaderOpenChange?.(readerOpen);
    return () => onReaderOpenChange?.(false);
  }, [readerOpen, onReaderOpenChange]);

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

  const hasActiveFilter = category !== 'all' || branchFilter !== 'all' || Boolean(query.trim());

  const resetFilters = () => {
    setCategory('all');
    setBranchFilter('all');
    setQuery('');
    setSortBy('featured');
  };

  return (
    <div className="relative h-full w-full overflow-y-auto bg-[#F9F8F4] pt-20 pb-32 text-[#1C1A17] sm:pt-24">
      <div className="mx-auto max-w-6xl px-4 sm:px-8">
        {/* Museum Reading-Room Masthead */}
        <header className="pb-7 sm:pb-9">
          <p className="text-[11px] font-semibold tracking-[0.16em] text-[#6B665D] uppercase">
            {t('Familieverhalen · Leeszaal', 'Family Stories · Reading Room')}
          </p>
          <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h1 className="font-serif-editorial text-[2rem] leading-[1.08] font-normal tracking-[-0.015em] text-[#1C1A17] sm:text-[2.75rem]">
                {t('Verhalen uit het familiearchief', 'Stories from the Family Archive')}
              </h1>
              <p className="mt-2 max-w-2xl text-[14px] leading-relaxed text-[#5C5850] sm:text-[15px]">
                {t(
                  'Volg een familietak of kies een thema. Bij elk verhaal vind je de mensen en de stukken uit het archief die erbij horen.',
                  'Follow a family branch or choose a theme. Each story brings together the people involved and the records they left behind.',
                )}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-3 text-xs text-[#7B756A] tabular-nums">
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

            {/* Hero Spotlight Feature Card */}
            {(() => {
              const hero = spotlight.hero;
              const hTitle = pickLang(lang, hero.story.titleNl, hero.story.titleEn, hero.story.title);
              const hSummary = stripStoryMarkdown(
                pickLang(lang, hero.story.summaryNl, hero.story.summaryEn, hero.story.summary) ||
                  pickLang(lang, hero.story.bodyNl, hero.story.bodyEn, hero.story.body),
              );
              const hCat = CATEGORY_BY_KEY.get(hero.category);
              const hEra = formatCompactEra(hero.story, lang);
              const hHasImg = hero.visual && !failedImages[hero.visual.url];
              // Portrait scans are square or upright; a landscape frame would cut off the chin
              const hIsPortrait = Boolean(hHasImg) && hero.visual?.kind === 'portrait';
              return (
                <article
                  onClick={() => setActiveStoryId(hero.story.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setActiveStoryId(hero.story.id);
                    }
                  }}
                  role="button"
                  tabIndex={0}
                  className={`group grid cursor-pointer grid-cols-1 overflow-hidden rounded-2xl border border-[#E6E2D8] bg-white shadow-[0_6px_26px_rgba(28,25,20,0.06)] transition hover:-translate-y-0.5 hover:border-[#D4CCBD] hover:shadow-[0_12px_34px_rgba(28,25,20,0.09)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1F514C] ${
                    hIsPortrait
                      ? 'md:grid-cols-[minmax(0,0.8fr)_minmax(0,1.25fr)]'
                      : 'lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1.25fr)]'
                  }`}
                >
                  <div
                    className={`relative w-full overflow-hidden bg-[#EFECE4] ${
                      hIsPortrait
                        ? 'aspect-square sm:aspect-[5/4] md:aspect-auto md:min-h-[400px]'
                        : 'aspect-[4/3] sm:aspect-[16/10] lg:aspect-auto lg:min-h-[340px]'
                    }`}
                  >
                    {hHasImg && hero.visual ? (
                      <img
                        src={hero.visual.url}
                        alt={hero.visual.caption}
                        onError={() => markImageFailed(hero.visual!.url)}
                        className={`absolute inset-0 h-full w-full object-cover transition duration-700 group-hover:scale-[1.03] ${
                          hero.visual.kind === 'portrait' ? 'object-[center_35%]' : 'object-center'
                        }`}
                      />
                    ) : (
                      <div className="absolute inset-0 flex items-center justify-center bg-[#EFECE4] text-[#9A9488]">
                        <BookOpen className="h-10 w-10" />
                      </div>
                    )}
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-[#1C1A17]/40 to-transparent" />
                    <span className="absolute top-3.5 left-3.5 inline-flex items-center gap-1.5 rounded-full bg-[#FAF9F5]/94 px-3 py-1 text-[11px] font-semibold text-[#1C1A17] backdrop-blur-xs">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: hCat?.accent || '#1C1A17' }}
                      />
                      {lang === 'nl' ? hCat?.labelNl : hCat?.labelEn}
                    </span>
                  </div>

                  <div className="flex flex-col justify-between p-6 sm:p-8">
                    <div>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#7B756A]">
                        <span className="inline-flex items-center gap-1.5 font-medium text-[#4C4840]">
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: BRANCH_PALETTE[hero.canonicalBranch].accent }}
                          />
                          {BRANCH_LABELS[hero.canonicalBranch][lang]}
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
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {hero.readingMinutes} min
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
                      <div className="flex min-w-0 items-center gap-2">
                        {hero.linkedPeople.slice(0, 3).map((p) => (
                          <span key={p.id} className="inline-flex items-center gap-1.5">
                            <PersonAvatar
                              person={p}
                              className="h-7 w-7 ring-1 ring-[#E6E2D8]"
                              textClassName="text-[10px] font-semibold"
                            />
                            {hero.linkedPeople.length === 1 && (
                              <span className="truncate text-xs font-medium text-[#4C4840]">
                                {personName(p, lang)}
                              </span>
                            )}
                          </span>
                        ))}
                        {hero.linkedPeople.length > 1 && (
                          <span className="truncate text-xs text-[#6B665D]">
                            {hero.linkedPeople
                              .slice(0, 2)
                              .map((p) => personName(p, lang))
                              .join(', ')}
                            {hero.linkedPeople.length > 2 ? ` +${hero.linkedPeople.length - 2}` : ''}
                          </span>
                        )}
                      </div>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#1F514C] px-4 py-2 text-xs font-medium text-white transition group-hover:bg-[#173E3A]">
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
                  const sHasImg = item.visual && !failedImages[item.visual.url];
                  return (
                    <article
                      key={item.story.id}
                      onClick={() => setActiveStoryId(item.story.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setActiveStoryId(item.story.id);
                        }
                      }}
                      role="button"
                      tabIndex={0}
                      className="group flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-[#E6E2D8] bg-white shadow-[0_3px_14px_rgba(28,25,20,0.04)] transition hover:-translate-y-0.5 hover:border-[#D4CCBD] hover:shadow-[0_8px_22px_rgba(28,25,20,0.08)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1F514C]"
                    >
                      <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#EFECE4]">
                        {sHasImg && item.visual ? (
                          <img
                            src={item.visual.url}
                            alt={item.visual.caption}
                            loading="lazy"
                            onError={() => markImageFailed(item.visual!.url)}
                            className={`h-full w-full object-cover transition duration-500 group-hover:scale-[1.03] ${
                              item.visual.kind === 'portrait' ? 'object-[center_25%]' : 'object-center'
                            }`}
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-[#A39E93]">
                            <BookOpen className="h-7 w-7" />
                          </div>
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
                          <p className="mt-1.5 line-clamp-2 text-[13px] leading-relaxed text-[#5C5850]">
                            {sSummary}
                          </p>
                        </div>
                        <div className="mt-3.5 flex items-center justify-between pt-2 text-[11.5px] font-medium text-[#1F514C]">
                          <span className="truncate text-[#7B756A]">
                            {(item.linkedPeople[0] && personName(item.linkedPeople[0], lang)) || item.story.place || ''}
                          </span>
                          <span className="inline-flex shrink-0 items-center gap-1">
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

        {/* Thematic Category Navigation + Branch Pills + Search & Sort Controls */}
        <section ref={catalogRef} aria-label={t('Filter en zoek verhalen', 'Filter and search stories')}>
          {/* Thematic Category Strip */}
          <div className="no-scrollbar -mx-4 flex items-center gap-1.5 overflow-x-auto px-4 pb-2 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
            {CATEGORIES.map((cat) => {
              const Icon = cat.icon;
              const active = category === cat.key;
              const count = categoryCounts.get(cat.key) ?? 0;
              return (
                <button
                  key={cat.key}
                  type="button"
                  onClick={() => setCategory(cat.key)}
                  aria-pressed={active}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-medium whitespace-nowrap transition ${
                    active
                      ? 'border-[#1C1A17] bg-[#1C1A17] text-[#FAF9F5] shadow-xs'
                      : 'border-[#E6E2D8] bg-white text-[#4C4840] hover:border-[#CBC4B6] hover:text-[#1C1A17]'
                  }`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-[#EFECE4]' : 'text-[#8C867B]'}`}
                  />
                  <span>{lang === 'nl' ? cat.labelNl : cat.labelEn}</span>
                  <span
                    className={`ml-0.5 rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
                      active ? 'bg-white/15 text-[#FAF9F5]' : 'bg-[#F4F2EC] text-[#7B756A]'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Search, Branch Filter & Sort Toolbar */}
          <div className="mt-3.5 flex flex-col gap-2.5 rounded-2xl border border-[#E6E2D8] bg-white/90 p-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            {/* Search Input */}
            <div className="relative flex-1 sm:min-w-[240px] sm:max-w-sm">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8C867B]" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t(
                  'Zoek titel, persoon of plaats…',
                  'Search title, person or place…',
                )}
                aria-label={t('Zoek verhalen', 'Search stories')}
                className="w-full rounded-full border border-[#E6E2D8] bg-[#FAF9F5] py-2 pr-9 pl-9 text-xs text-[#1C1A17] placeholder:text-[#7B756A] [&::-webkit-search-cancel-button]:hidden focus:border-[#1F514C] focus:bg-white focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label={t('Wis zoekopdracht', 'Clear search')}
                  className="absolute top-1/2 right-1 -translate-y-1/2 rounded-full p-2 text-[#6B665D] hover:bg-[#EFECE4] hover:text-[#1C1A17]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* Branch Filter Pills (only visible branches) */}
            {availableBranchGroups.length > 1 && (
              <div className="no-scrollbar flex items-center gap-1 overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setBranchFilter('all')}
                  aria-pressed={branchFilter === 'all'}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap transition ${
                    branchFilter === 'all'
                      ? 'bg-[#EFECE4] text-[#1C1A17]'
                      : 'text-[#6B665D] hover:bg-[#F7F5EF] hover:text-[#1C1A17]'
                  }`}
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-[#4A463F]" />
                  {t('Alle takken', 'All branches')}
                </button>
                {availableBranchGroups.map((bgKey) => {
                  const cfg = BRANCH_PALETTE[bgKey];
                  const active = branchFilter === bgKey;
                  return (
                    <button
                      key={bgKey}
                      type="button"
                      onClick={() => setBranchFilter(bgKey)}
                      style={active ? { backgroundColor: cfg.tint, color: cfg.accent } : undefined}
                      aria-pressed={active}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap transition ${
                        active
                          ? 'bg-[#EFECE4] text-[#1C1A17]'
                          : 'text-[#6B665D] hover:bg-[#F7F5EF] hover:text-[#1C1A17]'
                      }`}
                    >
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: cfg.accent }}
                      />
                      {BRANCH_LABELS[bgKey][lang]}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Sort Dropdown */}
            <div className="flex items-center gap-2 self-end sm:self-auto">
              <label
                htmlFor="stories-sort"
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#7B756A]"
              >
                <ArrowUpDown className="h-3 w-3" />
                <span className="hidden md:inline">{t('Sorteren', 'Sort')}</span>
              </label>
              <div className="relative">
                <select
                  id="stories-sort"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortKey)}
                  className="appearance-none rounded-full border border-[#E6E2D8] bg-[#FAF9F5] py-2 pr-8 pl-3.5 text-xs font-medium text-[#1C1A17] focus:border-[#1F514C] focus:outline-none"
                >
                  <option value="featured">{t('Uitgelicht', 'Featured')}</option>
                  <option value="longest">{t('Meest uitgebreid', 'Longest')}</option>
                  <option value="oldest">{t('Oud → Nieuw', 'Oldest first')}</option>
                  <option value="newest">{t('Nieuw → Oud', 'Newest first')}</option>
                  <option value="title">{t('Titel A–Z', 'Title A–Z')}</option>
                </select>
                <ChevronDown className="pointer-events-none absolute top-1/2 right-3 h-3 w-3 -translate-y-1/2 text-[#6B665D]" />
              </div>
            </div>
          </div>

          {/* Result Count & Active Filter Reset */}
          <div className="mt-5 mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[#7B756A]">
            <p>
              {showSpotlight && gridStories.length > 0
                ? t(
                    `Meer verhalen uit het archief (${gridStories.length})`,
                    `More stories from the archive (${gridStories.length})`,
                  )
                : t(
                    `${filteredStories.length} ${filteredStories.length === 1 ? 'verhaal' : 'verhalen'} gevonden`,
                    `${filteredStories.length} ${filteredStories.length === 1 ? 'story' : 'stories'} found`,
                  )}
            </p>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1.5 font-medium text-[#1F514C] hover:underline"
              >
                <RotateCcw className="h-3 w-3" />
                {t('Filters wissen', 'Reset filters')}
              </button>
            )}
          </div>
        </section>

        {/* Story Cards Editorial Grid */}
        {filteredStories.length === 0 ? (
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
                className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#1C1A17] px-4 py-2 text-xs font-medium text-[#FAF9F5] transition hover:bg-[#2F2B25]"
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
                const { story, canonicalBranch, category: itemCat, readingMinutes, linkedPeople, visual } =
                  item;
                const title = pickLang(lang, story.titleNl, story.titleEn, story.title);
                const teaser = stripStoryMarkdown(
                  pickLang(lang, story.summaryNl, story.summaryEn, story.summary) ||
                    pickLang(lang, story.bodyNl, story.bodyEn, story.body),
                );
                const catMeta = CATEGORY_BY_KEY.get(itemCat);
                const era = formatCompactEra(story, lang);
                const hasImg = visual && !failedImages[visual.url];
                const branchColor = BRANCH_PALETTE[canonicalBranch].accent;
                const extraPeople = linkedPeople.length - 2;

                return (
                  <article
                    key={story.id}
                    onClick={() => setActiveStoryId(story.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setActiveStoryId(story.id);
                      }
                    }}
                    role="button"
                    tabIndex={0}
                    className="group flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-[#E6E2D8] bg-white shadow-[0_2px_12px_rgba(28,25,20,0.035)] transition hover:-translate-y-0.5 hover:border-[#D4CCBD] hover:shadow-[0_10px_26px_rgba(28,25,20,0.075)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1F514C]"
                  >
                    {/* Visual Thumbnail */}
                    <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#F2EFE8]">
                      {hasImg && visual ? (
                        <img
                          src={visual.url}
                          alt={visual.caption}
                          loading="lazy"
                          onError={() => markImageFailed(visual.url)}
                          className={`h-full w-full object-cover transition duration-500 group-hover:scale-[1.03] ${
                            visual.kind === 'portrait' ? 'object-[center_25%]' : 'object-center'
                          }`}
                        />
                      ) : (
                        <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-[#A39E93]">
                          <BookOpen className="h-6 w-6" />
                          <span className="text-[10px] tracking-wider uppercase">
                            {BRANCH_LABELS[canonicalBranch][lang]}
                          </span>
                        </div>
                      )}
                      {story.artifactId && (
                        <span className="pointer-events-none absolute top-2.5 right-2.5 inline-flex items-center gap-1 rounded-full bg-[#1C1A17]/75 px-2 py-0.5 text-[10px] font-medium text-[#FAF9F5] backdrop-blur-xs">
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

                        <p className="mt-2 line-clamp-3 text-[13.5px] leading-relaxed text-[#5C5850]">
                          {teaser}
                        </p>
                      </div>

                      {/* Linked People + Read Cue */}
                      <div className="mt-4 flex items-center justify-between gap-2 border-t border-[#F2EFE8] pt-3.5">
                        <div className="flex min-w-0 items-center gap-2">
                          {linkedPeople.length > 0 ? (
                            <>
                              <div className="flex shrink-0 -space-x-1.5">
                                {linkedPeople.slice(0, 2).map((p) => (
                                  <PersonAvatar
                                    key={p.id}
                                    person={p}
                                    className="h-6 w-6 border-2 border-white"
                                    textClassName="text-[9px] font-semibold"
                                  />
                                ))}
                              </div>
                              <span className="truncate text-[11.5px] text-[#6B665D]">
                                {linkedPeople
                                  .slice(0, 2)
                                  .map((p) => personName(p, lang))
                                  .join(', ')}
                                {extraPeople > 0 ? ` +${extraPeople}` : ''}
                              </span>
                            </>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 truncate text-[11.5px] text-[#7B756A]">
                              <span
                                className="h-2 w-2 shrink-0 rounded-full"
                                style={{ backgroundColor: branchColor }}
                              />
                              {BRANCH_LABELS[canonicalBranch][lang]}
                            </span>
                          )}
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1 text-[11.5px] font-medium text-[#1F514C]">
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
            {visibleCount < gridStories.length && (
              <div className="mt-9 flex justify-center">
                <button
                  type="button"
                  onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
                  className="inline-flex items-center gap-2 rounded-full border border-[#D8D2C5] bg-white px-6 py-2.5 text-xs font-medium text-[#1C1A17] shadow-xs transition hover:border-[#1C1A17] hover:bg-[#FAF9F5]"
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
          positionIndex={activeNavIndex}
          totalCount={filteredStories.length}
          prevEntry={prevEntry}
          nextEntry={nextEntry}
          artifactsById={artifactsById}
          onClose={() => setActiveStoryId(null)}
          onNavigate={setActiveStoryId}
          onSelectPerson={onSelectPerson}
          onOpenArtifact={onOpenArtifact}
        />
      )}
    </div>
  );
};
