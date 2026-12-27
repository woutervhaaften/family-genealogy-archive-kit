import React, { useDeferredValue, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, ChevronDown, FileText, RotateCcw, ScanLine, Search, Users, X } from 'lucide-react';
import { Artifact, Lang, LineageBranch, PdfDossier, Person, SourceRecord } from '../types/genealogy';
import {
  ARTIFACT_CATEGORY_NL,
  BRANCH_LABELS,
  BRANCH_PALETTE,
  pickLang,
  translateArtifactCategory,
  useLanguage,
} from '../utils/i18n';
import { safeExternalUrl, safeHref, safeLocalPath } from '../utils/safeUrl';
import { BRANCH_KEYS, parseBranch } from './RichStoryText';
import { HoverPreviewCard, PreviewTarget } from './chat/HoverPreviewCard';

interface ArtifactsViewProps {
  artifacts: Artifact[];
  pdfDossiers?: PdfDossier[];
  sources?: SourceRecord[];
  peopleById: Map<string, Person>;
  onOpenArtifact: (id: string, list?: Artifact[]) => void;
  onSelectPerson?: (id: string) => void;
  zoomPercent: number;
}

type Mode = 'gallery' | 'pdfs' | 'index';
type IndexView = 'artifacts' | 'sources';
type Scope = 'all' | 'curated' | 'scan';
type SortKey = 'curated' | 'oldest' | 'newest';

const ALL = 'all';
const GALLERY_PAGE = 48;
const INDEX_PAGE = 60;
const NO_PDFS: PdfDossier[] = [];
const NO_SOURCES: SourceRecord[] = [];

/* Archive dates and places are stored in English; order matters (longest phrase first). */
const DATE_NL: [RegExp, string][] = [
  [/undated copy after/gi, 'ongedateerde kopie naar'],
  [/formerly placed/gi, 'voorheen geplaatst'],
  [/certified copy/gi, 'gewaarmerkt afschrift'],
  [/between (\d{4}) and (\d{4})/gi, 'tussen $1 en $2'],
  [/\bearly (\d{4})s/gi, 'begin jaren $1'],
  [/\bmid-(\d{4})s/gi, 'midden jaren $1'],
  [/\b(\d{4})s\b/g, 'jaren $1'],
  [/\bc\. /g, 'ca. '],
  [/\bBorn\b/g, 'Geboren'],
  [/\bBaptised\b/g, 'Gedoopt'],
  [/\bUndated\b/g, 'Ongedateerd'],
  [/\bundated\b/g, 'ongedateerd'],
  [/\bextract\b/g, 'uittreksel'],
  [/\bdeclaration\b/g, 'verklaring'],
  [/\bcopies\b/g, 'kopieën'],
  [/\bcopy\b/g, 'afschrift'],
  [/\bbuilding\b/g, 'gebouw'],
  [/\bJanuary\b/g, 'januari'],
  [/\bFebruary\b/g, 'februari'],
  [/\bMarch\b/g, 'maart'],
  [/\bApril\b/g, 'april'],
  [/\bMay\b/g, 'mei'],
  [/\bJune\b/g, 'juni'],
  [/\bJuly\b/g, 'juli'],
  [/\bAugust\b/g, 'augustus'],
  [/\bSeptember\b/g, 'september'],
  [/\bOctober\b/g, 'oktober'],
  [/\bNovember\b/g, 'november'],
  [/\bDecember\b/g, 'december'],
];

