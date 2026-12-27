import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import * as d3 from 'd3';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import countriesAtlas from 'world-atlas/countries-50m.json';
import { Download, FileText, Printer, Database, Compass, GitBranch } from 'lucide-react';
import {
  Artifact,
  ChronicleChapter,
  FamilyArchiveDataset,
  Footnote,
  LineageBranch,
  PdfDossier,
  SourceRecord,
} from '../types/genealogy';
import { useArchiveConfig } from '../utils/archiveConfig';
import { parseBranch } from './RichStoryText';
import { exportToGedcom } from '../utils/treeLayout';
import { getSourceMedium, SourceMedium } from './PersonDrawer';
import { FilterActiveChip, FilterDropdown, FilterDropdownOption } from './FilterDropdown';
import { HoverPreviewCard, PreviewTarget } from './chat/HoverPreviewCard';
import { ArchiveLookupContext } from './chat/types';
import { TREE_SCOPES, pickLang, useLanguage } from '../utils/i18n';

const SHOWCASE_GROUPS: {
  title: string;
  titleEn: string;
  intro: string;
  introEn: string;
  media: SourceMedium[];
}[] = [
  {
    title: 'Film & video',
    titleEn: 'Film & video',
    intro: 'Getuigenissen, filmbeelden en reportages.',
    introEn: 'Testimonies, film footage and documentaries.',
    media: ['video', 'film'],
  },
  {
    title: 'Audio',
    titleEn: 'Audio',
    intro: 'Interviews op band.',
    introEn: 'Recorded interviews.',
    media: ['audio'],
  },
  {
    title: 'Boeken & studies',
    titleEn: 'Books & studies',
    intro: 'Boeken, proefschriften, catalogi en artikelen.',
    introEn: 'Books, dissertations, catalogues and articles.',
    media: ['book'],
  },
  {
    title: 'Gepubliceerde genealogieën',
    titleEn: 'Published genealogies',
    intro: 'Stamboeken, parentelen en genealogische reeksen.',
    introEn: 'Lineage books, descendant charts and genealogical series.',
    media: ['genealogy'],
  },
  {
    title: 'Studies & naslag',
    titleEn: 'Studies & reference',
    intro: 'Biografische pagina’s, lexicons en websites van musea en instellingen.',
    introEn: 'Biographical pages, lexicons and websites of museums and institutions.',
    media: ['web'],
  },
];

/** Published and recorded sources per medium; a page catalogued twice appears once, best described. */
export function getPublishedCollection(sources: SourceRecord[]) {
  const byKey = new Map<string, SourceRecord>();
  for (const s of sources) {
    if (!getSourceMedium(s)) continue;
    // Homepages are shared by unrelated records, so only a deeper address identifies a page.
    const key = s.url && !/^https?:\/\/[^/]+\/?$/.test(s.url) ? s.url : s.id;
    const known = byKey.get(key);
    if (!known || (s.reference?.length ?? 0) > (known.reference?.length ?? 0)) byKey.set(key, s);
  }
  const unique = [...byKey.values()];
  return SHOWCASE_GROUPS.map((g) => ({
    ...g,
    sources: unique.filter((s) => g.media.includes(getSourceMedium(s)!)),
  })).filter((g) => g.sources.length > 0);
}

type ChronicleBranchKey = 'all' | Exclude<LineageBranch, 'core'>;

function getChapterBranchKeys(chapter: ChronicleChapter) {
  const tagged = chapter as ChronicleChapter & { branch?: string; branches?: string[] };
  const labels = [chapter.familyLabel, chapter.familyLabelNl, chapter.familyLabelEn]
    .flatMap((label) => label?.split(/\s*(?:[&·,;/+]| en | and )\s*/i) ?? []);
  const keys = [tagged.branch, ...(tagged.branches ?? []), ...labels].map(parseBranch);
  return TREE_SCOPES.filter((key) => keys.includes(key));
}

// Imported archives may use numbered inline references alongside structured paragraphs.
function chapterParagraph(para: ChronicleChapter['paragraphs'][number] | string) {
  if (typeof para !== 'string') return para;
  const footnotes = [...para.matchAll(/\[(\d+)\]/g)].map((match) => Number(match[1]));
  return { text: para.replace(/\s*\[\d+\]/g, ''), footnotes };
}

function footnoteNumber(fn: Footnote) {
  return (fn as Footnote & { number?: number }).number ?? fn.id;
}

interface SummaryViewProps {
  dataset: FamilyArchiveDataset;
  artifactsById: Map<string, Artifact>;
  onOpenArtifact: (id: string) => void;
}

