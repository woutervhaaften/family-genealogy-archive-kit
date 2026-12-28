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
import { Artifact, ConfidenceTier, Lang, LifeEvent, Person, PortraitProvenance, SourceRecord } from '../types/genealogy';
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
import { safeHref } from '../utils/safeUrl';
import {
  buildPersonMentionIndex,
  PersonMentionLink,
  resolveParagraphMentions,
  splitSentenceSpans,
  stripStoryMarkdown,
} from './RichStoryText';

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

export function PersonCertainty({ person }: { person: Person }) {
  const { t } = useLanguage();
  const details = person.verificationDetails;
  const identity = person.identityConfidence ?? details?.identityConfidence;
  const father = person.fatherId && (person.fatherLinkConfidence ?? details?.fatherLinkConfidence);
  const mother = person.motherId && (person.motherLinkConfidence ?? details?.motherLinkConfidence);
  const nl = person.certaintyNotesNl ?? details?.certaintyNotesNl;
  const en = person.certaintyNotesEn ?? details?.certaintyNotesEn;
  if (!identity && !father && !mother && !nl && !en) return null;

  const labels: Record<ConfidenceTier, string> = {
    confirmed: t('Bevestigd', 'Confirmed'),
    probable: t('Waarschijnlijk', 'Probable'),
    unverified_bridge: t('Niet bewezen', 'Unverified'),
    context_unlinked: t('Niet gekoppeld', 'Unlinked'),
  };
  return (
    <div className="w-full space-y-0.5 break-words text-xs leading-relaxed text-[#5C5850]">
      {identity && <p>{t('Identiteit', 'Identity')}: {labels[identity]}</p>}
      {father && <p>{t('Vaderband', 'Father link')}: {labels[father]}</p>}
      {mother && <p>{t('Moederband', 'Mother link')}: {labels[mother]}</p>}
      {(nl || en) && <p>{t(nl || en || '', en || nl || '')}</p>}
    </div>
  );
}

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
  oral_testimony: { nl: 'Mondelinge overlevering', en: 'Oral testimony', cls: 'bg-[#FBF3E4] text-[#8A5A19]' },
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
  const { nl, en, cls } = medium && source.type !== 'oral_testimony' ? SOURCE_MEDIUM[medium] : (SOURCE_TYPE[source.type] ?? SOURCE_TYPE.primary_archive);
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

type PreviewContent =
  | { kind: 'source'; source: SourceRecord; artifact?: Artifact }
  | { kind: 'artifact'; artifact: Artifact };
type Preview = { anchor: Box } & PreviewContent;
export type PreviewHandlers = Pick<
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

/* ------------------------------------------------------------------ */
/* Source preview                                                      */
/* ------------------------------------------------------------------ */

type AnnotatedSource = SourceRecord & { notes?: RecordValue; date?: RecordValue };
const sourceNotes = (source: SourceRecord) => stripStoryMarkdown(recordText((source as AnnotatedSource).notes));

/** The exact date where the record has one, such as the day a newspaper appeared; otherwise its year. */
const sourceDate = (source: SourceRecord, lang: Lang) =>
  formatRecordDate((source as AnnotatedSource).date, lang) || getDisplayYear(source);

/** http and https addresses of one page are the same page; a bare homepage identifies no record at all. */
const recordUrl = (url: RecordValue): string => {
  const bare = recordText(url).trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  return bare.startsWith('/') || bare.includes('/') ? bare : '';
};

/** Words for comparing records: lowercase, without accents, split on everything else. */
const toWords = (text: string): string[] =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** One stable list per archive, so the lookup below is built only once for it. */
const artifactLists = new WeakMap<Map<string, Artifact>, { size: number; list: Artifact[] }>();
function listArtifacts(artifactsById: Map<string, Artifact>): Artifact[] {
  const cached = artifactLists.get(artifactsById);
  if (cached && cached.size === artifactsById.size) return cached.list;
  const list = [...artifactsById.values()];
  artifactLists.set(artifactsById, { size: list.length, list });
  return list;
}

const artifactLookups = new WeakMap<Iterable<Artifact>, Map<string, Artifact[]>>();
/** Artifacts by everything a source can refer to them with; the prefix keeps the kinds of link apart. */
function getArtifactLookup(artifacts: Iterable<Artifact>): Map<string, Artifact[]> {
  const cached = artifactLookups.get(artifacts);
  if (cached) return cached;
  const lookup = new Map<string, Artifact[]>();
  for (const art of artifacts) {
    const { sourceId } = art as Artifact & { sourceId?: string };
    const keys = new Set([
      `id:${art.id}`,
      sourceId && `source:${sourceId}`,
      art.imageUrl && `image:${art.imageUrl}`,
      art.imageUrl && `copy:${art.imageUrl}`,
      art.archivedCopyUrl && `copy:${art.archivedCopyUrl}`,
      recordUrl(art.sourceUrl) && `url:${recordUrl(art.sourceUrl)}`,
    ]);
    for (const key of keys) {
      if (!key) continue;
      const list = lookup.get(key);
      if (list) list.push(art);
      else lookup.set(key, [art]);
    }
  }
  // A one-off iterator is used up now, so only lists that can be passed again are remembered.
  if (Array.isArray(artifacts)) artifactLookups.set(artifacts, lookup);
  return lookup;
}