const PLACE_NL: [RegExp, string][] = [
  [/^Location unknown$/, 'Locatie onbekend'],
  [/The Hague( \('s-Gravenhage\))?/, 'Den Haag'],
  [/^London$/, 'Londen'],
  [/^Pyrenees$/, 'Pyreneeën'],
];

const SOURCE_TYPE_LABELS: Record<string, { nl: string; en: string }> = {
  primary_archive: { nl: 'Oorspronkelijke archiefbron', en: 'Primary archive' },
  family_archive: { nl: 'Familiearchief', en: 'Family archive' },
  published_genealogy: { nl: 'Gepubliceerde genealogie', en: 'Published genealogy' },
  newspaper: { nl: 'Krant', en: 'Newspaper' },
  monograph: { nl: 'Monografie', en: 'Monograph' },
  'civil-registry': { nl: 'Burgerlijke stand', en: 'Civil registry' },
};

const CATEGORY_ORDER = Object.keys(ARTIFACT_CATEGORY_NL);

function inferBranchFromLinkedPeople(
  linkedPersonIds: string[] | undefined,
  peopleById: Map<string, Person>,
): LineageBranch | undefined {
  if (!linkedPersonIds || linkedPersonIds.length === 0) return undefined;
  const counts = new Map<LineageBranch, number>();
  for (const pid of linkedPersonIds) {
    const b = peopleById.get(pid)?.branch;
    if (!b || !BRANCH_KEYS.includes(b)) continue;
    counts.set(b, (counts.get(b) || 0) + 1);
  }
  let best: LineageBranch | undefined;
  let max = 0;
  for (const [b, c] of counts) {
    if (c > max) {
      max = c;
      best = b;
    }
  }
  return best;
}

function normalizeBranch(
  raw: string | undefined,
  linkedPersonIds: string[] | undefined,
  peopleById: Map<string, Person>,
): LineageBranch {
  return parseBranch(raw) ?? inferBranchFromLinkedPeople(linkedPersonIds, peopleById) ?? 'core';
}

/** Build floating HoverPreviewCard payload carrying scan image, year, repository, linked people & family relevance. */
function buildArtifactPreviewTarget(
  art: Artifact,
  peopleById: Map<string, Person>,
  lang: Lang,
): PreviewTarget {
  const title = pickLang(lang, art.titleNl, art.titleEn, art.title);
  const linkedNames = art.linkedPersonIds
    .map((id) => peopleById.get(id)?.displayName)
    .filter((n): n is string => Boolean(n));
  const peopleSnippet =
    linkedNames.length > 2
      ? `${linkedNames.slice(0, 2).join(', ')} +${linkedNames.length - 2}`
      : linkedNames.join(', ');
  const relevance = pickLang(
    lang,
    art.familyRelevanceNl || art.relevanceNl,
    art.familyRelevanceEn || art.relevanceEn,
    '',
  );
  const summary = pickLang(lang, art.summaryNl, art.summaryEn, art.summary);
  return {
    kind: 'artifact',
    title,
    year: art.year || localizeArtifactDate(art.date, lang),
    repository: [art.archiveSource, peopleSnippet].filter(Boolean).join(' · '),
    summary: relevance || summary || undefined,
    imageUrl: art.imageUrl,
    url: art.sourceUrl,
    archivedCopyUrl: art.archivedCopyUrl,
  };
}

function buildSourceScanPreviewTarget(
  source: SourceRecord,
  scanArtifact: Artifact,
  peopleById: Map<string, Person>,
  lang: Lang,
): PreviewTarget {
  if (!scanArtifact.id.startsWith('source-scan-')) {
    return buildArtifactPreviewTarget(scanArtifact, peopleById, lang);
  }
  const holder = sourceHolder(source);
  return {
    kind: 'artifact',
    title: source.title,
    year: source.year || undefined,
    repository: [holder, sourceTypeLabel(source.type, lang)].filter(Boolean).join(' · '),
    summary: source.reference || undefined,
    imageUrl: scanArtifact.imageUrl,
    url: source.url,
    archivedCopyUrl: source.archivedCopyUrl,
    pdfUrl: source.pdfUrl,
  };
}

function localize(text: string, phrases: [RegExp, string][], lang: Lang): string {
  if (lang === 'en') return text === 'Ongedateerd' ? 'Undated' : text;
  return phrases.reduce((out, [pattern, nl]) => out.replace(pattern, nl), text);
}

/** Archive dates are stored in English; shared with the lightbox so both show the same date. */
export const localizeArtifactDate = (date: string, lang: Lang) => localize(date, DATE_NL, lang);

const isCurated = (a: Artifact) => a.tier !== 'scan';

const branchLabel = (branch: string, lang: Lang) =>
  BRANCH_LABELS[branch as LineageBranch]?.[lang] ?? branch;

const sourceTypeLabel = (type: string, lang: Lang) => SOURCE_TYPE_LABELS[type]?.[lang] ?? type;

/** A few register entries name their holder `institution` instead of `repository`. */
const sourceHolder = (s: SourceRecord) =>
  s.repository || (s as SourceRecord & { institution?: string }).institution || '';

function formatFileSize(kb: number, lang: Lang): string {
  if (kb < 1000) return `${Math.max(1, Math.round(kb))} KB`;
  const mb = (kb / 1000).toLocaleString(lang === 'nl' ? 'nl-NL' : 'en-GB', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  return `${mb} MB`;
}

/** Chronological; undated records (year 0 or missing) always come last. */
function compareYears(a: number | undefined, b: number | undefined, newestFirst: boolean): number {
  if (!a || !b) return (a ? 0 : 1) - (b ? 0 : 1);
  return newestFirst ? b - a : a - b;
}

const toHaystack = (parts: (string | number | undefined)[]) => parts.filter(Boolean).join(' ').toLowerCase();

const increment = (counts: Map<string, number>, key?: string) => {
  if (key) counts.set(key, (counts.get(key) || 0) + 1);
};

interface FacetRow<T> {
  item: T;
  category?: string;
  branch?: string;
  scope?: Scope;
  hay: string;
}

interface FacetFilters {
  scope: Scope;
  category: string;
  branch: string;
  query: string;
}

/** Filters rows and counts each facet as it would look with only the other filters applied. */
function applyFacets<T>(rows: FacetRow<T>[], { scope, category, branch, query }: FacetFilters) {
  const items: T[] = [];
  const scopes = new Map<string, number>();
  const categories = new Map<string, number>();
  const branches = new Map<string, number>();
  for (const row of rows) {
    if (query && !row.hay.includes(query)) continue;
    const inScope = scope === 'all' || row.scope === scope;
    const inCategory = category === ALL || row.category === category;
    const inBranch = branch === ALL || row.branch === branch;
    if (inCategory && inBranch) {
      increment(scopes, 'all');
      increment(scopes, row.scope);
    }
    if (inScope && inBranch) increment(categories, row.category?.trim());
    if (inScope && inCategory) increment(branches, row.branch);
    if (inScope && inCategory && inBranch) items.push(row.item);
  }
  return { items, scopes, categories, branches };
}

/** Options in a fixed order, so they do not jump around while counts change; the selected one always stays. */
function facetOptions(
  counts: Map<string, number>,
  order: string[],
  selected: string,
  label: (key: string) => string,
  num: (n: number) => string,
): [string, string][] {
  const keys = new Set(counts.keys());
  if (selected !== ALL) keys.add(selected);
  const rank = (key: string) => (order.includes(key) ? order.indexOf(key) : order.length);
  return Array.from(keys)
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    .map((key) => [key, `${label(key)} (${num(counts.get(key) || 0)})`]);
}

/** Lets the register open a scan that has no artifact record of its own. */
function artifactFromSource(s: SourceRecord, imageUrl: string): Artifact {
  return {
    id: `source-scan-${s.id}`,
    indexNumber: 0,
    tier: 'scan',
    title: s.title,
    date: s.year ? String(s.year) : 'Ongedateerd',
    year: s.year || 0,
    // The register has no category; the empty value renders as the generic "Archiefstuk" label.
    category: '' as Artifact['category'],
    imageUrl,
    archiveSource: sourceHolder(s),
    sourceUrl: s.url,
    archivedCopyUrl: s.archivedCopyUrl,
    summary: s.reference || '',
    parsedTextNl: '',
    parsedTextEn: '',
    callouts: [],
    compareIds: [],
    linkedPersonIds: [],
  };
}

/* ------------------------------------------------------------------ */
/* Small controls                                                      */
/* ------------------------------------------------------------------ */

const SelectControl: React.FC<{
  label: string;
  value: string;
  onChange: (value: string) => void;
  active?: boolean;
  className?: string;
  children: React.ReactNode;
}> = ({ label, value, onChange, active = false, className = '', children }) => (
  <div className={`relative min-w-0 ${className}`}>
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`h-10 w-full cursor-pointer sm:h-9 appearance-none truncate rounded-xl border pr-6.5 pl-2.5 text-[16px] tracking-tight transition focus:outline-none focus-visible:border-[#1F514C] focus-visible:ring-2 focus-visible:ring-[#1F514C]/15 sm:pr-7 sm:pl-3 sm:text-xs sm:tracking-normal ${
        active
          ? 'border-[#1F514C]/35 bg-[#F1F5F2] font-medium text-[#1F514C]'
          : 'border-[#E4DFD5] bg-[#FDFCF9] text-[#1C1A17] hover:border-[#CFC8BA]'
      }`}
    >
      {children}
    </select>
    <ChevronDown
      aria-hidden="true"
      className="pointer-events-none absolute top-1/2 right-2 h-3.5 w-3.5 -translate-y-1/2 text-[#8C867B] sm:right-2.5"
    />
  </div>
);

const FilterChip: React.FC<{ label: string; removeLabel: string; onRemove: () => void }> = ({
  label,
  removeLabel,
  onRemove,
}) => (
  <button
    type="button"
    onClick={onRemove}
    aria-label={`${removeLabel}: ${label}`}
    className="inline-flex max-w-[260px] items-center gap-1 rounded-full border border-[#E4DFD5] bg-white/80 py-0.5 pr-1.5 pl-2.5 text-[11px] text-[#4C4840] transition hover:border-[#CFC8BA] hover:text-[#1C1A17] focus-visible:ring-2 focus-visible:ring-[#1F514C]/25 focus-visible:outline-none"
  >
    <span className="truncate">{label}</span>
    <X className="h-3 w-3 shrink-0 text-[#8C867B]" aria-hidden="true" />
  </button>
);

const primaryButton =
  'rounded-full bg-[#1C1A17] px-5 py-2.5 text-xs font-medium text-[#FAF9F5] transition hover:bg-[#3A362F] focus-visible:ring-2 focus-visible:ring-[#1C1A17]/30 focus-visible:ring-offset-2 focus-visible:outline-none';

const actionChip =
  'inline-flex items-center gap-1 rounded-full border border-[#E4DFD5] bg-white px-2.5 py-1 text-[11px] font-medium whitespace-nowrap text-[#4C4840] transition hover:border-[#1F514C]/40 hover:text-[#1F514C] focus-visible:ring-2 focus-visible:ring-[#1F514C]/25 focus-visible:outline-none';

const yearBadge =
  'absolute top-2 right-2 rounded-full bg-white/90 px-2 py-0.5 font-mono text-[10px] font-medium text-[#4C4840] ring-1 ring-black/5 backdrop-blur-sm';

const tableHeadRow =
  'border-b border-[#ECE8DF] bg-[#FAF9F5] text-[10px] font-medium tracking-wider text-[#7B756A] uppercase';

/* Slim full-width grid templates shared between header and rows so every column aligns to the pixel */
const ARTIFACT_INDEX_GRID =
  'grid grid-cols-[56px_minmax(0,1fr)] sm:grid-cols-[60px_minmax(0,1fr)_150px_92px] md:grid-cols-[60px_118px_minmax(0,1fr)_155px_94px] lg:grid-cols-[62px_124px_minmax(0,1fr)_155px_165px_170px_98px] xl:grid-cols-[64px_132px_minmax(0,1fr)_180px_195px_215px_104px] items-center';

const SOURCE_INDEX_GRID =
  'grid grid-cols-[56px_minmax(0,1fr)] sm:grid-cols-[60px_minmax(0,1fr)_136px] md:grid-cols-[62px_minmax(0,1fr)_140px_165px_210px] lg:grid-cols-[62px_minmax(0,1fr)_175px_142px_175px_215px] xl:grid-cols-[64px_minmax(0,1fr)_235px_158px_215px_245px] items-start';

const SOURCE_PREVIEW_GRID =
  'grid grid-cols-[56px_minmax(0,1fr)] sm:grid-cols-[60px_minmax(0,1fr)_136px] md:grid-cols-[62px_minmax(0,1fr)_140px_165px] lg:grid-cols-[62px_minmax(0,1fr)_175px_142px_175px] xl:grid-cols-[64px_minmax(0,1fr)_235px_158px_215px] items-start';

/* ------------------------------------------------------------------ */
/* PDF dossier card                                                    */
/* ------------------------------------------------------------------ */

const PdfCard: React.FC<{
  dossier: PdfDossier;
  peopleById: Map<string, Person>;
  onSelectPerson?: (id: string) => void;
}> = ({ dossier, peopleById, onSelectPerson }) => {
  const { lang, t } = useLanguage();
  const [previewFailed, setPreviewFailed] = useState(false);
  const title = pickLang(lang, dossier.titleNl, dossier.titleEn, dossier.title);
  const href = safeHref(dossier.pdfUrl);
  const preview = previewFailed ? undefined : safeHref(dossier.previewImageUrl);
  const size = formatFileSize(dossier.fileSizeKb, lang);
  const people = dossier.linkedPersonIds
    .map((id) => peopleById.get(id))
    .filter((p): p is Person => !!p);
  const shownPeople = people.slice(0, 2);

  const cover = (
    <>
      {preview ? (
        <>
          <img
            src={preview}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setPreviewFailed(true)}
            className="max-h-full max-w-full rounded-[2px] object-contain shadow-[0_4px_14px_rgba(28,25,20,0.16)] transition-transform duration-300 group-hover:scale-[1.02]"
          />
          <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-medium text-[#4C4840] tabular-nums ring-1 ring-black/5 backdrop-blur-sm">
            <span className="font-semibold text-[#8A3B32]">PDF</span> {size}
          </span>
        </>
      ) : (
        <span className="flex aspect-[3/4] h-full flex-col items-center justify-between rounded-[3px] border border-[#D9CFBB] bg-[#FBF6EA] px-3 py-4 text-center shadow-[0_4px_14px_rgba(28,25,20,0.12)] ring-1 ring-[#E9E0CD] ring-inset">
          <span className="h-px w-8 bg-[#C9BB9E]" />
          <span className="flex flex-col items-center gap-1.5">
            <FileText className="h-6 w-6 text-[#8A7550]" strokeWidth={1.25} aria-hidden="true" />
            <span className="text-[11px] font-semibold tracking-[0.18em] text-[#8A3B32]">PDF</span>
            <span className="text-[10px] text-[#7B6F58] tabular-nums">{size}</span>
          </span>
          <span className="h-px w-8 bg-[#C9BB9E]" />
        </span>
      )}
      {dossier.year ? <span className={yearBadge}>{dossier.year}</span> : null}
    </>
  );
  const coverClass =
    'relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden bg-[#F3EFE6] px-4 pt-9 pb-4';

  return (
    <article className="group flex min-w-0 flex-col overflow-hidden rounded-2xl border border-[#EAE5DA] bg-white/95 shadow-[0_2px_10px_rgba(28,25,20,0.04)] transition-all duration-300 hover:border-[#D3CCC0] hover:shadow-[0_14px_34px_rgba(28,25,20,0.09)]">
      {/* Mouse shortcut only; keyboard and screen readers use the button below */}
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" tabIndex={-1} aria-hidden="true" className={coverClass}>
          {cover}
        </a>
      ) : (
        <div className={coverClass}>{cover}</div>
      )}
      <div className="flex flex-1 flex-col p-4">
        <div className="truncate text-[10px] font-medium tracking-wide text-[#7B756A] uppercase">
          {translateArtifactCategory(dossier.category, lang)}
        </div>
        <h3
          title={title}
          className="font-serif-editorial mt-1 line-clamp-3 text-[16px] leading-snug font-medium text-[#1C1A17]"
        >
          {title}
        </h3>
        <div title={dossier.archiveSource} className="mt-1.5 truncate text-[11px] text-[#7B756A]">
          {dossier.archiveSource}
        </div>
        {people.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {shownPeople.map((p) =>
              onSelectPerson ? (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectPerson(p.id)}
                  className="max-w-full truncate rounded-full bg-[#F4F1E9] px-2 py-0.5 text-[11px] text-[#5C5850] transition hover:bg-[#E9E4D8] hover:text-[#1C1A17] focus-visible:ring-2 focus-visible:ring-[#1F514C]/25 focus-visible:outline-none"
                >
                  {p.displayName}
                </button>
              ) : (
                <span
                  key={p.id}
                  className="max-w-full truncate rounded-full bg-[#F4F1E9] px-2 py-0.5 text-[11px] text-[#5C5850]"
                >
                  {p.displayName}
                </span>
              ),
            )}
            {people.length > shownPeople.length && (
              <span
                title={people.slice(shownPeople.length).map((p) => p.displayName).join(', ')}
                className="text-[11px] text-[#7B756A] tabular-nums"
              >
                +{people.length - shownPeople.length}
              </span>
            )}
          </div>
        )}
        <div className="mt-auto pt-4">
          {href ? (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${t('Open PDF', 'Open PDF')}: ${title} (${size})`}
              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-[#1F514C] sm:h-9 text-xs font-medium text-[#FAF8F3] transition hover:bg-[#183F3B] focus-visible:ring-2 focus-visible:ring-[#1F514C]/35 focus-visible:ring-offset-2 focus-visible:outline-none"
            >
              {t('Open PDF', 'Open PDF')}
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          ) : (
            <span className="flex h-9 items-center justify-center rounded-xl bg-[#F4F1E9] text-xs text-[#7B756A]">
              {t('PDF niet beschikbaar', 'PDF not available')}
            </span>
          )}
        </div>
      </div>
    </article>
  );
};

/* ------------------------------------------------------------------ */
/* View                                                                */
/* ------------------------------------------------------------------ */

export const ArtifactsView: React.FC<ArtifactsViewProps> = ({
  artifacts,
  pdfDossiers = NO_PDFS,
  sources = NO_SOURCES,
  peopleById,
  onOpenArtifact,
  onSelectPerson,
  zoomPercent,
}) => {
  const { lang, t } = useLanguage();
  const [mode, setMode] = useState<Mode>('gallery');
  const [indexView, setIndexView] = useState<IndexView>('artifacts');
  const [scope, setScope] = useState<Scope>('all');
  const [category, setCategory] = useState<string>(ALL);
  const [branch, setBranch] = useState<string>(ALL);
  const [sourceType, setSourceType] = useState<string>(ALL);
  const [sort, setSort] = useState<SortKey>('curated');
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query).trim().toLowerCase();
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const showsSources = mode === 'index' && indexView === 'sources';
  const showsPdfs = mode === 'pdfs';
  const showsArtifacts = !showsSources && !showsPdfs;
  // Only artifacts have highlights; elsewhere that choice means plain chronological order.
  const effectiveSort: SortKey = !showsArtifacts && sort === 'curated' ? 'oldest' : sort;

  const num = (n: number) => n.toLocaleString(lang === 'nl' ? 'nl-NL' : 'en-GB');

  /* ---- Search rows, built once per dataset and language ---- */

  const artifactRows = useMemo<FacetRow<Artifact>[]>(
    () =>
      artifacts.map((a) => {
        const place = a.placeName || '';
        const canonicalBranch = normalizeBranch(a.branch, a.linkedPersonIds, peopleById);
        return {
          item: a,
          category: a.category,
          branch: canonicalBranch,
          scope: isCurated(a) ? 'curated' : 'scan',
          hay: toHaystack([
            a.title,
            a.titleNl,
            a.titleEn,
            a.year,
            a.date,
            localize(a.date, DATE_NL, lang),
            a.summary,
            a.summaryNl,
            a.familyRelevanceNl,
            a.familyRelevanceEn,
            a.archiveSource,
            place,
            localize(place, PLACE_NL, lang),
            ...a.linkedPersonIds.map((id) => peopleById.get(id)?.displayName),
          ]),
        };
      }),
    [artifacts, peopleById, lang],
  );

  const pdfRows = useMemo<FacetRow<PdfDossier>[]>(
    () =>
      pdfDossiers.map((d) => ({
        item: d,
        category: d.category,
        branch: normalizeBranch(d.branch, d.linkedPersonIds, peopleById),
        hay: toHaystack([
          d.title,
          d.titleNl,
          d.titleEn,
          d.year,
          d.archiveSource,
          ...d.linkedPersonIds.map((id) => peopleById.get(id)?.displayName),
        ]),
      })),
    [pdfDossiers, peopleById],
  );

  const sourceRows = useMemo<FacetRow<SourceRecord>[]>(
    () =>
      sources.map((s) => ({
        item: s,
        category: s.type,
        hay: toHaystack([s.title, s.reference, s.year, sourceHolder(s), sourceTypeLabel(s.type, lang)]),
      })),
    [sources, lang],
  );

  const curatedTotal = useMemo(() => artifacts.filter(isCurated).length, [artifacts]);
  const sourceTotals = useMemo(
    () => ({
      scans: sources.filter((s) => safeLocalPath(s.scanImageUrl)).length,
      pdfs: sources.filter((s) => safeHref(s.pdfUrl)).length,
    }),
    [sources],
  );

  /* ---- Filtering and sorting ---- */

  const artifactResult = useMemo(() => {
    const result = applyFacets(artifactRows, { scope, category, branch, query: deferredQuery });
    result.items.sort(
      (a, b) =>
        (sort === 'curated' ? Number(isCurated(b)) - Number(isCurated(a)) : 0) ||
        compareYears(a.year, b.year, sort === 'newest') ||
        a.indexNumber - b.indexNumber,
    );
    return result;
  }, [artifactRows, scope, category, branch, deferredQuery, sort]);

  const pdfResult = useMemo(() => {
    const result = applyFacets(pdfRows, { scope: 'all', category, branch, query: deferredQuery });
    result.items.sort(
      (a, b) => compareYears(a.year, b.year, sort === 'newest') || a.title.localeCompare(b.title),
    );
    return result;
  }, [pdfRows, category, branch, deferredQuery, sort]);

  const sourceResult = useMemo(() => {
    const result = applyFacets(sourceRows, {
      scope: 'all',
      category: sourceType,
      branch: ALL,
      query: deferredQuery,
    });
    result.items.sort(
      (a, b) => compareYears(a.year, b.year, sort === 'newest') || a.title.localeCompare(b.title),
    );
    return result;
  }, [sourceRows, sourceType, deferredQuery, sort]);

  const filteredArtifacts = artifactResult.items;
  const filteredPdfs = pdfResult.items;
  const filteredSources = sourceResult.items;
  const facets = showsPdfs ? pdfResult : artifactResult;

  /* ---- Pagination: a page count only holds for the exact view and filters it was set in ---- */

  const pageSize = mode === 'index' ? INDEX_PAGE : GALLERY_PAGE;
  const pageKey = [mode, indexView, scope, category, branch, sourceType, sort, deferredQuery].join('|');
  const [page, setPage] = useState({ key: pageKey, count: pageSize });
  const visibleCount = page.key === pageKey ? page.count : pageSize;
  const showCount = (count: number) => setPage({ key: pageKey, count });

  /* ---- Filter state ---- */

  const hasQuery = query.trim() !== '';
  const hasFilters =
    hasQuery ||
    (showsSources
      ? sourceType !== ALL
      : category !== ALL || branch !== ALL || (showsArtifacts && scope !== 'all'));

  const clearFilters = () => {
    setQuery('');
    setScope('all');
    setCategory(ALL);
    setBranch(ALL);
    setSourceType(ALL);
  };

  const switchView = (apply: () => void) => {
    apply();
    scrollRef.current?.scrollTo({ top: 0 });
  };

  /* ---- Register scans open in the lightbox, stepping through the filtered register ---- */

  const artifactByImage = useMemo(() => new Map(artifacts.map((a) => [a.imageUrl, a])), [artifacts]);

  const resolveScan = (s: SourceRecord): Artifact | null => {
    const imageUrl = safeLocalPath(s.scanImageUrl);
    if (!imageUrl) return null;
    return artifactByImage.get(imageUrl) ?? artifactFromSource(s, imageUrl);
  };

  const openSourceScan = (s: SourceRecord) => {
    const target = resolveScan(s);
    if (!target) return;
    const list = new Map<string, Artifact>();
    filteredSources.forEach((other) => {
      const art = resolveScan(other);
      if (art) list.set(art.id, art);
    });
    onOpenArtifact(target.id, Array.from(list.values()));
  };

  /* ---- Labels ---- */

  const resultCount = showsPdfs
    ? filteredPdfs.length
    : showsSources
    ? filteredSources.length
    : filteredArtifacts.length;
  const totalCount = showsPdfs ? pdfDossiers.length : showsSources ? sources.length : artifacts.length;
  const noun = showsPdfs
    ? t('PDF-dossiers', 'PDF dossiers')
    : showsSources
    ? t('bronnen', 'sources')
    : t('archiefstukken', 'artifacts');

  const statusLine = hasFilters
    ? `${num(resultCount)} ${t('van', 'of')} ${num(totalCount)} ${noun}`
    : showsPdfs
    ? `${num(totalCount)} ${t('historische PDF-dossiers', 'historical PDF dossiers')}`
    : showsSources
    ? [
        `${num(totalCount)} ${noun}`,
        `${num(sourceTotals.scans)} ${t('met scan', 'with scan')}`,
        `${num(sourceTotals.pdfs)} ${t('met PDF', 'with PDF')}`,
      ].join(' · ')
    : [
        `${num(totalCount)} ${noun}`,
        `${num(curatedTotal)} ${t('topstukken', 'highlights')}`,
        `${num(totalCount - curatedTotal)} ${t('originele archiefscans', 'original archive scans')}`,
      ].join(' · ');

  const searchPlaceholder = showsPdfs
    ? t('Zoek in dossiers', 'Search dossiers')
    : showsSources
    ? t('Zoek in bronnen', 'Search sources')
    : t('Zoek in archief', 'Search archive');

  const modes: { key: Mode; label: string; count?: number }[] = [
    { key: 'gallery', label: t('Galerij', 'Gallery'), count: artifacts.length },
    { key: 'pdfs', label: t('PDF-dossiers', 'PDF Dossiers'), count: pdfDossiers.length },
    { key: 'index', label: t('Register', 'Index') },
  ];
  const scopes: { key: Scope; label: string }[] = [
    { key: 'all', label: t('Alles', 'All') },
    { key: 'curated', label: t('Topstukken', 'Highlights') },
    { key: 'scan', label: t('Archiefscans', 'Archive scans') },
  ];
  const indexViews: { key: IndexView; label: string; count: number }[] = [
    { key: 'artifacts', label: t('Visuele archiefstukken', 'Visual artifacts'), count: artifacts.length },
    { key: 'sources', label: t('Volledig bronnenregister', 'Full source register'), count: sources.length },
  ];

  const colCountClass =
    zoomPercent >= 125
      ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
      : zoomPercent <= 75
      ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5'
      : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5';
  const pdfColClass =
    zoomPercent >= 125 ? 'sm:grid-cols-2 xl:grid-cols-3' : 'sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4';

  const remaining = resultCount - visibleCount;
  const nextPage = Math.min(pageSize, remaining);

  const removeLabel = t('Verwijder filter', 'Remove filter');

  return (
    <div
      ref={scrollRef}
      className="relative h-full w-full overflow-x-hidden overflow-y-auto bg-[#F9F8F4] pt-[112px] pb-32 sm:pt-[108px] xl:pt-20"
    >
      {/* Mode switcher: own row below the header until xl, where the header has room for it */}
      <div className="fixed top-[58px] left-1/2 z-20 w-max -translate-x-1/2 xl:top-4">
        <div
          role="group"
          aria-label={t('Weergave', 'View')}
          className="pill-shadow inline-flex items-center rounded-full bg-white/95 p-1 backdrop-blur-md"
        >
          {modes.map((m) => {
            const active = mode === m.key;
            return (
              <button
                key={m.key}
                type="button"
                onClick={() => switchView(() => setMode(m.key))}
                aria-pressed={active}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-medium whitespace-nowrap transition focus-visible:ring-2 focus-visible:ring-[#1F514C]/30 focus-visible:outline-none sm:px-4 sm:py-1.5 ${
                  active ? 'bg-[#EFECE4] text-[#1C1A17]' : 'text-[#6B665D] hover:text-[#1C1A17]'
                }`}
              >
                {m.label}
                {m.count !== undefined && (
                  <span className="text-[10px] font-normal text-[#7B756A] tabular-nums">{num(m.count)}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div
        className={
          mode === 'index'
            ? 'mx-auto mb-4 w-full max-w-none px-4 sm:px-6 lg:px-8'
            : 'mx-auto mb-4 max-w-[1380px] px-4 sm:px-8 lg:px-12'
        }
      >
        {/* Register: which of the two registers the toolbar below works on */}
        {mode === 'index' && (
          <div
            role="group"
            aria-label={t('Kies register', 'Choose index')}
            className="mb-3 flex gap-5 border-b border-[#E6E0D5] sm:gap-7"
          >
            {indexViews.map((v) => {
              const active = indexView === v.key;
              return (
                <button
                  key={v.key}
                  type="button"
                  onClick={() => switchView(() => setIndexView(v.key))}
                  aria-pressed={active}
                  className={`-mb-px border-b-2 pt-1 pb-2 text-left text-[13px] transition focus-visible:text-[#1F514C] focus-visible:outline-none ${
                    active
                      ? 'border-[#1F514C] font-medium text-[#1C1A17]'
                      : 'border-transparent text-[#6B665D] hover:text-[#1C1A17]'
                  }`}
                >
                  {v.label} <span className="text-[11px] font-normal text-[#7B756A] tabular-nums">({num(v.count)})</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Filter toolbar: one row from lg, a compact two-column block below */}
        <div
          role="search"
          className="grid grid-cols-2 gap-2 rounded-2xl border border-[#E6E0D5] bg-white/92 p-2 shadow-[0_2px_14px_rgba(28,25,20,0.04)] backdrop-blur-sm lg:flex lg:items-center"
        >
          {showsArtifacts && (
            <div
              role="group"
              aria-label={t('Soort archiefstuk', 'Artifact type')}
              className="col-span-2 inline-flex h-11 shrink-0 sm:h-9 items-center rounded-xl bg-[#F3EFE7] p-1"
            >
              {scopes.map((s) => {
                const active = scope === s.key;
                return (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => setScope(s.key)}
                    aria-pressed={active}
                    className={`inline-flex h-9 flex-1 sm:h-7 items-center justify-center gap-1.5 rounded-lg px-2 text-xs whitespace-nowrap transition focus-visible:ring-2 focus-visible:ring-[#1F514C]/30 focus-visible:outline-none lg:flex-none xl:px-3 ${
                      active
                        ? 'bg-white font-medium text-[#1C1A17] shadow-2xs'
                        : 'text-[#6B665D] hover:text-[#1C1A17]'
                    }`}
                  >
                    {s.label}
                    <span className="text-[10px] font-normal text-[#7B756A] tabular-nums">
                      {num(artifactResult.scopes.get(s.key) || 0)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {showsSources ? (
            <SelectControl
              label={t('Brontype', 'Source type')}
              value={sourceType}
              onChange={setSourceType}
              active={sourceType !== ALL}
              className="lg:w-[220px]"
            >
              <option value={ALL}>{t('Alle brontypen', 'All source types')}</option>
              {facetOptions(
                sourceResult.categories,
                Object.keys(SOURCE_TYPE_LABELS),
                sourceType,
                (key) => sourceTypeLabel(key, lang),
                num,
              ).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </SelectControl>
          ) : (
            <>
              <SelectControl
                label={t('Categorie', 'Category')}
                value={category}
                onChange={setCategory}
                active={category !== ALL}
                className="lg:max-w-[210px] lg:flex-1"
              >
                <option value={ALL}>{t('Alle categorieën', 'All categories')}</option>
                {facetOptions(
                  facets.categories,
                  CATEGORY_ORDER,
                  category,
                  (key) => translateArtifactCategory(key, lang),
                  num,
                ).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </SelectControl>
              <SelectControl
                label={t('Familietak', 'Family branch')}
                value={branch}
                onChange={setBranch}
                active={branch !== ALL}
                className="lg:max-w-[210px] lg:flex-1"
              >
                <option value={ALL}>{t('Alle takken', 'All branches')}</option>
                {BRANCH_KEYS.map((key) => {
                  const count = facets.branches.get(key) ?? 0;
                  const { accent: color, tint } = BRANCH_PALETTE[key];
                  return (
                    <option key={key} value={key} disabled={!count && branch !== key} style={{ color, backgroundColor: tint }}>
                      {branchLabel(key, lang)} ({num(count)})
                    </option>
                  );
                })}
              </SelectControl>
            </>
          )}
          <SelectControl
            label={t('Sorteer', 'Sort')}
            value={effectiveSort}
            onChange={(value) => setSort(value as SortKey)}
            className="lg:w-[142px] lg:shrink-0 xl:w-[158px]"
          >
            {showsArtifacts && <option value="curated">{t('Topstukken eerst', 'Highlights first')}</option>}
            <option value="oldest">{t('Oudste eerst', 'Oldest first')}</option>
            <option value="newest">{t('Nieuwste eerst', 'Newest first')}</option>
          </SelectControl>

          <div className={`flex min-w-0 items-center gap-1 lg:ml-auto lg:shrink-0 ${showsSources ? 'col-span-2' : ''}`}>
            {hasFilters && (
              <button
                type="button"
                onClick={clearFilters}
                title={t('Wis alle filters', 'Clear all filters')}
                aria-label={t('Reset: wis alle filters', 'Reset: clear all filters')}
                className="order-last inline-flex h-10 shrink-0 sm:h-9 items-center gap-1.5 rounded-xl px-2.5 text-xs text-[#6B665D] transition hover:bg-[#F3EFE7] hover:text-[#1C1A17] focus-visible:ring-2 focus-visible:ring-[#1F514C]/30 focus-visible:outline-none lg:order-first"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span className="hidden sm:inline lg:hidden xl:inline">Reset</span>
              </button>
            )}
            <div className="relative min-w-0 flex-1 lg:w-[150px] lg:flex-none xl:w-[230px]">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8C867B]"
              />
              {/* 16px on mobile keeps iOS from zooming the page on focus */}
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label={t(
                  'Zoek op titel, jaar, persoon, plaats of archief',
                  'Search by title, year, person, place, or archive',
                )}
                className="h-10 w-full rounded-xl sm:h-9 border border-[#E4DFD5] bg-[#FAF9F5] pr-2 pl-8.5 not-placeholder-shown:pr-9 text-[16px] text-[#1C1A17] transition placeholder:text-[13px] placeholder:text-[#7B756A] focus:border-[#1F514C] focus:bg-white focus:ring-2 focus:ring-[#1F514C]/15 focus:outline-none sm:text-xs sm:placeholder:text-xs"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label={t('Wis zoekopdracht', 'Clear search')}
                  className="absolute top-1/2 right-1 flex h-8 w-8 -translate-y-1/2 sm:right-1.5 sm:h-6 sm:w-6 items-center justify-center rounded-full text-[#7B756A] transition hover:bg-[#F2F0E9] hover:text-[#1C1A17]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Status line and active filters */}
        <div className="mt-2.5 flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1.5 px-1">
          <div aria-live="polite" className="text-xs text-[#7B756A] tabular-nums">
            {statusLine}
          </div>
          {showsSources && sourceType !== ALL && (
            <FilterChip
              label={sourceTypeLabel(sourceType, lang)}
              removeLabel={removeLabel}
              onRemove={() => setSourceType(ALL)}
            />
          )}
          {!showsSources && category !== ALL && (
            <FilterChip
              label={translateArtifactCategory(category, lang)}
              removeLabel={removeLabel}
              onRemove={() => setCategory(ALL)}
            />
          )}
          {!showsSources && branch !== ALL && (
            <FilterChip label={branchLabel(branch, lang)} removeLabel={removeLabel} onRemove={() => setBranch(ALL)} />
          )}
          {hasQuery && (
            <FilterChip label={`“${query.trim()}”`} removeLabel={removeLabel} onRemove={() => setQuery('')} />
          )}
        </div>
      </div>

      {resultCount === 0 ? (
        <div className="mx-auto flex max-w-md flex-col items-center px-6 py-16 text-center">
          <p className="font-serif-editorial text-xl text-[#1C1A17]">
            {t(`Geen ${noun} gevonden`, `No ${noun} found`)}
          </p>
          {hasFilters && (
            <>
              <p className="mt-2 text-xs leading-relaxed text-[#7B756A]">
                {t(
                  'Probeer een andere titel, naam, plaats of een ander jaartal.',
                  'Try another title, name, place, or year.',
                )}
              </p>
              <button type="button" onClick={clearFilters} className={`mt-5 ${primaryButton}`}>
                {t('Wis filters', 'Clear filters')}
              </button>
            </>
          )}
        </div>
      ) : mode === 'gallery' ? (
        /* Archival plate gallery */
        <div className={`mx-auto grid max-w-[1380px] gap-3 px-4 sm:gap-5 sm:px-8 lg:gap-6 lg:px-12 ${colCountClass}`}>
          {filteredArtifacts.slice(0, visibleCount).map((art) => {
            const title = pickLang(lang, art.titleNl, art.titleEn, art.title);
            const place =
              art.placeName && art.placeName !== 'Location unknown' ? localize(art.placeName, PLACE_NL, lang) : '';
            const origin = [place, art.archiveSource].filter(Boolean).join(' · ');
            const peopleCount = art.linkedPersonIds.filter((id) => peopleById.has(id)).length;
            const peopleLabel = `${peopleCount} ${
              peopleCount === 1 ? t('gekoppelde persoon', 'linked person') : t('gekoppelde personen', 'linked people')
            }`;
            return (
              <button
                key={art.id}
                type="button"
                onClick={() => onOpenArtifact(art.id, filteredArtifacts)}
                title={title}
                className="group flex min-w-0 flex-col overflow-hidden rounded-2xl border border-[#EAE5DA] bg-white/95 text-left shadow-[0_2px_10px_rgba(28,25,20,0.04)] transition-[translate,border-color,box-shadow] duration-300 [contain-intrinsic-size:auto_320px] [content-visibility:auto] hover:-translate-y-0.5 hover:border-[#D3CCC0] hover:shadow-[0_14px_34px_rgba(28,25,20,0.09)] focus-visible:ring-2 focus-visible:ring-[#1C1A17]/25 focus-visible:outline-none"
              >
                <div className="relative flex aspect-[4/3.6] w-full items-center justify-center overflow-hidden bg-[#F3EFE6] px-3 pt-9 pb-3 sm:px-4 sm:pb-4">
                  <img
                    src={art.imageUrl}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="max-h-full max-w-full rounded-[2px] object-contain shadow-[0_4px_14px_rgba(28,25,20,0.16)] transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                  {scope === 'all' && isCurated(art) && (
                    <span className="absolute top-2 left-2 rounded-full bg-[#1F514C]/90 px-2 py-0.5 text-[10px] font-medium text-[#FAF8F3] backdrop-blur-sm">
                      {t('Topstuk', 'Highlight')}
                    </span>
                  )}
                  {art.year ? <span className={yearBadge}>{art.year}</span> : null}
                </div>
                <div className="flex w-full flex-1 flex-col justify-between p-3 sm:p-3.5">
                  <div className="min-w-0">
                    <div className="truncate text-[10px] font-medium tracking-wide text-[#7B756A] uppercase">
                      {translateArtifactCategory(art.category, lang)}
                    </div>
                    <div className="font-serif-editorial mt-1 line-clamp-2 text-[14px] leading-snug font-medium text-[#1C1A17] transition-colors group-hover:text-[#1F514C] sm:text-[15px]">
                      {title}
                    </div>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-[#7B756A]">
                    <span title={origin} className="min-w-0 truncate">
                      {origin}
                    </span>
                    {peopleCount > 0 && (
                      <span
                        title={peopleLabel}
                        className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#F4F1E9] px-1.5 py-0.5 text-[10px] text-[#6B665D] tabular-nums"
                      >
                        <Users className="h-2.5 w-2.5" aria-hidden="true" />
                        {peopleCount}
                        <span className="sr-only">
                          {peopleCount === 1 ? t('gekoppelde persoon', 'linked person') : t('gekoppelde personen', 'linked people')}
                        </span>
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      ) : showsPdfs ? (
        /* Historical PDF books, albums and records */
        <div
          className={`mx-auto grid max-w-[1380px] grid-cols-1 gap-4 px-4 sm:gap-5 sm:px-8 lg:gap-6 lg:px-12 ${pdfColClass}`}
        >
          {filteredPdfs.slice(0, visibleCount).map((dossier) => (
            <PdfCard key={dossier.id} dossier={dossier} peopleById={peopleById} onSelectPerson={onSelectPerson} />
          ))}
        </div>
      ) : showsSources ? (
        /* Full-width slim-column source register */
        <div className="mx-auto w-full max-w-none px-4 sm:px-6 lg:px-8">
          <div
            role="table"
            aria-label={t('Volledig bronnenregister', 'Full source register')}
            className="overflow-hidden rounded-2xl border border-[#EAE5DA] bg-white text-xs"
          >
            <div role="rowgroup">
              <div role="row" className={`${tableHeadRow} ${SOURCE_INDEX_GRID}`}>
                <div role="columnheader" className="px-3 py-2.5 sm:px-4">
                  {t('Jaar', 'Year')}
                </div>
                <div role="columnheader" className="px-3 py-2.5 sm:px-4">
                  {t('Titel', 'Title')}
                </div>
                <div role="columnheader" className="hidden px-3 py-2.5 lg:block">
                  {t('Referentie', 'Reference')}
                </div>
                <div role="columnheader" className="hidden px-3 py-2.5 sm:block">
                  {t('Brontype', 'Source type')}
                </div>
                <div role="columnheader" className="hidden px-3 py-2.5 md:block">
                  {t('Instelling', 'Institution')}
                </div>
                <div role="columnheader" className="hidden px-3 py-2.5 md:block">
                  {t('Bekijken', 'View')}
                </div>
              </div>
            </div>
            <div role="rowgroup" className="divide-y divide-[#F0EDE6]">
              {filteredSources.slice(0, visibleCount).map((s) => {
                const holder = sourceHolder(s);
                const scanArt = resolveScan(s);
                const hasScan = Boolean(scanArt);
                const pdfHref = safeHref(s.pdfUrl);
                const originalHref = safeExternalUrl(s.url);
                const copyHref = safeLocalPath(s.archivedCopyUrl);
                const link = (href: string, label: string, external = false) => (
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${label}: ${s.title}`}
                    className={actionChip}
                  >
                    {label}
                    {external && <ArrowUpRight className="h-3 w-3" aria-hidden="true" />}
                  </a>
                );
                const actions =
                  hasScan || pdfHref || originalHref || copyHref ? (
                    <div className="flex flex-wrap gap-1.5">
                      {hasScan && (
                        <button
                          type="button"
                          onClick={() => openSourceScan(s)}
                          aria-label={`${t('Scan bekijken', 'View scan')}: ${s.title}`}
                          className="inline-flex items-center gap-1 rounded-full bg-[#1F514C] px-2.5 py-1 text-[11px] font-medium whitespace-nowrap text-[#FAF8F3] transition hover:bg-[#183F3B] focus-visible:ring-2 focus-visible:ring-[#1F514C]/35 focus-visible:outline-none"
                        >
                          <ScanLine className="h-3 w-3" aria-hidden="true" />
                          {t('Scan bekijken', 'View scan')}
                        </button>
                      )}
                      {pdfHref && link(pdfHref, 'PDF')}
                      {originalHref && link(originalHref, t('Origineel', 'Original'), true)}
                      {copyHref && link(copyHref, t('Kopie', 'Copy'))}
                    </div>
                  ) : (
                    <span className="text-[11px] text-[#7B756A]">{t('Alleen verwijzing', 'Reference only')}</span>
                  );

                const metadataCells = (
                  <>
                    <div
                      role="cell"
                      className="px-3 py-2.5 font-mono text-[11px] tabular-nums text-[#6B665D] sm:px-4"
                    >
                      {s.year || '–'}
                    </div>
                    <div role="cell" className="min-w-0 px-3 py-2.5 sm:px-4">
                      {hasScan ? (
                        <button
                          type="button"
                          onClick={() => openSourceScan(s)}
                          title={s.title}
                          className="line-clamp-2 rounded-sm text-left leading-snug font-medium break-words text-[#1C1A17] transition-colors hover:text-[#1F514C] focus-visible:ring-2 focus-visible:ring-[#1C1A17]/20 focus-visible:outline-none"
                        >
                          {s.title}
                        </button>
                      ) : (
                        <div
                          title={s.title}
                          className="line-clamp-2 leading-snug font-medium break-words text-[#1C1A17]"
                        >
                          {s.title}
                        </div>
                      )}
                      {s.reference && (
                        <div
                          title={s.reference}
                          className="mt-0.5 line-clamp-1 text-[11px] break-all text-[#7B756A] lg:hidden"
                        >
                          {s.reference}
                        </div>
                      )}
                      {holder && (
                        <div className="mt-0.5 truncate text-[11px] text-[#5C5850] md:hidden">{holder}</div>
                      )}
                      <div className="mt-2 md:hidden">{actions}</div>
                    </div>
                    <div
                      role="cell"
                      title={s.reference || ''}
                      className="hidden min-w-0 truncate px-3 py-2.5 text-[11px] text-[#6B665D] lg:block"
                    >
                      {s.reference || '–'}
                    </div>
                    <div role="cell" className="hidden min-w-0 px-3 py-2.5 sm:block">
                      <span className="inline-block max-w-full truncate rounded-full bg-[#F5F2EA] px-2 py-0.5 text-[10.5px] font-medium text-[#5C5850]">
                        {sourceTypeLabel(s.type, lang)}
                      </span>
                    </div>
                    <div
                      role="cell"
                      title={holder}
                      className="hidden min-w-0 truncate px-3 py-2.5 text-[11.5px] text-[#5C5850] md:block"
                    >
                      {holder || '–'}
                    </div>
                  </>
                );

                return (
                  <div
                    key={s.id}
                    role="row"
                    className={`transition hover:bg-[#FAF8F2] ${
                      scanArt
                        ? 'grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_210px] lg:grid-cols-[minmax(0,1fr)_215px] xl:grid-cols-[minmax(0,1fr)_245px] items-start'
                        : SOURCE_INDEX_GRID
                    }`}
                  >
                    {scanArt ? (
                      <HoverPreviewCard
                        target={buildSourceScanPreviewTarget(s, scanArt, peopleById, lang)}
                        lang={lang}
                        onActivate={() => openSourceScan(s)}
                        className={`w-full ${SOURCE_PREVIEW_GRID}`}
                      >
                        {metadataCells}
                      </HoverPreviewCard>
                    ) : (
                      metadataCells
                    )}
                    <div role="cell" className="hidden px-3 py-2 md:block">
                      {actions}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        /* Full-width slim-column visual artifact register with floating HoverPreviewCard previews */
        <div className="mx-auto w-full max-w-none px-4 sm:px-6 lg:px-8">
          <div
            role="table"
            aria-label={t('Visuele archiefstukken', 'Visual artifacts')}
            className="overflow-hidden rounded-2xl border border-[#EAE5DA] bg-white text-xs"
          >
            <div role="rowgroup">
              <div role="row" className={`${tableHeadRow} ${ARTIFACT_INDEX_GRID}`}>
                <div role="columnheader" className="px-3 py-2.5 sm:px-4">
                  {t('Jaar', 'Year')}
                </div>
                <div role="columnheader" className="hidden px-3 py-2.5 md:block">
                  {t('Datum', 'Date')}
                </div>
                <div role="columnheader" className="px-3 py-2.5 sm:px-4">
                  {t('Document', 'Document')}
                </div>
                <div role="columnheader" className="hidden px-3 py-2.5 sm:block">
                  {t('Categorie', 'Category')}
                </div>
                <div role="columnheader" className="hidden px-3 py-2.5 lg:block">
                  {t('Personen', 'People')}
                </div>
                <div role="columnheader" className="hidden px-3 py-2.5 lg:block">
                  {t('Archief', 'Archive')}
                </div>
                <div role="columnheader" className="hidden px-3 py-2.5 sm:block">
                  {t('Status', 'Status')}
                </div>
              </div>
            </div>
            <div role="rowgroup" className="divide-y divide-[#F0EDE6]">
              {filteredArtifacts.slice(0, visibleCount).map((art) => {
                const title = pickLang(lang, art.titleNl, art.titleEn, art.title);
                const localizedDate = localizeArtifactDate(art.date, lang);
                const curated = isCurated(art);
                const names = art.linkedPersonIds
                  .map((id) => peopleById.get(id)?.displayName)
                  .filter(Boolean)
                  .join(', ');
                return (
                  <HoverPreviewCard
                    key={art.id}
                    target={buildArtifactPreviewTarget(art, peopleById, lang)}
                    lang={lang}
                    onActivate={() => onOpenArtifact(art.id, filteredArtifacts)}
                    className="block w-full"
                  >
                    <div
                      role="row"
                      onClick={() => onOpenArtifact(art.id, filteredArtifacts)}
                      className={`group cursor-pointer transition hover:bg-[#FAF8F2] ${ARTIFACT_INDEX_GRID}`}
                    >
                      <div
                        role="cell"
                        className="px-3 py-2.5 font-mono text-[11px] tabular-nums text-[#6B665D] sm:px-4"
                      >
                        {art.year || '–'}
                      </div>
                      <div
                        role="cell"
                        title={localizedDate}
                        className="hidden min-w-0 truncate px-3 py-2.5 text-[11px] text-[#6B665D] md:block"
                      >
                        {localizedDate || '–'}
                      </div>
                      <div role="cell" className="min-w-0 px-3 py-2 sm:px-4">
                        <div className="flex items-center gap-3">
                          <img
                            src={art.imageUrl}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            className="h-9 w-9 shrink-0 rounded bg-[#F3EFE6] object-cover ring-1 ring-[#E5E1D7]"
                          />
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenArtifact(art.id, filteredArtifacts);
                              }}
                              className="line-clamp-2 rounded-sm text-left leading-snug font-medium text-[#1C1A17] transition-colors group-hover:text-[#1F514C] focus-visible:ring-2 focus-visible:ring-[#1C1A17]/20 focus-visible:outline-none"
                            >
                              {title}
                            </button>
                            <div className="mt-0.5 truncate text-[11px] text-[#7B756A] md:hidden">
                              {localizedDate}
                            </div>
                          </div>
                        </div>
                      </div>
                      <div
                        role="cell"
                        title={translateArtifactCategory(art.category, lang)}
                        className="hidden min-w-0 truncate px-3 py-2.5 text-[11.5px] text-[#5C5850] sm:block"
                      >
                        {translateArtifactCategory(art.category, lang)}
                      </div>
                      <div
                        role="cell"
                        title={names}
                        className="hidden min-w-0 truncate px-3 py-2.5 text-[11.5px] text-[#5C5850] lg:block"
                      >
                        {names || '–'}
                      </div>
                      <div
                        role="cell"
                        title={art.archiveSource}
                        className="hidden min-w-0 truncate px-3 py-2.5 text-[11px] text-[#7B756A] lg:block"
                      >
                        {art.archiveSource || '–'}
                      </div>
                      <div role="cell" className="hidden px-3 py-2.5 sm:block">
                        {curated ? (
                          <span className="inline-flex items-center rounded-full bg-[#EDF5F3] px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap text-[#1F514C] ring-1 ring-[#1F514C]/15">
                            {t('Topstuk', 'Highlight')}
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-full bg-[#F4F1E9] px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap text-[#6B665D]">
                            {t('Archiefscan', 'Archive scan')}
                          </span>
                        )}
                      </div>
                    </div>
                  </HoverPreviewCard>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {remaining > 0 && (
        <div className="mt-8 flex flex-col items-center gap-3 px-4">
          <button type="button" onClick={() => showCount(visibleCount + pageSize)} className={primaryButton}>
            {t(
              `Toon ${num(nextPage)} meer (nog ${num(remaining)} ${noun})`,
              `Show ${num(nextPage)} more (${num(remaining)} ${noun} left)`,
            )}
          </button>
          {mode !== 'index' && remaining > pageSize && (
            <button
              type="button"
              onClick={() => showCount(resultCount)}
              className="rounded-sm text-xs text-[#6B665D] underline decoration-[#CFC8BA] underline-offset-4 transition hover:text-[#1C1A17] focus-visible:ring-2 focus-visible:ring-[#1C1A17]/20 focus-visible:outline-none"
            >
              {t('Toon alles', 'Show all')}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
