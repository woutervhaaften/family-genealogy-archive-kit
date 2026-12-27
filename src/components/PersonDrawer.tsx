import { useArchiveConfig } from '../utils/archiveConfig';
import React, { useState, useMemo, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Check,
  GitBranch,
  Crosshair,
  ChevronLeft,
  ChevronRight,
  FileText,
  ExternalLink,
  MapPin,
  ShieldCheck,
  HelpCircle,
  BookOpen,
  Clapperboard,
  Globe,
  Headphones,
  Images,
  Library,
  Link2,
  LucideIcon,
  Maximize2,
  Play,
  TriangleAlert,
  Video,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Artifact, Lang, LifeEvent, Person, PortraitProvenance, SourceRecord } from '../types/genealogy';
import {
  Box,
  cardName,
  describeRelationToRoot,
  findAllAncestralPaths,
  formatDynamicAge,
  formatLifespan,
  formatLifespanWithAge,
  getBranchColor,
  getBranchLabel,
  getConfidenceCategory,
  getInitials,
  getLinkedSources,
  getVerification,
  placePopover,
  VerificationKind,
} from '../utils/treeLayout';
import { pickLang, translateArtifactCategory, translateEventType, useLanguage } from '../utils/i18n';

// Archive JSON sometimes stores text fields as numbers, including dates and captions.
type RecordValue = string | number | null | undefined;
export const recordText = (value: RecordValue) => String(value ?? '');
export const pickRecordText = (lang: Lang, nl?: RecordValue, en?: RecordValue, fallback?: RecordValue) =>
  pickLang(lang, recordText(nl), recordText(en), recordText(fallback));

// The shared tree formatters call string methods on these fields.
export const recordCardName = (person: Person) =>
  typeof person.displayName === 'string' ? cardName(person) : recordText(person.displayName);
export const withTextDates = (person: Person): Person =>
  typeof person.birthDate === 'number' || typeof person.deathDate === 'number'
    ? { ...person, birthDate: recordText(person.birthDate), deathDate: recordText(person.deathDate) }
    : person;

const MONTHS: Record<Lang, string[]> = {
  nl: ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
};

/** Words around a recorded date; the archive mixes Dutch, English and genealogical abbreviations. */
const DATE_WORDS: [RegExp, string, string][] = [
  [/vóór of op/gi, 'vóór of op', 'on or before'],
  [/op of kort v(?:oo|óó)r/gi, 'op of kort vóór', 'on or shortly before'],
  [/bericht van/gi, 'bericht van', 'report of'],
  [/formerly placed/gi, 'eerder geplaatst', 'formerly placed'],
  [/certified copy/gi, 'gewaarmerkt afschrift', 'certified copy'],
  [/\bcopies\b/gi, 'kopieën', 'copies'],
  [/\bcopy\b/gi, 'kopie', 'copy'],
  [/\bextract\b/gi, 'uittreksel', 'extract'],
  [/\bdeclaration\b/gi, 'verklaring', 'declaration'],
  [/\bakte\b/gi, 'akte', 'record'],
  [/\brecensie\b/gi, 'recensie', 'review'],
  [/\bnajaar\b/gi, 'najaar', 'autumn'],
  [/(?<!\p{L})(?:bef\.|before(?!\p{L})|vóór(?!\p{L})|voor(?!\p{L}))/giu, 'vóór', 'before'],
  [/(?<!\p{L})(?:aft\.|after(?!\p{L})|na(?!\p{L}))/giu, 'na', 'after'],
  [/(?<!\p{L})(?:bap\.|bp\.|baptised(?!\p{L})|gedoopt(?!\p{L}))/giu, 'gedoopt', 'baptised'],
  [/(?<!\p{L})(?:bur\.|buried(?!\p{L})|begraven(?!\p{L}))/giu, 'begraven', 'buried'],
  [/(?<!\p{L})reg\./giu, 'geregistreerd', 'registered'],
  [/(?<!\p{L})(?:ca|c)\./giu, 'ca.', 'ca.'],
  [/(?<!\p{L})(?:between|tussen)(?!\p{L})/giu, 'tussen', 'between'],
  [/(?<!\p{L})(?:and|en)(?!\p{L})/giu, 'en', 'and'],
  [/(?<!\p{L})(?:born|geboren)(?!\p{L})/giu, 'geboren', 'born'],
  [/(?<!\p{L})(?:undated|ongedateerd)(?!\p{L})/giu, 'ongedateerd', 'undated'],
  [/(?<!\p{L})(?:probably|waarschijnlijk)(?!\p{L})/giu, 'waarschijnlijk', 'probably'],
  [/(?<!\p{L})(?:baptism|doop)(?!\p{L})/giu, 'doop', 'baptism'],
  [/(?<!\p{L})(?:no later than|uiterlijk)(?!\p{L})/giu, 'uiterlijk', 'no later than'],
];

/** "bap. 1637-01-18" → "gedoopt 18 januari 1637". Wording it does not know stays as recorded. */
export function formatRecordDate(value: RecordValue, lang: Lang): string {
  const date = recordText(value);
  const written = date
    .replace(/\b(0[1-9]|[12]\d|3[01])-(0[1-9]|1[0-2])-(\d{4})\b/g, '$3-$2-$1')
    .replace(
      /\b(\d{4})-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?(?![\d-])/g,
      (match: string, y: string, m: string, d: string | undefined, at: number, whole: string) =>
        // "ca. 1807-08" is a range of years, not August 1807.
        !d && /ca?\.\s*$/i.test(whole.slice(0, at)) && Number(m) > Number(y.slice(2))
          ? match
          : `${d ? `${Number(d)} ` : ''}${MONTHS[lang][Number(m) - 1]} ${y}`
    );
  const from = MONTHS[lang === 'nl' ? 'en' : 'nl'];
  const dated = from.reduce(
    (out, month, i) => out.replace(new RegExp(`(?<!\\p{L})${month}(?!\\p{L})`, 'giu'), MONTHS[lang][i]),
    written
  );
  const out = DATE_WORDS.reduce((text, [re, nl, en]) => text.replace(re, lang === 'nl' ? nl : en), dated);
  // A word that opened with a capital keeps it; Dutch months stay lower case.
  return /^(?:Born|Geboren|Baptised|Gedoopt|Undated|Ongedateerd)/.test(date)
    ? out.charAt(0).toUpperCase() + out.slice(1)
    : out;
}

