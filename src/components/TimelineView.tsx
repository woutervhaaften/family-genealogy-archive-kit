import React, { useState, useMemo, useEffect, useDeferredValue } from 'react';
import { Calendar, FileText, GitBranch, MapPin, RotateCcw } from 'lucide-react';
import { Artifact, Lang, LifeEvent, LineageBranch, Person, PlaceNode, TimelineStory } from '../types/genealogy';
import { useStoryBody } from '../utils/archiveHydrate';
import { useArchiveConfig } from '../utils/archiveConfig';
import { formatRecordDate, PersonAvatar, personName } from './PersonDrawer';
import { FilterActiveChip, FilterDropdown } from './FilterDropdown';
import { RichStoryText, storyBranch } from './RichStoryText';
import { TREE_SCOPES, pickLang, translateEventType, useLanguage } from '../utils/i18n';

interface TimelineViewProps {
  stories: TimelineStory[];
  onEnsureStoryLoaded?: (id: string) => Promise<void>;
  prefetchStory?: (id: string) => void;
  allEvents: LifeEvent[];
  places: PlaceNode[];
  peopleById: Map<string, Person>;
  artifactsById: Map<string, Artifact>;
  onSelectPerson: (id: string) => void;
  onOpenArtifact: (id: string) => void;
  /** A right-hand drawer is open: the top-center switcher moves to the middle of what is left. */
  rightDrawerOpen?: boolean;
}

type BranchKey = Exclude<LineageBranch, 'core'>;
type PeriodKey = '1525-1799' | '1800-1899' | '1900-1939' | '1940-1945' | '1946-2026';

const PERIOD_OPTIONS: { key: PeriodKey; labelNl: string; labelEn: string }[] = [
  { key: '1525-1799', labelNl: '1525 – 1799', labelEn: '1525 – 1799' },
  { key: '1800-1899', labelNl: '1800 – 1899', labelEn: '1800 – 1899' },
  { key: '1900-1939', labelNl: '1900 – 1939', labelEn: '1900 – 1939' },
  { key: '1940-1945', labelNl: '1940 – 1945 (WOII)', labelEn: '1940 – 1945 (WWII)' },
  { key: '1946-2026', labelNl: '1946 – 2026', labelEn: '1946 – 2026' },
];

const PERIOD_BY_KEY = new Map(PERIOD_OPTIONS.map((p) => [p.key, p]));

function storyMatchesSelectedBranches(
  story: TimelineStory,
  selected: BranchKey[],
  peopleById: Map<string, Person>
): boolean {
  if (selected.length === 0) return true;
  const branch = storyBranch(story, peopleById);
  if (branch === 'core') return false;
  return selected.includes(branch);
}

function matchesSelectedPeriods(year: number | undefined, selected: PeriodKey[]): boolean {
  if (selected.length === 0) return true;
  if (!year) return false;
  return selected.some((period) => {
    const [minY, maxY] = period.split('-').map(Number);
    return year >= minY && year <= maxY;
  });
}

function localizeTimelineDate(raw: string, lang: Lang): string {
  const formatted = formatRecordDate(raw, lang);
  if (lang === 'en') {
    return formatted.replace(/^tot\s+/i, 'until ');
  }
  return formatted;
}