/** The scan in this archive that belongs to a source: by explicit link first, by shared address last. */
export function findLinkedArtifactForSource(
  source: SourceRecord,
  artifacts: Iterable<Artifact>
): Artifact | undefined {
  const lookup = getArtifactLookup(artifacts);
  const matches =
    [
      `source:${source.id}`,
      `id:scan-${source.id}`,
      source.scanImageUrl && `image:${source.scanImageUrl}`,
      source.archivedCopyUrl && `copy:${source.archivedCopyUrl}`,
      recordUrl(source.url) && `url:${recordUrl(source.url)}`,
    ]
      .map((key) => (key ? lookup.get(key) : undefined))
      .find((list) => list) ?? [];
  if (matches.length <= 1) return matches[0];
  // Several scans of one record: the one whose title resembles the source most.
  const wanted = new Set(toWords(source.title).filter((w) => w.length > 3));
  const overlap = (art: Artifact) =>
    new Set(toWords(`${art.title} ${art.titleNl ?? ''}`).filter((w) => wanted.has(w))).size;
  return matches.reduce((best, art) => (overlap(art) > overlap(best) ? art : best));
}

/** Older records link over plain http; anything that is not a web address or a path on this site is dropped. */
const sourceHref = (url?: string) => safeHref(url) ?? (url && /^http:\/\/[^\\\s]+$/i.test(url) ? url : undefined);
const isImageUrl = (url: RecordValue): url is string =>
  typeof url === 'string' && url !== '' && !/\.(?:pdf|html?)$/i.test(url.split(/[?#]/)[0]);

const clipText = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max).replace(/\s+\S*$/, '')}…`;

/** Bottom sheet on phones, centred card on desktop. Shows a source without leaving the person. */
export const SourcePreviewSheet: React.FC<{
  source: SourceRecord;
  linkedArtifact?: Artifact;
  onClose: () => void;
  onOpenArtifact?: (id: string) => void;
}> = ({ source, linkedArtifact, onClose, onOpenArtifact }) => {
  const { lang, t } = useLanguage();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panelRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Only this sheet closes; the drawer or page underneath stays where it was.
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || !panelRef.current) return;
      const items = [...panelRef.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled])')];
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const inside = panelRef.current.contains(active) && active !== panelRef.current;
      if (e.shiftKey ? !inside || active === first : !inside || active === last) {
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      opener?.focus?.({ preventScroll: true });
    };
  }, []);

  const date = sourceDate(source, lang);
  const notes = sourceNotes(source);
  const transcription = linkedArtifact
    ? stripStoryMarkdown(
        pickRecordText(lang, linkedArtifact.parsedTextNl, linkedArtifact.parsedTextEn, linkedArtifact.parsedText)
      )
    : '';
  const summary = linkedArtifact
    ? stripStoryMarkdown(
        pickRecordText(lang, linkedArtifact.summaryNl, linkedArtifact.summaryEn, linkedArtifact.summary)
      )
    : '';
  // The notes often hold the same transcription; showing it twice helps nobody.
  const excerpt = [transcription, summary].find((text) => text && !notes.startsWith(text.slice(0, 80)));
  const imageUrl = [linkedArtifact?.imageUrl, source.scanImageUrl].find(isImageUrl);
  const pdfUrl = [source.url, source.pdfUrl].find(isFamilyPdf);
  const href = sourceHref(source.url);
  const copyHref = source.archivedCopyUrl !== source.url ? sourceHref(source.archivedCopyUrl) : undefined;

  // The scan viewer sits below this layer, so the sheet makes way first.
  const openScan =
    linkedArtifact && onOpenArtifact
      ? () => {
          onClose();
          onOpenArtifact(linkedArtifact.id);
        }
      : undefined;
  const image = imageUrl && !imageFailed && (
    <img
      src={imageUrl}
      alt={linkedArtifact ? artifactTitle(linkedArtifact, lang) : source.title}
      decoding="async"
      onError={() => setImageFailed(true)}
      className="h-full w-full object-contain"
    />
  );
  const imageCls =
    'group relative flex h-40 w-full items-center justify-center overflow-hidden rounded-xl border border-[#E5E1D7] bg-[#F4F2EC] p-2 transition hover:border-[#1F514C] sm:h-48';
  const zoomHint = (
    <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-full bg-[#1C1A17]/80 px-2.5 py-1 text-[11px] font-medium text-[#FAF9F5]">
      <Maximize2 className="h-3 w-3" />
      {t('Vergroot', 'Enlarge')}
    </span>
  );
  const label = 'text-[11px] font-semibold tracking-wider text-[#7B756A] uppercase';
  const textBox =
    'mt-1.5 max-h-48 overflow-y-auto overscroll-contain rounded-lg border border-[#ECE8DF] bg-white p-3 text-[12px] leading-relaxed break-words whitespace-pre-line text-[#3D3A34]';
  const action =
    'inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full px-4 text-[14px] font-medium whitespace-nowrap transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1F514C]';
  const secondary = `${action} border border-[#C8DFDB] bg-white text-[#1F514C] hover:border-[#1F514C] hover:bg-[#EDF5F3]`;
  const primary = `${action} bg-[#1F514C] text-white hover:bg-[#173F3B]`;

  return createPortal(
    <div
      className="fixed inset-0 z-[9990] flex items-end justify-center bg-[#1C1A17]/45 backdrop-blur-sm transition-opacity duration-200 motion-reduce:transition-none sm:items-center sm:p-6 starting:opacity-0"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={source.title}
        tabIndex={-1}
        className="drawer-shadow flex max-h-[82vh] w-full flex-col overflow-hidden rounded-t-2xl bg-[#FAF9F5] text-[#1C1A17] outline-none transition-transform duration-200 motion-reduce:transition-none sm:max-w-lg sm:rounded-2xl starting:translate-y-6"
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#ECE8DF] py-1.5 pr-1.5 pl-5">
          <div className="flex min-w-0 items-center gap-2">
            <SourceBadge source={source} />
            {date && <span className="shrink-0 text-[12px] font-medium text-[#7B756A] tabular-nums">{date}</span>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Sluit bronvoorbeeld', 'Close source preview')}
            className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-[#6B665D] transition hover:bg-[#ECE8DF] hover:text-[#1C1A17] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#1F514C]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
          <div>
            <h3 className="font-serif-editorial text-[20px] leading-snug break-words">{source.title}</h3>
            <dl className="mt-3 space-y-2.5 text-[12px] leading-relaxed text-[#3D3A34]">
              {source.repository && (
                <div>
                  <dt className={label}>{t('Archiefinstelling', 'Repository')}</dt>
                  <dd className="break-words">{source.repository}</dd>
                </div>
              )}
              {source.reference && (
                <div>
                  <dt className={label}>{t('Akte / referentie', 'Record / reference')}</dt>
                  <dd className="[overflow-wrap:anywhere]">{source.reference}</dd>
                </div>
              )}
            </dl>
          </div>

          {image &&
            (openScan ? (
              <button
                type="button"
                onClick={openScan}
                className={imageCls}
                aria-label={t('Bekijk volledige scan', 'View full scan')}
              >
                {image}
                {zoomHint}
              </button>
            ) : (
              <a href={imageUrl} target="_blank" rel="noopener noreferrer" className={imageCls}>
                {image}
                {zoomHint}
              </a>
            ))}

          {pdfUrl && (
            <div className="overflow-hidden rounded-xl border border-[#ECE8DF]">
              <PdfPreview key={pdfUrl} url={pdfUrl} />
            </div>
          )}

          {excerpt && (
            <div>
              <div className={label}>
                {excerpt === transcription
                  ? t('Transcriptie van de scan', 'Transcription of the scan')
                  : t('Samenvatting van de scan', 'Summary of the scan')}
              </div>
              <div className={textBox}>{clipText(excerpt, 1200)}</div>
            </div>
          )}

          {notes && (
            <div>
              <div className={label}>{t('Transcriptie / broninhoud', 'Transcription / source notes')}</div>
              <div className={textBox}>{notes}</div>
            </div>
          )}
        </div>

        {(openScan || href || copyHref) && (
          <div className="flex shrink-0 flex-wrap gap-2 border-t border-[#ECE8DF] px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-4">
            {openScan && (
              <button type="button" onClick={openScan} className={primary}>
                <Maximize2 className="h-4 w-4 shrink-0" />
                {t('Bekijk volledige scan', 'View full scan')}
              </button>
            )}
            {href && (
              <a href={href} target="_blank" rel="noopener noreferrer" className={openScan ? secondary : primary}>
                {t('Originele bron openen', 'Open original source')}
                <ExternalLink className="h-4 w-4 shrink-0" />
              </a>
            )}
            {copyHref && (
              <a href={copyHref} target="_blank" rel="noopener noreferrer" className={secondary}>
                <FileText className="h-4 w-4 shrink-0" />
                {t('Archiefkopie', 'Archived copy')}
              </a>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body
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
  const scanUrl = [preview.artifact?.imageUrl, source.scanImageUrl].find(isImageUrl);
  const notes = sourceNotes(source);
  return (
    <>
      {isFamilyPdf(source.url) ? (
        <PdfPreview key={source.url} url={source.url!} />
      ) : (
        scanUrl && (
          <div className="flex h-36 items-center justify-center border-b border-[#ECE8DF] bg-[#F4F2EC] p-2">
            <img
              src={scanUrl}
              alt=""
              decoding="async"
              onError={(e) => e.currentTarget.parentElement?.remove()}
              className="max-h-full max-w-full object-contain"
            />
          </div>
        )
      )}
      <div className="space-y-2 p-4 text-[12px]">
        <div className="flex items-center justify-between gap-2">
          <SourceBadge source={source} />
          {getDisplayYear(source) && (
            <span className="text-[11px] text-[#8C867B]">{getDisplayYear(source)}</span>
          )}
        </div>
        <div className="text-[12px] leading-snug font-medium">{source.title}</div>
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
          {notes && (
            <div>
              <dt className="text-[#8C867B]">{t('Transcriptie / broninhoud', 'Transcription / source notes')}</dt>
              <dd className="line-clamp-5 break-words">{clipText(notes, 400)}</dd>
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
  /** Makes the card open the source in place. */
  onPreview?: () => void;
}> = ({ source, handlers, fullReference, onPreview }) => {
  const { t } = useLanguage();
  const hasCopy = !!source.archivedCopyUrl && source.archivedCopyUrl !== source.url;
  const cls = `block rounded-xl border border-[#ECE8DF] bg-[#FAF9F5] p-3 text-left text-[12px] transition hover:border-[#3B7A82] hover:bg-[#F6F8F6] ${
    onPreview ? 'cursor-pointer' : ''
  }`;
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  const body = (
    <>
      <span className="mb-1.5 flex items-center justify-between gap-2">
        <SourceBadge source={source} />
        {getDisplayYear(source) && (
          <span className="text-[11px] font-medium text-[#8C867B]">{getDisplayYear(source)}</span>
        )}
      </span>
      <span className="block leading-snug font-medium text-[#1C1A17]">{source.title}</span>
      <span
        className={`mt-1 text-[11px] break-words text-[#6B665D] ${fullReference ? 'block' : 'line-clamp-3'}`}
      >
        {source.repository}
        {source.reference ? ` · ${source.reference}` : ''}
      </span>
      {onPreview && (
        <span className="mt-2 flex items-center gap-1 text-[11px] font-medium text-[#1F514C]">
          <Maximize2 className="h-3 w-3 shrink-0" />
          {t('Details / voorbeeld', 'Details / preview')}
        </span>
      )}
    </>
  );
  return (
    // The whole card takes the tap; the button inside gives keyboards and screen readers the same action.
    <div className={cls} onClick={onPreview} {...handlers}>
      {onPreview ? (
        <button
          type="button"
          className="block min-h-11 w-full cursor-pointer rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#1F514C]"
        >
          {body}
        </button>
      ) : (
        body
      )}
      {(source.url || hasCopy) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {source.url && (
            <a
              href={source.url}
              target="_blank"
              rel="noreferrer"
              onClick={stop}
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
              onClick={stop}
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

/* ------------------------------------------------------------------ */
/* Biography with sources                                              */
/* ------------------------------------------------------------------ */

export interface SubstantiatedSentence {
  text: string;
  citationNums: number[];
}

export interface BioSubstantiationResult {
  paragraphs: SubstantiatedSentence[][];
  citedSources: { num: number; source: SourceRecord; artifact?: Artifact }[];
}

type LifeFact = 'birth' | 'marriage' | 'death' | 'honour';

const LIFE_FACTS: [LifeFact, RegExp][] = [
  ['birth', /\b(?:geboren|geboorte\w*|gedoopt|doop\w*|born|birth|baptis\w+)\b/i],
  ['marriage', /\b(?:(?:her)?trouwde\w*|(?:her)?trouwt|getrouwd|trouwakte|trouwboek|ondertrouw|huwde\w*|gehuwd|huwelijk\w*|bruiloft|married|marriages?|wedding|banns)\b/i],
  ['death', /\b(?:overleed|overleden|overlijd\w*|stierf|gestorven|begraven|begrafenis\w*|died|death|burial|buried)\b/i],
  ['honour', /\b(?:ridder\w*|onderscheiding\w*|onderscheiden|decorati\w+|gedecoreerd|kanselarij|chancellery|knight\w*|koninklijk besluit|royal decree|KB|orde van|orden|order of|medaille|medal|honoured)\b/i],
];
const readFacts = (text: string) => new Set(LIFE_FACTS.filter(([, re]) => re.test(text)).map(([fact]) => fact));

/** Subjects that are written differently in the two languages, or lowercase, and still identify a source. */
const CONCEPTS: [RegExp, number][] = [
  [/\b(?:oranje|orange)[ -]nassau\b/i, 3],
  [/\b(?:nederlandse leeuw|netherlands lion)\b/i, 3],
  [/\b(?:ridder\w*|knight\w*)/i, 3],
  [/\b(?:kanselarij|chancellery)\b/i, 3],
  [/\b(?:ijsclub|ice(?:[- ]skating)?[- ]club)\b/i, 3],
  [/\b(?:schaats\w*|skating)\b/i, 2],
  [/\b(?:voorzitter|chair(?:man|woman)?|president)\b/i, 2],
  [/\b(?:brouwerij\w*|brewer(?:y|ies))\b/i, 2],
  [/\bknil\b/i, 3],
  [/\b(?:voc|dutch east india company|oost-indische compagnie)\b/i, 3],
  [/\b(?:testament\w*|last will)\b/i, 3],
  [/\b(?:notaris\w*|notary|notarial|notarieel\w*|notariële)\b/i, 2],
  [/\b(?:gezinskaart\w*|family (?:registration )?card)\b/i, 3],
  [/\b(?:persoonskaart\w*|personal record card)\b/i, 3],
  [/\b(?:bevolkingsregister\w*|population register)\b/i, 3],
  [/\b(?:militieregister\w*|militie|militia|loteling\w*|conscript\w*)\b/i, 3],
  [/\b(?:gevangen\w*|prisoners?|prison)\b/i, 2],
  [/\b(?:bankier\w*|bankers?)\b/i, 2],
  [/\b(?:makelaar\w*|brokers?)\b/i, 2],
  [/\b(?:predikant\w*|dominee|ministers?|pastor)\b/i, 2],
  [/\b(?:burgemeester\w*|mayor)\b/i, 2],
  [/\b(?:wethouder\w*|alderman)\b/i, 2],
  [/\b(?:kunstschilder\w*|painters?)\b/i, 2],
  [/\b(?:kunsthandel\w*|art dealers?)\b/i, 2],
  [/\b(?:promoveerde|proefschrift|dissertatie|dissertation|thesis|doctorate)\b/i, 3],
  // So many events happened in the large cities that one of them proves little.
  [/\bamsterdam(?:se|sche?)?\b/i, 1.4],
  [/\brotterdam(?:se|sche?)?\b/i, 1.4],
  [/(?:\bden haag\b|gravenhage\b|\bthe hague\b|\bhaagse?\b)/i, 1.4],
  [/\butrecht(?:se)?\b/i, 1.4],
  [/\b(?:londen|london)\b/i, 1.4],
];

/** Capitalized words that say nothing about which source is meant. */
const COMMON_CAPITALIZED = new Set(
  toWords(
    'januari februari maart april mei juni juli augustus september oktober november december january february march may june july august october ' +
      'maandag dinsdag woensdag donderdag vrijdag zaterdag zondag monday tuesday wednesday thursday friday saturday sunday ' +
      'nederland nederlands nederlandse netherlands dutch holland noord zuid oost west north south east engels engelse english duits duitse duitsland german germany frans franse french ' +
      'koninklijk koninklijke royal orde orden order decree besluit eerste tweede first second wereldoorlog world oorlog ' +
      'zijn haar their they deze this that volgens after before later toen when with from into '
  )
);
/** Particles and single letters inside a name. */
const NAME_RUN = /\p{Lu}[\p{L}'’]*(?:-\p{L}+)*(?:\s+(?:(?:van|de|der|den|von|ten|ter|te|la|le|of|the)\s+){0,3}\p{Lu}[\p{L}'’]*(?:-\p{L}+)*)*/gu;

const MONTH_NUMBER = new Map<string, number>(
  [
    ['jan', 'januari', 'january'],
    ['feb', 'februari', 'february'],
    ['mrt', 'maart', 'march', 'mar'],
    ['apr', 'april'],
    ['mei', 'may'],
    ['jun', 'juni', 'june'],
    ['jul', 'juli', 'july'],
    ['aug', 'augustus', 'august'],
    ['sep', 'sept', 'september'],
    ['okt', 'oktober', 'oct', 'october'],
    ['nov', 'november'],
    ['dec', 'december'],
  ].flatMap((names, i) => names.map((name): [string, number] => [name, i + 1]))
);

const factYears = (text: string) =>
  new Set([...text.matchAll(/(?<!\d)(1[5-9]\d{2}|20[0-3]\d)(?!\d)/g)].map((m) => Number(m[1])));

/** Full dates as "y-m-d", however they are written. */
function factDates(text: string): Set<string> {
  const out = new Set<string>();
  const add = (y: string, m: number | undefined, d: string) => m && out.add(`${Number(y)}-${m}-${Number(d)}`);
  for (const m of text.matchAll(/(?<!\d)(\d{1,2})\s+(\p{L}{3,9})\.?,?\s+(\d{4})(?!\d)/gu)) {
    add(m[3], MONTH_NUMBER.get(m[2].toLowerCase()), m[1]);
  }
  for (const m of text.matchAll(/(\p{L}{3,9})\s+(\d{1,2}),?\s+(\d{4})(?!\d)/gu)) {
    add(m[3], MONTH_NUMBER.get(m[1].toLowerCase()), m[2]);
  }
  for (const m of text.matchAll(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g)) add(m[1], Number(m[2]), m[3]);
  for (const m of text.matchAll(/(?<!\d)(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?!\d)/g)) add(m[3], Number(m[2]), m[1]);
  return out;
}

/** Numbers that single out one decree, act or address, in one spelling. */
function factIdentifiers(text: string): Set<string> {
  const out = new Set<string>();
  const collect = (kind: string, re: RegExp) => {
    for (const m of text.matchAll(re)) out.add(`${kind}:${toWords(m.slice(1).filter(Boolean).join(' ')).join(' ')}`);
  };
  collect('kb', /\b(?:K\.?B\.?|koninklijk besluit|royal decree)\s*,?\s*(?:nr|no|nummer|number)\.?\s*(\d+)/gi);
  collect('act', /\b(?:akte|act|aktenummer)\s*,?\s*(?:(?:nr|no|nummer|number)\.?\s*)?([A-Z]?\d+)\b/gi);
  collect('inv', /\binv(?:entaris)?\.?\s*(?:nr|no|nummer)\.?\s*([\w.]*\d[\w.]*\w)/gi);
  collect('prisoner', /\b(?:gevangenn(?:umme)?r|kampnummer|häftlingsnummer|prisoner (?:number|no))\.?\s*(\d+)/gi);
  collect('street', /(?<!\p{L})((?:\p{Lu}[\p{L}'’]*\s+(?:(?:de|der|den|van|ter|ten)\s+){0,2})?\p{L}*(?:straat|laan|gracht|weg|kade|plein|singel|dijk|steeg|hof|plantsoen|street|road|avenue)\s+\d+)/gu);
  return out;
}

const CARD_REFERENCE =
  /\b(?:volgens|blijkens|according to)\s+(?:de|zijn|haar|the|his|her)\s+(?:kaart|card)\b|\b(?:de|zijn|haar|the|his|her)\s+(?:kaart|card)\s+(?:geeft|noemt|vermeldt|meldt|gives|names|states|records|mentions)\b/i;
const CARD_TITLE = /(?:^|[^\p{L}])(?!ansicht|brief|land|post|visite)\p{L}*(?:kaart|card)(?!\p{L})/iu;

const PICTURE_COLLECTION = /\b(?:rijksmuseum|wikimedia|anefo|beeldbank)\b/i;
const DECORATION_OFFICE = /\b(?:kanselarij|chancellery)\b/i;

const CITATION_MIN_SCORE = 5;
const CITATIONS_PER_SENTENCE = 2;

interface CitableSource {
  source: SourceRecord;
  artifact?: Artifact;
  /** Title, repository, reference and date of the record itself. */
  head: string;
  /** Contents, cut into passages: facts pages apart in a long book do not support each other. */
  passages: string[];
  /** The life event the record itself registers, if it is that kind of record. */
  records: Set<LifeFact>;
  recordYears: Set<number>;
  isBook: boolean;
  isCard: boolean;
  /** Record of the Kanselarij der Nederlandse Orden, which registers every royal decoration. */
  isDecorationRecord: boolean;
}

function toPassages(text: string): string[] {
  if (text.length <= 700) return [text];
  const out: string[] = [];
  for (let at = 0; at < text.length; at += 220) out.push(text.slice(at, at + 360));
  return out;
}

/** One entry per physical record: the same document is often registered several times. */
function toCitableSources(sources: SourceRecord[], artifacts: Artifact[]): CitableSource[] {
  const groups = new Map<string, { source: SourceRecord; artifact?: Artifact }[]>();
  for (const source of sources) {
    // Records that only point to an archive's homepage are told apart by their reference.
    const key = (recordUrl(source.url) || source.reference || source.title || source.id).toLowerCase().trim();
    const entry = { source, artifact: findLinkedArtifactForSource(source, artifacts) };
    const group = groups.get(key);
    if (group) group.push(entry);
    else groups.set(key, [entry]);
  }

  return [...groups.values()].map((group) => {
    const richness = ({ source, artifact }: (typeof group)[number]) =>
      (artifact ? 4 : 0) +
      Math.min(3, sourceNotes(source).length / 200) +
      (source.year ? 1 : 0) +
      // "Nationaal Archief: 2.02.32, inv.nr. 892" repeats the reference instead of describing the record.
      (source.reference && source.title.includes(source.reference.slice(0, 24)) ? 0 : 3);
    const best = group.reduce((a, b) => (richness(b) > richness(a) ? b : a));
    const artifact = best.artifact ?? group.find((e) => e.artifact)?.artifact;
    const unique = (texts: RecordValue[]) => [...new Set(texts.map(recordText).filter(Boolean))].join(' . ');

    const titles = unique([
      ...group.map((e) => e.source.title),
      artifact?.title,
      artifact?.titleNl,
      artifact?.titleEn,
    ]);
    const isBook = group.every((e) => e.source.type === 'published_genealogy' || e.source.type === 'monograph');
    // The year of a book is that of its publication, not of anything in it.
    const dates = isBook
      ? ''
      : unique([
          ...group.flatMap((e) => [e.source.year, (e.source as AnnotatedSource).date]),
          artifact?.date,
          artifact?.year,
        ]);
    const notes = unique(group.map((e) => sourceNotes(e.source)));
    const titleFacts = readFacts(titles);
    return {
      source: best.source,
      artifact,
      head: unique([titles, ...group.map((e) => e.source.repository), ...group.map((e) => e.source.reference), dates]),
      passages: toPassages(
        unique([
          notes,
          ...(artifact
            ? [artifact.summaryNl, artifact.summaryEn, artifact.parsedTextNl, artifact.parsedTextEn].map((text) =>
                stripStoryMarkdown(recordText(text))
              )
            : []),
        ])
      ),
      records: isBook ? new Set<LifeFact>() : titleFacts.size > 0 ? titleFacts : readFacts(notes.slice(0, 40)),
      recordYears: isBook ? new Set<number>() : factYears(`${titles} ${dates}`),
      isBook,
      isCard: CARD_TITLE.test(titles),
      isDecorationRecord: DECORATION_OFFICE.test(titles),
    };
  });
}

/** Where a record is kept is not where its event took place, so archive names are left out. */
const withoutInstitutions = (text: string) =>
  text.replace(
    /(?:\p{Lu}[\p{L}'’-]*\s+)?(?:\p{L}*archief|archives?|bibliotheek|library|museum)(?:,?\s+(?:(?:te|van|in|of|the)\s+)?(?:Den\s+)?\p{Lu}[\p{L}'’-]*)?/giu,
    ' '
  );

/**
 * Ties the sentences of a biography to the person's own sources. A source is cited only when
 * independent facts in the sentence (date, place, name, decree, type of event) also occur in it,
 * so a sentence without such support simply gets no number.
 */
export function buildBioSubstantiation(
  bioText: string,
  sources: SourceRecord[],
  artifacts: Artifact[],
  lang: Lang,
  person?: Person
): BioSubstantiationResult {
  const ownNames = new Set(
    toWords(
      person
        ? [person.firstName, person.lastName, person.maidenName, person.displayName, person.nickname]
            .map(recordText)
            .join(' ')
        : ''
    )
  );
  // A picture of the village or bridge someone knew illustrates a life, but proves nothing about it.
  const isScenery = (c: CitableSource) =>
    !!person &&
    PICTURE_COLLECTION.test(`${c.source.repository} ${c.source.url ?? ''}`) &&
    !toWords(c.source.title).some((w) => w.length >= 4 && ownNames.has(w));
  const citable = toCitableSources(sources, artifacts).filter((c) => !isScenery(c));
  const cards = citable.filter((c) => c.isCard);
  const givenNameOfPerson = toWords(recordText(person?.firstName).replace(/^(?:\p{L}{1,4}\.\s*)+/u, ''))[0];

  const prepared = citable.map((c) => ({
    ...c,
    passages: c.passages.map((passage) => {
      const text = `${c.head} . ${passage}`;
      const dated = c.isBook ? passage : text;
      return {
        text,
        years: factYears(dated),
        dates: factDates(dated),
        identifiers: factIdentifiers(text),
        words: new Set(toWords(withoutInstitutions(text))),
        facts: readFacts(passage),
        namesPerson: !givenNameOfPerson || toWords(passage).includes(givenNameOfPerson),
      };
    }),
  }));

  const cite = (sentence: string): number[] => {
    // "(1894–1964)" after a name is the lifespan of somebody else.
    const text = sentence.replace(/\([^()]*\d{4}\s*[–-][^()]*\)/g, ' ');
    const years = factYears(text);
    const dates = factDates(text);
    const identifiers = factIdentifiers(text);
    const facts = readFacts(text);
    const concepts = CONCEPTS.filter(([re]) => re.test(text));
    const names = [...text.matchAll(NAME_RUN)]
      // The first word has its capital from the sentence, unless the name continues after it.
      .filter((m) => m.index > 0 || /\s/.test(m[0]))
      .map((m) => {
        const bare = concepts.reduce((rest, [re]) => rest.replace(new RegExp(re.source, 'gi'), ' '), m[0]);
        return [...new Set(toWords(bare))].filter((w) => w.length >= 4 && !ownNames.has(w) && !COMMON_CAPITALIZED.has(w));
      })
      .filter((words) => words.length > 0);
    const pointsToCard = CARD_REFERENCE.test(text);

    /** Does the event of this record fall in the year the sentence (or the person's own life) gives it? */
    const recordFits = (c: Pick<CitableSource, 'recordYears' | 'isDecorationRecord'>, fact: LifeFact) => {
      if (fact === 'honour' && c.isDecorationRecord && DECORATION_OFFICE.test(text)) return true;
      if (c.recordYears.size === 0) return true;
      if ([...years].some((y) => c.recordYears.has(y))) return true;
      const own = fact === 'birth' ? person?.birthYear : fact === 'death' ? person?.deathYear : undefined;
      if (own) return [own - 1, own, own + 1].some((y) => c.recordYears.has(y));
      return years.size === 0;
    };

    const scored = prepared.map((c, index) => {
      let best = 0;
      for (const p of c.passages) {
        let score = 0;
        let signals = 0;
        const count = (points: number) => {
          score += points;
          signals += 1;
        };
        const yearMatch = [...years].some((y) => p.years.has(y));
        const dateMatch = [...dates].some((d) => p.dates.has(d));
        if (yearMatch) count(3.5);
        if (dateMatch) count(5);
        // Decree and act numbers start again every year, so another year means another document.
        const numberMatch =
          (yearMatch || years.size === 0 || p.years.size === 0) && [...identifiers].some((id) => p.identifiers.has(id));
        if (numberMatch) count(7);

        for (const [re, points] of concepts) if (re.test(p.text)) count(points);
        for (const words of names) {
          const hits = words.filter((w) => p.words.has(w)).length;
          if (hits === 0) continue;
          // Sharing one part of a longer name ("Johanna ...") is not sharing the name.
          if (words.length === 1) count(3);
          else if (hits >= 2) count(4);
          else if (p.words.has(words[words.length - 1])) count(1.5);
        }

        const shared = [...facts].filter((f) => c.records.has(f));
        const fitting = shared.filter((f) => recordFits(c, f));
        if (fitting.length > 0) count(2.5);
        else if ([...facts].some((f) => p.facts.has(f))) count(1.5);
        // The card of the Kanselarij is the record behind a decree, also when a newspaper tells more.
        if (c.isDecorationRecord && fitting.includes('honour')) {
          if (yearMatch && [...identifiers].some((id) => id.startsWith('kb:'))) count(7);
          else if (yearMatch || DECORATION_OFFICE.test(text)) count(3);
        }
        if (pointsToCard && c.isCard && cards.length === 1) {
          count(3);
          count(3);
        }

        // An act registers one event. It does not support a sentence about another event or year.
        const isVital = (['birth', 'marriage', 'death'] as const).some((f) => c.records.has(f));
        if (isVital && fitting.length === 0 && !dateMatch && !numberMatch) score -= 4;
        if (years.size > 0 && !yearMatch && !pointsToCard && fitting.length === 0) score -= 3;
        // In a book about the whole family the passage has to be about this person.
        if (c.isBook && !p.namesPerson && !numberMatch) score = 0;
        // A record cannot document what happened long after it was made.
        const madeIn = Math.max(...c.recordYears);
        if (c.recordYears.size > 0 && years.size > 0 && !yearMatch && !c.isCard && madeIn < Math.min(...years) - 20) score = 0;
        if (signals >= 2) best = Math.max(best, score);
      }
      return { index, score: best };
    });
    return scored
      .filter((s) => s.score >= CITATION_MIN_SCORE)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, CITATIONS_PER_SENTENCE)
      .map((s) => s.index);
  };

  const numbers = new Map<number, number>();
  const paragraphs = toParagraphs(bioText).map((paragraph) =>
    splitSentenceSpans(paragraph).map(({ start, end }): SubstantiatedSentence => {
      const text = paragraph.slice(start, end);
      const citationNums = cite(text).map((index) => {
        if (!numbers.has(index)) numbers.set(index, numbers.size + 1);
        return numbers.get(index)!;
      });
      return { text, citationNums: citationNums.sort((a, b) => a - b) };
    })
  );
  return {
    paragraphs,
    citedSources: [...numbers].map(([index, num]) => ({
      num,
      source: citable[index].source,
      artifact: citable[index].artifact,
    })),
  };
}

/** The biography with numbered sources behind the facts and links on the relatives it names. */
export const SubstantiatedBio: React.FC<{
  person: Person;
  peopleById: Map<string, Person>;
  artifactsById: Map<string, Artifact>;
  sources: SourceRecord[];
  onSelectPerson: (id: string) => void;
  onPreviewSource: (source: SourceRecord, artifact?: Artifact) => void;
  /** Desktop hover preview for the numbers. */
  previewHandlers?: (source: SourceRecord, artifact?: Artifact) => PreviewHandlers;
  className?: string;
  leadClassName?: string;
}> = ({
  person,
  peopleById,
  artifactsById,
  sources,
  onSelectPerson,
  onPreviewSource,
  previewHandlers,
  className = '',
  leadClassName,
}) => {
  const { lang, t } = useLanguage();
  const [showSources, setShowSources] = useState(false);
  useEffect(() => setShowSources(false), [person.id]);
  const bioText = pickRecordText(lang, person.bioNl, person.bioEn, person.bio);

  const { paragraphs, citedSources } = useMemo(
    () => buildBioSubstantiation(bioText, sources, listArtifacts(artifactsById), lang, person),
    [bioText, sources, artifactsById, lang, person]
  );

  const mentions = useMemo(() => {
    const index = buildPersonMentionIndex(peopleById);
    const { parents, partners, formerPartners, children, siblings } = getImmediateFamily(person, peopleById);
    const priorityPersonIds = new Set(
      [person, ...parents, ...partners, ...formerPartners, ...children, ...siblings].map((p) => p.id)
    );
    const contextPersonIds = new Set<string>();
    return paragraphs.map((sentences) => {
      const resolved = resolveParagraphMentions(sentences.map((s) => s.text).join(' '), index, {
        peopleById,
        priorityPersonIds,
        contextPersonIds,
        subjectPersonIds: new Set([person.id]),
        yearRange: person.birthYear ? [person.birthYear, person.deathYear ?? person.birthYear + 95] : null,
      });
      resolved.forEach((m) => contextPersonIds.add(m.person.id));
      // The subject does take part in the choice between namesakes, but a page need not link to itself.
      return resolved.filter((m) => m.person.id !== person.id);
    });
  }, [paragraphs, person, peopleById]);

  const archiveLookup = useMemo(() => ({ peopleById, artifactsById }), [peopleById, artifactsById]);

  const renderSentence = (text: string, offset: number, paragraph: number) => {
    const nodes: React.ReactNode[] = [];
    let last = 0;
    for (const m of mentions[paragraph]) {
      const start = m.start - offset;
      const end = m.end - offset;
      if (start < last || end > text.length) continue;
      nodes.push(
        text.slice(last, start),
        <PersonMentionLink
          key={m.start}
          person={m.person}
          archiveLookup={archiveLookup}
          lang={lang}
          onSelectPerson={onSelectPerson}
        >
          {m.text}
        </PersonMentionLink>
      );
      last = end;
    }
    return { nodes, tail: text.slice(last) };
  };

  return (
    <div>
      <div className={className}>
        {paragraphs.map((sentences, pi) => {
          let offset = 0;
          return (
            <p key={pi} className={pi === 0 && paragraphs.length > 1 ? leadClassName : undefined}>
              {sentences.map((sentence, si) => {
                const from = offset;
                offset += sentence.text.length + 1;
                const { nodes, tail } = renderSentence(sentence.text, from, pi);
                const lastWord = tail.match(/\S+$/)?.[0] ?? '';
                return (
                  <React.Fragment key={si}>
                    {nodes}
                    {tail.slice(0, tail.length - lastWord.length)}
                    {/* The numbers stay with the last word, so none ends up alone on a line. */}
                    <span className={sentence.citationNums.length > 0 ? 'whitespace-nowrap' : undefined}>
                      {lastWord}
                      {sentence.citationNums.map((num) => {
                        const { source, artifact } = citedSources[num - 1];
                        return (
                          <button
                            key={num}
                            type="button"
                            onClick={() => onPreviewSource(source, artifact)}
                            aria-label={`${t('Bron', 'Source')} ${num}: ${source.title}`}
                            className="relative mx-0.5 -my-1.5 inline-flex min-h-[20px] min-w-[20px] cursor-pointer items-center justify-center rounded-full border border-[#C8DFDB] bg-[#EDF5F3] px-1 align-super font-sans text-[10px] leading-none font-semibold text-[#1F514C] tabular-nums transition before:absolute before:-inset-x-0.5 before:-inset-y-3 before:content-[''] hover:bg-[#1F514C] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1F514C]"
                            {...previewHandlers?.(source, artifact)}
                          >
                            {num}
                          </button>
                        );
                      })}
                    </span>
                    {si < sentences.length - 1 ? ' ' : ''}
                  </React.Fragment>
                );
              })}
            </p>
          );
        })}
      </div>

      {citedSources.length > 0 && (
        <div className="mt-4 overflow-hidden rounded-xl border border-[#ECE8DF] bg-[#FAF9F5] font-sans">
          <button
            type="button"
            onClick={() => setShowSources((v) => !v)}
            aria-expanded={showSources}
            className="flex min-h-11 w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-[12px] font-medium text-[#1F514C] transition hover:bg-[#F3F0E8] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#1F514C]"
          >
            <span className="flex items-center gap-2">
              <Library className="h-3.5 w-3.5 shrink-0" />
              {t('Bronnen bij dit verhaal', 'Sources for this biography')} ({citedSources.length})
            </span>
            <ChevronRight className={`h-4 w-4 shrink-0 transition-transform ${showSources ? 'rotate-90' : ''}`} />
          </button>
          {showSources && (
            <ol className="border-t border-[#ECE8DF]">
              {citedSources.map(({ num, source, artifact }) => (
                <li key={num} className="border-b border-[#F0EDE6] last:border-b-0">
                  <button
                    type="button"
                    onClick={() => onPreviewSource(source, artifact)}
                    className="flex min-h-11 w-full items-start gap-2.5 px-3.5 py-2.5 text-left text-[12px] transition hover:bg-[#F3F0E8] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#1F514C]"
                  >
                    <span className="mt-px flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full border border-[#C8DFDB] bg-[#EDF5F3] px-1 text-[10px] font-semibold text-[#1F514C] tabular-nums">
                      {num}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block leading-snug font-medium break-words text-[#1C1A17]">{source.title}</span>
                      <span className="mt-0.5 block text-[11px] leading-snug break-words text-[#6B665D]">
                        {[source.repository, sourceDate(source, lang)].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#9B9589]" />
                  </button>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
};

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

  const scanBySourceId = useMemo(() => {
    const artifacts = listArtifacts(artifactsById);
    return new Map(linkedSources.map((s) => [s.id, findLinkedArtifactForSource(s, artifacts)]));
  }, [linkedSources, artifactsById]);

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

  const [openSource, setOpenSource] = useState<{ source: SourceRecord; artifact?: Artifact } | null>(null);
  useEffect(() => setOpenSource(null), [person.id]);
  const previewSource = (source: SourceRecord, artifact = scanBySourceId.get(source.id)) => {
    hidePreview();
    setOpenSource({ source, artifact });
  };
  const sourceHandlers = (source: SourceRecord, artifact = scanBySourceId.get(source.id)) =>
    previewHandlers({ kind: 'source', source, artifact });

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
              <PersonCertainty person={person} />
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
                  <SubstantiatedBio
                    person={person}
                    peopleById={peopleById}
                    artifactsById={artifactsById}
                    sources={linkedSources}
                    onSelectPerson={onSelectPerson}
                    onPreviewSource={previewSource}
                    previewHandlers={sourceHandlers}
                    className="space-y-3 text-[14px] leading-relaxed break-words text-[#2F2C27]"
                  />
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
                            handlers={sourceHandlers(src)}
                            onPreview={() => previewSource(src)}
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
                        handlers={sourceHandlers(src)}
                        onPreview={() => previewSource(src)}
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
      {openSource && (
        <SourcePreviewSheet
          key={openSource.source.id}
          source={openSource.source}
          linkedArtifact={openSource.artifact}
          onClose={() => setOpenSource(null)}
          onOpenArtifact={openArtifact}
        />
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