/** Translate name annotations after removing redundant birth names. */
const NAME_REMARKS: [RegExp, string, string][] = [
  [/\((?:born|geb\.)\s+/i, '(geb. ', '(born '],
  [/ geb\. /i, ' geb. ', ' née '],
  [/\(b\. (?=\d)/i, '(geb. ', '(b. '],
  [/\((?:probably|waarschijnlijk) /i, '(waarschijnlijk ', '(probably '],
  [/\((?:maiden name unknown|meisjesnaam onbekend)\)/i, '(meisjesnaam onbekend)', '(maiden name unknown)'],
  [/\((?:spelling uncertain|spelling onzeker)\)/i, '(spelling onzeker)', '(spelling uncertain)'],
  [/\((?:poet|dichter), /i, '(dichter, ', '(poet, '],
];
const normalizeNameToken = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
export const localizeName = (value: RecordValue, lang: Lang) => {
  const name = recordText(value);
  const cleaned = name.replace(/\s*\((?:born|geb\.)\s+([^)]+)\)\s*$/i, (match, bornName: string, offset: number) => {
    const baseName = name.slice(0, offset);
    return normalizeNameToken(baseName) === normalizeNameToken(bornName) ? '' : match;
  });
  return NAME_REMARKS.reduce((out, [re, nl, en]) => out.replace(re, lang === 'nl' ? nl : en), cleaned);
};
export const personName = (person: Person, lang: Lang) => localizeName(person.displayName, lang);

/** Years for a list row, always in the short form: "geb. 1950" also for people who have died. */
export const rowLifespan = (person: Person, lang: Lang) =>
  formatLifespan(withTextDates(person), lang)
    .replace(/^Geb\. /, 'geb. ')
    .replace(/^Overl\. /, 'overl. ')
    .replace(/^Born /, 'b. ')
    .replace(/^Died /, 'd. ');

const DUTCH_PLACE: Record<string, string> = {
  'The Hague': 'Den Haag',
  Brussels: 'Brussel',
  London: 'Londen',
  Paris: 'Parijs',
  Antwerp: 'Antwerpen',
  Netherlands: 'Nederland',
  'The Netherlands': 'Nederland',
  Belgium: 'België',
  France: 'Frankrijk',
  Germany: 'Duitsland',
  Spain: 'Spanje',
  England: 'Engeland',
  Switzerland: 'Zwitserland',
  Austria: 'Oostenrijk',
};
/** Dutch names for the places the archive records in English; only whole parts between commas or slashes change. */
export const localizePlace = (value: RecordValue, lang: Lang) => {
  const place = recordText(value);
  if (lang !== 'nl' || !place) return place;
  const normalized = place.replace(/The Hague\s*\(['’]s-Gravenhage\)/gi, 'The Hague');
  return normalized
    .split(/(, | \/ )/)
    .map((part) => (Object.hasOwn(DUTCH_PLACE, part) ? DUTCH_PLACE[part] : part))
    .join('');
};

export const isGenerated = (e: LifeEvent) => /^ev-(birt|deat|mar)-/.test(e.id);

const ABBREVIATION = /^(prof|geb|ged|overl|resp|afd|blz|jhr|mevr|dhr|wed|sept|capt|rev|hon)$/i;

/** Keeps the paragraphs of the source text; one very long block is cut between sentences to stay readable. */
export function toParagraphs(text: RecordValue): string[] {
  return recordText(text)
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .flatMap((block) => {
      if (block.length < 750) return [block];
      const out: string[] = [];
      let start = 0;
      for (const m of block.matchAll(/([a-zà-ÿ]{3,}|\d{4})[.!?]['’"”)]?\s+(?=[A-ZÀ-Þ'‘"“])/g)) {
        const end = m.index + m[0].length;
        if (ABBREVIATION.test(m[1]) || end - start < 420 || block.length - end < 160) continue;
        out.push(block.slice(start, end).trim());
        start = end;
      }
      out.push(block.slice(start).trim());
      return out;
    });
}

/** Titles that exist only in English follow a few fixed patterns. */
export const eventTitle = (e: LifeEvent, lang: Lang) => {
  const title = pickRecordText(lang, e.titleNl, e.titleEn, e.title);
  if (lang === 'en' || e.titleNl) return title;
  return title
    .replace(/^Birth of /, 'Geboorte van ')
    .replace(/^(.+) is born$/, 'Geboorte van $1')
    .replace(/^Death of /, 'Overlijden van ')
    .replace(/^(.+) dies$/, 'Overlijden van $1')
    .replace(/^Baptism of /, 'Doop van ')
    .replace(/^Marriage of /, 'Huwelijk van ');
};

/** The description, unless it only repeats the title, date and place. */
export const eventText = (e: LifeEvent, lang: Lang) => {
  if (isGenerated(e)) return undefined;
  const text = pickRecordText(lang, e.descriptionNl, e.descriptionEn, e.description);
  return text && text !== pickRecordText(lang, e.titleNl, e.titleEn, e.title) ? text : undefined;
};

/** Round portrait that falls back to branch-tinted initials (also when the image fails). */
export const PersonAvatar: React.FC<{
  person: Person;
  className: string;
  textClassName?: string;
  onImageError?: () => void;
}> = ({ person, className, textClassName = 'text-[12px] font-medium', onImageError }) => {
  const { lang } = useLanguage();
  const { branches } = useArchiveConfig();
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showPortrait = !!person.portrait && failedSrc !== person.portrait;
  return (
    <div
      className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full ${className}`}
      style={{ backgroundColor: `${getBranchColor(person.branch, branches)}28`, color: '#2B2823' }}
    >
      {showPortrait ? (
        <img
          src={person.portrait}
          alt={personName(person, lang)}
          loading="lazy"
          decoding="async"
          onError={() => {
            setFailedSrc(person.portrait ?? null);
            onImageError?.();
          }}
          className="h-full w-full object-cover object-top"
        />
      ) : (
        <span className={textClassName}>{getInitials(recordCardName(person))}</span>
      )}
    </div>
  );
};

/** Public address of a person page; ids are encoded because some contain dots or slashes. */
export const getPersonShareUrl = (id: string) => `${window.location.origin}/persoon/${encodeURIComponent(id)}`;

/** Copies the person link (or delegates to `onCopyShareUrl`) and reports the outcome for two seconds. */
export function useCopyShareUrl(personId: string, onCopyShareUrl?: (id: string) => void) {
  const [result, setResult] = useState<{ id: string; ok: boolean } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = useCallback(async () => {
    let ok = true;
    try {
      if (onCopyShareUrl) onCopyShareUrl(personId);
      else await navigator.clipboard.writeText(getPersonShareUrl(personId));
    } catch {
      ok = false;
    }
    setResult({ id: personId, ok });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setResult(null), 2000);
  }, [personId, onCopyShareUrl]);

  // Tied to the id, so the tick never carries over to the next person.
  const current = result?.id === personId ? result : null;
  return { copy, copied: current?.ok === true, failed: current?.ok === false };
}

/** Non-interactive floating card placed beside (never on top of) its anchor. */
export const AnchoredPopover: React.FC<{
  anchor: Box;
  pointer?: { x: number; y: number };
  sides: ('left' | 'right' | 'top' | 'bottom')[];
  /** Space on the right of the window that must stay clear (e.g. the open drawer). */
  rightInset?: number;
  width: number;
  children: React.ReactNode;
}> = ({ anchor, pointer, sides, rightInset = 0, width, children }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize({ w: el.offsetWidth, h: el.offsetHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pos = size
    ? placePopover(
        anchor,
        size,
        { left: 12, top: 12, right: window.innerWidth - rightInset - 12, bottom: window.innerHeight - 12 },
        sides,
        pointer
      )
    : { left: 0, top: 0 };

  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      className="pill-shadow pointer-events-none fixed z-40 overflow-hidden rounded-2xl bg-white text-[#1C1A17]"
      style={{ ...pos, width, maxHeight: 'calc(100vh - 24px)', visibility: size ? 'visible' : 'hidden' }}
    >
      {children}
    </div>,
    document.body
  );
};

const VERIFICATION_STYLE: Record<VerificationKind, { cls: string; Icon: typeof X | null }> = {
  context: { cls: 'bg-[#F2ECE8] text-[#8C4E3C]', Icon: HelpCircle },
  primary: { cls: 'bg-[#E8F1EE] text-[#2E6254]', Icon: ShieldCheck },
  family: { cls: 'bg-[#EAEFF4] text-[#2E526B]', Icon: BookOpen },
  probable: { cls: 'bg-[#F5EFE2] text-[#7D5E2A]', Icon: null },
  open: { cls: 'bg-[#F2ECE8] text-[#8C4E3C]', Icon: HelpCircle },
};

export const VerificationBadge: React.FC<{ person: Person; sources: SourceRecord[]; className?: string }> = ({
  person,
  sources,
  className = 'text-[11px]',
}) => {
  const { lang } = useLanguage();
  const { kind, label } = getVerification(person, sources, lang);
  const { cls, Icon } = VERIFICATION_STYLE[kind];
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 font-medium ${className} ${cls}`}
      title={label}
    >
      {Icon && <Icon className="h-3 w-3 shrink-0" />}
      <span className="truncate whitespace-nowrap">{label}</span>
    </span>
  );
};

/** Where the portrait comes from, and whether the identification is verified. */
export const PortraitProvenanceNote: React.FC<{ provenance: PortraitProvenance; className?: string }> = ({
  provenance,
  className = 'text-[11px]',
}) => {
  const { lang, t } = useLanguage();
  return (
    <div
      className={`flex items-start gap-2 rounded-xl border px-3 py-2 leading-snug ${className} ${
        provenance.status === 'verified'
          ? 'border-[#E6E2D8] bg-[#FAF9F5] text-[#5C5850]'
          : 'border-amber-200 bg-amber-50/80 text-amber-900'
      }`}
    >
      {provenance.status === 'verified' ? (
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#265D5A]" />
      ) : (
        <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
      )}
      <div className="min-w-0 flex-1">
        <span className="font-medium">
          {provenance.status === 'verified'
            ? t('Portret geverifieerd: ', 'Verified portrait: ')
            : t('Portret nog te bevestigen: ', 'Portrait pending confirmation: ')}
        </span>
        <span>
          {lang === 'nl'
            ? provenance.sourceNl
            : provenance.sourceEn}
        </span>
        {provenance.sourceUrl && (
          <>
            {' '}
            <a
              href={provenance.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="relative inline-flex items-center gap-0.5 font-medium text-[#1F514C] underline decoration-[#1F514C]/40 hover:decoration-[#1F514C] before:absolute before:-inset-x-2 before:-inset-y-3 before:content-['']"
            >
              {t('bron', 'source')}
              <ExternalLink className="h-2.5 w-2.5" />
            </a>
          </>
        )}
      </div>
    </div>
  );
};

const SOURCE_TYPE: Record<SourceRecord['type'], { nl: string; en: string; cls: string }> = {
  primary_archive: { nl: 'Originele archiefbron', en: 'Primary archive', cls: 'bg-[#E8F1EE] text-[#2E6254]' },
  newspaper: { nl: 'Krantenarchief', en: 'Newspaper archive', cls: 'bg-[#EEF1E8] text-[#455B2D]' },
  family_archive: { nl: 'Familiearchief', en: 'Family archive', cls: 'bg-[#EAEFF4] text-[#2E526B]' },
  published_genealogy: { nl: 'Gepubliceerde genealogie', en: 'Published genealogy', cls: 'bg-[#F5EFE2] text-[#7D5E2A]' },
  monograph: { nl: 'Historische studie', en: 'Historical study', cls: 'bg-[#F1EEF4] text-[#5B4573]' },
};

export type SourceMedium = 'video' | 'film' | 'audio' | 'book' | 'genealogy' | 'web';

const SOURCE_MEDIUM: Record<SourceMedium, { nl: string; en: string; cls: string; Icon: LucideIcon }> = {
  video: { nl: 'Video', en: 'Video', cls: 'bg-[#8C3B2E] text-white', Icon: Video },
  film: { nl: 'Film', en: 'Film', cls: 'bg-[#1C1A17] text-[#F5E9CF]', Icon: Clapperboard },
  audio: { nl: 'Audio', en: 'Audio', cls: 'bg-[#2F666D] text-white', Icon: Headphones },
  book: { nl: 'Boek / publicatie', en: 'Book / publication', cls: 'bg-[#5B4573] text-white', Icon: BookOpen },
  genealogy: { nl: 'Gepubliceerde genealogie', en: 'Published genealogy', cls: 'bg-[#7D5E2A] text-white', Icon: Library },
  web: { nl: 'Studie / naslag', en: 'Study / reference', cls: 'bg-[#F1EEF4] text-[#5B4573]', Icon: Globe },
};

const BOOK_TEXT =
  /\bisbn\b|\bdoi\b|\bthesis\b|proefschrift|dissertati|catalogus|\bpp?\. ?\d|\bvol\. ?\d|law review|spectator|annual report|jaarverslag|\bedition\b|preadvies|preadviez/i;
const BOOK_URL =
  /\.pdf($|[?#])|dbnl\.org\/tekst|doi\.org|hdl\.handle\.net|dare\.uva\.nl|worldcat\.org|books\.google|delpher\.nl/i;
const INTERVIEW_TAPE = /\b(audio|mp3|tapes?|cassettes?|bands?|bandopnames?|geluid\w*|sides? [ab]|kant [ab])\b/i;

/**
 * What a source physically is. `SourceRecord.type` puts books, web pages and YouTube videos all
 * under 'monograph', so this reads the URL and the bibliographic text as well. Archive records,
 * newspapers and family papers only get a medium when they are a recording.
 */
export function getSourceMedium(source: SourceRecord): SourceMedium | null {
  const url = source.url ?? '';
  const { title } = source;
  const text = `${title} ${source.repository} ${source.reference ?? ''}`;
  if (/youtube\.com|youtu\.be|vimeo\.com|\/catalog\/vha\d+/i.test(url) || /^video\b/i.test(title)) return 'video';
  if (/shoah foundation/i.test(text) && /testimony|getuigenis/i.test(title)) return 'video';
  if (/\.(mp3|m4a|wav|ogg)($|[?#])/i.test(url)) return 'audio';
  if (/\b(audio|geluidsopnames?|bandopnames?|cassettes?)\b/i.test(title)) return 'audio';
  if (/interview/i.test(title) && INTERVIEW_TAPE.test(text)) return 'audio';
  if (/\.(mp4|mov|avi|webm|m4v)($|[?#])/i.test(url) || /\b(films?|filmopnames?|filmbeelden)\b/i.test(title)) return 'film';
  if (source.type === 'published_genealogy') return 'genealogy';
  if (source.type !== 'monograph') return null;
  return BOOK_TEXT.test(text) || BOOK_URL.test(url) ? 'book' : 'web';
}

/**
 * For reference pages and older genealogies `year` is the year of the subject, not of publication,
 * which would read as a wrong publication date next to a medium badge.
 */
export const getDisplayYear = (source: SourceRecord) => {
  const medium = getSourceMedium(source);
  return medium === 'web' || (medium && (source.year ?? 0) < 1850) ? undefined : source.year;
};

export const isRecording = (medium: SourceMedium | null) =>
  medium === 'video' || medium === 'film' || medium === 'audio';

export const SourceBadge: React.FC<{ source: SourceRecord }> = ({ source }) => {
  const { t } = useLanguage();
  const medium = getSourceMedium(source);
  const { nl, en, cls } = medium ? SOURCE_MEDIUM[medium] : (SOURCE_TYPE[source.type] ?? SOURCE_TYPE.primary_archive);
  const Icon = medium ? SOURCE_MEDIUM[medium].Icon : null;
  // Running time, only when the record states exactly one (a second one may be a scene timestamp).
  const times = isRecording(medium) ? recordText(source.reference).match(/\b(?:\d{1,2}:)?\d{1,2}:\d{2}\b/g) : null;
  return (
    <span
      className={`inline-flex min-w-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${cls}`}
    >
      {Icon && <Icon className="h-3 w-3 shrink-0" />}
      <span className="truncate whitespace-nowrap">{t(nl, en)}</span>
      {times?.length === 1 && <span className="shrink-0 opacity-80">· {times[0]}</span>}
    </span>
  );
};

export const artifactTitle = (artifact: Artifact, lang: Lang) =>
  pickRecordText(lang, artifact.titleNl, artifact.titleEn, artifact.title);

/** Date and one more detail; some archive documents have no date at all. */
const artifactMeta = (artifact: Artifact, detail: string | undefined, lang: Lang) =>
  [artifact.date && formatRecordDate(artifact.date, lang), detail].filter(Boolean).join(' · ');

/** "jaar onzeker / year uncertain" holds both languages. */
export const photoYear = (year: string | number | null | undefined, lang: Lang): string => {
  const raw = String(year ?? '').trim();
  if (!raw) return '';
  const [nl, en] = raw.split(' / ');
  return formatRecordDate(en && !/\d/.test(raw) ? (lang === 'nl' ? nl : en) : raw, lang);
};

const isFamilyDocument = (url: RecordValue): url is string => typeof url === 'string' && url.startsWith('/documents/');
const isFamilyPdf = (url: RecordValue) => isFamilyDocument(url) && /\.pdf$/i.test(url.split(/[?#]/)[0]);

type Preview = { anchor: Box } & (
  | { kind: 'source'; source: SourceRecord }
  | { kind: 'artifact'; artifact: Artifact }
);
type PreviewContent = { kind: 'source'; source: SourceRecord } | { kind: 'artifact'; artifact: Artifact };
type PreviewHandlers = Pick<
  React.HTMLAttributes<HTMLElement>,
  'onMouseMove' | 'onMouseLeave' | 'onFocus' | 'onBlur'
>;

/**
 * First page of a family PDF. Loaded as a blob because the site sends X-Frame-Options: DENY on
 * every response, which would block a direct iframe.
 */
const PdfPreview: React.FC<{ url: string }> = ({ url }) => {
  const { t } = useLanguage();
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    let created: string | null = null;
    fetch(url, { credentials: 'same-origin', signal: ctrl.signal })
      .then((r) => {
        if (!r.ok || !(r.headers.get('content-type') ?? '').includes('pdf')) throw new Error('not a PDF');
        return r.blob();
      })
      .then((b) => {
        if (ctrl.signal.aborted) return;
        created = URL.createObjectURL(b);
        setBlobUrl(created);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setFailed(true);
      });
    return () => {
      ctrl.abort();
      if (created) URL.revokeObjectURL(created);
    };
  }, [url]);

  return (
    <div className="flex h-60 items-center justify-center border-b border-[#ECE8DF] bg-[#F4F2EC] text-[11px] text-[#8C867B]">
      {blobUrl ? (
        <iframe
          src={`${blobUrl}#page=1&toolbar=0&navpanes=0&view=FitH`}
          title={t('Documentvoorbeeld', 'Document preview')}
          tabIndex={-1}
          className="h-full w-full border-0"
        />
      ) : failed ? (
        t('Voorbeeld niet beschikbaar', 'Preview unavailable')
      ) : (
        t('Document laden…', 'Loading document…')
      )}
    </div>
  );
};

const PreviewCard: React.FC<{ preview: Preview }> = ({ preview }) => {
  const { lang, t } = useLanguage();
  if (preview.kind === 'artifact') {
    const { artifact } = preview;
    const summary = pickRecordText(lang, artifact.summaryNl, artifact.summaryEn, artifact.summary);
    return (
      <>
        <div className="flex h-60 items-center justify-center border-b border-[#ECE8DF] bg-[#F4F2EC] p-3">
          <img src={artifact.imageUrl} alt="" decoding="async" className="max-h-full max-w-full object-contain" />
        </div>
        <div className="space-y-1.5 p-4 text-xs">
          <div className="text-[11px] text-[#8C867B]">
            {artifactMeta(artifact, translateArtifactCategory(recordText(artifact.category), lang), lang)}
          </div>
          <div className="text-[13px] leading-snug font-medium">{artifactTitle(artifact, lang)}</div>
          {summary && <p className="line-clamp-4 leading-relaxed text-[#5C5850]">{summary}</p>}
          <div className="border-t border-[#F0EDE6] pt-1.5 text-[11px] text-[#6B665D]">
            {artifact.archiveSource}
          </div>
        </div>
      </>
    );
  }
  const { source } = preview;
  return (
    <>
      {isFamilyPdf(source.url) && (
        <PdfPreview key={source.url} url={source.url!} />
      )}
      <div className="space-y-2 p-4 text-xs">
        <div className="flex items-center justify-between gap-2">
          <SourceBadge source={source} />
          {getDisplayYear(source) && (
            <span className="text-[11px] text-[#8C867B]">{getDisplayYear(source)}</span>
          )}
        </div>
        <div className="text-[13px] leading-snug font-medium">{source.title}</div>
        <dl className="space-y-1.5 border-t border-[#F0EDE6] pt-2 text-[11px] leading-relaxed text-[#5C5850]">
          <div>
            <dt className="text-[#8C867B]">{t('Archiefinstelling', 'Repository')}</dt>
            <dd>{source.repository}</dd>
          </div>
          {source.reference && (
            <div>
              <dt className="text-[#8C867B]">{t('Akte / referentie', 'Record / reference')}</dt>
              <dd className="line-clamp-6 break-words">{source.reference}</dd>
            </div>
          )}
          {source.url && (
            <div>
              <dt className="text-[#8C867B]">{t('Locatie', 'Location')}</dt>
              <dd className="truncate text-[#3B7A82]">{recordText(source.url).replace(/^https?:\/\//, '')}</dd>
            </div>
          )}
        </dl>
      </div>
    </>
  );
};

/** A source card with primary link + optional archived copy stored directly in the app. */
export const SourceCard: React.FC<{
  source: SourceRecord;
  handlers?: PreviewHandlers;
  /** Show the whole reference; for places without the hover preview. */
  fullReference?: boolean;
}> = ({ source, handlers, fullReference }) => {
  const { t } = useLanguage();
  const hasCopy = !!source.archivedCopyUrl && source.archivedCopyUrl !== source.url;
  const cls = 'block rounded-xl border border-[#ECE8DF] bg-[#FAF9F5] p-3 text-left text-xs transition hover:border-[#3B7A82] hover:bg-[#F6F8F6]';
  return (
    <div className={cls} {...handlers}>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <SourceBadge source={source} />
        {getDisplayYear(source) && (
          <span className="text-[10px] font-medium text-[#8C867B]">{getDisplayYear(source)}</span>
        )}
      </div>
      <div className="leading-snug font-medium text-[#1C1A17]">{source.title}</div>
      <div className={`mt-1 text-[11px] break-words text-[#6B665D] ${fullReference ? '' : 'line-clamp-3'}`}>
        {source.repository}
        {source.reference ? ` · ${source.reference}` : ''}
      </div>
      {(source.url || hasCopy) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {source.url && (
            <a
              href={source.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#D5E3E4] bg-white px-3 py-1 text-[11px] max-sm:min-h-10 sm:px-2.5 font-medium whitespace-nowrap text-[#2F666D] transition hover:border-[#3B7A82] hover:bg-[#3B7A82] hover:text-white"
            >
              {isFamilyDocument(source.url) && <FileText className="h-3 w-3" />}
              {/youtube\.com|youtu\.be|vimeo\.com/i.test(source.url)
                ? t('Bekijk video', 'Watch video')
                : isFamilyPdf(source.url)
                ? t('Open pdf-bron', 'Open PDF source')
                : isFamilyDocument(source.url)
                ? t('Open familiedocument', 'Open family document')
                : t('Open broninstelling', 'Open source')}
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
          {hasCopy && (
            <a
              href={source.archivedCopyUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-full border border-[#E2DDD2] bg-white px-3 py-1 text-[11px] max-sm:min-h-10 sm:px-2.5 font-medium whitespace-nowrap text-[#5C5850] transition hover:border-[#1C1A17] hover:bg-[#1C1A17] hover:text-white"
              title={t('Lokaal opgeslagen archiefkopie in de app', 'Archived copy stored in the app')}
            >
              <FileText className="h-3 w-3" />
              {t('Archiefkopie', 'Archived copy')}
            </a>
          )}
        </div>
      )}
    </div>
  );
};

/** Fixed-rhythm placeholder matching SourceCard height while on-demand /api/archive/sources hydrates. */
const SourceCardSkeleton: React.FC = () => (
  <div
    aria-hidden="true"
    className="min-h-[152px] rounded-xl border border-[#ECE8DF] bg-[#FAF9F5] p-3 text-left"
  >
    <div className="mb-1.5 flex items-center justify-between gap-2">
      <div className="h-[19px] w-32 animate-pulse rounded-full bg-[#ECE8DF]" />
      <div className="h-3 w-8 animate-pulse rounded bg-[#ECE8DF]" />
    </div>
    <div className="space-y-1.5 pt-0.5">
      <div className="h-3.5 w-[92%] animate-pulse rounded bg-[#E8E3D8]" />
      <div className="h-3.5 w-[68%] animate-pulse rounded bg-[#E8E3D8]" />
    </div>
    <div className="mt-2 space-y-1.5">
      <div className="h-3 w-[82%] animate-pulse rounded bg-[#EFECE4]" />
      <div className="h-3 w-[56%] animate-pulse rounded bg-[#EFECE4]" />
    </div>
    <div className="mt-2.5 flex items-center gap-1.5">
      <div className="h-[26px] w-28 animate-pulse rounded-full bg-[#E6ECEB] max-sm:h-10" />
    </div>
  </div>
);

export type GalleryPhoto = NonNullable<Person['gallery']>[number];
export const validGallery = (gallery: Person['gallery']) =>
  Array.isArray(gallery) ? gallery.filter((ph) => typeof ph?.url === 'string' && ph.url.trim()) : [];

const areFormerPartners = (a: Person, b: Person) =>
  !!a.formerSpouseIds?.includes(b.id) || !!b.formerSpouseIds?.includes(a.id);
const byBirthYear = (a: Person, b: Person) => (a.birthYear ?? 9999) - (b.birthYear ?? 9999);
/** Half sibling only when both other parents are recorded and differ; otherwise we do not know. */
export const isHalfSibling = (a: Person, b: Person) =>
  (a.fatherId === b.fatherId && !!a.motherId && !!b.motherId && a.motherId !== b.motherId) ||
  (a.motherId === b.motherId && !!a.fatherId && !!b.fatherId && a.fatherId !== b.fatherId);

/** Parents, partners, children and siblings, oldest first. */
export function getImmediateFamily(person: Person, peopleById: Map<string, Person>) {
  const resolve = (ids: Iterable<string | undefined>) =>
    [...new Set(ids)].map((id) => (id ? peopleById.get(id) : undefined)).filter((p): p is Person => !!p);
  const parents = resolve([person.fatherId, person.motherId]);
  const allPartners = resolve([...(person.spouseIds ?? []), ...(person.formerSpouseIds ?? [])]);

  // Parent links are read from both sides: some records only list a child under one parent.
  const childIds = new Set(person.childrenIds ?? []);
  const siblingIds = new Set(parents.flatMap((p) => p.childrenIds ?? []));
  for (const p of peopleById.values()) {
    if (p.fatherId === person.id || p.motherId === person.id) childIds.add(p.id);
    if (
      (person.fatherId && p.fatherId === person.fatherId) ||
      (person.motherId && p.motherId === person.motherId)
    ) {
      siblingIds.add(p.id);
    }
  }
  siblingIds.delete(person.id);
  return {
    parents,
    partners: allPartners.filter((p) => !areFormerPartners(person, p)),
    formerPartners: allPartners.filter((p) => areFormerPartners(person, p)),
    children: resolve(childIds).sort(byBirthYear),
    siblings: resolve(siblingIds).sort(byBirthYear),
  };
}

export const photoCaption = (photo: GalleryPhoto, lang: Lang) =>
  pickRecordText(lang, photo.captionNl, photo.captionEn, photo.caption);

const PHOTO_ZOOM = 2;
const SWIPE_THRESHOLD = 45;
const CENTERED = { x: 0, y: 0 };

/** Fullscreen photo carousel: swipe, arrow keys or thumbnails to browse, tap to zoom, drag to pan. */
export const PhotoModal: React.FC<{
  photos: GalleryPhoto[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
}> = ({ photos, index, onIndex, onClose }) => {
  const { lang, t } = useLanguage();
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const activeThumbRef = useRef<HTMLButtonElement | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const panStartRef = useRef<{ x: number; y: number } | null>(null);
  const pannedRef = useRef(false);
  const suppressClickUntilRef = useRef(0);
  const [zoomed, setZoomed] = useState(false);
  const [offset, setOffset] = useState(CENTERED);
  const [dragging, setDragging] = useState(false);
  const photo = photos[index];
  const caption = photoCaption(photo, lang);
  const hasPrev = index > 0;
  const hasNext = index < photos.length - 1;

  const resetView = () => {
    setZoomed(false);
    setOffset(CENTERED);
    setDragging(false);
  };
  const go = (i: number) => {
    if (i < 0 || i >= photos.length || i === index) return;
    resetView();
    onIndex(i);
  };

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => opener?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!['Escape', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      const top = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
      if (top && !stageRef.current?.closest('[role="dialog"]')?.contains(top)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape' && e.repeat) return;
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') go(index - 1);
      if (e.key === 'ArrowRight') go(index + 1);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [index, photos.length, onIndex, onClose]);

  // Preload the neighbours, so a swipe shows the next photo at once.
  useEffect(() => {
    activeThumbRef.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
    [photos[index - 1], photos[index + 1]].forEach((ph) => {
      if (ph) new Image().src = ph.url;
    });
  }, [index, photos]);

  /** Keeps the zoomed photo from being dragged out of view. */
  const clampPan = (x: number, y: number) => {
    const img = imgRef.current;
    const stage = stageRef.current;
    if (!img || !stage) return CENTERED;
    const maxX = Math.max(0, (img.offsetWidth * PHOTO_ZOOM - stage.clientWidth) / 2);
    const maxY = Math.max(0, (img.offsetHeight * PHOTO_ZOOM - stage.clientHeight) / 2);
    return { x: Math.min(maxX, Math.max(-maxX, x)), y: Math.min(maxY, Math.max(-maxY, y)) };
  };

  /** Zooms toward the tapped point, or toward the centre when used from the top bar. */
  const toggleZoom = (point?: { x: number; y: number }) => {
    if (zoomed) {
      resetView();
      return;
    }
    const r = imgRef.current?.getBoundingClientRect();
    setOffset(r && point ? clampPan(r.left + r.width / 2 - point.x, r.top + r.height / 2 - point.y) : CENTERED);
    setZoomed(true);
  };

  const onTouchStart = (e: React.TouchEvent) => {
    const swipeable = !zoomed && photos.length > 1 && e.touches.length === 1;
    touchStartRef.current = swipeable ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
    if (!zoomed) resetView();
  };
  const onTouchMove = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    if (!start) return;
    const dx = e.touches[0].clientX - start.x;
    const dy = e.touches[0].clientY - start.y;
    if (Math.hypot(dx, dy) > 8) {
      pannedRef.current = true;
      suppressClickUntilRef.current = Date.now() + 450;
    }
    const atEnd = dx > 0 ? !hasPrev : !hasNext;
    setDragging(true);
    setOffset({ x: Math.abs(dx) > Math.abs(dy) ? dx * (atEnd ? 0.25 : 1) : 0, y: 0 });
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    resetView();
    if (Math.abs(dx) >= SWIPE_THRESHOLD && Math.abs(dx) > Math.abs(dy)) {
      pannedRef.current = true;
      suppressClickUntilRef.current = Date.now() + 450;
      go(dx > 0 ? index - 1 : index + 1);
    }
  };
  const onTouchCancel = () => {
    if (touchStartRef.current) resetView();
    touchStartRef.current = null;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (!e.isPrimary) return;
    pannedRef.current = false;
    if (!zoomed || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    panStartRef.current = { x: e.clientX - offset.x, y: e.clientY - offset.y };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const start = panStartRef.current;
    if (!start || !e.isPrimary) return;
    const x = e.clientX - start.x;
    const y = e.clientY - start.y;
    // A few pixels of jitter still count as a tap.
    if (!pannedRef.current && Math.hypot(x - offset.x, y - offset.y) < 6) return;
    pannedRef.current = true;
    setDragging(true);
    setOffset(clampPan(x, y));
  };
  const onPointerEnd = () => {
    if (!panStartRef.current) return;
    panStartRef.current = null;
    setDragging(false);
  };

  const barCls =
    'flex h-11 items-center justify-center rounded-full bg-white/10 text-[#F5F2EA] transition hover:bg-white/25';
  const navCls =
    'absolute top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-[#F5F2EA] ring-1 ring-white/15 backdrop-blur-md transition hover:bg-black/80 hover:ring-white/40 disabled:opacity-30';
  const ZoomIcon = zoomed ? ZoomOut : ZoomIn;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={caption}
      className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#141210]/96 text-[#F5F2EA] select-none"
      onClick={onClose}
    >
      <div className="flex shrink-0 items-center justify-between px-3 py-3 text-xs text-[#B9B2A4] sm:px-6 sm:py-4">
        <span className="pl-2 tabular-nums sm:pl-0">
          {index + 1} / {photos.length}
        </span>
        <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
          <button
            onClick={() => toggleZoom()}
            className={`${barCls} gap-1.5 px-3.5 text-xs font-medium tabular-nums`}
            aria-label={zoomed ? t('Zoom uit', 'Zoom out') : t('Zoom in', 'Zoom in')}
          >
            <ZoomIcon className="h-4 w-4" />
            {zoomed ? '2×' : '1×'}
          </button>
          <button ref={closeRef} onClick={onClose} className={`${barCls} w-11`} aria-label={t('Sluit foto', 'Close photo')}>
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div
        ref={stageRef}
        className="relative flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden px-4 sm:px-20"
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchCancel}
      >
        <img
          key={photo.url}
          ref={imgRef}
          src={photo.url}
          alt={caption}
          decoding="async"
          draggable={false}
          onClick={(e) => {
            e.stopPropagation();
            if (Date.now() < suppressClickUntilRef.current) return;
            if (!pannedRef.current) toggleZoom({ x: e.clientX, y: e.clientY });
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoomed ? PHOTO_ZOOM : 1})` }}
          className={`max-h-full max-w-full rounded-sm object-contain ${
            dragging
              ? 'cursor-grabbing'
              : `transition-transform duration-200 ease-out motion-reduce:transition-none ${
                  zoomed ? 'cursor-zoom-out' : 'cursor-zoom-in'
                }`
          }`}
        />
        {photos.length > 1 && (
          <div onClick={(e) => e.stopPropagation()}>
            <button
              onClick={() => go(index - 1)}
              disabled={!hasPrev}
              className={`${navCls} left-3 sm:left-6`}
              aria-label={t('Vorige foto', 'Previous photo')}
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button
              onClick={() => go(index + 1)}
              disabled={!hasNext}
              className={`${navCls} right-3 sm:right-6`}
              aria-label={t('Volgende foto', 'Next photo')}
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>
        )}
      </div>
      <div
        className="shrink-0 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto max-h-[20vh] w-full max-w-2xl overflow-y-auto px-6 text-center">
          <p className="font-serif-editorial text-base leading-snug sm:text-lg">{caption}</p>
          {(photo.year || photo.source) && (
            <p className="mt-1.5 text-xs text-[#B9B2A4]">{[photo.year && photoYear(photo.year, lang), photo.source].filter(Boolean).join(' · ')}</p>
          )}
        </div>
        {photos.length > 1 && (
          <div className="mx-auto mt-3 flex w-max max-w-full gap-2 overflow-x-auto px-4 py-1">
            {photos.map((ph, i) => (
              <button
                key={ph.url}
                ref={i === index ? activeThumbRef : undefined}
                onClick={() => go(i)}
                aria-label={`${t('Foto', 'Photo')} ${i + 1}: ${photoCaption(ph, lang)}`}
                aria-current={i === index}
                className={`h-12 w-12 shrink-0 overflow-hidden rounded-md transition ${
                  i === index ? 'ring-2 ring-[#F5F2EA]' : 'opacity-50 hover:opacity-90'
                }`}
              >
                <img src={ph.url} alt="" loading="lazy" decoding="async" draggable={false} className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};

const PhotoGallery: React.FC<{
  photos: GalleryPhoto[];
  onOpen: (url: string) => void;
  onFail: (url: string) => void;
}> = ({ photos, onOpen, onFail }) => {
  const { lang, t } = useLanguage();
  if (photos.length === 0) return null;
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h3 className="font-serif-editorial text-lg text-[#1C1A17]">
          {t("Foto's & levensmomenten", 'Photos & life moments')}
        </h3>
        <span className="shrink-0 text-xs text-[#7B756A]">
          {photos.length} {photos.length === 1 ? t('foto', 'photo') : t("foto's", 'photos')}
        </span>
      </div>
      <div className="-mx-6 flex snap-x scroll-px-6 items-start gap-3 overflow-x-auto px-6 pb-3">
        {photos.map((ph) => (
          <button
            key={ph.url}
            onClick={() => onOpen(ph.url)}
            className="group w-36 shrink-0 snap-start text-left"
            title={photoCaption(ph, lang)}
          >
            <div className="card-shadow overflow-hidden rounded-sm bg-white p-1.5">
              <img
                src={ph.url}
                alt={photoCaption(ph, lang)}
                loading="lazy"
                decoding="async"
                onError={() => onFail(ph.url)}
                className="h-28 w-full bg-[#F4F2EC] object-cover transition duration-300 group-hover:scale-[1.03]"
              />
            </div>
            <div className="mt-1.5 line-clamp-2 font-serif-editorial text-[12.5px] leading-snug text-[#3D3A34] italic">
              {photoCaption(ph, lang)}
            </div>
            {ph.year && <div className="mt-0.5 text-[10px] text-[#8C867B]">{photoYear(ph.year, lang)}</div>}
          </button>
        ))}
      </div>
    </div>
  );
};

const HEADER_BUTTON =
  'flex h-11 w-11 items-center justify-center rounded-full transition hover:bg-[#F2F0E9] sm:h-8 sm:w-8';

interface PersonDrawerProps {
  person: Person;
  rootId: string;
  peopleById: Map<string, Person>;
  artifactsById: Map<string, Artifact>;
  sourcesById: Map<string, SourceRecord>;
  sourcesDeferred?: boolean;
  /** All archive events. Many people list their events by id only; without this those stay hidden. */
  events?: LifeEvent[];
  onClose: () => void;
  onSelectPerson: (id: string) => void;
  onShowInTree: (id: string) => void;
  onSetAsRoot: (id: string) => void;
  onPlayFilm?: (id: string) => void;
  /** `list` is the set to step through in the lightbox; omitted when the artifact is not in it. */
  onOpenArtifact: (artifactId: string, list?: Artifact[]) => void;
  /** Shows the expand button when set. */
  onExpandFullPage?: (id: string) => void;
  /** Replaces the built-in copy to clipboard. */
  onCopyShareUrl?: (id: string) => void;
}

export const PersonDrawer: React.FC<PersonDrawerProps> = ({
  person,
  rootId,
  peopleById,
  artifactsById,
  sourcesById,
  sourcesDeferred = true,
  events,
  onClose,
  onSelectPerson,
  onShowInTree,
  onSetAsRoot,
  onPlayFilm,
  onOpenArtifact,
  onExpandFullPage,
  onCopyShareUrl,
}) => {
  const { lang, t } = useLanguage();
  const { copy, copied, failed } = useCopyShareUrl(person.id, onCopyShareUrl);
  const [tab, setTab] = useState<'story' | 'family' | 'sources' | 'notes'>('story');
  const [showPaths, setShowPaths] = useState(false);
  const [showValidation, setShowValidation] = useState(false);

  const copyLabel = copied
    ? t('Link gekopieerd', 'Link copied')
    : failed
    ? t('Kopiëren mislukt', 'Copy failed')
    : t('Kopieer deelbare link', 'Copy shareable link');
  const { branches } = useArchiveConfig();
  const rootPerson = peopleById.get(rootId);
  const relation = useMemo(
    () => describeRelationToRoot(rootId, person.id, peopleById, lang, branches),
    [rootId, person.id, peopleById, lang, branches]
  );
  const isFormerOfRoot = !!rootPerson && areFormerPartners(rootPerson, person);

  const pathsToRoot = useMemo(
    () => findAllAncestralPaths(rootId, person.id, peopleById, 18),
    [rootId, person.id, peopleById]
  );

  const linkedArtifacts = useMemo(
    () => (person.artifactIds ?? []).map((id) => artifactsById.get(id)).filter((a): a is Artifact => !!a),
    [person.artifactIds, artifactsById]
  );

  const linkedSources = useMemo(
    () => getLinkedSources(person, sourcesById),
    [person, sourcesById]
  );

  const expectedSourceCount = useMemo(
    () => new Set(person.sourceIds ?? []).size,
    [person.sourceIds]
  );
  // Some records may already be cached from a related person's dossier.
  const missingSources = sourcesDeferred && linkedSources.length < expectedSourceCount;
  const [timedOutPerson, setTimedOutPerson] = useState<string | null>(null);
  useEffect(() => {
    setTimedOutPerson(null);
    if (!missingSources) return;
    const timer = window.setTimeout(() => setTimedOutPerson(person.id), 4000);
    return () => window.clearTimeout(timer);
  }, [person.id, missingSources]);
  const isLoadingSources = missingSources && timedOutPerson !== person.id;
  const displaySourceCount = isLoadingSources ? expectedSourceCount : linkedSources.length;

  const { parents, partners, formerPartners, children, siblings } = useMemo(
    () => getImmediateFamily(person, peopleById),
    [person, peopleById]
  );

  const lifeEvents = useMemo(() => {
    const raw = (person.events ?? []) as (LifeEvent | string)[];
    const byId = raw.some((e) => typeof e === 'string') ? new Map((events ?? []).map((e) => [e.id, e])) : undefined;
    const seen = new Set<string>();
    const when = (e: LifeEvent) => {
      const iso = recordText(e.date).match(/(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/);
      return `${e.year ?? iso?.[1] ?? 9999}-${iso?.[2] ?? '00'}-${iso?.[3] ?? '00'}`;
    };
    // Oldest first; the same event recorded twice shows once.
    return raw
      .map((e) => (typeof e === 'string' ? byId?.get(e) : e))
      .filter((e): e is LifeEvent => !!e)
      .sort((a, b) => Number(isGenerated(a)) - Number(isGenerated(b)))
      .filter((e) => {
        const vital = e.type === 'Birth' || e.type === 'Death';
        const key = `${e.date ?? e.year}|${vital ? e.type : eventTitle(e, lang)}`;
        return !seen.has(key) && !!seen.add(key);
      })
      .sort((a, b) => when(a).localeCompare(when(b)));
  }, [person.events, events, lang]);

  const name = personName(person, lang);
  const datedPerson = withTextDates(person);
  const lifespan = formatLifespanWithAge(datedPerson, lang);
  const age = formatDynamicAge(datedPerson, new Date(), lang);
  const recordings = linkedSources.filter((s) => isRecording(getSourceMedium(s)));
  const books = linkedSources.filter((s) => ['book', 'genealogy'].includes(getSourceMedium(s) ?? ''));
  const sourceGroups = [
    { title: 'Film, video & audio', sources: recordings },
    { title: t('Boeken & gepubliceerde genealogieën', 'Books & published genealogies'), sources: books },
    {
      title: t('Archief- & schriftelijke bronnen', 'Archival & written sources'),
      sources: linkedSources.filter((s) => !recordings.includes(s) && !books.includes(s)),
    },
  ].filter((g) => g.sources.length > 0);

  // Portrait first; a gallery entry with the same url replaces it, since that one has a real caption.
  const [failedUrls, setFailedUrls] = useState<string[]>([]);
  const markFailed = (url: string) => setFailedUrls((urls) => (urls.includes(url) ? urls : [...urls, url]));
  const gallery = useMemo(() => validGallery(person.gallery), [person.gallery]);
  const photos = useMemo(() => {
    const prov = person.portraitProvenance;
    const portrait: GalleryPhoto[] = person.portrait
      ? [
          {
            url: person.portrait,
            caption: person.displayName,
            captionNl: prov ? prov.sourceNl : `Portret van ${personName(person, 'nl')}`,
            captionEn: prov ? prov.sourceEn : `Portrait of ${personName(person, 'en')}`,
            year: prov?.year ? String(prov.year) : undefined,
            source: prov ? (lang === 'nl' ? prov.basisNl : prov.basisEn) : undefined,
          },
        ]
      : [];
    const byUrl = new Map([...portrait, ...gallery].map((ph) => [ph.url, ph]));
    return [...byUrl.values()].filter((ph) => !failedUrls.includes(ph.url));
  }, [person, gallery, failedUrls, lang]);
  const galleryPhotos = photos.filter((ph) => gallery.some((g) => g.url === ph.url));
  const hasPortrait = !!person.portrait && !failedUrls.includes(person.portrait);
  const [openPhotoUrl, setOpenPhotoUrl] = useState<string | null>(null);
  const openPhotoIdx = photos.findIndex((ph) => ph.url === openPhotoUrl);

  const bodyRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (openPhotoIdx >= 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !bodyRef.current) return;
      // Check inside the drawer itself, which sits right of centre on desktop.
      const rect = bodyRef.current.getBoundingClientRect();
      const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      if (top && !bodyRef.current.contains(top)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [openPhotoIdx, onClose]);
  const tabContentRef = useRef<HTMLDivElement | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const previewTimer = useRef<number | undefined>(undefined);
  const previewTarget = useRef<HTMLElement | null>(null);
  const hidePreview = () => {
    window.clearTimeout(previewTimer.current);
    previewTarget.current = null;
    setPreview(null);
  };
  useEffect(() => {
    hidePreview();
    bodyRef.current?.scrollTo(0, 0);
    return () => window.clearTimeout(previewTimer.current);
  }, [person.id]);
  // A new tab starts at its first line, with the tab bar still in place when the header had scrolled away.
  useEffect(() => {
    hidePreview();
    const body = bodyRef.current;
    const content = tabContentRef.current;
    if (!body || !content) return;
    const tabBar = content.previousElementSibling as HTMLElement | null;
    body.scrollTop = Math.min(body.scrollTop, content.offsetTop - (tabBar?.offsetHeight ?? 0));
  }, [tab]);

  const previewHandlers = (content: PreviewContent): PreviewHandlers => {
    const show = (el: HTMLElement) => {
      // A tap also fires mousemove but never mouseleave, which would leave the preview stuck.
      if (typeof window !== 'undefined' && window.innerWidth < 768) return;
      if (window.matchMedia('(hover: none)').matches) return;
      if (previewTarget.current === el) return;
      previewTarget.current = el;
      const r = el.getBoundingClientRect();
      // Align with the drawer edge, so the preview sits beside the drawer and not on top of it.
      const left = Math.min(r.left, (el.closest('aside')?.getBoundingClientRect().left ?? r.left) + 4);
      const anchor = { left, top: r.top, right: r.right, bottom: r.bottom };
      window.clearTimeout(previewTimer.current);
      previewTimer.current = window.setTimeout(() => setPreview({ ...content, anchor }), 120);
    };
    return {
      // Move rather than enter: scrolling hides the preview while the cursor stays on the card.
      onMouseMove: (e) => show(e.currentTarget),
      onMouseLeave: hidePreview,
      onFocus: (e) => {
        if (e.currentTarget.matches(':focus-visible')) show(e.currentTarget);
      },
      onBlur: hidePreview,
    };
  };

  const openArtifact = (id: string) => {
    hidePreview();
    onOpenArtifact(id, linkedArtifacts.some((a) => a.id === id) ? linkedArtifacts : undefined);
  };

  // On phones the drawer covers the whole screen, so the tree is only visible once it closes.
  const revealTree = (action: (id: string) => void, id: string) => {
    action(id);
    if (window.innerWidth < 640) onClose();
  };

  return (
    <aside className="drawer-shadow fixed inset-0 z-30 flex flex-col overflow-hidden bg-white sm:inset-auto sm:top-4 sm:right-4 sm:bottom-4 sm:w-[430px] sm:rounded-2xl">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-3 px-6 pt-3 pb-1">
        <span
          className="min-w-0 truncate text-[11px] whitespace-nowrap text-[#6B665D]"
          title={getBranchLabel(person.branch, lang, branches)}
        >
          {getBranchLabel(person.branch, lang, branches)}
        </span>
        <div className="-mr-3 flex shrink-0 items-center sm:-mr-2">
          <button
            onClick={copy}
            className={`${HEADER_BUTTON} ${copied ? 'text-[#2E6254]' : failed ? 'text-[#A3583B]' : 'text-[#6B665D] hover:text-[#1C1A17]'}`}
            title={copyLabel}
            aria-label={copyLabel}
          >
            {copied ? (
              <Check className="h-5 w-5 sm:h-4 sm:w-4" />
            ) : failed ? (
              <TriangleAlert className="h-5 w-5 sm:h-4 sm:w-4" />
            ) : (
              <Link2 className="h-5 w-5 sm:h-4 sm:w-4" />
            )}
          </button>
          <span role="status" className="sr-only">
            {copied || failed ? copyLabel : ''}
          </span>
          {onExpandFullPage && (
            <button
              onClick={() => onExpandFullPage(person.id)}
              className={`${HEADER_BUTTON} text-[#6B665D] hover:text-[#1C1A17]`}
              title={t('Open als volledige pagina', 'Expand to full page')}
              aria-label={t('Open als volledige pagina', 'Expand to full page')}
            >
              <Maximize2 className="h-[18px] w-[18px] sm:h-3.5 sm:w-3.5" />
            </button>
          )}
          <button
            onClick={onClose}
            className={`${HEADER_BUTTON} text-[#6B665D] hover:text-[#1C1A17]`}
            title={t('Sluit paneel', 'Close panel')}
            aria-label={t('Sluit paneel', 'Close panel')}
          >
            <X className="h-5 w-5 sm:h-4 sm:w-4" />
          </button>
        </div>
      </div>

      {/* Everything below the top bar scrolls, so a phone keeps room to read; the tabs stay in reach.
          The content has the drawer's own width, so a scrollbar never pushes it off the header's margins. */}
      <div
        ref={bodyRef}
        className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain"
        onScroll={hidePreview}
      >
        <div className="w-screen sm:w-[430px]">
          <div className="px-6 pt-1 pb-4">
            <div className="flex items-start gap-4">
              {hasPortrait ? (
                <button
                  onClick={() => setOpenPhotoUrl(person.portrait!)}
                  className="group relative shrink-0 rounded-full ring-1 ring-[#E4E0D5] ring-offset-2 transition hover:ring-[#1C1A17]"
                  aria-label={t(`Bekijk foto's van ${name}`, `View photos of ${name}`)}
                >
                  <PersonAvatar person={person} className="h-16 w-16" onImageError={() => markFailed(person.portrait!)} />
                  <span className="absolute -right-1 -bottom-1 flex h-6 w-6 items-center justify-center rounded-full border border-[#EAE5DA] bg-white text-[#5C5850] transition group-hover:text-[#1C1A17]">
                    <Images className="h-3 w-3" />
                  </span>
                </button>
              ) : (
                <PersonAvatar person={person} className="h-16 w-16" textClassName="font-serif-display text-2xl" />
              )}
              <div className="min-w-0 flex-1">
                <h2 className="font-serif-editorial text-2xl leading-tight font-normal break-words text-[#1C1A17]">
                  {name}
                </h2>
                <p className="mt-0.5 text-[12px] text-[#6B665D]">
                  {isFormerOfRoot
                    ? t('Voormalig partner (gescheiden)', 'Former spouse (divorced)')
                    : relation}
                  {lifespan ? (
                    <>
                      {' · '}
                      <span className="whitespace-nowrap">{lifespan}</span>
                    </>
                  ) : null}
                </p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <VerificationBadge person={person} sources={linkedSources} />
            </div>
            {hasPortrait && person.portraitProvenance && (
              <div className="mt-2.5">
                <PortraitProvenanceNote provenance={person.portraitProvenance} />
              </div>
            )}
          </div>

          {/* Primary action pills — 2-col grid on phones (zero truncation), compact row on sm+ */}
          <div className="grid grid-cols-2 gap-1.5 px-6 pb-4 sm:flex sm:items-center">
            {onPlayFilm && (
              <button
                onClick={() => onPlayFilm(person.id)}
                title={t('Bekijk levensfilm', 'Watch life story film')}
                aria-label={t('Bekijk levensfilm', 'Watch life story film')}
                className="flex min-w-0 flex-1 max-sm:col-span-2 items-center justify-center gap-1.5 rounded-full bg-[#1F514C] px-3 py-2 text-[12px] max-sm:min-h-10 font-semibold whitespace-nowrap text-white shadow-sm transition hover:bg-[#163D39]"
              >
                <Play className="h-3.5 w-3.5 shrink-0 fill-current" />
                <span className="truncate">{t('Levensfilm', 'Life film')}</span>
              </button>
            )}
            <button
              onClick={() => revealTree(onShowInTree, person.id)}
              title={t('Toon in boom', 'Show in tree')}
              className="flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full border border-[#E5E1D7] bg-[#F6F4EE] px-3 py-2 text-[12px] max-sm:min-h-10 font-medium whitespace-nowrap text-[#2A2722] transition hover:bg-[#ECE8DE]"
            >
              <GitBranch className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{t('Toon in boom', 'Show in tree')}</span>
            </button>
            <button
              onClick={() => revealTree(onSetAsRoot, person.id)}
              title={t('Als startpunt', 'Set as root')}
              className="flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full border border-[#E5E1D7] bg-[#F6F4EE] px-3 py-2 text-[12px] max-sm:min-h-10 font-medium whitespace-nowrap text-[#2A2722] transition hover:bg-[#ECE8DE]"
            >
              <Crosshair className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{t('Als startpunt', 'Set as root')}</span>
            </button>
          </div>

          {/* 4 Tabs */}
          <div className="sticky top-0 z-10 grid grid-cols-[1fr_1fr_1.35fr_1fr] gap-1 border-b border-[#ECE9E0] bg-white px-6 pt-1 pb-3">
            {([
              ['story', t('Verhaal', 'Story')],
              ['family', t('Familie', 'Family')],
              ['sources', t('Bronnen', 'Sources')],
              ['notes', t('Notities', 'Notes')],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                aria-pressed={tab === key}
                className={`rounded-full py-2 text-[12px] font-medium whitespace-nowrap transition max-sm:min-h-10 sm:py-1.5 ${
                  tab === key
                    ? 'bg-[#FFFFFF] text-[#1C1A17] shadow-sm ring-1 ring-[#E4E0D5]'
                    : 'text-[#757067] hover:text-[#1C1A17]'
                }`}
              >
                {label}
                {key === 'sources' && displaySourceCount > 0 ? ` (${displaySourceCount})` : ''}
              </button>
            ))}
          </div>

          {/* Tab content; the bottom padding lets the last card clear the floating chat button. */}
          <div
            ref={tabContentRef}
            className="px-6 pt-4 pb-[calc(7.5rem+env(safe-area-inset-bottom))] sm:pb-28"
          >
            {tab === 'story' && (
              <div className="space-y-5">
                {/* Family paths banner */}
                {pathsToRoot.length > 0 && person.id !== rootId && (
                  <div className="rounded-xl bg-[#F4F2EC] p-3">
                    <button
                      onClick={() => setShowPaths((v) => !v)}
                      aria-expanded={showPaths}
                      className="-m-3 flex w-[calc(100%+1.5rem)] items-center justify-between p-3 text-left text-xs font-medium text-[#3D3A34] max-sm:min-h-11"
                    >
                      <span>
                        {pathsToRoot.length}{' '}
                        {pathsToRoot.length === 1
                          ? t('familielijn naar', 'family path to')
                          : t('familielijnen naar', 'family paths to')}{' '}
                        {recordText(rootPerson?.firstName).trim().split(/\s+/)[0] || t('startpunt', 'root')}
                      </span>
                      <ChevronRight
                        className={`h-3.5 w-3.5 transition-transform ${showPaths ? 'rotate-90' : ''}`}
                      />
                    </button>
                    {showPaths && (
                      <div className="mt-3 space-y-2 border-t border-[#E6E2D8] pt-2.5">
                        {pathsToRoot.slice(0, 4).map((path, i) => (
                          <div key={i} className="flex flex-wrap items-center gap-1 text-[11px] text-[#5C5850]">
                            {path.map((pid, idx) => {
                              const pp = peopleById.get(pid);
                              return (
                                <React.Fragment key={`${pid}-${idx}`}>
                                  <button
                                    onClick={() => onSelectPerson(pid)}
                                    className="max-w-full max-sm:min-h-10 max-sm:min-w-10 truncate rounded px-1 py-0.5 whitespace-nowrap hover:bg-white hover:text-[#1C1A17]"
                                  >
                                    {pp ? personName(pp, lang) : pid}
                                  </button>
                                  {idx < path.length - 1 && <span className="text-[#ABA599]">→</span>}
                                </React.Fragment>
                              );
                            })}
                          </div>
                        ))}
                        {pathsToRoot.length > 4 && (
                          <p className="px-1 text-[11px] text-[#7B756A]">
                            {t(`en nog ${pathsToRoot.length - 4}`, `and ${pathsToRoot.length - 4} more`)}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Quick Facts Grid */}
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  {(person.birthDate || person.birthPlace) && (
                    <div className="rounded-lg border border-[#EFECE4] bg-[#FAF9F5] p-2.5">
                      <div className="text-[10px] tracking-wider text-[#8C867B] uppercase">{t('Geboren', 'Born')}</div>
                      <div className="mt-0.5 font-medium text-[#1C1A17]">{person.birthDate ? formatRecordDate(person.birthDate, lang) : person.birthYear || '—'}</div>
                      {person.birthPlace && (
                        <div className="mt-0.5 text-[11px] break-words text-[#6B665D]">{localizePlace(person.birthPlace, lang)}</div>
                      )}
                    </div>
                  )}
                  {person.isLiving && age && (
                    <div className="rounded-lg border border-[#EFECE4] bg-[#FAF9F5] p-2.5">
                      <div className="text-[10px] tracking-wider text-[#8C867B] uppercase">{t('Leeftijd', 'Age')}</div>
                      <div className="mt-0.5 font-medium text-[#1C1A17]">{age}</div>
                      <div className="mt-0.5 text-[11px] text-[#6B665D]">
                        {t('Berekend uit geboortedatum', 'Calculated from birth date')}
                      </div>
                    </div>
                  )}
                  {!person.isLiving && (person.deathDate || person.deathPlace) && (
                    <div className="rounded-lg border border-[#EFECE4] bg-[#FAF9F5] p-2.5">
                      <div className="text-[10px] tracking-wider text-[#8C867B] uppercase">{t('Overleden', 'Died')}</div>
                      <div className="mt-0.5 font-medium text-[#1C1A17]">
                        {person.deathDate ? formatRecordDate(person.deathDate, lang) : person.deathYear || '—'}
                        {' '}
                        {age && (
                          <span className="whitespace-nowrap">({age})</span>
                        )}
                      </div>
                      {person.deathPlace && (
                        <div className="mt-0.5 text-[11px] break-words text-[#6B665D]">{localizePlace(person.deathPlace, lang)}</div>
                      )}
                    </div>
                  )}
                  {(person.occupationNl || person.occupationEn || person.occupation) && (
                    <div className="col-span-2 rounded-lg border border-[#EFECE4] bg-[#FAF9F5] p-2.5">
                      <div className="text-[10px] tracking-wider text-[#8C867B] uppercase">
                        {t('Beroep & rol', 'Occupation & Role')}
                      </div>
                      <div className="mt-0.5 font-medium break-words text-[#1C1A17]">
                        {pickRecordText(lang, person.occupationNl, person.occupationEn, person.occupation)}
                      </div>
                    </div>
                  )}
                </div>

                {/* Narrative Biography (bilingual NL/EN) */}
                {(person.bioNl || person.bioEn || person.bio) && (
                  <div className="space-y-3 text-[14px] leading-relaxed break-words text-[#2F2C27]">
                    {toParagraphs(pickRecordText(lang, person.bioNl, person.bioEn, person.bio)).map((p, i) => (
                      <p key={i}>{p}</p>
                    ))}
                  </div>
                )}

                {/* Discoverable Full-Page CTA directly below the biography */}
                {onExpandFullPage && (
                  <button
                    onClick={() => onExpandFullPage(person.id)}
                    className="group flex w-full items-center justify-between gap-2 rounded-xl border border-[#D8E3DF] bg-[#F4F8F6] px-3.5 py-2.5 text-left text-[12px] max-sm:min-h-11 font-medium text-[#1F514C] transition hover:border-[#265D5A] hover:bg-[#E9F2EE]"
                  >
                    <span className="flex items-center gap-2">
                      <BookOpen className="h-3.5 w-3.5 shrink-0 text-[#265D5A]" />
                      <span>{t('Lees het hele verhaal', 'Read full life story')}</span>
                    </span>
                    <span aria-hidden="true" className="text-sm leading-none transition-transform group-hover:translate-x-0.5">
                      →
                    </span>
                  </button>
                )}

                {/* Qualitative Confidence Card */}
                {person.verificationDetails && (() => {
                  const { warningsNl, warningsEn } = person.verificationDetails;
                  const warnings = lang === 'nl' ? warningsNl ?? warningsEn : warningsEn ?? warningsNl;
                  const conf = getConfidenceCategory(person.verificationDetails.score, lang);
                  return (
                  <div className="rounded-xl border border-[#E9E5DB] bg-[#FAF9F5] p-3 text-xs">
                    <button
                      onClick={() => setShowValidation((v) => !v)}
                      aria-expanded={showValidation}
                      className="-mx-3 -mt-3 flex w-[calc(100%+1.5rem)] items-center justify-between gap-2 px-3 pt-3 pb-2 text-left max-sm:min-h-11"
                    >
                      <div className="flex items-center gap-2">
                        <ShieldCheck className={`h-4 w-4 ${conf.textCls}`} />
                        <span className="font-semibold text-[#1C1A17]">
                          {t('Zekerheid', 'Confidence')}:{' '}
                          <span className={conf.textCls}>{conf.label}</span>
                        </span>
                      </div>
                      <ChevronRight
                        className={`h-3.5 w-3.5 text-[#8C867B] transition-transform ${showValidation ? 'rotate-90' : ''}`}
                      />
                    </button>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E8E4DA]">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: conf.barWidth,
                          backgroundColor: conf.barColor,
                        }}
                      />
                    </div>
                    {showValidation && (
                      <div className="mt-2.5 space-y-2 border-t border-[#ECE8DF] pt-2.5 text-[11px] text-[#5C5850]">
                        <p className="leading-relaxed">
                          {lang === 'nl'
                            ? person.verificationDetails.summaryNl
                            : person.verificationDetails.summaryEn}
                        </p>
                        <ul className="space-y-1">
                          {(person.verificationDetails.factors ?? []).map((f, idx) => (
                            <li key={idx} className="flex items-start gap-1.5">
                              {f.passed ? (
                                <Check className="mt-0.5 h-3 w-3 shrink-0 text-[#2E6254]" />
                              ) : (
                                <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0 text-[#8C4E3C]" />
                              )}
                              <span>{lang === 'nl' ? f.labelNl : f.labelEn}</span>
                            </li>
                          ))}
                        </ul>
                        {warnings && warnings.length > 0 && (
                          <div className="rounded-lg bg-[#F7ECE8] p-2 text-[#7A3A28]">
                            {warnings.map((w, i) => (
                              <div key={i} className="flex items-start gap-1.5">
                                <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
                                <span>{w}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  );
                })()}

                <PhotoGallery photos={galleryPhotos} onOpen={setOpenPhotoUrl} onFail={markFailed} />

                {/* Artifacts Horizontal Strip */}
                {linkedArtifacts.length > 0 && (
                  <div>
                    <div className="mb-2 flex items-center justify-between">
                      <h3 className="font-serif-editorial text-lg text-[#1C1A17]">{t('Archiefstukken', 'Artifacts')}</h3>
                      <span className="text-xs text-[#7B756A]">
                        {linkedArtifacts.length}{' '}
                        {linkedArtifacts.length === 1 ? 'document' : t('documenten', 'documents')}
                      </span>
                    </div>
                    <div className="flex gap-2.5 overflow-x-auto pb-2">
                      {linkedArtifacts.map((art) => (
                        <button
                          key={art.id}
                          onClick={() => openArtifact(art.id)}
                          className="group relative h-24 w-24 shrink-0 overflow-hidden rounded-lg border border-[#E5E1D7] bg-[#F4F2EC] transition hover:border-[#1C1A17]"
                          {...previewHandlers({ kind: 'artifact', artifact: art })}
                        >
                          <img
                            src={art.imageUrl}
                            alt={artifactTitle(art, lang)}
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Key sources: primary records first */}
                {(linkedSources.length > 0 || isLoadingSources) && (
                  <div aria-busy={isLoadingSources || undefined}>
                    <div className="mb-2 flex items-center justify-between">
                      <h3 className="font-serif-editorial text-lg text-[#1C1A17]">{t('Bronnen', 'Sources')}</h3>
                      {displaySourceCount > 2 && (
                        <button
                          onClick={() => setTab('sources')}
                          className="text-xs font-medium text-[#3B7A82] hover:underline max-sm:min-h-10"
                        >
                          {t('Bekijk alle', 'View all')} {displaySourceCount}
                        </button>
                      )}
                    </div>
                    <div className="space-y-2">
                      {isLoadingSources ? (
                        <>
                          <span className="sr-only">{t('Bronnen laden…', 'Loading sources…')}</span>
                          {Array.from({ length: Math.min(2, expectedSourceCount) }, (_, idx) => (
                            <SourceCardSkeleton key={`src-skeleton-${idx}`} />
                          ))}
                        </>
                      ) : (
                        linkedSources.slice(0, 2).map((src) => (
                          <SourceCard
                            key={src.id}
                            source={src}
                            handlers={previewHandlers({ kind: 'source', source: src })}
                          />
                        ))
                      )}
                    </div>
                  </div>
                )}

                {/* Life Events */}
                {lifeEvents.length > 0 && (
                  <div>
                    <h3 className="mb-3 font-serif-editorial text-lg text-[#1C1A17]">
                      {t('Levensgebeurtenissen', 'Life events')}
                    </h3>
                    <div className="space-y-4 border-l border-[#E6E2D8] pl-4">
                      {lifeEvents.map((ev) => (
                        <div key={ev.id} className="relative">
                          <span className="absolute top-1.5 -left-[20.5px] h-2 w-2 rounded-full bg-[#B4AD9E]" />
                          <div className="text-[11px] font-medium text-[#7B756A]">
                            {ev.date ? formatRecordDate(ev.date, lang) : ev.year || translateEventType(recordText(ev.type), lang)}
                            {ev.place ? ` · ${localizePlace(ev.place, lang)}` : ''}
                          </div>
                          <div className="mt-0.5 text-[13px] font-semibold text-[#1C1A17]">
                            {eventTitle(ev, lang)}
                          </div>
                          {eventText(ev, lang) && (
                            <p className="mt-0.5 text-xs leading-relaxed text-[#5C5850]">{eventText(ev, lang)}</p>
                          )}
                          {ev.artifactId && artifactsById.has(ev.artifactId) && (
                            <button
                              onClick={() => openArtifact(ev.artifactId!)}
                              className="mt-1.5 inline-flex max-w-full items-center gap-1.5 text-left text-[11px] max-sm:min-h-10 font-medium text-[#3B7A82] hover:underline"
                              {...previewHandlers({
                                kind: 'artifact',
                                artifact: artifactsById.get(ev.artifactId)!,
                              })}
                            >
                              <FileText className="h-3 w-3 shrink-0" />
                              <span className="truncate">{artifactTitle(artifactsById.get(ev.artifactId)!, lang)}</span>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {tab === 'family' && (
              <div className="space-y-5">
                {[
                  { title: t('Ouders', 'Parents'), people: parents },
                  { title: partners.length > 1 ? 'Partners' : 'Partner', people: partners },
                  { title: t('Voormalig partner (gescheiden)', 'Former spouse (divorced)'), people: formerPartners },
                  { title: `${t('Kinderen', 'Children')} (${children.length})`, people: children },
                  { title: `${t('Broers & zussen', 'Siblings')} (${siblings.length})`, people: siblings, siblings: true },
                ]
                  .filter((g) => g.people.length > 0)
                  .map((g) => (
                    <div key={g.title}>
                      <h4 className="mb-2 text-[11px] font-semibold tracking-wider text-[#8C867B] uppercase">
                        {g.title}
                      </h4>
                      <div className="space-y-1.5">
                        {g.people.map((p) => (
                          <PersonRow
                            key={p.id}
                            p={p}
                            note={g.siblings && isHalfSibling(person, p) ? HALF_SIBLING[p.gender ?? 'U'][lang] : undefined}
                            onClick={() => onSelectPerson(p.id)}
                            onViewTree={() => revealTree(onSetAsRoot, p.id)}
                          />
                        ))}
                      </div>
                    </div>
                  ))}
              </div>
            )}

            {tab === 'sources' && (
              <div className="space-y-4">
                {isLoadingSources && (
                  <div className="space-y-2.5" aria-busy="true">
                    <span className="sr-only">{t('Bronnen laden…', 'Loading sources…')}</span>
                    <div className="h-3.5 w-44 animate-pulse rounded bg-[#ECE8DF]" />
                    {Array.from({ length: Math.min(4, expectedSourceCount) }, (_, idx) => (
                      <SourceCardSkeleton key={`tab-src-skeleton-${idx}`} />
                    ))}
                  </div>
                )}
                {!isLoadingSources && sourceGroups.map((g) => (
                  <div key={g.title} className="space-y-2.5">
                    <div className="text-[11px] font-semibold tracking-wider text-[#8C867B] uppercase">
                      {g.title} ({g.sources.length})
                    </div>
                    {g.sources.map((src) => (
                      <SourceCard
                        key={src.id}
                        source={src}
                        handlers={previewHandlers({ kind: 'source', source: src })}
                      />
                    ))}
                  </div>
                ))}

                {linkedArtifacts.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold tracking-wider text-[#8C867B] uppercase">
                      {t('Gekoppelde archiefstukken', 'Linked archive documents')} ({linkedArtifacts.length})
                    </div>
                    {linkedArtifacts.map((art) => (
                      <button
                        key={art.id}
                        onClick={() => openArtifact(art.id)}
                        className="flex w-full items-center gap-3 rounded-xl border border-[#ECE8DF] bg-[#FAF9F5] p-2.5 text-left text-xs transition hover:border-[#CFC9BC] hover:bg-[#F3F0E8]"
                        {...previewHandlers({ kind: 'artifact', artifact: art })}
                      >
                        <img
                          src={art.imageUrl}
                          alt={artifactTitle(art, lang)}
                          loading="lazy"
                          decoding="async"
                          className="h-12 w-12 shrink-0 rounded-lg border border-[#E5E1D7] object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium text-[#1C1A17]">{artifactTitle(art, lang)}</div>
                          <div className="mt-0.5 truncate text-[11px] text-[#6B665D]">
                            {artifactMeta(art, art.archiveSource, lang)}
                          </div>
                        </div>
                        <FileText className="h-3.5 w-3.5 shrink-0 text-[#8C867B]" />
                      </button>
                    ))}
                  </div>
                )}

                {linkedSources.length === 0 && !isLoadingSources && linkedArtifacts.length === 0 && (
                  <p className="rounded-xl border border-[#EFECE4] bg-[#FAF9F5] p-3 text-xs text-[#7B756A]">
                    {t(
                      'Nog geen individuele bron gekoppeld aan deze persoon.',
                      'No individual source has been linked yet for this record.'
                    )}
                  </p>
                )}
              </div>
            )}

            {tab === 'notes' && (
              <div className="space-y-3 text-xs leading-relaxed text-[#4C4840]">
                {person.notes ? (
                  <p className="[overflow-wrap:anywhere] whitespace-pre-line">{person.notes}</p>
                ) : (
                  <p className="text-[#8C867B]">
                    {t(
                      'Geen aanvullende archiefnotities bij deze persoon.',
                      'No additional archival research notes for this record.'
                    )}
                  </p>
                )}
                {person.birthPlace && (
                  <div className="flex items-center gap-1.5 pt-2 text-[11px] text-[#7B756A]">
                    <MapPin className="h-3.5 w-3.5 shrink-0" />
                    {t('Geregistreerde plaats', 'Recorded locality')}: {localizePlace(person.birthPlace, lang)}
                  </div>
                )}
              </div>
            )}
          </div>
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
      {preview && (
        <AnchoredPopover
          key={preview.kind === 'source' ? preview.source.id : preview.artifact.id}
          anchor={preview.anchor}
          sides={['left', 'bottom', 'top', 'right']}
          width={340}
        >
          <PreviewCard preview={preview} />
        </AnchoredPopover>
      )}
    </aside>
  );
};

export const HALF_SIBLING: Record<NonNullable<Person['gender']>, Record<Lang, string>> = {
  M: { nl: 'Halfbroer', en: 'Half-brother' },
  F: { nl: 'Halfzus', en: 'Half-sister' },
  U: { nl: 'Halfbroer of halfzus', en: 'Half-sibling' },
};

const PersonRow: React.FC<{ p: Person; note?: string; onClick: () => void; onViewTree: () => void }> = ({
  p,
  note,
  onClick,
  onViewTree,
}) => {
  const { lang, t } = useLanguage();
  const detail = rowLifespan(p, lang) || pickRecordText(lang, p.occupationNl, p.occupationEn, p.occupation);
  return (
    <div className="rounded-xl border border-[#EFECE4] bg-[#FAF9F5] transition hover:border-[#D5CFC2] hover:bg-[#F3F0E8]">
      <button onClick={onClick} className="flex w-full items-center gap-3 px-3 pt-2.5 pb-1 text-left">
        <PersonAvatar person={p} className="h-11 w-11" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-medium whitespace-nowrap text-[#1C1A17]" title={personName(p, lang)}>
            {personName(p, lang)}
          </div>
          {(note || detail) && (
            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#7B756A]">
              {note && (
                <span className="shrink-0 rounded-full bg-[#F0EDE4] px-1.5 py-px text-[11px] font-medium whitespace-nowrap text-[#6B665D]">
                  {note}
                </span>
              )}
              {detail && <span className="truncate whitespace-nowrap">{detail}</span>}
            </div>
          )}
        </div>
        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#9B9589]" />
      </button>
      <button
        onClick={onViewTree}
        className="mb-1 ml-[68px] inline-flex items-center gap-1 py-1 text-[11px] max-sm:min-h-10 font-medium whitespace-nowrap text-[#3B7A82] hover:underline"
        aria-label={t(`Bekijk boom vanaf ${personName(p, lang)}`, `View tree from ${personName(p, lang)}`)}
      >
        <GitBranch className="h-3 w-3 shrink-0" />
        {t('Bekijk boom vanaf hier', 'View tree from here')}
      </button>
    </div>
  );
};
