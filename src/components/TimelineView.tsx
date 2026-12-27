import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Calendar, Check, ChevronDown, FileText, GitBranch, MapPin, RotateCcw, X } from 'lucide-react';
import { Artifact, Lang, LifeEvent, LineageBranch, Person, PlaceNode, TimelineStory } from '../types/genealogy';
import { formatRecordDate, PersonAvatar, personName } from './PersonDrawer';
import { parseBranch, RichStoryText } from './RichStoryText';
import { BRANCH_LABELS, BRANCH_PALETTE, TREE_SCOPES, pickLang, translateEventType, useLanguage } from '../utils/i18n';

interface TimelineViewProps {
  stories: TimelineStory[];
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

const BRANCH_OPTIONS = TREE_SCOPES.map((key) => ({ key, ...BRANCH_PALETTE[key] }));
const BRANCH_BY_KEY = new Map(BRANCH_OPTIONS.map((b) => [b.key, b]));

const PERIOD_OPTIONS: { key: PeriodKey; labelNl: string; labelEn: string }[] = [
  { key: '1525-1799', labelNl: '1525 – 1799', labelEn: '1525 – 1799' },
  { key: '1800-1899', labelNl: '1800 – 1899', labelEn: '1800 – 1899' },
  { key: '1900-1939', labelNl: '1900 – 1939', labelEn: '1900 – 1939' },
  { key: '1940-1945', labelNl: '1940 – 1945 (WOII)', labelEn: '1940 – 1945 (WWII)' },
  { key: '1946-2026', labelNl: '1946 – 2026', labelEn: '1946 – 2026' },
];

const PERIOD_BY_KEY = new Map(PERIOD_OPTIONS.map((p) => [p.key, p]));

function normalizeTimelineBranch(raw?: string | null): LineageBranch {
  return parseBranch(raw) ?? 'core';
}

function storyMatchesSelectedBranches(
  story: TimelineStory,
  selected: BranchKey[],
  peopleById: Map<string, Person>
): boolean {
  if (selected.length === 0) return true;
  // Only untagged stories inherit their primary subject's branch.
  const branch = normalizeTimelineBranch(
    story.branch?.trim() || peopleById.get(story.linkedPersonIds?.[0])?.branch
  );
  return branch !== 'core' && selected.includes(branch);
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

export const TimelineView: React.FC<TimelineViewProps> = ({
  stories,
  allEvents,
  places,
  peopleById,
  artifactsById,
  onSelectPerson,
  onOpenArtifact,
  rightDrawerOpen = false,
}) => {
  const { lang, t } = useLanguage();
  const [mode, setMode] = useState<'stories' | 'events'>('stories');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [eventQuery, setEventQuery] = useState('');
  const [selectedBranches, setSelectedBranches] = useState<BranchKey[]>([]);
  const [selectedPeriods, setSelectedPeriods] = useState<PeriodKey[]>([]);
  const [openDropdown, setOpenDropdown] = useState<'branches' | 'periods' | null>(null);
  const dropdownContainerRef = useRef<HTMLDivElement | null>(null);

  // Close collapsible filter dropdowns on outside pointerdown or Escape
  useEffect(() => {
    if (!openDropdown) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!dropdownContainerRef.current?.contains(e.target as Node)) {
        setOpenDropdown(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenDropdown(null);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [openDropdown]);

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
      const canonicalBranch = normalizeTimelineBranch(story.branch);
      const fb = branchHeroFallback[canonicalBranch];
      if (fb) {
        return {
          url: fb,
          kind: 'place',
          caption: BRANCH_LABELS[canonicalBranch][lang],
        };
      }
      return null;
    };
  }, [artifactsById, placesWithHero, lang]);

  const sortedStories = useMemo(
    () => [...(stories ?? [])].sort((a, b) => a.year - b.year),
    [stories]
  );

  // Only show branch options that actually have visible content in this viewer's scoped archive
  const availableBranches = useMemo(() => {
    return BRANCH_OPTIONS.filter(
      (opt) =>
        sortedStories.some((s) => storyMatchesSelectedBranches(s, [opt.key], peopleById)) ||
        (allEvents ?? []).some((e) =>
          (e.personIds ?? []).some((pid) => {
            const p = peopleById.get(pid);
            return !!p && p.branch === opt.key;
          })
        )
    );
  }, [sortedStories, allEvents, peopleById]);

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
    const list = (allEvents ?? [])
      .filter((e) => {
        if (!matchesSelectedPeriods(e.year, selectedPeriods)) return false;
        if (selectedBranches.length === 0) return true;
        return (e.personIds ?? []).some((id) => {
          const p = peopleById.get(id);
          return !!p && allowedLineages.has(p.branch);
        });
      })
      .sort((a, b) => (a.year || 9999) - (b.year || 9999));

    if (!eventQuery.trim()) return list;
    const q = eventQuery.toLowerCase();
    return list.filter((e) => {
      const pNames = (e.personIds ?? []).map((id) => peopleById.get(id)?.displayName || '').join(' ');
      return `${e.title} ${e.titleNl || ''} ${e.description} ${e.descriptionNl || ''} ${e.place || ''} ${e.date || ''} ${e.type} ${pNames}`
        .toLowerCase()
        .includes(q);
    });
  }, [allEvents, eventQuery, selectedBranches, selectedPeriods, peopleById]);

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

  const filterBar = (
    <div
      ref={dropdownContainerRef}
      className="mb-8 flex flex-wrap items-center justify-between gap-2.5 md:mb-11"
    >
      {/* Active Removable Filter Chips (left side when filters are active) */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {selectedBranches.map((bk) => {
          const opt = BRANCH_BY_KEY.get(bk);
          if (!opt) return null;
          return (
            <button
              key={bk}
              type="button"
              onClick={() => toggleBranch(bk)}
              style={{ backgroundColor: opt.tint, color: opt.accent }}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E4DFD5] bg-white/90 py-1 pr-2 pl-2.5 text-[11px] font-medium text-[#3D3A34] transition hover:border-[#CFC8BA] hover:text-[#1C1A17]"
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: opt.accent }} />
              <span>{BRANCH_LABELS[opt.key][lang]}</span>
              <X className="h-3 w-3 text-[#8C867B]" />
            </button>
          );
        })}
        {selectedPeriods.map((pk) => {
          const opt = PERIOD_BY_KEY.get(pk);
          if (!opt) return null;
          return (
            <button
              key={pk}
              type="button"
              onClick={() => togglePeriod(pk)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E4DFD5] bg-white/90 py-1 pr-2 pl-2.5 text-[11px] font-medium text-[#3D3A34] transition hover:border-[#CFC8BA] hover:text-[#1C1A17]"
            >
              <span>{lang === 'nl' ? opt.labelNl : opt.labelEn}</span>
              <X className="h-3 w-3 text-[#8C867B]" />
            </button>
          );
        })}
        {hasFilters && (
          <button
            type="button"
            onClick={() => {
              setSelectedBranches([]);
              setSelectedPeriods([]);
            }}
            className="inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-medium text-[#1F514C] hover:underline"
          >
            <RotateCcw className="h-3 w-3" />
            {t('Wis', 'Reset')}
          </button>
        )}
      </div>

      {/* Right-Aligned Sleek Collapsible Multi-Select Filter Dropdowns */}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {/* Familietakken Multi-Select Dropdown */}
        {availableBranches.length > 0 && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenDropdown((v) => (v === 'branches' ? null : 'branches'))}
              aria-expanded={openDropdown === 'branches'}
              aria-haspopup="listbox"
              className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium whitespace-nowrap transition focus-visible:ring-2 focus-visible:ring-[#1F514C]/20 focus-visible:outline-none ${
                selectedBranches.length > 0
                  ? 'border-[#1F514C]/35 bg-[#F1F5F2] text-[#1F514C]'
                  : 'border-[#E4DFD5] bg-[#FDFCF9] text-[#1C1A17] hover:border-[#CFC8BA]'
              }`}
            >
              <GitBranch className="h-3.5 w-3.5 shrink-0 opacity-75" />
              <span>{t('Familietakken', 'Branches')}</span>
              {selectedBranches.length > 0 && (
                <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#1F514C] px-1 text-[10px] font-semibold text-white tabular-nums">
                  {selectedBranches.length}
                </span>
              )}
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 text-[#8C867B] transition-transform ${
                  openDropdown === 'branches' ? 'rotate-180' : ''
                }`}
              />
            </button>

            {openDropdown === 'branches' && (
              <div className="pill-shadow absolute top-11 right-0 z-30 w-64 overflow-hidden rounded-2xl border border-[#E6E2D8] bg-white py-1.5">
                <div className="flex items-center justify-between border-b border-[#F0ECE3] px-3.5 py-1.5">
                  <span className="text-[10px] font-semibold tracking-wider text-[#8C867B] uppercase">
                    {t('Selecteer familietakken', 'Select branches')}
                  </span>
                  {selectedBranches.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedBranches([])}
                      className="text-[11px] font-medium text-[#1F514C] hover:underline"
                    >
                      {t('Alle', 'All')}
                    </button>
                  )}
                </div>
                <div className="py-1">
                  {availableBranches.map((opt) => {
                    const checked = selectedBranches.includes(opt.key);
                    const count = branchStoryCounts.get(opt.key) ?? 0;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        role="option"
                        aria-selected={checked}
                        onClick={() => toggleBranch(opt.key)}
                        style={checked ? { backgroundColor: opt.tint, color: opt.accent } : undefined}
                        className={`flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs transition ${
                          checked ? 'font-medium' : 'text-[#4C4840] hover:bg-[#FAF9F5]'
                        }`}
                      >
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                            checked
                              ? 'border-[#1F514C] bg-[#1F514C] text-white'
                              : 'border-[#CFC8BA] bg-white'
                          }`}
                        >
                          {checked && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                        </span>
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: opt.accent }}
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {BRANCH_LABELS[opt.key][lang]}
                        </span>
                        {mode === 'stories' && (
                          <span className="shrink-0 text-[11px] text-[#8C867B] tabular-nums">
                            {count}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Periodes Multi-Select Dropdown */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setOpenDropdown((v) => (v === 'periods' ? null : 'periods'))}
            aria-expanded={openDropdown === 'periods'}
            aria-haspopup="listbox"
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium whitespace-nowrap transition focus-visible:ring-2 focus-visible:ring-[#1F514C]/20 focus-visible:outline-none ${
              selectedPeriods.length > 0
                ? 'border-[#1F514C]/35 bg-[#F1F5F2] text-[#1F514C]'
                : 'border-[#E4DFD5] bg-[#FDFCF9] text-[#1C1A17] hover:border-[#CFC8BA]'
            }`}
          >
            <Calendar className="h-3.5 w-3.5 shrink-0 opacity-75" />
            <span>{t('Periodes', 'Eras')}</span>
            {selectedPeriods.length > 0 && (
              <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#1F514C] px-1 text-[10px] font-semibold text-white tabular-nums">
                {selectedPeriods.length}
              </span>
            )}
            <ChevronDown
              className={`h-3.5 w-3.5 shrink-0 text-[#8C867B] transition-transform ${
                openDropdown === 'periods' ? 'rotate-180' : ''
              }`}
            />
          </button>

          {openDropdown === 'periods' && (
            <div className="pill-shadow absolute top-11 right-0 z-30 w-56 overflow-hidden rounded-2xl border border-[#E6E2D8] bg-white py-1.5">
              <div className="flex items-center justify-between border-b border-[#F0ECE3] px-3.5 py-1.5">
                <span className="text-[10px] font-semibold tracking-wider text-[#8C867B] uppercase">
                  {t('Selecteer periodes', 'Select eras')}
                </span>
                {selectedPeriods.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedPeriods([])}
                    className="text-[11px] font-medium text-[#1F514C] hover:underline"
                  >
                    {t('Alle', 'All')}
                  </button>
                )}
              </div>
              <div className="py-1">
                {PERIOD_OPTIONS.map((opt) => {
                  const checked = selectedPeriods.includes(opt.key);
                  const count = periodStoryCounts.get(opt.key) ?? 0;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      role="option"
                      aria-selected={checked}
                      onClick={() => togglePeriod(opt.key)}
                      className={`flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs transition ${
                        checked ? 'bg-[#F4F7F6] font-medium text-[#1C1A17]' : 'text-[#4C4840] hover:bg-[#FAF9F5]'
                      }`}
                    >
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                          checked
                            ? 'border-[#1F514C] bg-[#1F514C] text-white'
                            : 'border-[#CFC8BA] bg-white'
                        }`}
                      >
                        {checked && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                      </span>
                      <span className="min-w-0 flex-1 truncate tabular-nums">
                        {lang === 'nl' ? opt.labelNl : opt.labelEn}
                      </span>
                      {mode === 'stories' && (
                        <span className="shrink-0 text-[11px] text-[#8C867B] tabular-nums">
                          {count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="relative h-full w-full overflow-y-auto bg-[#F9F8F4] pt-[116px] pb-32 xl:pt-24">
      {/* Top-Center Stories | All events Switcher */}
      <div
        className={`fixed top-[58px] left-1/2 z-20 w-max transition-transform duration-200 ${
          rightDrawerOpen
            ? '-translate-x-1/2 lg:-translate-x-[calc(50%+223px)] min-[1400px]:top-4'
            : '-translate-x-1/2 xl:top-4'
        }`}
      >
        <div className="pill-shadow inline-flex items-center rounded-full bg-white/95 p-1 backdrop-blur-md">
          <button
            onClick={() => setMode('stories')}
            className={`rounded-full px-4 py-1.5 text-xs font-medium transition ${
              mode === 'stories' ? 'bg-[#EFECE4] text-[#1C1A17]' : 'text-[#6B665D] hover:text-[#1C1A17]'
            }`}
          >
            {t('Verhalen', 'Stories')} ({visibleStories.length})
          </button>
          <button
            onClick={() => setMode('events')}
            className={`rounded-full px-4 py-1.5 text-xs font-medium transition ${
              mode === 'events' ? 'bg-[#EFECE4] text-[#1C1A17]' : 'text-[#6B665D] hover:text-[#1C1A17]'
            }`}
          >
            {t('Alle gebeurtenissen', 'All events')} ({sortedEvents.length})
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

            {visibleStories.map((story) => {
              const people = (story.linkedPersonIds ?? [])
                .map((id) => peopleById.get(id))
                .filter((p): p is Person => !!p);
              const visual = resolveStoryVisual(story, people);
              const extraPeople = people.length - 3;
              const isExpanded = expandedId === story.id;
              const storyBody = pickLang(lang, story.bodyNl, story.bodyEn, story.body);
              const storySummary = pickLang(lang, story.summaryNl, story.summaryEn, story.summary);
              const yearText = localizeTimelineDate(story.yearLabel || String(story.year || ''), lang);
              const hasFullStory = Boolean(storyBody && storyBody !== storySummary);
              const canonicalBranch = normalizeTimelineBranch(story.branch);
              const branchColor = BRANCH_PALETTE[canonicalBranch].accent;

              return (
                <article
                  key={story.id}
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
                            className={`aspect-[4/3] w-full object-cover transition duration-500 group-hover:scale-[1.03] ${
                              visual.kind === 'portrait' ? 'object-[center_25%]' : 'object-center'
                            }`}
                          />
                          {/* On a portrait the label would cover the face, and the name is in the list below */}
                          {visual.kind !== 'portrait' && (
                            <span className="pointer-events-none absolute right-1.5 bottom-1.5 max-w-[90%] truncate rounded-md bg-[#1C1A17]/72 px-1.5 py-0.5 text-[9.5px] font-medium text-[#FAF9F5] backdrop-blur-xs">
                              {visual.caption}
                            </span>
                          )}
                        </div>
                      </button>
                    ) : (
                      <div className="flex aspect-[4/3] w-44 flex-col items-center justify-center rounded-xl border border-[#EAE5DA] bg-[#F4F2EC] px-4 text-center">
                        <FileText className="h-6 w-6 text-[#A39E93]" />
                        <span className="mt-1.5 text-[10px] tracking-wider text-[#8C867B] uppercase">
                          {BRANCH_LABELS[canonicalBranch][lang]}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Story Copy */}
                  <div className="min-w-0">
                    <button
                      onClick={() => setExpandedId(isExpanded ? null : story.id)}
                      className="text-left focus:outline-none"
                    >
                      <h3 className="font-serif-editorial text-[23px] leading-snug font-normal text-[#1C1A17] hover:text-[#3B7A82] md:text-[26px]">
                        {pickLang(lang, story.titleNl, story.titleEn, story.title)}
                      </h3>
                    </button>
                    <RichStoryText
                      text={isExpanded ? storyBody || storySummary : storySummary || storyBody}
                      variant="compact"
                      className="mt-2"
                    />
                    {hasFullStory && (
                      <button
                        onClick={() => setExpandedId(isExpanded ? null : story.id)}
                        className="mt-2 text-xs font-medium text-[#3B7A82] hover:underline"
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
                                className="rounded-full bg-[#F9F8F4] transition hover:scale-110"
                                title={personName(p, lang)}
                                aria-label={personName(p, lang)}
                              >
                                <PersonAvatar
                                  person={p}
                                  className="h-7 w-7 border-2 border-[#F9F8F4]"
                                  textClassName="text-[10px] font-semibold"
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
              {sortedEvents.map((ev) => (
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
        </div>
      )}
    </div>
  );
};