export const SummaryView: React.FC<SummaryViewProps> = ({
  dataset,
  artifactsById,
  onOpenArtifact,
}) => {
  const { lang, t } = useLanguage();
  const { getBranchMeta, site } = useArchiveConfig();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const chapterBarRef = useRef<HTMLDivElement | null>(null);
  const [branchFilter, setBranchFilter] = useState<ChronicleBranchKey>('all');
  const [activeChapterIdx, setActiveChapterIdx] = useState(0);
  const [activeFootnote, setActiveFootnote] = useState<Footnote | null>(null);
  const [dlOpen, setDlOpen] = useState(false);

  const footnotesById = useMemo(
    () => new Map((dataset.footnotes ?? []).map((f) => [footnoteNumber(f), f])),
    [dataset.footnotes]
  );

  // Build lookup context for Portal HoverPreviewCard on footnotes & bibliography rows
  const archiveLookup = useMemo<ArchiveLookupContext>(() => {
    const peopleById = new Map((dataset.people ?? []).map((p) => [p.id, p]));
    const sourcesById = new Map((dataset.sources ?? []).map((s) => [s.id, s]));
    const pdfDossiersById = new Map<string, PdfDossier>();
    const pdfDossiersByUrl = new Map<string, PdfDossier>();
    for (const pdf of dataset.pdfDossiers ?? []) {
      pdfDossiersById.set(pdf.id, pdf);
      if (pdf.pdfUrl) pdfDossiersByUrl.set(pdf.pdfUrl, pdf);
    }
    const artifactsByUrl = new Map<string, Artifact>();
    for (const art of artifactsById.values()) {
      if (art.sourceUrl) artifactsByUrl.set(art.sourceUrl, art);
      if (art.archivedCopyUrl) artifactsByUrl.set(art.archivedCopyUrl, art);
      if (art.imageUrl) artifactsByUrl.set(art.imageUrl, art);
    }
    return {
      peopleById,
      artifactsById,
      sourcesById,
      pdfDossiersById,
      pdfDossiersByUrl,
      artifactsByUrl,
    };
  }, [dataset.people, dataset.sources, dataset.pdfDossiers, artifactsById]);

  const sourcesByUrl = useMemo(() => {
    const m = new Map<string, SourceRecord>();
    for (const s of dataset.sources ?? []) {
      if (s.url) m.set(s.url, s);
      if (s.archivedCopyUrl) m.set(s.archivedCopyUrl, s);
    }
    return m;
  }, [dataset.sources]);

  const sourcesByRefToken = useMemo(() => {
    const m = new Map<string, SourceRecord>();
    for (const s of dataset.sources ?? []) {
      if (s.reference) m.set(s.reference.trim().toLowerCase(), s);
    }
    return m;
  }, [dataset.sources]);

  const resolveFootnotePreview = useCallback(
    (fn: Footnote): { target: PreviewTarget; artifactId?: string } => {
      const text = pickLang(lang, fn.textNl, fn.textEn, fn.text);
      const matchedArt =
        (fn.url ? archiveLookup.artifactsByUrl?.get(fn.url) : undefined) ||
        (fn.archiveCode
          ? [...artifactsById.values()].find(
              (a) =>
                a.archiveSource?.toLowerCase().includes(fn.archiveCode!.toLowerCase()) ||
                a.title?.toLowerCase().includes(fn.archiveCode!.toLowerCase())
            )
          : undefined);
      const matchedSource =
        (fn.url ? sourcesByUrl.get(fn.url) : undefined) ||
        (fn.archiveCode ? sourcesByRefToken.get(fn.archiveCode.trim().toLowerCase()) : undefined);

      if (matchedArt) {
        return {
          artifactId: matchedArt.id,
          target: {
            kind: 'artifact',
            id: matchedArt.id,
            artifactId: matchedArt.id,
            citationIndex: footnoteNumber(fn),
            title: pickLang(lang, matchedArt.titleNl, matchedArt.titleEn, matchedArt.title),
            year: matchedArt.year || matchedArt.date,
            repository: matchedArt.archiveSource,
            summary: text,
            imageUrl: matchedArt.imageUrl,
            url: fn.url || matchedArt.sourceUrl,
            archivedCopyUrl: matchedArt.archivedCopyUrl,
          },
        };
      }

      if (matchedSource) {
        return {
          target: {
            kind: matchedSource.pdfUrl ? 'pdf' : matchedSource.scanImageUrl ? 'artifact' : 'source',
            id: matchedSource.id,
            citationIndex: footnoteNumber(fn),
            title: matchedSource.title || fn.archiveCode || `${t('Voetnoot', 'Footnote')} ${footnoteNumber(fn)}`,
            year: matchedSource.year,
            repository: matchedSource.repository,
            summary: text,
            url: fn.url || matchedSource.url,
            archivedCopyUrl: matchedSource.archivedCopyUrl,
            pdfUrl: matchedSource.pdfUrl,
            imageUrl: matchedSource.scanImageUrl,
          },
        };
      }

      const yearMatch = text.match(/\b(1[5-9]\d{2}|20[0-2]\d)\b/);
      return {
        target: {
          kind: 'source',
          citationIndex: footnoteNumber(fn),
          title: fn.archiveCode || `${t('Voetnoot', 'Footnote')} ${footnoteNumber(fn)}`,
          year: yearMatch?.[1],
          summary: text,
          url: fn.url,
        },
      };
    },
    [lang, t, archiveLookup, artifactsById, sourcesByUrl, sourcesByRefToken]
  );

  // Determine which family-side pills are visible in this viewer's allowedTrees-filtered archive
  const visibleBranchOptions = useMemo(() => {
    const presentBranches = new Set<LineageBranch>(
      (dataset.people ?? []).map((p) => p.branch)
    );
    const chapterBranchKeys = new Set<Exclude<ChronicleBranchKey, 'all'>>();
    for (const ch of dataset.chapters ?? []) {
      for (const k of getChapterBranchKeys(ch)) chapterBranchKeys.add(k);
    }
    return TREE_SCOPES.filter(
      (key) => presentBranches.has(key) || chapterBranchKeys.has(key)
    ).map((key) => ({ key, ...getBranchMeta(key, lang) }));
  }, [dataset.people, dataset.chapters, getBranchMeta, lang]);

  const visibleChapters = useMemo(() => {
    const all = dataset.chapters ?? [];
    if (branchFilter === 'all') return all;
    return all.filter((ch) => getChapterBranchKeys(ch).includes(branchFilter));
  }, [dataset.chapters, branchFilter]);

  // Publish only questions with a title, evidence and a next step.
  const validResearchGaps = useMemo(() => {
    return (dataset.researchGaps ?? []).filter((gap) => {
      if (!gap) return false;
      const title = pickLang(lang, gap.branchNl, gap.branchEn, gap.branch).trim();
      const proven = pickLang(lang, gap.whatIsConfirmedNl, gap.whatIsConfirmedEn, gap.whatIsConfirmed).trim();
      const nextStep = pickLang(lang, gap.questionToUnlockNl, gap.questionToUnlockEn, gap.questionToUnlock).trim();
      return Boolean(title && proven && nextStep);
    });
  }, [dataset.researchGaps, lang]);

  useEffect(() => {
    setActiveChapterIdx(0);
  }, [branchFilter]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      const sections = el.querySelectorAll<HTMLElement>('[data-chapter-idx]');
      let best = 0;
      sections.forEach((sec) => {
        const top = sec.getBoundingClientRect().top;
        if (top <= 240) best = Number(sec.dataset.chapterIdx || 0);
      });
      setActiveChapterIdx(best);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [visibleChapters]);

  // Keep the active chip centred in the mobile bar without disturbing the page scroll
  useEffect(() => {
    const bar = chapterBarRef.current;
    const chip = bar?.children[activeChapterIdx] as HTMLElement | undefined;
    if (!bar || !chip) return;
    bar.scrollTo({
      left: chip.offsetLeft - (bar.clientWidth - chip.offsetWidth) / 2,
      behavior: 'smooth',
    });
  }, [activeChapterIdx]);

  const jumpToChapter = (idx: number) => {
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-chapter-idx="${idx}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const triggerDownload = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    setDlOpen(false);
  };

  const { stats } = dataset.meta;
  const heroStats = [
    `${stats.maxGenerations} ${t('generaties', 'generations')}`,
    `${stats.earliestYear}–${stats.latestYear}`,
    `${stats.totalPeople.toLocaleString(lang === 'nl' ? 'nl-NL' : 'en-GB')} ${t('personen', 'people')}`,
    `${stats.totalArtifacts.toLocaleString(lang === 'nl' ? 'nl-NL' : 'en-GB')} ${t('archiefstukken', 'primary artifacts')}`,
  ];

  // Uniform FilterDropdown options for the Chronicle branch selector (with per-branch chapter counts)
  const chronicleBranchDropdownOptions = useMemo<FilterDropdownOption[]>(() => {
    const allChapters = dataset.chapters ?? [];
    const opts: FilterDropdownOption[] = [
      {
        value: 'all',
        label: t('Alle takken', 'All branches'),
        dotColor: '#2C3734',
        count: allChapters.length,
      },
    ];
    for (const opt of visibleBranchOptions) {
      const directCount = allChapters.filter((ch) => getChapterBranchKeys(ch).includes(opt.key)).length;
      opts.push({
        value: opt.key,
        label: opt.shortLabel,
        dotColor: opt.color,
        count: directCount || undefined,
      });
    }
    return opts;
  }, [dataset.chapters, visibleBranchOptions, lang, t]);

  const activeBranchMeta = visibleBranchOptions.find((o) => o.key === branchFilter);

  return (
    <div
      ref={scrollRef}
      className="relative h-full w-full overflow-x-clip overflow-y-auto bg-[#F9F8F4]"
    >
      {/* Left-Edge Minimal Chapter Tick Progress Rail */}
      {visibleChapters.length > 0 && (
        <nav
          aria-label={t('Hoofdstukken', 'Chapters')}
          className="fixed top-1/2 left-6 z-20 hidden -translate-y-1/2 flex-col gap-2.5 lg:flex"
        >
          {visibleChapters.map((ch, idx) => (
            <button
              key={ch.id}
              onClick={() => jumpToChapter(idx)}
              className="group flex items-center gap-2.5 py-0.5 text-left"
              title={`${t('Hoofdstuk', 'Chapter')} ${ch.number}: ${pickLang(lang, ch.titleNl, ch.titleEn, ch.title)}`}
            >
              <span
                className={`block h-[2px] shrink-0 rounded-full transition-all ${
                  activeChapterIdx === idx
                    ? 'w-5 bg-[#1C1A17]'
                    : 'w-2.5 bg-[#C8C3B8] group-hover:w-4 group-hover:bg-[#6B665D]'
                }`}
              />
              <span
                className={`max-w-[calc(50vw-380px)] truncate text-[11px] font-medium transition-opacity ${
                  activeChapterIdx === idx
                    ? 'text-[#1C1A17] opacity-100'
                    : 'text-[#8C867B] opacity-0 group-hover:opacity-100'
                }`}
              >
                {ch.number}. {pickLang(lang, ch.titleNl, ch.titleEn, ch.title)}
              </span>
            </button>
          ))}
        </nav>
      )}

      {/* Main Editorial Book Column */}
      <article className="mx-auto max-w-[660px] px-5 pt-20 pb-36 break-words sm:px-6 sm:pt-24">
        {/* Book Masthead */}
        <header className="mb-12 text-center sm:mb-14">
          <h1 className="font-serif-editorial text-[34px] leading-[1.12] font-normal tracking-tight text-balance text-[#1C1A17] sm:text-5xl">
            {pickLang(lang, dataset.meta.titleNl, dataset.meta.titleEn, dataset.meta.title)}
          </h1>
          <p className="mt-3 font-serif-editorial text-base italic text-pretty text-[#6B665D]">
            {pickLang(lang, dataset.meta.subtitleNl, dataset.meta.subtitleEn, dataset.meta.subtitle)}
          </p>
          <ul className="mx-auto mt-6 flex flex-wrap items-center justify-center gap-2 text-[11px] font-medium tracking-wide text-[#6B665D]">
            {heroStats.map((stat) => (
              <li
                key={stat}
                className="rounded-full border border-[#EAE5DA] bg-white/70 px-3 py-1 whitespace-nowrap tabular-nums"
              >
                {stat}
              </li>
            ))}
          </ul>

          {/* Uniform Family-Side / Branch FilterDropdown (strictly scoped to viewer's allowedTrees) */}
          {visibleBranchOptions.length > 1 && (
            <div className="mx-auto mt-6 flex flex-wrap items-center justify-center gap-2">
              <FilterDropdown
                label={t('Familietak', 'Family branch')}
                ariaLabel={t('Filter kroniek op familietak', 'Filter chronicle by family branch')}
                panelTitle={t('Filter op familietak', 'Filter by branch')}
                clearLabel={t('Alle', 'All')}
                icon={<GitBranch className="h-3.5 w-3.5" />}
                options={chronicleBranchDropdownOptions}
                value={branchFilter}
                onChange={(v) => setBranchFilter(v as ChronicleBranchKey)}
                align="left"
                className="w-60 max-w-full"
                panelClassName="w-64"
              />
              {branchFilter !== 'all' && activeBranchMeta && (
                <FilterActiveChip
                  label={activeBranchMeta.shortLabel}
                  dotColor={activeBranchMeta.color}
                  removeLabel={t('Verwijder filter', 'Remove filter')}
                  onRemove={() => setBranchFilter('all')}
                />
              )}
            </div>
          )}

          <div className="mx-auto mt-8 h-px w-16 bg-[#D5CFC2]" />
        </header>

        {/* Mobile & tablet chapter bar; the ::before strip hides text passing behind the floating header pills */}
        {visibleChapters.length > 1 && (
          <nav
            aria-label={t('Hoofdstukken', 'Chapters')}
            className="sticky top-[52px] z-10 -mx-5 mb-10 border-y border-[#ECE8DF] bg-[#F9F8F4]/95 backdrop-blur-md before:pointer-events-none before:absolute before:inset-x-0 before:bottom-[calc(100%+1px)] before:h-[52px] before:bg-[#F9F8F4] sm:top-[62px] sm:-mx-6 sm:before:h-[62px] lg:hidden"
          >
            <div className="relative">
              <div
                ref={chapterBarRef}
                className="relative flex flex-nowrap items-center gap-1.5 overflow-x-auto overscroll-x-contain px-4 pr-10 py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                {visibleChapters.map((ch, idx) => (
                  <button
                    key={ch.id}
                    onClick={() => jumpToChapter(idx)}
                    aria-current={activeChapterIdx === idx ? 'true' : undefined}
                    className={`min-h-10 max-w-[230px] shrink-0 truncate rounded-full px-3 py-2 text-[12px] font-medium whitespace-nowrap transition ${
                      activeChapterIdx === idx
                        ? 'bg-[#1C1A17] text-[#FAF9F5]'
                        : 'text-[#6B665D] hover:bg-[#EFECE4] hover:text-[#1C1A17]'
                    }`}
                  >
                    {ch.number}. {pickLang(lang, ch.titleNl, ch.titleEn, ch.title)}
                  </button>
                ))}
              </div>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-[#F9F8F4] to-transparent"
              />
            </div>
          </nav>
        )}

        {/* Chapters */}
        {visibleChapters.length === 0 ? (
          <div className="rounded-2xl border border-[#E6E2D8] bg-white px-6 py-12 text-center">
            <p className="font-serif-editorial text-lg text-[#6B665D] italic">
              {t(
                'Voor deze familietak zijn nog geen afzonderlijke kroniekhoofdstukken opgenomen.',
                'No separate chronicle chapters have been published for this branch yet.'
              )}
            </p>
            <button
              type="button"
              onClick={() => setBranchFilter('all')}
              className="mt-4 rounded-full bg-[#1C1A17] px-4 py-2 text-xs font-medium text-[#FAF9F5]"
            >
              {t('Toon alle hoofdstukken', 'Show all chapters')}
            </button>
          </div>
        ) : (
          <div className="space-y-16 sm:space-y-24">
            {visibleChapters.map((chapter, idx) => (
              <ChapterBlock
                key={chapter.id}
                chapter={chapter}
                idx={idx}
                artifact={chapter.artifactId ? artifactsById.get(chapter.artifactId) : undefined}
                footnotesById={footnotesById}
                archiveLookup={archiveLookup}
                resolveFootnotePreview={resolveFootnotePreview}
                onOpenFootnote={setActiveFootnote}
                onOpenArtifact={onOpenArtifact}
              />
            ))}
          </div>
        )}

        {/* Open Research Horizon Section (malformed/empty gaps filtered out) */}
        {validResearchGaps.length > 0 && (
          <section className="mt-24 border-t border-[#E5E1D7] pt-14">
            <div className="text-center font-serif-editorial text-xs italic text-[#3B7A82]">
              {t('Archiefintegriteit · Open bruggen', 'Archival Integrity · Open Bridges')}
            </div>
            <h2 className="mt-1.5 text-center font-serif-editorial text-[28px] leading-tight font-normal text-balance text-[#1C1A17] sm:text-3xl">
              {t('Waar het archief nog één gesprek uitnodigt', 'Where the archive invites one more conversation')}
            </h2>
            <p className="mt-4 font-serif-editorial text-[16px] leading-[1.85] text-[#4C4840]">
              {t(
                'Bij elke open vraag staat wat de bronnen al bevestigen en welke informatie nog ontbreekt.',
                'Each question shows what the sources confirm and what we still need to learn.'
              )}
            </p>
            <div className="mt-6 space-y-4">
              {validResearchGaps.map((gap, i) => {
                const depth = pickLang(
                  lang,
                  gap.potentialDepthNl,
                  gap.potentialDepthEn,
                  gap.potentialDepth
                );
                return (
                  <div
                    key={i}
                    className="rounded-2xl border border-[#E6E2D8] bg-white p-4 text-sm sm:p-5"
                  >
                    <h3 className="font-serif-editorial text-lg leading-snug text-[#1C1A17]">
                      {pickLang(lang, gap.branchNl, gap.branchEn, gap.branch)}
                    </h3>
                    {depth && (
                      <p className="mt-1.5 text-[11px] leading-relaxed font-medium text-[#7A5B3E]">
                        {depth}
                      </p>
                    )}
                    <p className="mt-2.5 text-xs leading-relaxed text-[#5C5850]">
                      <strong className="text-[#1C1A17]">{t('Bewezen tot nu toe:', 'Verified so far:')}</strong>{' '}
                      {pickLang(lang, gap.whatIsConfirmedNl, gap.whatIsConfirmedEn, gap.whatIsConfirmed)}
                    </p>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#3B7A82]">
                      <strong>{t('Volgende vraag:', 'Next step to unlock:')}</strong>{' '}
                      {pickLang(lang, gap.questionToUnlockNl, gap.questionToUnlockEn, gap.questionToUnlock)}
                    </p>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Footnotes Bibliography with Portal HoverPreviewCard previews */}
        {(dataset.footnotes ?? []).length > 0 && (
          <section className="mt-24 border-t border-[#E5E1D7] pt-12">
            <h3 className="font-serif-editorial text-2xl font-normal text-[#1C1A17]">
              {t('Bronnen & voetnoten', 'Sources & Footnotes')}
            </h3>
            <ol className="mt-5 space-y-2.5 text-xs leading-relaxed text-[#5C5850]">
              {(dataset.footnotes ?? []).map((fn) => {
                const { target, artifactId } = resolveFootnotePreview(fn);
                return (
                  <li key={footnoteNumber(fn)} className="flex gap-2.5">
                    <span className="w-6 shrink-0 font-mono text-[11px] text-[#3B7A82]">{footnoteNumber(fn)}.</span>
                    <HoverPreviewCard
                      target={target}
                      archive={archiveLookup}
                      lang={lang}
                      onActivate={artifactId ? () => onOpenArtifact(artifactId) : undefined}
                      className="min-w-0 flex-1"
                    >
                      <span className="inline rounded-md transition-colors hover:text-[#1C1A17]">
                        {pickLang(lang, fn.textNl, fn.textEn, fn.text)}
                        {artifactId && (
                          <button
                            type="button"
                            onClick={() => onOpenArtifact(artifactId)}
                            className="ml-1.5 font-medium text-[#1F514C] underline underline-offset-2"
                          >
                            {t('[Bekijk scan]', '[View scan]')}
                          </button>
                        )}
                        {fn.url && (
                          <a
                            href={fn.url}
                            target="_blank"
                            rel="noreferrer"
                            className="ml-1.5 text-[#3B7A82] underline underline-offset-2"
                          >
                            {t('[Archieflink]', '[Archive link]')}
                          </a>
                        )}
                      </span>
                    </HoverPreviewCard>
                  </li>
                );
              })}
            </ol>
          </section>
        )}
      </article>

      {/* Footnote Popover Card */}
      {activeFootnote && (
        <div
          className="fixed inset-0 z-40 flex items-end justify-center bg-black/15 p-3 sm:items-center sm:p-6"
          onClick={() => setActiveFootnote(null)}
        >
          <div
            className="pill-shadow max-h-[80dvh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 text-xs break-words text-[#2A2722]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] font-semibold text-[#3B7A82]">
                {t('Voetnoot', 'Footnote')} {footnoteNumber(activeFootnote)}
              </span>
              <button
                onClick={() => setActiveFootnote(null)}
                className="-m-2 p-2 text-[#8C867B] hover:text-[#1C1A17]"
              >
                {t('Sluiten', 'Close')}
              </button>
            </div>
            <p className="mt-2 leading-relaxed text-[#3C3933]">
              {pickLang(lang, activeFootnote.textNl, activeFootnote.textEn, activeFootnote.text)}
            </p>
            {activeFootnote.url && (
              <a
                href={activeFootnote.url}
                target="_blank"
                rel="noreferrer"
                className="mt-3 inline-block font-medium text-[#3B7A82] underline underline-offset-2"
              >
                {t('Bekijk het archiefstuk →', 'View primary archive record →')}
              </a>
            )}
          </div>
        </div>
      )}

      {/* Bottom-Right Download Pill; on phones it closes the article instead of covering it */}
      <div className="relative z-20 -mt-24 flex justify-center pb-24 sm:fixed sm:right-6 sm:bottom-[7.75rem] sm:mt-0 sm:block sm:pb-0 md:bottom-5">
        <div className="relative">
          <button
            onClick={() => setDlOpen((v) => !v)}
            aria-expanded={dlOpen}
            className="pill-shadow inline-flex items-center gap-2 rounded-full bg-white/95 px-4 py-3 text-xs font-medium text-[#2A2722] backdrop-blur-md hover:bg-white sm:py-2"
          >
            <Download className="h-3.5 w-3.5" />
            {t('Downloaden', 'Download')}
          </button>
          {dlOpen && (
            <div className="pill-shadow absolute bottom-14 left-1/2 w-60 -translate-x-1/2 overflow-hidden rounded-2xl bg-white py-1.5 sm:right-0 sm:bottom-12 sm:left-auto sm:translate-x-0">
              <button
                onClick={() =>
                  triggerDownload(
                    exportToGedcom(dataset),
                    site.gedcomFilename || 'family-tree.ged',
                    'text/plain;charset=utf-8'
                  )
                }
                className="flex w-full items-center gap-2.5 px-4 py-3 text-left text-xs text-[#2A2722] hover:bg-[#FAF9F5] sm:py-2.5"
              >
                <FileText className="h-3.5 w-3.5 text-[#3B7A82]" />
                {t('Exporteer GEDCOM (.ged)', 'Export GEDCOM (.ged)')}
              </button>
              <button
                onClick={() =>
                  triggerDownload(
                    JSON.stringify(dataset, null, 2),
                    'family-archive.json',
                    'application/json'
                  )
                }
                className="flex w-full items-center gap-2.5 px-4 py-3 text-left text-xs text-[#2A2722] hover:bg-[#FAF9F5] sm:py-2.5"
              >
                <Database className="h-3.5 w-3.5 text-[#3B7A82]" />
                {t('Download archief (JSON)', 'Download archive (JSON)')}
              </button>
              <button
                onClick={() => {
                  setDlOpen(false);
                  window.print();
                }}
                className="flex w-full items-center gap-2.5 px-4 py-3 text-left text-xs text-[#2A2722] hover:bg-[#FAF9F5] sm:py-2.5"
              >
                <Printer className="h-3.5 w-3.5 text-[#3B7A82]" />
                {t('Print kroniek (PDF)', 'Print chronicle (PDF)')}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const ChapterBlock: React.FC<{
  chapter: ChronicleChapter;
  idx: number;
  artifact?: Artifact;
  footnotesById: Map<number, Footnote>;
  archiveLookup: ArchiveLookupContext;
  resolveFootnotePreview: (fn: Footnote) => { target: PreviewTarget; artifactId?: string };
  onOpenFootnote: (fn: Footnote) => void;
  onOpenArtifact: (id: string) => void;
}> = ({
  chapter,
  idx,
  artifact,
  footnotesById,
  archiveLookup,
  resolveFootnotePreview,
  onOpenFootnote,
  onOpenArtifact,
}) => {
  const { lang, t } = useLanguage();
  const paras =
    lang === 'nl' && chapter.paragraphsNl && chapter.paragraphsNl.length > 0
      ? chapter.paragraphsNl
      : lang === 'en' && chapter.paragraphsEn && chapter.paragraphsEn.length > 0
      ? chapter.paragraphsEn
      : chapter.paragraphs;
  const quote = chapter.pullQuote;
  const localized = chapter as ChronicleChapter & { pullQuoteNl?: string; pullQuoteEn?: string };
  const quoteText = typeof quote === 'string'
    ? pickLang(lang, localized.pullQuoteNl, localized.pullQuoteEn, quote)
    : pickLang(lang, quote?.textNl, quote?.textEn, quote?.text);
  return (
    <section data-chapter-idx={idx} className="scroll-mt-28 sm:scroll-mt-32 lg:scroll-mt-24">
      <div className="mb-7 text-center">
        <div className="font-serif-editorial text-sm italic text-[#3B7A82]">
          <span className="block sm:inline">
            {pickLang(lang, chapter.familyLabelNl, chapter.familyLabelEn, chapter.familyLabel)}
          </span>
          <span className="hidden sm:inline"> · </span>
          <span className="whitespace-nowrap">
            {t('Hoofdstuk', 'Chapter')} {chapter.number} · {chapter.years}
          </span>
        </div>
        <h2 className="mt-1.5 font-serif-editorial text-[28px] leading-tight font-normal text-balance text-[#1C1A17] sm:text-[34px]">
          {pickLang(lang, chapter.titleNl, chapter.titleEn, chapter.title)}
        </h2>
        {(chapter.epigraphNl || chapter.epigraphEn || chapter.epigraph) && (
          <p className="mt-2 font-serif-editorial text-sm italic text-balance text-[#6B665D]">
            {pickLang(lang, chapter.epigraphNl, chapter.epigraphEn, chapter.epigraph)}
          </p>
        )}
      </div>

      <div className="space-y-5 font-serif-editorial text-[17px] leading-[1.75] text-[#24211D] sm:text-[18px] sm:leading-[1.82]">
        {paras.map(chapterParagraph).map((para, i) => (
          <p key={i}>
            {para.text}
            {para.footnotes && para.footnotes.length > 0 && (
              <span className="ml-0.5 inline-flex gap-1 align-super font-sans text-[11px] font-medium text-[#3B7A82]">
                {para.footnotes.map((fid) => {
                  const fn = footnotesById.get(fid);
                  if (!fn) {
                    return (
                      <span key={fid} className="px-0.5 text-[#8C867B]">
                        {fid}
                      </span>
                    );
                  }
                  const { target, artifactId } = resolveFootnotePreview(fn);
                  return (
                    <HoverPreviewCard
                      key={fid}
                      target={target}
                      archive={archiveLookup}
                      lang={lang}
                      onActivate={
                        artifactId ? () => onOpenArtifact(artifactId) : () => onOpenFootnote(fn)
                      }
                    >
                      <button
                        type="button"
                        onClick={() => onOpenFootnote(fn)}
                        className="rounded px-0.5 hover:bg-[#3B7A82]/10"
                        title={`${t('Bekijk voetnoot', 'View footnote')} ${fid}`}
                      >
                        {fid}
                      </button>
                    </HoverPreviewCard>
                  );
                })}
              </span>
            )}
          </p>
        ))}
      </div>

      {/* Primary Verbatim Quote (italic archival callout) */}
      {quoteText && (
        <blockquote className="my-8 border-l-2 border-[#C8C3B8] pl-4 font-serif-editorial text-[17px] leading-relaxed text-[#5C5850] italic sm:pl-5 sm:text-lg">
          “{quoteText}”
          {quote?.attribution && (
            <footer className="mt-2 font-sans text-xs text-[#6B665D] not-italic">
              — {quote.attribution}
            </footer>
          )}
        </blockquote>
      )}

      {/* Hand-Crafted Editorial SVG Route Map */}
      {chapter.routeMap && chapter.routeMap.stops.length >= 2 && (
        <figure className="my-10">
          <IllustratedRouteMap routeMap={chapter.routeMap} />
          <figcaption className="mt-3 text-center font-serif-editorial text-sm italic text-[#3B7A82]">
            {pickLang(lang, chapter.routeMap.captionNl, chapter.routeMap.captionEn, chapter.routeMap.caption)}
          </figcaption>
        </figure>
      )}

      {/* Optional Inline Primary Artifact Plate (reserved box prevents CLS) */}
      {artifact && (
        <figure className="my-10 flex w-full min-w-0 flex-col items-center">
          <button
            onClick={() => onOpenArtifact(artifact.id)}
            className="card-shadow flex h-60 w-full max-w-md items-center justify-center overflow-hidden rounded-sm bg-white p-2 transition hover:-translate-y-0.5 hover:shadow-xl sm:h-72"
          >
            <img
              src={artifact.imageUrl}
              alt={pickLang(lang, artifact.titleNl, artifact.titleEn, artifact.title)}
              loading="lazy"
              decoding="async"
              className="h-full w-full object-contain"
            />
          </button>
          <figcaption className="mt-3 text-center font-serif-editorial text-sm italic text-[#6B665D]">
            {pickLang(lang, artifact.titleNl, artifact.titleEn, artifact.title)} ({artifact.date}) —{' '}
            {t('Klik om de scan op hoge resolutie te bekijken', 'Click to inspect high-resolution scan')}
          </figcaption>
        </figure>
      )}

      <div className="mx-auto mt-16 h-px w-14 bg-[#DDD8CB]" />
    </section>
  );
};

interface StopMarker {
  x: number;
  y: number;
  width: number;
  nums: number[];
  label: string;
}

/** Numbered markers keyed to the list under the map; markers that would overlap merge ("1 · 4–6"). */
function clusterStops(
  pts: { x: number; y: number }[],
  mapWidth: number,
  scale: number
): StopMarker[] {
  const build = (nums: number[]): StopMarker => {
    const runs: number[][] = [];
    for (const n of nums) {
      const run = runs[runs.length - 1];
      if (run && run[run.length - 1] === n - 1) run.push(n);
      else runs.push([n]);
    }
    const label = runs
      .map((run) => (run.length > 1 ? `${run[0]}–${run[run.length - 1]}` : `${run[0]}`))
      .join(' · ');
    const width = Math.max(34, label.length * 10 + 16) * scale;
    const x = nums.reduce((sum, n) => sum + pts[n - 1].x, 0) / nums.length;
    const y = nums.reduce((sum, n) => sum + pts[n - 1].y, 0) / nums.length;
    return { x: Math.min(Math.max(x, width / 2 + 6), mapWidth - width / 2 - 6), y, width, nums, label };
  };
  const overlaps = (a: StopMarker, b: StopMarker) =>
    Math.abs(a.x - b.x) < (a.width + b.width) / 2 + 4 && Math.abs(a.y - b.y) < 38 * scale;

  const markers: StopMarker[] = [];
  pts.forEach((_, i) => {
    let marker = build([i + 1]);
    let hit = markers.findIndex((m) => overlaps(m, marker));
    while (hit >= 0) {
      const [other] = markers.splice(hit, 1);
      marker = build([...other.nums, ...marker.nums].sort((a, b) => a - b));
      hit = markers.findIndex((m) => overlaps(m, marker));
    }
    markers.push(marker);
  });
  return markers;
}

const IllustratedRouteMap: React.FC<{
  routeMap: NonNullable<ChronicleChapter['routeMap']>;
}> = ({ routeMap }) => {
  const { lang } = useLanguage();
  const stops = routeMap.stops;
  const w = 640;
  const h = 270;
  const padX = 72;
  const padY = 52;

  const { landPath, pts, routeD } = useMemo(() => {
    const topo = countriesAtlas as unknown as Topology<{ countries: GeometryCollection }>;
    const world = feature(topo, topo.objects.countries);

    const minLng = Math.min(...stops.map((s) => s.lng));
    const maxLng = Math.max(...stops.map((s) => s.lng));
    const minLat = Math.min(...stops.map((s) => s.lat));
    const maxLat = Math.max(...stops.map((s) => s.lat));

    const padLng = Math.max(0.8, (maxLng - minLng) * 0.25);
    const padLat = Math.max(0.5, (maxLat - minLat) * 0.3);

    const bboxFeature = {
      type: 'Feature' as const,
      properties: {},
      geometry: {
        type: 'LineString' as const,
        coordinates: [
          [minLng - padLng, minLat - padLat],
          [maxLng + padLng, maxLat + padLat],
        ],
      },
    };

    const proj = d3.geoMercator().fitExtent(
      [
        [padX, padY],
        [w - padX, h - padY],
      ],
      bboxFeature
    );
    const pathGen = d3.geoPath(proj);
    const land = (world.features || []).map((f) => pathGen(f) || '').filter(Boolean);

    const projected = stops.map((s) => {
      const p = proj([s.lng, s.lat]) || [w / 2, h / 2];
      return { ...s, x: p[0], y: p[1] };
    });

    // Build smooth quadratic segments between consecutive stops
    let d = '';
    for (let i = 0; i < projected.length; i++) {
      const curr = projected[i];
      if (i === 0) {
        d += `M ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
      } else {
        const prev = projected[i - 1];
        const mx = (prev.x + curr.x) / 2;
        const my = (prev.y + curr.y) / 2 - Math.min(28, Math.hypot(curr.x - prev.x, curr.y - prev.y) * 0.14);
        d += ` Q ${mx.toFixed(1)} ${my.toFixed(1)} ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
      }
    }

    return { landPath: land, pts: projected, routeD: d };
  }, [stops]);

  return (
    <div className="overflow-hidden rounded-2xl border border-[#E5E1D7] bg-[#E8F0F1] p-3 shadow-xs sm:p-4">
      <div className="mb-2 flex items-center justify-between gap-3 text-[10px] tracking-widest text-[#6B7678] uppercase">
        <span className="min-w-0">
          {pickLang(lang, routeMap.titleNl, routeMap.titleEn, routeMap.title)}
        </span>
        <span className="inline-flex shrink-0 items-center gap-1">
          <Compass className="h-3 w-3" /> N
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-auto w-full rounded-xl bg-[#DFEBEF]">
        {/* Real Natural Earth archival land shapes */}
        <g>
          {landPath.map((d, i) => (
            <path key={i} d={d} fill="#F9F7F1" stroke="#D5D0C3" strokeWidth={0.8} />
          ))}
        </g>
        {/* Dashed vintage route track */}
        <path d={routeD} fill="none" stroke="#7A5B3E" strokeWidth={2} strokeDasharray="5 4" opacity={0.85} />
        {/* Numbered stops, drawn larger on phones where the map itself shrinks */}
        {[
          { scale: 1, visibility: 'sm:hidden' },
          { scale: 0.6, visibility: 'hidden sm:inline' },
        ].map(({ scale, visibility }) => (
          <g key={scale} className={visibility}>
            {clusterStops(pts, w, scale).map((m) => (
              <g key={m.label} transform={`translate(${m.x}, ${m.y})`}>
                <rect
                  x={-m.width / 2}
                  y={-17 * scale}
                  width={m.width}
                  height={34 * scale}
                  rx={17 * scale}
                  fill="#FAF9F5"
                  stroke="#7A5B3E"
                  strokeWidth={2.5 * scale}
                />
                <text
                  y={7 * scale}
                  textAnchor="middle"
                  fill="#1C1A17"
                  fontSize={20 * scale}
                  fontWeight={600}
                  fontFamily="'Inter', sans-serif"
                >
                  {m.label}
                </text>
              </g>
            ))}
          </g>
        ))}
      </svg>
      <ol className="mt-3 px-1 text-xs text-[#1C1A17] sm:columns-2 sm:gap-8">
        {stops.map((stop, idx) => (
          <li key={idx} className="flex break-inside-avoid items-baseline gap-2.5 py-[3px]">
            <span className="w-4 shrink-0 text-right text-[11px] font-semibold text-[#7A5B3E] tabular-nums">
              {idx + 1}
            </span>
            <span className="min-w-0 flex-1 truncate font-serif-editorial text-sm">{stop.name}</span>
            <span className="shrink-0 text-[11px] text-[#6B7678] tabular-nums">{stop.year}</span>
          </li>
        ))}
      </ol>
    </div>
  );
};