function normToken(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

interface ResolvedVisual {
  url: string;
  kind: 'artifact' | 'portrait' | 'place';
  caption: string;
  artifactId?: string;
  personId?: string;
}

const STORY_PAGE_SIZE = 24;
const EVENT_PAGE_SIZE = 60;

export const TimelineView: React.FC<TimelineViewProps> = ({
  stories,
  onEnsureStoryLoaded,
  prefetchStory,
  allEvents,
  places,
  peopleById,
  artifactsById,
  onSelectPerson,
  onOpenArtifact,
  rightDrawerOpen = false,
}) => {
  const { lang, t } = useLanguage();
  const { getBranchMeta } = useArchiveConfig();
  const [mode, setMode] = useState<'stories' | 'events'>('stories');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [eventQuery, setEventQuery] = useState('');
  const deferredEventQuery = useDeferredValue(eventQuery);
  const [selectedBranches, setSelectedBranches] = useState<BranchKey[]>([]);
  const [selectedPeriods, setSelectedPeriods] = useState<PeriodKey[]>([]);
  const [storyLimit, setStoryLimit] = useState(STORY_PAGE_SIZE);
  const [eventLimit, setEventLimit] = useState(EVENT_PAGE_SIZE);

  // Index historical places with real hero images for smart story visual matching
  const placesWithHero = useMemo(() => {
    return (places ?? [])
      .filter((pl) => !!pl.heroImageUrl)
      .map((pl) => {
        const tokens = [pl.name, pl.nameNl, pl.nameEn, pl.region]
          .filter((x): x is string => !!x)
          .map((x) => normToken(x.split('(')[0]))
          .filter((x) => x.length >= 3);
        return { place: pl, tokens: Array.from(new Set(tokens)), personSet: new Set(pl.personIds ?? []) };
      });
  }, [places]);

  const resolveStoryVisual = useMemo(() => {
    const branchHeroFallback: Partial<Record<LineageBranch, string>> = {};
    for (const { place } of placesWithHero) {
      if (place.primaryBranch && !branchHeroFallback[place.primaryBranch]) {
        branchHeroFallback[place.primaryBranch] = place.heroImageUrl!;
      }
    }

    return (story: TimelineStory, linkedPeople: Person[]): ResolvedVisual | null => {
      // 1. Explicit linked artifact scan
      if (story.artifactId) {
        const art = artifactsById.get(story.artifactId);
        if (art?.imageUrl) {
          return {
            url: art.imageUrl,
            kind: 'artifact',
            caption: pickLang(lang, art.titleNl, art.titleEn, art.title),
            artifactId: art.id,
          };
        }
      }
      if (story.thumbnailUrl) {
        return {
          url: story.thumbnailUrl,
          kind: 'artifact',
          caption: pickLang(lang, story.titleNl, story.titleEn, story.title),
        };
      }

      // 2. Verified portrait of featured person (never inferred/unverified)
      for (const p of linkedPeople) {
        if (p.portrait && p.portraitProvenance?.status !== 'inferred') {
          return {
            url: p.portrait,
            kind: 'portrait',
            caption: personName(p, lang),
            personId: p.id,
          };
        }
      }

      // 3. Matching historical place engraving/photo from story.place, title, or linked persons
      const searchText = normToken(
        `${story.place || ''} ${story.titleNl || story.title} ${story.summaryNl || story.summary}`
      );
      if (searchText) {
        for (const item of placesWithHero) {
          if (item.tokens.some((tok) => tok.length >= 4 && searchText.includes(tok))) {
            return {
              url: item.place.heroImageUrl!,
              kind: 'place',
              caption: pickLang(lang, item.place.nameNl, item.place.nameEn, item.place.name),
            };
          }
        }
      }

      // 4. Artifact linked to one of the story's primary people
      for (const p of linkedPeople) {
        for (const aid of p.artifactIds || []) {
          const art = artifactsById.get(aid);
          if (art?.imageUrl) {
            return {
              url: art.imageUrl,
              kind: 'artifact',
              caption: pickLang(lang, art.titleNl, art.titleEn, art.title),
              artifactId: art.id,
            };
          }
        }
      }

      // 5. Historical place hero where a featured person actually lived/was born
      for (const p of linkedPeople) {
        for (const item of placesWithHero) {
          if (item.personSet.has(p.id)) {
            return {
              url: item.place.heroImageUrl!,
              kind: 'place',
              caption: pickLang(lang, item.place.nameNl, item.place.nameEn, item.place.name),
            };
          }
        }
      }

      // 6. Branch-level verified historical setting
      const canonicalBranch = storyBranch(story, peopleById);
      const fb = branchHeroFallback[canonicalBranch];
      if (fb) {
        return {
          url: fb,
          kind: 'place',
          caption: getBranchMeta(canonicalBranch, lang).shortLabel,
        };
      }
      return null;
    };
  }, [artifactsById, placesWithHero, lang, getBranchMeta, peopleById]);

  const sortedStories = useMemo(
    () => [...(stories ?? [])].sort((a, b) => a.year - b.year),
    [stories]
  );

  // Only show branch options that actually have visible content in this viewer's scoped archive
  const availableBranches = useMemo(() => {
    return TREE_SCOPES.map((key) => ({ key, ...getBranchMeta(key, lang) })).filter(
      (opt) =>
        sortedStories.some((s) => storyMatchesSelectedBranches(s, [opt.key], peopleById)) ||
        (allEvents ?? []).some((e) =>
          (e.personIds ?? []).some((pid) => {
            const p = peopleById.get(pid);
            return !!p && p.branch === opt.key;
          })
        )
    );
  }, [sortedStories, allEvents, peopleById, getBranchMeta, lang]);

  // Per-branch story counts (under current period filter) for the dropdown checklist
  const branchStoryCounts = useMemo(() => {
    const counts = new Map<BranchKey, number>();
    for (const opt of availableBranches) {
      counts.set(
        opt.key,
        sortedStories.filter(
          (s) =>
            matchesSelectedPeriods(s.year, selectedPeriods) &&
            storyMatchesSelectedBranches(s, [opt.key], peopleById)
        ).length
      );
    }
    return counts;
  }, [availableBranches, sortedStories, selectedPeriods, peopleById]);

  const periodStoryCounts = useMemo(() => {
    const counts = new Map<PeriodKey, number>();
    for (const opt of PERIOD_OPTIONS) {
      counts.set(
        opt.key,
        sortedStories.filter(
          (s) =>
            storyMatchesSelectedBranches(s, selectedBranches, peopleById) &&
            matchesSelectedPeriods(s.year, [opt.key])
        ).length
      );
    }
    return counts;
  }, [sortedStories, selectedBranches, peopleById]);

  // A story matches both selectedBranches (strictly excluding `core` overview leaks) AND selectedPeriods
  const visibleStories = useMemo(() => {
    return sortedStories.filter((s) => {
      if (!matchesSelectedPeriods(s.year, selectedPeriods)) return false;
      return storyMatchesSelectedBranches(s, selectedBranches, peopleById);
    });
  }, [sortedStories, selectedBranches, selectedPeriods, peopleById]);

  const sortedEvents = useMemo(() => {
    const allowedLineages = new Set<LineageBranch>(selectedBranches);
    const list = [...(allEvents ?? [])]
      .filter((e) => {
        if (!matchesSelectedPeriods(e.year, selectedPeriods)) return false;
        if (selectedBranches.length === 0) return true;
        return (e.personIds ?? []).some((id) => {
          const p = peopleById.get(id);
          return !!p && allowedLineages.has(p.branch);
        });
      })
      .sort((a, b) => (a.year || 9999) - (b.year || 9999));

    if (!deferredEventQuery.trim()) return list;
    const q = deferredEventQuery.toLowerCase();
    return list.filter((e) => {
      const pNames = (e.personIds ?? []).map((id) => peopleById.get(id)?.displayName || '').join(' ');
      return `${e.title} ${e.titleNl || ''} ${e.description} ${e.descriptionNl || ''} ${e.place || ''} ${e.date || ''} ${e.type} ${pNames}`
        .toLowerCase()
        .includes(q);
    });
  }, [allEvents, deferredEventQuery, selectedBranches, selectedPeriods, peopleById]);

  useEffect(() => {
    setStoryLimit(STORY_PAGE_SIZE);
  }, [selectedBranches, selectedPeriods, lang]);

  useEffect(() => {
    setEventLimit(EVENT_PAGE_SIZE);
  }, [selectedBranches, selectedPeriods, deferredEventQuery, lang]);

  const displayedStories = useMemo(
    () => visibleStories.slice(0, storyLimit),
    [visibleStories, storyLimit],
  );
  const { pending: bodyPending, failed: bodyFailed, retry } = useStoryBody(
    displayedStories.find((story) => story.id === expandedId),
    mode === 'stories',
    onEnsureStoryLoaded,
  );
  const displayedEvents = useMemo(
    () => sortedEvents.slice(0, eventLimit),
    [sortedEvents, eventLimit],
  );

  const toggleBranch = (key: BranchKey) => {
    setSelectedBranches((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const togglePeriod = (key: PeriodKey) => {
    setSelectedPeriods((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const hasFilters = selectedBranches.length > 0 || selectedPeriods.length > 0;
  const removeLabel = t('Verwijder filter', 'Remove filter');

  const branchDropdownOptions = useMemo(
    () =>
      availableBranches.map((opt) => ({
        value: opt.key,
        label: opt.shortLabel,
        dotColor: opt.color,
        count: mode === 'stories' ? (branchStoryCounts.get(opt.key) ?? 0) : undefined,
      })),
    [availableBranches, lang, mode, branchStoryCounts]
  );

  const periodDropdownOptions = useMemo(
    () =>
      PERIOD_OPTIONS.map((opt) => ({
        value: opt.key,
        label: lang === 'nl' ? opt.labelNl : opt.labelEn,
        count: mode === 'stories' ? (periodStoryCounts.get(opt.key) ?? 0) : undefined,
      })),
    [lang, mode, periodStoryCounts]
  );

  const filterBar = (
    <div className="mb-8 flex flex-wrap items-center justify-between gap-2.5 md:mb-11">
      {/* Active Removable Filter Chips (left side when filters are active) */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {selectedBranches.map((bk) => {
          const opt = getBranchMeta(bk, lang);
          return (
            <FilterActiveChip
              key={bk}
              label={opt.shortLabel}
              dotColor={opt.color}
              removeLabel={removeLabel}
              onRemove={() => toggleBranch(bk)}
            />
          );
        })}
        {selectedPeriods.map((pk) => {
          const opt = PERIOD_BY_KEY.get(pk);
          if (!opt) return null;
          return (
            <FilterActiveChip
              key={pk}
              label={lang === 'nl' ? opt.labelNl : opt.labelEn}
              removeLabel={removeLabel}
              onRemove={() => togglePeriod(pk)}
            />
          );
        })}
        {hasFilters && (
          <button
            type="button"
            onClick={() => {
              setSelectedBranches([]);
              setSelectedPeriods([]);
            }}
            className="inline-flex max-sm:min-h-10 items-center gap-1 px-1.5 py-1 text-[11px] font-medium text-[#1F514C] hover:underline"
          >
            <RotateCcw className="h-3 w-3" />
            {t('Wis', 'Reset')}
          </button>
        )}
      </div>

      {/* Right-Aligned Uniform Multi-Select FilterDropdowns */}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {availableBranches.length > 0 && (
          <FilterDropdown
            multiple
            variant="pill"
            label={t('Familietakken', 'Branches')}
            panelTitle={t('Selecteer familietakken', 'Select branches')}
            clearLabel={t('Alle', 'All')}
            icon={<GitBranch className="h-3.5 w-3.5" />}
            options={branchDropdownOptions}
            values={selectedBranches}
            onChangeValues={(vals) => setSelectedBranches(vals as BranchKey[])}
            align="right"
            panelClassName="w-64"
          />
        )}

        <FilterDropdown
          multiple
          variant="pill"
          label={t('Periodes', 'Eras')}
          panelTitle={t('Selecteer periodes', 'Select eras')}
          clearLabel={t('Alle', 'All')}
          icon={<Calendar className="h-3.5 w-3.5" />}
          options={periodDropdownOptions}
          values={selectedPeriods}
          onChangeValues={(vals) => setSelectedPeriods(vals as PeriodKey[])}
          align="right"
          panelClassName="w-56"
        />
      </div>
    </div>
  );

  return (
    <div className="relative h-full w-full overflow-y-auto bg-[#F9F8F4] pt-[116px] pb-32 2xl:pt-24">
      {/* Top-Center Stories | All events Switcher */}
      <div
        className={`fixed top-[58px] left-1/2 z-20 w-max transition-transform duration-200 ${
          rightDrawerOpen
            ? '-translate-x-1/2 lg:-translate-x-[calc(50%+223px)] min-[1560px]:top-4'
            : '-translate-x-1/2 2xl:top-4'
        }`}
      >
        <div className="pill-shadow inline-flex items-center rounded-full bg-white/95 p-1 backdrop-blur-md">
          <button
            onClick={() => setMode('stories')}
            className={`min-h-10 sm:min-h-0 rounded-full px-4 py-1.5 text-[12px] font-medium transition ${
              mode === 'stories' ? 'bg-[#1C1A17] text-[#FAF9F5]' : 'text-[#6B665D] hover:text-[#1C1A17]'
            }`}
          >
            {t('Verhalen', 'Stories')} ({visibleStories.length.toLocaleString(lang === 'nl' ? 'nl-NL' : 'en-GB')})
          </button>
          <button
            onClick={() => setMode('events')}
            className={`min-h-10 sm:min-h-0 rounded-full px-4 py-1.5 text-[12px] font-medium transition ${
              mode === 'events' ? 'bg-[#1C1A17] text-[#FAF9F5]' : 'text-[#6B665D] hover:text-[#1C1A17]'
            }`}
          >
            {t('Alle gebeurtenissen', 'All events')} ({sortedEvents.length.toLocaleString(lang === 'nl' ? 'nl-NL' : 'en-GB')})
          </button>
        </div>
      </div>

      {mode === 'stories' ? (
        <div className="mx-auto max-w-4xl px-5 md:px-10">
          {filterBar}

          {visibleStories.length === 0 && (
            <p className="py-16 text-center font-serif-editorial text-lg text-[#7B756A] italic">
              {t('Geen verhalen gevonden voor deze selectie.', 'No stories match this filter.')}
            </p>
          )}

          <div className="relative space-y-12 md:space-y-16">
            {/* Vertical Timeline Spine — explicitly z-0 so circular dots sit cleanly on top */}
            <div className="pointer-events-none absolute top-4 bottom-4 left-[134px] z-0 hidden w-px bg-[#E5E1D7] md:block" />

            {displayedStories.map((story) => {
              const people = (story.linkedPersonIds ?? [])
                .map((id) => peopleById.get(id))
                .filter((p): p is Person => !!p);
              const visual = resolveStoryVisual(story, people);
              const extraPeople = people.length - 3;
              const isExpanded = expandedId === story.id;
              const storyBody = pickLang(lang, story.bodyNl, story.bodyEn, story.body);
              const storySummary = pickLang(lang, story.summaryNl, story.summaryEn, story.summary);
              const yearText = localizeTimelineDate(story.yearLabel || String(story.year || ''), lang);
              const hasFullStory = story.hasBody || Boolean(storyBody && storyBody !== storySummary);
              const canonicalBranch = storyBranch(story, peopleById);
              const branchColor = getBranchMeta(canonicalBranch, lang).color;

              return (
                <article
                  key={story.id}
                  onMouseEnter={() => story.hasBody && !story.bodyLoaded && prefetchStory?.(story.id)}
                  onFocus={() => story.hasBody && !story.bodyLoaded && prefetchStory?.(story.id)}
                  className="grid grid-cols-1 items-start gap-4 md:grid-cols-[100px_28px_210px_minmax(0,1fr)] md:gap-5"
                >
                  {/* Large Light Editorial Serif Year */}
                  <div
                    className={`font-serif-editorial text-left leading-none font-light tracking-tight text-[#5C5850] md:text-right ${
                      yearText.length > 9
                        ? 'text-2xl md:pt-1.5 md:text-[21px]'
                        : yearText.length > 5
                        ? 'text-3xl md:pt-1.5 md:text-[21px]'
                        : 'text-3xl md:text-4xl'
                    }`}
                  >
                    <span
                      className="mr-2.5 inline-block h-2 w-2 rounded-full align-middle md:hidden"
                      style={{ backgroundColor: branchColor }}
                    />
                    {yearText}
                  </div>

                  {/* Timeline Dot — explicitly relative z-10 above the z-0 spine */}
                  <div className="relative z-10 hidden justify-center pt-3 md:flex">
                    <span
                      className="relative z-10 h-2.5 w-2.5 rounded-full ring-4 ring-[#F9F8F4]"
                      style={{ backgroundColor: branchColor }}
                    />
                  </div>

                  {/* Real Historical Visual (Artifact Scan / Verified Portrait / Historical Place Engraving) */}
                  <div className={`justify-start md:flex md:justify-center ${visual ? 'flex' : 'hidden'}`}>
                    {visual ? (
                      <button
                        onClick={() => {
                          if (visual.artifactId) onOpenArtifact(visual.artifactId);
                          else if (visual.personId) onSelectPerson(visual.personId);
                        }}
                        disabled={!visual.artifactId && !visual.personId}
                        title={visual.caption}
                        className="group relative w-full max-w-[260px] overflow-hidden rounded-xl border border-[#EAE5DA] bg-white p-1.5 shadow-[0_2px_10px_rgba(28,25,20,0.05)] transition enabled:hover:-translate-y-0.5 enabled:hover:shadow-[0_6px_18px_rgba(28,25,20,0.09)] md:w-44"
                      >
                        <div className="relative overflow-hidden rounded-lg bg-[#F4F2EC]">
                          <img
                            src={visual.url}
                            alt={visual.caption}
                            loading="lazy"
                            decoding="async"
                            className={`aspect-[4/3] w-full object-cover transition duration-500 group-hover:scale-[1.03] ${
                              visual.kind === 'portrait' ? 'object-[center_25%]' : 'object-center'
                            }`}
                          />
                          {/* On a portrait the label would cover the face, and the name is in the list below */}
                          {visual.kind !== 'portrait' && (
                            <span className="pointer-events-none absolute right-1.5 bottom-1.5 max-w-[90%] truncate rounded-md bg-[#1C1A17]/72 px-1.5 py-0.5 text-[11px] font-medium text-[#FAF9F5] backdrop-blur-xs">
                              {visual.caption}
                            </span>
                          )}
                        </div>
                      </button>
                    ) : (
                      <div className="flex aspect-[4/3] w-44 flex-col items-center justify-center rounded-xl border border-[#EAE5DA] bg-[#F4F2EC] px-4 text-center">
                        <FileText className="h-6 w-6 text-[#A39E93]" />
                        <span className="mt-1.5 text-[10px] tracking-wider text-[#8C867B] uppercase">
                          {getBranchMeta(canonicalBranch, lang).shortLabel}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Story Copy */}
                  <div className="min-w-0">
                    <button
                      onClick={() => setExpandedId(isExpanded ? null : story.id)}
                      aria-expanded={isExpanded}
                      className="text-left focus:outline-none max-sm:min-h-10"
                    >
                      <h3 className="font-serif-editorial text-[23px] leading-snug font-normal text-[#1C1A17] hover:text-[#3B7A82] md:text-[26px]">
                        {pickLang(lang, story.titleNl, story.titleEn, story.title)}
                      </h3>
                    </button>
                    {isExpanded && bodyFailed ? (
                      <button type="button" onClick={retry} className="min-h-10 text-sm text-[#1F514C] underline">
                        {t('Verhaal opnieuw laden', 'Retry loading story')}
                      </button>
                    ) : isExpanded && bodyPending ? (
                      <div role="status" className="mt-2 space-y-2.5 py-1.5 motion-safe:animate-pulse">
                        <span className="sr-only">{t('Verhaal laden…', 'Loading story…')}</span>
                        <div className="h-2.5 rounded-full bg-[#ECE6DB]" />
                        <div className="h-2.5 w-2/3 rounded-full bg-[#ECE6DB]" />
                      </div>
                    ) : (
                      <RichStoryText
                        text={isExpanded ? storyBody || storySummary : storySummary || storyBody}
                        variant="compact"
                        className="mt-2"
                      />
                    )}
                    {hasFullStory && (
                      <button
                        onClick={() => setExpandedId(isExpanded ? null : story.id)}
                        aria-expanded={isExpanded}
                        className="mt-2 text-xs font-medium text-[#3B7A82] hover:underline max-sm:min-h-10"
                      >
                        {isExpanded ? t('Minder tonen', 'Show less') : t('Lees het hele verhaal', 'Read full note')}
                      </button>
                    )}

                    {/* Meta + Participant Avatar Chips */}
                    <div className="mt-3.5 flex flex-wrap items-center gap-x-3 gap-y-2">
                      {people.length > 0 && (
                        <div className="flex max-w-full min-w-0 items-center gap-2">
                          <div className="flex shrink-0 -space-x-1.5">
                            {people.slice(0, 3).map((p) => (
                              <button
                                key={p.id}
                                onClick={() => onSelectPerson(p.id)}
                                className="inline-flex h-10 w-10 sm:h-auto sm:w-auto items-center justify-center rounded-full bg-[#F9F8F4] transition hover:scale-110"
                                title={personName(p, lang)}
                                aria-label={personName(p, lang)}
                              >
                                <PersonAvatar
                                  person={p}
                                  className="h-8 w-8 sm:h-7 sm:w-7 border-2 border-[#F9F8F4]"
                                  textClassName="text-[11px] font-semibold"
                                />
                              </button>
                            ))}
                          </div>
                          <div
                            className="flex min-w-0 gap-1 text-xs whitespace-nowrap text-[#7B756A]"
                            title={people.map((p) => personName(p, lang)).join(', ')}
                          >
                            <span className="truncate">
                              {people
                                .slice(0, 3)
                                .map((p) => personName(p, lang))
                                .join(', ')}
                            </span>
                            {extraPeople > 0 && (
                              <span className="shrink-0">
                                {extraPeople === 1
                                  ? t('· +1 ander', '· +1 other')
                                  : t('· +' + extraPeople + ' anderen', '· +' + extraPeople + ' others')}
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                      {story.place && (
                        <span className="inline-flex items-center gap-1 text-[11px] text-[#6B665D]">
                          <MapPin className="h-3 w-3" /> {story.place}
                        </span>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
          {displayedStories.length < visibleStories.length && (
            <div className="mt-10 flex justify-center">
              <button
                type="button"
                onClick={() => setStoryLimit((n) => n + STORY_PAGE_SIZE)}
                className="pill-shadow rounded-full bg-white px-5 py-2.5 text-xs font-medium text-[#1B433B] transition hover:bg-[#FAF9F5]"
              >
                {t(
                  `Toon meer verhalen (${displayedStories.length} van ${visibleStories.length})`,
                  `Show more stories (${displayedStories.length} of ${visibleStories.length})`,
                )}
              </button>
            </div>
          )}
        </div>
      ) : (
        /* Complete Chronological Events Index */
        <div className="mx-auto max-w-4xl px-4 sm:px-6">
          {filterBar}
          <div className="mb-6">
            <input
              type="text"
              value={eventQuery}
              onChange={(e) => setEventQuery(e.target.value)}
              placeholder={t(
                'Zoek op persoon, jaar, plaats of type…',
                'Search by person, year, place or type…'
              )}
              className="w-full rounded-xl border border-[#E5E1D7] bg-white px-4 py-2.5 text-xs text-[#1C1A17] placeholder:text-[#9A958A] focus:border-[#1C1A17] focus:outline-none"
            />
          </div>
          {sortedEvents.length === 0 ? (
            <p className="py-16 text-center font-serif-editorial text-lg text-[#7B756A] italic">
              {t('Geen gebeurtenissen voor deze selectie.', 'No events match this filter.')}
            </p>
          ) : (
            <div className="divide-y divide-[#ECE8DF] rounded-2xl border border-[#E8E5DC] bg-white">
              {displayedEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="grid grid-cols-[48px_minmax(0,1fr)] gap-3 px-3.5 py-3.5 text-xs sm:grid-cols-[72px_minmax(0,1fr)] sm:gap-4 sm:px-5"
                >
                  <div className="font-serif-editorial text-xl text-[#6B665D]">
                    {ev.year || '—'}
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-[#F3F1EB] px-2 py-0.5 text-[10px] font-medium text-[#5C5850]">
                        {translateEventType(ev.type, lang)}
                      </span>
                      <span className="font-semibold text-[#1C1A17]">
                        {pickLang(lang, ev.titleNl, ev.titleEn, ev.title)}
                      </span>
                      {(ev.date || ev.place) && (
                        <span className="text-[#6B665D]">
                          <span aria-hidden="true" className="hidden sm:inline">· </span>
                          {[ev.date && localizeTimelineDate(ev.date, lang), ev.place].filter(Boolean).join(' · ')}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 leading-relaxed text-[#5C5850]">
                      {pickLang(lang, ev.descriptionNl, ev.descriptionEn, ev.description)}
                    </p>
                    {(ev.personIds ?? []).length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {(ev.personIds ?? []).map((pid) => {
                          const p = peopleById.get(pid);
                          if (!p) return null;
                          return (
                            <button
                              key={pid}
                              onClick={() => onSelectPerson(pid)}
                              className="max-w-full truncate rounded-full bg-[#FAF9F5] px-2.5 py-0.5 text-[11px] font-medium text-[#3B7A82] whitespace-nowrap ring-1 ring-[#E8E5DC] hover:bg-[#F2F0E9]"
                            >
                              {personName(p, lang)}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          {displayedEvents.length < sortedEvents.length && (
            <div className="mt-6 flex justify-center">
              <button
                type="button"
                onClick={() => setEventLimit((n) => n + EVENT_PAGE_SIZE)}
                className="pill-shadow rounded-full bg-white px-5 py-2.5 text-xs font-medium text-[#1B433B] transition hover:bg-[#FAF9F5]"
              >
                {t(
                  `Toon meer gebeurtenissen (${displayedEvents.length} van ${sortedEvents.length})`,
                  `Show more events (${displayedEvents.length} of ${sortedEvents.length})`,
                )}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
