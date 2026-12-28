import type { ArchiveBranchConfig } from './archiveConfig';
import {
  Artifact,
  FamilyArchiveDataset,
  Lang,
  LifeEvent,
  LineageBranch,
  Person,
  PlaceNode,
  SourceRecord,
  TimelineStory,
} from '../types/genealogy';
import type {
  CuratedFilm,
  CuratedFilmsFile,
  CuratedScene,
  DemoFilm,
  FilmAudioManifest,
  FilmBeat,
  FilmFocusBox,
  FilmGalleryItem,
  FilmLegacyNode,
  FilmMapStop,
  FilmMilestone,
  FilmMood,
  FilmPersonRef,
  FilmRecordCard,
  FilmScene,
  FilmScript,
  FilmSpeaker,
  FilmTreeLink,
  FilmTreeNode,
} from '../types/film';
import { describeRelationToRoot, formatLifespan, getLinkedSources, isFormerCouple } from './treeLayout';
import { getBranchStyle, pickLang, translateEventType } from './i18n';

import {
  BRANCH_FILM_CATALOG,
  getBranchFilmCatalog,
  BRANCH_PALETTE,
  type BranchFilmMeta,
} from './branchFilmCatalog';

export { BRANCH_FILM_CATALOG, BRANCH_PALETTE };
export type { BranchFilmMeta };
export type { FilmBeat, FilmScene, FilmScript } from '../types/film';

/* ------------------------------------------------------------------ */
/* Timing                                                              */
/* ------------------------------------------------------------------ */

/** Breathing room around the spoken beats of a scene: 0.45 s in total. */
const SCENE_LEAD = 0.15;
const SCENE_TAIL = 0.3;
/** The closing card stays up after the last word, so the score can resolve. */
const FINALE_HOLD = 2.6;

/** Reading and speaking time for a beat without a recording. */
function estimateSeconds(text: string): number {
  const words = text.split(/\s+/).filter(Boolean).length;
  return Math.max(3.2, words / 2.55 + 0.7);
}

/** Names such as "Pietersdr." and clipped titles may already end in a stop. */
const tidy = (text: string) => text.trim().replace(/([^.])\.\.(?!\.)/g, '$1.').replace(/…\./g, '…');

interface BeatDraft {
  id: string;
  speaker: FilmSpeaker;
  text: string;
  emphasis?: FilmBeat['emphasis'];
  audioUrl?: string;
  duration?: number;
}

function layBeats(drafts: BeatDraft[]): { beats: FilmBeat[]; duration: number } {
  let cursor = SCENE_LEAD;
  const beats = drafts
    .filter((d) => d.text.trim())
    .map((d) => {
      const duration = d.duration ?? estimateSeconds(d.text);
      const beat: FilmBeat = {
        id: d.id,
        speaker: d.speaker,
        text: tidy(d.text),
        emphasis: d.emphasis ?? 'normal',
        start: cursor,
        duration,
        audioUrl: d.audioUrl,
      };
      cursor += duration;
      return beat;
    });
  return { beats, duration: cursor + SCENE_TAIL };
}

function finishScript(base: Omit<FilmScript, 'totalDuration' | 'hasVoice'>): FilmScript {
  const scenes = base.scenes.map((s, i) =>
    i === base.scenes.length - 1 ? { ...s, duration: s.duration + FINALE_HOLD } : s
  );
  return {
    ...base,
    scenes,
    totalDuration: scenes.reduce((acc, s) => acc + s.duration, 0),
    hasVoice: scenes.some((s) => s.beats.some((b) => !!b.audioUrl)),
  };
}

/* ------------------------------------------------------------------ */
/* Text helpers                                                        */
/* ------------------------------------------------------------------ */

const YEAR = /\b(1[4-9]\d{2}|20[0-2]\d)\b/;

function personName(p: Person): string {
  // Drop editorial dates and birth surnames, retaining nicknames.
  return p.displayName.replace(/\s*\([^)]*(?:\d{4}|\bborn\b|\bnée\b)[^)]*\)/gi, '').trim() || p.displayName;
}

function getInitials(p: Person): string {
  const parts = (p.displayName || `${p.firstName} ${p.lastName}`)
    .replace(/\([^)]*\)/g, '')
    .trim()
    .split(/\s+/)
    .filter((w) => /^\p{Lu}/u.test(w) && !/^(Dr|Ir|Mr|Prof|Ds)\.$/.test(w));
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return (parts[0] || p.displayName || '?').slice(0, 2).toUpperCase();
}

const ABBREVIATION =
  /(?:\b(?:ca|geb|overl|ged|nr|no|vol|blz|pp?|St|Dr|Ir|Mr|Mrs|Ms|Prof|Ds|jr|sr|Jr|Sr|jhr|resp|bijv|o\.a|d\.w\.z|c|b|d|z)|\b\p{L}|\p{L}(?:sz|sd|sdr|dr))\.$/u;

function splitSentences(text: string): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const out: string[] = [];
  let acc = '';
  for (const part of clean.split(/(?<=[.!?][”’")\]]?)\s+(?=[\p{Lu}‘“'"(\d])/u)) {
    acc = acc ? `${acc} ${part}` : part;
    if (ABBREVIATION.test(acc)) continue;
    out.push(acc);
    acc = '';
  }
  if (acc) out.push(acc);
  return out;
}

/** The core of an occupation, without the explanation in brackets or after a semicolon. */
const shortRole = (text: string, max: number) => clip(text.split(/\s*[;(]/)[0], max);

/** Whole sentences up to `maxChars`; only a single overlong sentence is cut, on a word. */
function firstSentences(text: string, maxChars: number): string {
  let acc = '';
  for (const s of splitSentences(text)) {
    const next = acc ? `${acc} ${s}` : s;
    if (next.length > maxChars) break;
    acc = next;
  }
  return acc || clip(text, maxChars);
}

function clip(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const cut = clean.slice(0, maxChars - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), maxChars * 0.6)).replace(/[\s,;:.·(–-]+$/, '')}…`;
}

function formatDate(raw: string | undefined, lang: Lang): string {
  if (!raw) return '';
  const m = /^(bap\.\s*)?(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!m) return raw.trim();
  const d = new Date(Date.UTC(+m[2], +m[3] - 1, +m[4]));
  const prefix = m[1] ? (lang === 'nl' ? 'gedoopt op ' : 'baptised ') : '';
  return prefix + new Intl.DateTimeFormat(lang === 'nl' ? 'nl-NL' : 'en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(d);
}

const normalise = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** The parts of a place string that can name the place itself: before a comma, and inside brackets. */
function placeKeys(raw: string): string[] {
  const inner = [...raw.matchAll(/\(([^)]*)\)/g)].map((m) => m[1]);
  const outer = raw.replace(/\([^)]*\)/g, ' ').split(',')[0];
  return [outer, ...inner, ...outer.split('/')].map(normalise).filter((k) => k.length >= 3);
}

function findPlace(raw: string | undefined, places: PlaceNode[]): PlaceNode | undefined {
  if (!raw) return undefined;
  const wanted = new Set(placeKeys(raw));
  if (wanted.size === 0) return undefined;
  return places.find((pl) =>
    [pl.name, pl.nameNl, pl.nameEn].some((n) => !!n && placeKeys(n).some((k) => wanted.has(k)))
  );
}

function placeName(pl: PlaceNode, lang: Lang): string {
  return pickLang(lang, pl.nameNl, pl.nameEn, pl.name).replace(/\s*\([^)]*\)/g, '').trim();
}

const PLACE_NL: Record<string, string> = {
  Brussels: 'Brussel', 'The Hague': 'Den Haag', Antwerp: 'Antwerpen', London: 'Londen', Paris: 'Parijs',
  Munich: 'München', Cologne: 'Keulen', Berlin: 'Berlijn', Geneva: 'Genève', Vienna: 'Wenen', Rome: 'Rome',
};

function localPlace(raw: string | undefined, places: PlaceNode[], lang: Lang): string {
  if (!raw) return '';
  const hit = findPlace(raw, places);
  if (hit) return placeName(hit, lang);
  const bare = raw.replace(/\s*\([^)]*\)/g, '').split(',')[0].trim();
  return (lang === 'nl' && PLACE_NL[bare]) || bare;
}

/** Empty when no year is known, instead of the bare word "Living". */
const lifespan = (p: Person, lang: Lang) => {
  const s = formatLifespan(p, lang);
  return /\d/.test(s) ? s : '';
};

function personRef(p: Person, lang: Lang): FilmPersonRef {
  return {
    personId: p.id,
    name: personName(p),
    years: lifespan(p, lang),
    initials: getInitials(p),
    portrait: p.portrait,
  };
}

const uniqueBy = <T,>(items: T[], key: (item: T) => string): T[] => {
  const seen = new Set<string>();
  return items.filter((it) => {
    const k = key(it);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

/* ------------------------------------------------------------------ */
/* Family graph                                                        */
/* ------------------------------------------------------------------ */

type People = Map<string, Person>;

const isParentOf = (a: Person, b: Person) => b.fatherId === a.id || b.motherId === a.id;
const isCouple = (a: Person, b: Person) =>
  a.spouseIds.includes(b.id) ||
  b.spouseIds.includes(a.id) ||
  !!a.formerSpouseIds?.includes(b.id) ||
  !!b.formerSpouseIds?.includes(a.id);

function resolve(ids: (string | undefined)[], people: People): Person[] {
  return uniqueBy(
    ids.map((id) => (id ? people.get(id) : undefined)).filter((p): p is Person => !!p),
    (p) => p.id
  );
}

const byBirth = (a: Person, b: Person) => (a.birthYear ?? 9999) - (b.birthYear ?? 9999);

/**
 * Generation and connecting lines follow from proven parent and marriage links only.
 * A node without such a link to the others gets a dashed "kin" line, never a blood line.
 */
function buildTree(
  list: { person: Person; role: string }[],
  focusId: string | undefined,
  lang: Lang
): { treeNodes: FilmTreeNode[]; treeLinks: FilmTreeLink[] } {
  const gen: number[] = [];
  const links: FilmTreeLink[] = [];
  list.forEach(({ person }, i) => {
    let placed = false;
    for (let j = i - 1; j >= 0; j--) {
      const other = list[j].person;
      const g = isParentOf(other, person) ? gen[j] + 1 : isParentOf(person, other) ? gen[j] - 1 : isCouple(person, other) ? gen[j] : null;
      if (g === null) continue;
      if (!placed) {
        gen[i] = g;
        placed = true;
      }
      links.push({
        from: j,
        to: i,
        kind: isParentOf(other, person) || isParentOf(person, other) ? 'descent' : 'marriage',
      });
    }
    if (!placed) {
      if (i === 0) gen[i] = 0;
      else {
        const prev = list[i - 1].person;
        const gap = (person.birthYear ?? 0) - (prev.birthYear ?? 0);
        const known = !!person.birthYear && !!prev.birthYear;
        const step = !known || Math.abs(gap) >= 16 ? Math.max(1, Math.min(2, Math.round(Math.abs(gap) / 32))) : 0;
        gen[i] = gen[i - 1] + (known && gap < 0 ? -step : step);
        links.push({ from: i - 1, to: i, kind: 'kin' });
      }
    }
  });
  const lowest = Math.min(...gen);
  return {
    treeNodes: list.map(({ person, role }, i) => ({
      ...personRef(person, lang),
      role,
      generation: gen[i] - lowest,
      isFocus: person.id === focusId,
    })),
    treeLinks: links,
  };
}

type Link = FilmLegacyNode['link'];

/** How somebody alive today is tied to a set of people: by blood, through marriages, or not (yet) proven. */
function linkToPresent(present: Person, members: Set<string>, people: People): Link {
  if (members.has(present.id)) return 'descent';
  const walk = (next: (p: Person) => (string | undefined)[]) => {
    const seen = new Set([present.id]);
    const queue = [present.id];
    for (let i = 0; i < queue.length; i++) {
      const p = people.get(queue[i]);
      if (!p) continue;
      for (const id of next(p)) {
        if (!id || seen.has(id) || !people.has(id)) continue;
        if (members.has(id)) return true;
        seen.add(id);
        queue.push(id);
      }
    }
    return false;
  };
  if (walk((p) => [p.fatherId, p.motherId])) return 'descent';
  const around = (p: Person) => [p.fatherId, p.motherId, ...p.childrenIds, ...p.spouseIds, ...(p.formerSpouseIds ?? [])];
  return walk(around) ? 'kin' : 'none';
}

function presentIds(archive: FamilyArchiveDataset): string[] {
  const living = archive.people.filter((p) => p.isLiving);
  const root = living.find((p) => p.id === archive.meta.defaultRootId);
  const family = living.filter((p) => p.branch === 'core' && p !== root);
  return (root ? [root, ...family] : family).slice(0, 3).map((p) => p.id);
}

function presentNodes(ids: string[], members: Set<string>, people: People, lang: Lang): FilmLegacyNode[] {
  const nl = lang === 'nl';
  return resolve(ids, people).map((p) => ({
    ...personRef(p, lang),
    name: p.firstName || personName(p),
    role: nl ? 'Heden' : 'Present',
    ring: 'present' as const,
    link: linkToPresent(p, members, people),
  }));
}

/* ------------------------------------------------------------------ */
/* World history flags                                                 */
/* ------------------------------------------------------------------ */

const WORLD: [number, string, string][] = [
  [1568, 'Begin van de Tachtigjarige Oorlog', 'Eighty Years’ War begins'],
  [1602, 'Oprichting van de VOC', 'Dutch East India Company founded'],
  [1648, 'Vrede van Münster', 'Peace of Münster'],
  [1672, 'Rampjaar', 'Dutch Disaster Year'],
  [1713, 'Vrede van Utrecht', 'Peace of Utrecht'],
  [1755, 'Aardbeving van Lissabon', 'Lisbon earthquake'],
  [1789, 'Franse Revolutie', 'French Revolution'],
  [1795, 'Bataafse Republiek', 'Batavian Republic'],
  [1815, 'Slag bij Waterloo', 'Battle of Waterloo'],
  [1839, 'Eerste spoorlijn van Nederland', 'First Dutch railway'],
  [1848, 'Grondwet van Thorbecke', 'Thorbecke’s constitution'],
  [1863, 'Afschaffing slavernij in Suriname en op de Antillen', 'Slavery abolished in the Dutch West Indies'],
  [1883, 'Uitbarsting van de Krakatau', 'Krakatoa erupts'],
  [1901, 'Leerplichtwet treedt in werking', 'Compulsory schooling in the Netherlands'],
  [1914, 'Begin van de Eerste Wereldoorlog', 'First World War begins'],
  [1919, 'Vrouwenkiesrecht in Nederland', 'Dutch women gain the vote'],
  [1929, 'Beurskrach in New York', 'Wall Street Crash'],
  [1940, 'Duitse inval in Nederland', 'Germany invades the Netherlands'],
  [1945, 'Bevrijding van Nederland', 'Liberation of the Netherlands'],
  [1953, 'Watersnoodramp', 'North Sea flood'],
  [1969, 'Eerste mens op de maan', 'First human on the Moon'],
  [1989, 'Val van de Berlijnse Muur', 'Fall of the Berlin Wall'],
  [2002, 'Invoering van de euro', 'Euro banknotes introduced'],
  [2020, 'Begin van de coronapandemie', 'Covid-19 pandemic begins'],
];

/** Two to three flags between the family dates, spread over the span and never on a family year. */
function worldFlags(own: FilmMilestone[], lang: Lang): FilmMilestone[] {
  if (own.length === 0) return [];
  const years = own.map((m) => m.year);
  const lo = Math.min(...years);
  const hi = Math.max(...years);
  const pad = hi - lo < 25 ? 30 : 0;
  const inside = WORLD.filter(([y]) => y >= lo - pad && y <= Math.min(2026, hi + pad) && !years.includes(y));
  const want = Math.min(3, inside.length, Math.max(1, 7 - own.length));
  const picked = Array.from({ length: want }, (_, i) => inside[Math.floor(((i + 0.5) * inside.length) / want)]);
  return picked.map(([year, nl, en]) => ({
    year,
    yearLabel: String(year),
    worldContext: lang === 'nl' ? nl : en,
  }));
}

/* ------------------------------------------------------------------ */
/* Archive pieces                                                      */
/* ------------------------------------------------------------------ */

function artifactTitle(a: Artifact, lang: Lang): string {
  return pickLang(lang, a.titleNl, a.titleEn, a.title);
}

function focusBoxOf(a: Artifact | undefined): FilmFocusBox | undefined {
  // The smallest catalogued callout is the most precise detail to push in on.
  const boxes = (a?.callouts ?? [])
    .map((c) => c.box)
    .filter((b) => b && b.w >= 12 && b.h >= 2.5 && b.w * b.h < 3600)
    .sort((x, y) => x.w * x.h - y.w * y.h);
  return boxes[Math.floor(boxes.length / 2)];
}

/** For a written highlight: only a callout that is demonstrably about the same words may be marked on the scan. */
function matchingBox(a: Artifact | undefined, text: string): FilmFocusBox | undefined {
  const words = new Set(normalise(text).split(' ').filter((w) => w.length > 3));
  return (a?.callouts ?? [])
    .map((c) => ({ box: c.box, hits: new Set(normalise(`${c.label} ${c.detail}`).split(' ').filter((w) => words.has(w))).size }))
    .filter((c) => c.box && c.hits >= 2)
    .sort((x, y) => y.hits - x.hits)[0]?.box;
}

function archivalFromArtifact(a: Artifact, lang: Lang): Partial<FilmScene> & { text: string } {
  const summary = pickLang(lang, a.summaryNl, a.summaryEn, a.summary);
  const [first = '', ...rest] = splitSentences(summary);
  return {
    headline: clip(artifactTitle(a, lang), 90),
    // The catalogue dates are written in English.
    subline: (lang === 'en' && a.date) || (a.year ? String(a.year) : undefined),
    imageUrl: a.imageUrl,
    sourceLabel: a.archiveSource,
    highlightText: clip(first || artifactTitle(a, lang), 170),
    focusBox: focusBoxOf(a),
    text: firstSentences(rest.length ? rest.join(' ') : summary, 260) || artifactTitle(a, lang),
  };
}

const SOURCE_RANK: Record<SourceRecord['type'], number> = {
  primary_archive: 0,
  family_archive: 1,
  newspaper: 2,
  published_genealogy: 3,
  monograph: 4,
  oral_testimony: 5,
};

function recordCardOf(sources: SourceRecord[]): FilmRecordCard | undefined {
  const s = [...sources].sort((a, b) => SOURCE_RANK[a.type] - SOURCE_RANK[b.type])[0];
  if (!s) return undefined;
  return {
    title: clip(s.title, 130),
    repository: clip(s.repository || '', 90),
    reference: s.reference ? clip(s.reference, 150) : undefined,
    year: s.year,
  };
}

/** Many references carry an English research note; the Dutch film then marks the title instead. */
function cardHighlight(card: FilmRecordCard, lang: Lang): string {
  const english = /\b(the|used|from|of|and|for|with|line|page)\b/i.test(card.reference ?? '');
  return card.reference && (lang === 'en' || !english) ? card.reference : card.title;
}

/** A literal quotation that is already in the archive text; nothing is ever put in someone's mouth. */
function mineQuote(text: string): string | undefined {
  for (const m of text.matchAll(/([“‘"])([^”’"“]{28,190})[”’"]([.,;:)]?)/g)) {
    const q = m[2].trim();
    // A single closing quote can be an apostrophe, so it needs punctuation beside it.
    const closed = /[.!?…]$/.test(q) || (m[1] === '‘' && !!m[3]);
    if (closed && q.split(/\s+/).length >= 6 && /^\p{Lu}/u.test(q)) return q;
  }
  return undefined;
}

function branchQuote(branch: LineageBranch, archive: FamilyArchiveDataset, lang: Lang) {
  const chapter = archive.chapters.find((c) => 'branch' in c && c.branch === branch && c.pullQuote);
  if (!chapter?.pullQuote) return undefined;
  // Demo chapters store bilingual strings, while full records carry an attribution.
  const quote: typeof chapter.pullQuote | string = chapter.pullQuote;
  if (typeof quote === 'string') {
    const nl = 'pullQuoteNl' in chapter && typeof chapter.pullQuoteNl === 'string' ? chapter.pullQuoteNl : '';
    const en = 'pullQuoteEn' in chapter && typeof chapter.pullQuoteEn === 'string' ? chapter.pullQuoteEn : '';
    return {
      text: pickLang(lang, nl, en, quote),
      author: pickLang(lang, chapter.titleNl, chapter.titleEn, chapter.title),
    };
  }
  return {
    year: Number(YEAR.exec(quote.attribution)?.[1]),
    text: pickLang(lang, quote.textNl, quote.textEn, quote.text),
    author: quote.attribution,
  };
}

/** Year labels such as "February 1941" exist in English only. */
function storyWhen(st: TimelineStory, lang: Lang) {
  return lang === 'nl' && /[a-z]{3}/i.test(st.yearLabel) ? String(st.year) : st.yearLabel || String(st.year);
}
function storyTitle(st: TimelineStory, lang: Lang) {
  return pickLang(lang, st.titleNl, st.titleEn, st.title);
}
function storyText(st: TimelineStory, lang: Lang) {
  return (
    pickLang(lang, st.summaryNl, st.summaryEn, st.summary) || pickLang(lang, st.bodyNl, st.bodyEn, st.body)
  );
}

/* ------------------------------------------------------------------ */
/* Curated documentaries                                               */
/* ------------------------------------------------------------------ */

const clipKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_');

function getCuratedMap(archive: FamilyArchiveDataset): CuratedFilmsFile['films'] {
  const fromArchive = (archive as unknown as { curatedFilms?: CuratedFilmsFile['films'] }).curatedFilms;
  return fromArchive ?? {};
}

function getClipIndex(archive: FamilyArchiveDataset): Map<string, FilmAudioManifest['clips'][string]> {
  const fromArchive = (archive as unknown as { filmAudioManifest?: FilmAudioManifest['clips'] }).filmAudioManifest;
  const src = fromArchive ?? {};
  return new Map(Object.entries(src).map(([k, v]) => [clipKey(k), v]));
}

function findCurated(archive: FamilyArchiveDataset, kind: 'branch' | 'person', id: string): CuratedFilm | undefined {
  const curatedMap = getCuratedMap(archive);
  const film =
    curatedMap[`${kind}-${id}`] ??
    Object.values(curatedMap).find((f) => f.kind === kind && (kind === 'branch' ? f.branch === id && !f.personId : f.personId === id));
  if (!film?.scenes?.length) return undefined;
  return 'filmId' in film ? film : expandDemoFilm(film);
}

function expandDemoFilm(film: DemoFilm): CuratedFilm {
  return {
    ...film,
    filmId: film.id,
    scenes: film.scenes.map((scene) => ({
      id: scene.id,
      sceneType: scene.type,
      headlineNl: scene.titleNl,
      headlineEn: scene.titleEn,
      eyebrowNl: scene.year?.toString(),
      beats: [{
        beatId: scene.id,
        speaker: 'narrator_main',
        textNl: scene.narrationNl,
        textEn: scene.narrationEn,
        durationSec: scene.duration - SCENE_LEAD - SCENE_TAIL,
      }],
      treeNodes: scene.personIds,
      mapStops: scene.stops,
      imageUrl: scene.imageUrl,
      highlightTextNl: scene.callouts?.[0]?.labelNl,
      highlightTextEn: scene.callouts?.[0]?.labelEn,
      focusBox: scene.callouts?.[0]?.box,
    })),
  };
}

function composeCurated(
  film: CuratedFilm,
  archive: FamilyArchiveDataset,
  people: People,
  lang: Lang,
  look: { accent: string; tint: string; branchLabel: string }
): FilmScript {
  const nl = lang === 'nl';
  const pick = (a?: string | null, b?: string | null) => pickLang(lang, a, b);
  const artifactByUrl = new Map(archive.artifacts.map((a) => [a.imageUrl, a]));
  const eraYears = (film.eraLabel ?? '').match(/\d{4}/g)?.map(Number) ?? [];

  const clipIndex = getClipIndex(archive);
  const scenes = film.scenes.map((sc: CuratedScene, index): FilmScene => {
    const { beats, duration } = layBeats(
      (sc.beats ?? []).map((b) => {
        const rec = clipIndex.get(clipKey(`${film.filmId}/${b.beatId}`));
        return {
          id: b.beatId,
          speaker: b.speaker,
          text: pick(b.textNl, b.textEn),
          emphasis: b.emphasis ?? 'normal',
          audioUrl: rec?.url,
          // Without a recording the Dutch script sets the pace, so both languages run equally long.
          duration: rec && rec.durationSec > 0 ? rec.durationSec : b.durationSec ?? estimateSeconds(b.textNl),
        };
      })
    );

    const scene: FilmScene = {
      id: `${film.filmId}-${sc.id}`,
      sceneType: sc.sceneType,
      mood: sc.mood ?? 'warm',
      duration: beats.length ? duration : 6,
      chapterLabel: pick(sc.chapterLabelNl, sc.chapterLabelEn) || `${nl ? 'Akte' : 'Act'} ${index + 1}`,
      eyebrow: pick(sc.eyebrowNl, sc.eyebrowEn),
      headline: pick(sc.headlineNl, sc.headlineEn),
      subline: pick(sc.sublineNl, sc.sublineEn) || undefined,
      imageUrl: sc.imageUrl || undefined,
      sourceLabel: sc.sourceLabel || undefined,
      beats,
    };

    switch (sc.sceneType) {
      case 'chapter_title': {
        // The counter must land on the year the title itself names; the era is only a fallback.
        const onScreen = Number(YEAR.exec([sc.eyebrowNl, sc.headlineNl, sc.sublineNl].join(' '))?.[1]);
        const found = onScreen || Number(YEAR.exec((sc.beats ?? []).map((b) => b.textNl).join(' '))?.[1]);
        if (!onScreen && index === 0 && eraYears.length >= 2) {
          scene.yearStart = eraYears[0];
          scene.yearEnd = eraYears[eraYears.length - 1];
        } else if (found) {
          scene.yearStart = found - 40;
          scene.yearEnd = found;
        }
        const subject = index === 0 && film.personId ? people.get(film.personId) : undefined;
        if (subject) scene.portrait = personRef(subject, lang);
        break;
      }
      case 'tree_climb': {
        const list = uniqueBy(
          (sc.treeNodes ?? []).flatMap((n) => {
            const raw = typeof n === 'string' ? { id: n } : n;
            const person = people.get(raw.id);
            // Unknown here means outside this member's branches: leave the person out.
            if (!person) return [];
            const role = 'roleNl' in raw || 'roleEn' in raw ? pick(raw.roleNl, raw.roleEn) : '';
            return [{ person, role: role ? clip(role, 46) : shortRole(pick(person.occupationNl, person.occupationEn), 46) }];
          }),
          (x) => x.person.id
        );
        if (list.length) Object.assign(scene, buildTree(list, film.personId ?? undefined, lang));
        break;
      }
      case 'journey_map':
        scene.mapStops = (sc.mapStops ?? [])
          .filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng))
          .map((s) => ({
            name: s.name,
            lat: s.lat,
            lng: s.lng,
            year: s.year ? String(s.year) : undefined,
            label: pick(s.labelNl, s.labelEn),
            imageUrl: s.imageUrl || findPlace(s.name, archive.places)?.heroImageUrl,
          }));
        break;
      case 'archival_zoom':
        scene.highlightText = pick(sc.highlightTextNl, sc.highlightTextEn) || undefined;
        scene.focusBox = sc.focusBox ?? matchingBox(sc.imageUrl ? artifactByUrl.get(sc.imageUrl) : undefined, `${sc.highlightTextNl ?? ''} ${sc.highlightTextEn ?? ''}`);
        break;
      case 'voice_quote':
        scene.quoteText = pick(sc.quoteTextNl, sc.quoteTextEn) || beats[0]?.text;
        scene.quoteAuthor = sc.quoteAuthor || undefined;
        scene.quotePortraitUrl = sc.portraitUrl || undefined;
        break;
      case 'portrait_duet': {
        const l = sc.leftPersonId ? people.get(sc.leftPersonId) : undefined;
        const r = sc.rightPersonId ? people.get(sc.rightPersonId) : undefined;
        scene.left = l && personRef(l, lang);
        scene.right = r && personRef(r, lang);
        scene.relationBadge = pick(sc.relationBadgeNl, sc.relationBadgeEn) || undefined;
        scene.relationKind = l && r && isCouple(l, r) ? (isFormerCouple(l, r) ? 'former' : 'marriage') : 'kin';
        break;
      }
      case 'timeline_rush':
        scene.milestones = (sc.milestones ?? [])
          .map((m) => ({
            year: Number(YEAR.exec(String(m.year))?.[1] ?? NaN),
            yearLabel: String(m.year),
            label: pick(m.labelNl, m.labelEn) || undefined,
            worldContext: (nl ? m.worldContextNl : m.worldContextEn || m.worldContextNl) || undefined,
          }))
          .filter((m) => Number.isFinite(m.year))
          .sort((a, b) => a.year - b.year);
        break;
      case 'photo_wall':
        scene.galleryItems = (sc.galleryItems ?? [])
          .filter((g) => !!g.imageUrl)
          .slice(0, 6)
          .map((g) => ({ imageUrl: g.imageUrl, caption: pick(g.captionNl, g.captionEn) }));
        break;
      case 'legacy_constellation': {
        const subject = film.personId ? people.get(film.personId) : undefined;
        const members = subject ? [subject] : archive.people.filter((p) => p.branch === film.branch);
        Object.assign(scene, legacyFields(subject, members, archive, people, lang, look.branchLabel));
        break;
      }
    }
    return scene;
  });

  return finishScript({
    id: `film-${film.filmId}`,
    kind: film.kind,
    title: pick(film.titleNl, film.titleEn),
    subtitle: pick(film.subtitleNl, film.subtitleEn) || film.eraLabel || '',
    branchLabel: look.branchLabel,
    accentHex: look.accent,
    tintHex: look.tint,
    personId: film.personId ?? undefined,
    branchId: film.branch ?? undefined,
    curated: true,
    scenes,
  });
}

function legacyFields(
  subject: Person | undefined,
  members: Person[],
  archive: FamilyArchiveDataset,
  people: People,
  lang: Lang,
  label: string
): Partial<FilmScene> {
  const nl = lang === 'nl';
  const sourceIds = new Set(members.flatMap((p) => p.sourceIds ?? []));
  const sources = archive.sources.filter((s) => sourceIds.has(s.id));
  const memberIds = new Set(members.map((p) => p.id));
  const presentPeople = presentIds(archive);
  const repositories = uniqueBy(
    sources.map((s) => (s.repository || '').split('(')[0].trim()).filter(Boolean),
    (r) => r
  )
    .slice(0, 4)
    .map((r) => clip(r, 48));

  let family: FilmLegacyNode[];
  const stats: FilmScene['stats'] = [];
  if (subject) {
    const partners = resolve([...subject.spouseIds, ...(subject.formerSpouseIds ?? [])], people);
    const children = resolve(subject.childrenIds, people).sort(byBirth);
    const parents = resolve([subject.fatherId, subject.motherId], people);
    const role = (nlText: string, enText: string) => (nl ? nlText : enText);
    family = uniqueBy(
      [
        ...partners.map((p) => ({ p, role: isFormerCouple(subject, p) ? role('Voormalig partner', 'Former partner') : role('Partner', 'Partner'), link: 'kin' as const })),
        ...children.map((p) => ({ p, role: role('Kind', 'Child'), link: 'descent' as const })),
        ...parents.map((p) => ({ p, role: role('Ouder', 'Parent'), link: 'descent' as const })),
      ].filter(({ p }) => !presentPeople.includes(p.id)),
      (x) => x.p.id
    )
      .slice(0, 7)
      .map(({ p, role: r, link }) => ({ ...personRef(p, lang), role: r, ring: 'family' as const, link }));
    if (children.length) stats.push({ value: children.length, label: nl ? (children.length === 1 ? 'Kind' : 'Kinderen') : children.length === 1 ? 'Child' : 'Children' });
  } else {
    // Prefer faces, then dates; spread the picks over the centuries.
    const pool = members.filter((p) => p.portrait && p.portraitProvenance?.status === 'verified' && !presentPeople.includes(p.id));
    const base = (pool.length >= 5 ? pool : [...pool, ...members.filter((p) => p.birthYear && !pool.includes(p) && !presentPeople.includes(p.id))]).sort(byBirth);
    const n = Math.min(7, base.length);
    family = uniqueBy(
      Array.from({ length: n }, (_, i) => base[Math.floor((i * (base.length - 1)) / Math.max(1, n - 1))]),
      (p) => p.id
    ).map((p) => ({ ...personRef(p, lang), role: lifespan(p, lang), ring: 'family' as const, link: 'descent' as const }));
    stats.push({ value: members.length, label: nl ? 'Personen' : 'People' });
  }
  const places = archive.places.filter((pl) => pl.personIds.some((id) => memberIds.has(id))).length;
  if (sources.length) stats.push({ value: sources.length, label: nl ? (sources.length === 1 ? 'Bron' : 'Bronnen') : sources.length === 1 ? 'Source' : 'Sources' });
  if (places) stats.push({ value: places, label: nl ? (places === 1 ? 'Plaats' : 'Plaatsen') : places === 1 ? 'Place' : 'Places' });

  const present = presentNodes(presentPeople, memberIds, people, lang).filter((n) => n.personId !== subject?.id);

  return {
    centre: subject ? personRef(subject, lang) : { name: label, years: '', initials: label.replace(/^(De tak|The) /, '').slice(0, 1) },
    legacyNodes: [...family, ...present],
    stats,
    repositories,
  };
}

/* ------------------------------------------------------------------ */
/* Automatic edit: shared scene builders                               */
/* ------------------------------------------------------------------ */

type SceneDraft = Partial<FilmScene> &
  Pick<FilmScene, 'sceneType' | 'mood' | 'chapterLabel' | 'eyebrow' | 'headline'> & {
    say: [FilmSpeaker, string][];
  };

function buildScene(prefix: string, index: number, draft: SceneDraft): FilmScene {
  const { say, ...rest } = draft;
  const id = `${prefix}-${String(index + 1).padStart(2, '0')}-${draft.sceneType}`;
  const { beats, duration } = layBeats(say.map(([speaker, text], i) => ({ id: `${id}-b${i + 1}`, speaker, text })));
  return { ...rest, id, beats, duration: Math.max(duration, 5.5) };
}

/** Drops empty scenes and never leaves two scenes of the same type next to each other. */
function arrange(drafts: (SceneDraft | null)[], max: number): SceneDraft[] {
  const list = drafts.filter((d): d is SceneDraft => !!d);
  for (let i = 1; i < list.length - 1; i++) {
    if (list[i].sceneType !== list[i - 1].sceneType) continue;
    const swap = list.findIndex(
      (d, j) => j > i && j < list.length - 1 && d.sceneType !== list[i].sceneType && d.sceneType !== list[i + 1]?.sceneType
    );
    if (swap === -1) list.splice(i--, 1);
    else [list[i], list[swap]] = [list[swap], list[i]];
  }
  // The finale always stays; the last optional scene before it goes first.
  while (list.length > max) list.splice(list.length - 2, 1);
  return list;
}

function joinNames(names: string[], lang: Lang): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} ${lang === 'nl' ? 'en' : 'and'} ${names[names.length - 1]}`;
}

function placeCaption(pl: PlaceNode, lang: Lang): string {
  return clip(pickLang(lang, pl.heroCaptionNl, pl.heroCaptionEn, placeName(pl, lang)), 90);
}

/* ------------------------------------------------------------------ */
/* Person film                                                         */
/* ------------------------------------------------------------------ */

export function composePersonFilm(
  person: Person,
  archive: FamilyArchiveDataset,
  peopleById: Map<string, Person>,
  sourcesById: Map<string, SourceRecord>,
  artifactsById: Map<string, Artifact>,
  rootId: string,
  lang: Lang,
  branches?: readonly ArchiveBranchConfig[],
): FilmScript {
  const pal = getBranchStyle(person.branch, branches);
  const nl = lang === 'nl';
  const t = (a: string, b: string) => (nl ? a : b);
  const branchLabel = nl ? pal.labelNl : pal.labelEn;
  const look = { accent: pal.accent, tint: pal.tint, branchLabel };

  const curated = findCurated(archive, 'person', person.id);
  if (curated) return composeCurated(curated, archive, peopleById, lang, look);

  const name = personName(person);
  const ref = personRef(person, lang);
  const occupation = pickLang(lang, person.occupationNl, person.occupationEn, person.occupation);
  const bio = pickLang(lang, person.bioNl, person.bioEn, person.bio);
  const father = person.fatherId ? peopleById.get(person.fatherId) : undefined;
  const mother = person.motherId ? peopleById.get(person.motherId) : undefined;
  const parents = [father, mother].filter((p): p is Person => !!p);
  const partners = resolve([...person.spouseIds, ...(person.formerSpouseIds ?? [])], peopleById);
  const children = resolve(person.childrenIds, peopleById).sort(byBirth);
  const sources = getLinkedSources(person, sourcesById);

  const rawEvents: LifeEvent[] = uniqueBy(
    [
      ...((person.events ?? []) as (LifeEvent | string)[]).filter((e): e is LifeEvent => typeof e === 'object'),
      ...archive.events.filter((e) => e.personIds?.includes(person.id)),
    ],
    (e) => e.id
  ).sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999));

  // Deduplicate semantically identical events (e.g. duplicate Birth/Death/Marriage rows with different IDs)
  const events: LifeEvent[] = uniqueBy(rawEvents, (e) => {
    if (e.year && (e.type === 'Birth' || e.type === 'Death' || e.type === 'Marriage')) {
      const pids = [...(e.personIds ?? [person.id])].sort().join(',');
      return `${e.type}|${e.year}|${pids}`;
    }
    return e.id;
  });
  const stories = archive.stories.filter((s) => s.linkedPersonIds?.includes(person.id));
  const artifacts = uniqueBy(
    [
      ...(person.artifactIds ?? []).map((id) => artifactsById.get(id)),
      ...archive.artifacts.filter((a) => a.linkedPersonIds?.includes(person.id)),
    ].filter((a): a is Artifact => !!a?.imageUrl),
    (a) => a.id
  );
  const rawLinkedPlaces = archive.places.filter((pl) => pl.personIds.includes(person.id));
  const personPlaceHaystack = normalise(
    [person.birthPlace, person.deathPlace, person.bioNl, person.bioEn, person.bio, ...events.map((e) => e.place)]
      .filter(Boolean)
      .join(' ')
  );
  // Privacy-filtered places: for living people, exclude uncorroborated undated place links
  // uniformly across maps, galleries, and scene backgrounds.
  const safeLinkedPlaces = person.isLiving
    ? rawLinkedPlaces.filter((pl) => {
        const keys = [pl.name, pl.nameNl, pl.nameEn].filter((n): n is string => !!n).flatMap(placeKeys);
        return keys.some((k) => personPlaceHaystack.includes(k));
      })
    : rawLinkedPlaces;
  const birthPlace = findPlace(person.birthPlace, archive.places);
  const deathPlace = findPlace(person.deathPlace, archive.places);
  const homePlace = [birthPlace, ...safeLinkedPlaces, deathPlace].find((p) => p?.heroImageUrl);

  const birthWhere = localPlace(person.birthPlace, archive.places, lang);
  const deathWhere = localPlace(person.deathPlace, archive.places, lang);
  const birthWhen = formatDate(person.birthDate, lang) || (person.birthYear ? String(person.birthYear) : '');
  const deathWhen = formatDate(person.deathDate, lang) || (person.deathYear ? String(person.deathYear) : '');

  const eventLabel = (e: LifeEvent): string => {
    if (e.type === 'Marriage') {
      const other = resolve((e.personIds ?? []).filter((id) => id !== person.id), peopleById).find((p) => isCouple(person, p));
      if (other) return t(`Huwelijk met ${personName(other)}`, `Marriage to ${personName(other)}`);
    }
    // Some events carry an English title only; in Dutch the kind of event says enough.
    if (nl && !e.titleNl) {
      const where = localPlace(e.place, archive.places, lang);
      return `${translateEventType(e.type, lang)}${where ? ` in ${where}` : ''}`;
    }
    return pickLang(lang, e.titleNl, e.titleEn, e.title);
  };
  const isOwnBirthOrDeath = (e: LifeEvent) =>
    e.type === 'Birth' ||
    e.type === 'Death' ||
    (e.year === person.birthYear && /birth|born|geboorte|geboren/i.test(e.title)) ||
    (e.year === person.deathYear && /death|died|overl/i.test(e.title));

  /* 1. Title */
  const bioSentences = splitSentences(bio);
  const opening = firstSentences(bio, 200) || `${name}. ${branchLabel}.`;
  const title: SceneDraft = {
    sceneType: 'chapter_title',
    mood: 'warm',
    chapterLabel: t('Portret', 'Portrait'),
    eyebrow: branchLabel,
    headline: name,
    subline: [ref.years, shortRole(occupation, 80)].filter(Boolean).join(' · ') || birthWhere || undefined,
    imageUrl: homePlace?.heroImageUrl ?? artifacts[0]?.imageUrl,
    yearStart: person.birthYear ? person.birthYear - 40 : undefined,
    yearEnd: person.birthYear,
    portrait: ref,
    say: [['narrator_main', opening]],
  };

  /* 2. Tree: one pair of grandparents, parents, the person with partner, children */
  const line = parents.find((p) => p.fatherId || p.motherId);
  const grandparents = resolve([line?.fatherId, line?.motherId], peopleById);
  const roleOf = (p: Person, kin: string) => (p.occupationNl || p.occupationEn || p.occupation ? `${kin} · ${shortRole(pickLang(lang, p.occupationNl, p.occupationEn, p.occupation), 26)}` : kin);
  const treeList = uniqueBy(
    [
      ...grandparents.map((p) => ({ person: p, role: roleOf(p, t('Grootouder', 'Grandparent')) })),
      ...parents.map((p) => ({ person: p, role: roleOf(p, p.id === father?.id ? t('Vader', 'Father') : t('Moeder', 'Mother')) })),
      { person, role: shortRole(occupation, 36) || t('Hoofdpersoon', 'Subject') },
      ...partners.slice(0, 1).map((p) => ({ person: p, role: isFormerCouple(person, p) ? t('Voormalig partner', 'Former partner') : t('Partner', 'Partner') })),
      ...children.slice(0, 2).map((p) => ({ person: p, role: t('Kind', 'Child') })),
    ],
    (x) => x.person.id
  );
  const parentLine = parents.length
    ? t(`${name} is een kind van ${joinNames(parents.map(personName), lang)}.`, `${name} is a child of ${joinNames(parents.map(personName), lang)}.`)
    : '';
  const grandLine =
    grandparents.length && line
      ? t(`Een generatie dieper staan ${joinNames(grandparents.map(personName), lang)}.`, `One generation deeper we find ${joinNames(grandparents.map(personName), lang)}.`)
      : '';
  const childLine = children.length
    ? children.length === 1
      ? t(`De lijn loopt verder met ${personName(children[0])}.`, `The line continues with ${personName(children[0])}.`)
      : t(
          `De lijn loopt verder met ${children.length} kinderen, onder wie ${joinNames(children.slice(0, 2).map(personName), lang)}.`,
          `The line continues with ${children.length} children, among them ${joinNames(children.slice(0, 2).map(personName), lang)}.`
        )
    : '';
  const tree: SceneDraft | null =
    treeList.length >= 2
      ? {
          sceneType: 'tree_climb',
          mood: 'triumphant',
          chapterLabel: t('Stamboom', 'Family tree'),
          eyebrow: t('Wortels en takken', 'Roots and branches'),
          headline: t('De lijn omhoog', 'Climbing the line'),
          ...buildTree(treeList, person.id, lang),
          say: [
            ['narrator_female', [grandLine, parentLine].filter(Boolean).join(' ')],
            [
              'narrator_main',
              childLine ||
                (partners.length ? t(`Naast ${name} staat ${personName(partners[0])}.`, `Beside ${name} stands ${personName(partners[0])}.`) : ''),
            ],
          ],
        }
      : null;

  /* 3. Map: dated places first, then places the archive links without a date */
  const stopFrom = (pl: PlaceNode, year: string | undefined, label: string): FilmMapStop => ({
    name: placeName(pl, lang),
    lat: pl.lat,
    lng: pl.lng,
    year,
    label: clip(label, 90),
    imageUrl: pl.heroImageUrl,
  });
  const dated: { at: number; key: string; stop: FilmMapStop }[] = [];
  if (birthPlace) dated.push({ at: person.birthYear ?? -1, key: birthPlace.id, stop: stopFrom(birthPlace, person.birthYear ? String(person.birthYear) : undefined, t('Geboorteplaats', 'Place of birth')) });
  for (const e of events) {
    if (isOwnBirthOrDeath(e) || typeof e.lat !== 'number' || typeof e.lng !== 'number') continue;
    const pl = findPlace(e.place, archive.places);
    const stop: FilmMapStop = {
      name: clip(localPlace(e.place, archive.places, lang), 40),
      lat: e.lat,
      lng: e.lng,
      year: e.year ? String(e.year) : undefined,
      label: clip(eventLabel(e), 90),
      imageUrl: pl?.heroImageUrl,
    };
    dated.push({
      at: e.year ?? 5000,
      key: pl?.id ?? `${normalise(stop.name)}|${e.lat.toFixed(2)}/${e.lng.toFixed(2)}`,
      stop,
    });
  }
  for (const pl of safeLinkedPlaces) {
    dated.push({ at: 6000, key: pl.id, stop: stopFrom(pl, undefined, t('Plaats in het dossier', 'Place in the record')) });
  }
  if (deathPlace) dated.push({ at: 7000, key: deathPlace.id, stop: stopFrom(deathPlace, person.deathYear ? String(person.deathYear) : undefined, t('Plaats van overlijden', 'Place of death')) });
  let stops = uniqueBy(
    dated.sort((a, b) => a.at - b.at).filter((d) => d.stop.name),
    (d) => d.key
  ).map((d) => d.stop);
  if (stops.length > 5) stops = [...stops.slice(0, 4), stops[stops.length - 1]];
  let mapHeadline = t('Een leven op de kaart', 'A life on the map');
  let mapLine =
    stops.length > 1
      ? t(`Het dossier voert langs ${joinNames(stops.map((s) => s.name), lang)}.`, `The record leads past ${joinNames(stops.map((s) => s.name), lang)}.`)
      : stops.length
      ? t(`Het spoor in het archief begint in ${stops[0].name}.`, `The trail in the archive starts in ${stops[0].name}.`)
      : '';
  if (stops.length === 0) {
    // Relatives' birthplaces, each labelled with whose place it is.
    stops = uniqueBy(
      [...parents, ...partners, ...children, ...grandparents].flatMap((p) => {
        const pl = findPlace(p.birthPlace, archive.places);
        return pl ? [stopFrom(pl, p.birthYear ? String(p.birthYear) : undefined, t(`Geboorteplaats van ${personName(p)}`, `Birthplace of ${personName(p)}`))] : [];
      }),
      (s) => s.name
    ).slice(0, 4);
    if (stops.length) {
      mapHeadline = t('Waar de familie vandaan kwam', 'Where the family came from');
      mapLine = t(`Van ${name} zelf is nog geen plaats bekend. De naaste familie wijst naar ${joinNames(stops.map((s) => s.name), lang)}.`, `No place is known yet for ${name}. The closest relatives point to ${joinNames(stops.map((s) => s.name), lang)}.`);
    }
  }
  if (stops.length === 0) {
    const members = new Set(archive.people.filter((p) => p.branch === person.branch).map((p) => p.id));
    stops = archive.places
      .map((pl) => ({ pl, n: pl.personIds.filter((id) => members.has(id)).length }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n)
      .slice(0, 3)
      .map(({ pl }) => stopFrom(pl, undefined, t(`Kernplaats van ${branchLabel}`, `Core place of ${branchLabel}`)));
    if (stops.length) {
      mapHeadline = t('Het gebied van deze tak', 'The country of this branch');
      mapLine = t(`Van ${name} is nog geen plaats bekend. De tak zelf had zijn kern in ${joinNames(stops.map((s) => s.name), lang)}.`, `No place is known yet for ${name}. The branch itself centred on ${joinNames(stops.map((s) => s.name), lang)}.`);
    }
  }
  const map: SceneDraft | null = stops.length
    ? {
        sceneType: 'journey_map',
        mood: 'warm',
        chapterLabel: t('Reiskaart', 'Journey'),
        eyebrow: t('Plaatsen in het dossier', 'Places in the record'),
        headline: mapHeadline,
        mapStops: stops,
        say: [
          ['narrator_main', mapLine],
          ['narrator_female', birthWhere && birthWhen ? (/^(gedoopt|baptised)/.test(birthWhen) ? `${birthWhen[0].toUpperCase()}${birthWhen.slice(1)}, ${birthWhere}.` : t(`Geboren: ${birthWhen}, ${birthWhere}.`, `Born: ${birthWhen}, ${birthWhere}.`)) : ''],
        ],
      }
    : null;

  /* 4. Timeline */
  const own: FilmMilestone[] = [];
  const addYear = (year: number | undefined, label: string) => {
    if (year && label) own.push({ year, yearLabel: String(year), label: clip(label, 62) });
  };
  addYear(person.birthYear, birthWhere ? t(`Geboren in ${birthWhere}`, `Born in ${birthWhere}`) : t('Geboren', 'Born'));
  const coveredChildBirthIds = new Set<string>();
  for (const e of events) {
    if (own.length >= 5) break;
    if (isOwnBirthOrDeath(e)) continue;
    const lbl = eventLabel(e);
    addYear(e.year, lbl);
    // Track children whose birth is already represented by an event so we never synthesize a duplicate.
    const normLbl = normalise(lbl);
    for (const c of children) {
      if (
        e.year &&
        c.birthYear &&
        e.year === c.birthYear &&
        (e.personIds?.includes(c.id) || normLbl.includes(normalise(c.firstName.split(' ')[0])))
      ) {
        coveredChildBirthIds.add(c.id);
      }
    }
  }
  if (own.length < 4) {
    for (const c of children.slice(0, 2)) {
      if (coveredChildBirthIds.has(c.id)) continue;
      addYear(c.birthYear, t(`Geboorte van ${personName(c)}`, `Birth of ${personName(c)}`));
    }
  }
  addYear(person.deathYear, deathWhere ? t(`Overleden in ${deathWhere}`, `Died in ${deathWhere}`) : t('Overleden', 'Died'));
  if (own.length === 0)
    for (const p of [...parents, ...partners, ...grandparents]) addYear(p.birthYear, t(`Geboorte van ${personName(p)}`, `Birth of ${personName(p)}`));
  if (own.length === 0) for (const s of stories.slice(0, 3)) addYear(s.year, storyTitle(s, lang));
  const ownDates = own.length > 0;
  if (!ownDates)
    for (const s of archive.stories.filter((x) => x.branch === person.branch).sort((a, b) => a.year - b.year).slice(0, 3))
      addYear(s.year, storyTitle(s, lang));
  const milestoneDedupKey = (m: FilmMilestone) => {
    const core = normalise(m.label ?? '')
      .replace(/\b(geboorte|geboren|birth|born)\b/g, 'birth')
      .replace(/\b(overleden|overlijden|died|death)\b/g, 'death')
      .replace(/\b(huwelijk|getrouwd|trouwt|marriage|married)\b/g, 'marriage')
      .replace(/\b(van|of|de|het|the|zoon|dochter|kind|son|daughter|child|is|in|met|to)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return `${m.year}|${core}`;
  };
  const milestones = uniqueBy(own, milestoneDedupKey).sort((a, b) => a.year - b.year);
  const flags = worldFlags(milestones, lang);
  const timeline: SceneDraft | null = milestones.length
    ? {
        sceneType: 'timeline_rush',
        mood: 'dramatic',
        chapterLabel: t('Tijdbalk', 'Timeline'),
        eyebrow: t('Familie en wereldgeschiedenis', 'Family and world history'),
        headline: t('In de loop van de tijd', 'In the course of time'),
        milestones: [...milestones, ...flags].sort((a, b) => a.year - b.year),
        say: [
          ['narrator_female', ownDates ? '' : t(`Van ${name} zelf zijn nog geen jaartallen bekend. Dit zijn ankerpunten van de tak.`, `No dates are known yet for ${name}. These are anchor points of the branch.`)],
          ['historian', milestones.slice(0, 3).map((m) => `${m.yearLabel}: ${m.label}.`).join(' ')],
          [
            'historian',
            flags.length
              ? `${t('Intussen in de wereld.', 'Meanwhile in the world.')} ${flags.slice(0, 2).map((f) => `${f.year}: ${f.worldContext}.`).join(' ')}`
              : '',
          ],
        ],
      }
    : null;

  /* 5. Duet: partner, otherwise the parents */
  let duet: SceneDraft | null = null;
  const pair: [Person, Person] | null = partners[0] ? [person, partners[0]] : parents.length === 2 ? [parents[0], parents[1]] : null;
  if (pair) {
    const [l, r] = pair;
    const former = isFormerCouple(l, r);
    const wedding = events.find((e) => e.type === 'Marriage' && e.personIds?.includes(r.id));
    const where = wedding ? localPlace(wedding.place, archive.places, lang) : '';
    const when = wedding ? formatDate(wedding.date, lang) || (wedding.year ? String(wedding.year) : '') : '';
    const couple = isCouple(l, r);
    duet = {
      sceneType: 'portrait_duet',
      mood: 'intimate',
      chapterLabel: partners[0] ? t('Samen', 'Together') : t('Ouders', 'Parents'),
      eyebrow: partners[0] ? t('Twee levens', 'Two lives') : t(`De ouders van ${name}`, `The parents of ${name}`),
      headline: `${l.firstName.split(' ')[0]} ${t('en', 'and')} ${r.firstName.split(' ')[0]}`,
      left: personRef(l, lang),
      right: personRef(r, lang),
      relationKind: former ? 'former' : couple ? 'marriage' : 'kin',
      relationBadge: former
        ? t('Voormalige partners', 'Former partners')
        : when
        ? t(`Getrouwd · ${when}`, `Married · ${when}`)
        : couple
        ? t('Partners', 'Partners')
        : t('Ouders', 'Parents'),
      say: [
        [
          'narrator_female',
          wedding && when && !former
            ? t(`${personName(l)} trouwt met ${personName(r)}: ${when}${where ? `, ${where}` : ''}.`, `${personName(l)} marries ${personName(r)}: ${when}${where ? `, ${where}` : ''}.`)
            : partners[0]
            ? t(`Het archief verbindt ${personName(l)} met ${personName(r)}.`, `The archive links ${personName(l)} with ${personName(r)}.`)
            : t(`${personName(l)} en ${personName(r)} zijn de ouders van ${name}.`, `${personName(l)} and ${personName(r)} are the parents of ${name}.`),
        ],
      ],
    };
  }

  /* 6. Evidence: a real scan, or the catalogue card of the best source */
  const scan = artifacts[0] && archivalFromArtifact(artifacts[0], lang);
  const card = recordCardOf(sources);
  let archival: SceneDraft | null = null;
  if (scan) {
    const { text, ...fields } = scan;
    archival = {
      sceneType: 'archival_zoom',
      mood: 'solemn',
      chapterLabel: t('Bewijsstuk', 'Evidence'),
      eyebrow: t('Uit het archief', 'From the archive'),
      ...fields,
      headline: fields.headline ?? '',
      say: [['historian', text]],
    };
  } else if (card) {
    archival = {
      sceneType: 'archival_zoom',
      mood: 'solemn',
      chapterLabel: t('Bron', 'Source'),
      eyebrow: t('Bronkaart', 'Source card'),
      headline: t('Waar dit op rust', 'What this rests on'),
      recordCard: card,
      highlightText: cardHighlight(card, lang),
      sourceLabel: card.repository,
      say: [
        [
          'historian',
          sources.length === 1
            ? t(`Dit dossier rust op één bron: ${card.repository || card.title}.`, `This record rests on one source: ${card.repository || card.title}.`)
            : t(`Dit dossier rust op ${sources.length} bronnen, waaronder ${card.repository || card.title}.`, `This record rests on ${sources.length} sources, including ${card.repository || card.title}.`),
        ],
      ],
    };
  }

  /* 7. Quotation, only when one is literally present in the archive */
  let quote: SceneDraft | null = null;
  for (const s of stories) {
    const q = mineQuote(pickLang(lang, s.bodyNl, s.bodyEn, s.body)) ?? mineQuote(storyText(s, lang));
    if (!q) continue;
    quote = {
      sceneType: 'voice_quote',
      mood: 'intimate',
      chapterLabel: t('Citaat', 'Quotation'),
      eyebrow: `${t('Uit de bronnen', 'From the sources')} · ${storyWhen(s, lang)}`,
      headline: storyTitle(s, lang),
      quoteText: q,
      quoteAuthor: clip(storyTitle(s, lang), 70),
      sourceLabel: clip(s.sourceCitation, 110),
      say: [['narrator_main', q]],
    };
    break;
  }
  const pull = quote ? undefined : branchQuote(person.branch, archive, lang);
  const lived = person.birthYear ?? person.deathYear;
  if (pull?.year && lived && Math.abs(lived - pull.year) <= 60) {
    quote = {
      sceneType: 'voice_quote',
      mood: 'intimate',
      chapterLabel: t('Citaat', 'Quotation'),
      eyebrow: `${t('Uit de kroniek van de tak', 'From the chronicle of the branch')} · ${branchLabel}`,
      headline: '',
      quoteText: pull.text,
      quoteAuthor: pull.author,
      say: [['narrator_main', pull.text]],
    };
  }

  /* 8. Photo wall */
  const relatives = uniqueBy([person, ...partners, ...parents, ...children, ...grandparents], (p) => p.id);
  const gallery: FilmGalleryItem[] = uniqueBy(
    [
      ...(person.gallery ?? []).map((g) => ({ imageUrl: g.url, caption: clip(pickLang(lang, g.captionNl, g.captionEn, g.caption), 90) })),
      ...relatives.filter((p) => p.portrait).map((p) => ({ imageUrl: p.portrait!, caption: `${personName(p)}${lifespan(p, lang) ? ` · ${lifespan(p, lang)}` : ''}` })),
      ...artifacts.slice(1).map((a) => ({ imageUrl: a.imageUrl, caption: clip(artifactTitle(a, lang), 90) })),
      ...uniqueBy([birthPlace, ...safeLinkedPlaces, deathPlace, ...stops.map((s) => findPlace(s.name, archive.places)), ...relatives.map((p) => findPlace(p.birthPlace, archive.places))].filter((p): p is PlaceNode => !!p?.heroImageUrl), (p) => p.id).map((pl) => ({
        imageUrl: pl.heroImageUrl!,
        caption: `${placeName(pl, lang)} · ${placeCaption(pl, lang)}`,
      })),
    ].filter((g) => !!g.imageUrl),
    (g) => g.imageUrl
  );
  if (gallery.length < 3) {
    // Top up with core places of the branch; the caption says that is what they are.
    const members = new Set(archive.people.filter((p) => p.branch === person.branch).map((p) => p.id));
    const extra = archive.places
      .filter((pl) => pl.heroImageUrl && !gallery.some((g) => g.imageUrl === pl.heroImageUrl))
      .map((pl) => ({ pl, n: pl.personIds.filter((id) => members.has(id)).length }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n)
      .slice(0, 4 - gallery.length);
    gallery.push(...extra.map(({ pl }) => ({ imageUrl: pl.heroImageUrl!, caption: `${placeName(pl, lang)} · ${t('plaats van de tak', 'place of the branch')} ${branchLabel}` })));
  }
  const wall: SceneDraft | null =
    gallery.length >= 3
      ? {
          sceneType: 'photo_wall',
          mood: 'warm',
          chapterLabel: t('Fotowand', 'Photo wall'),
          eyebrow: t('Beelden uit het archief', 'Images from the archive'),
          headline: t('Gezichten en plaatsen', 'Faces and places'),
          galleryItems: gallery.slice(0, 6),
          say: [
['narrator_female', t(`Gezichten en plaatsen rond ${name}, in ${Math.min(6, gallery.length)} beelden uit het archief.`, `Faces and places around ${name}, in ${Math.min(6, gallery.length)} images from the archive.`)],
          ],
        }
      : null;

  /* 9. Second title: a chronicle story, or the rest of the biography */
  const restOfBio = bioSentences.slice(splitSentences(opening).length).join(' ');
  const story = stories[0];
  const storyArt = story?.artifactId ? artifactsById.get(story.artifactId) : undefined;
  let second: SceneDraft | null = null;
  if (story) {
    const [a = '', ...b] = splitSentences(storyText(story, lang));
    second = {
      sceneType: 'chapter_title',
      mood: 'dramatic',
      chapterLabel: t('Kroniek', 'Chronicle'),
      eyebrow: [t('Uit de kroniek', 'From the chronicle'), story.place && localPlace(story.place, archive.places, lang)].filter(Boolean).join(' · '),
      headline: clip(storyTitle(story, lang), 80),
      yearStart: story.year ? story.year - 25 : undefined,
      yearEnd: story.year || undefined,
      imageUrl: storyArt?.imageUrl ?? story.thumbnailUrl ?? findPlace(story.place, archive.places)?.heroImageUrl ?? artifacts[1]?.imageUrl,
      sourceLabel: clip(story.sourceCitation, 90),
      say: [
        ['narrator_main', clip(a, 260)],
        ['narrator_female', firstSentences(b.join(' '), 200)],
      ],
    };
  } else {
    second = {
      sceneType: 'chapter_title',
      mood: 'solemn',
      chapterLabel: t('Levensloop', 'Life'),
      eyebrow: t('Wat het archief vertelt', 'What the archive tells us'),
      headline: shortRole(occupation, 70) || (birthWhere ? t(`Sporen in ${birthWhere}`, `Traces in ${birthWhere}`) : t('Sporen in de akten', 'Traces in the records')),
      imageUrl: safeLinkedPlaces[1]?.heroImageUrl ?? deathPlace?.heroImageUrl ?? homePlace?.heroImageUrl,
      yearStart: person.deathYear ? person.birthYear ?? person.deathYear - 40 : undefined,
      yearEnd: person.deathYear,
      say: [
        [
          'narrator_female',
          firstSentences(restOfBio, 230) ||
            (deathWhen
              ? t(`Het laatste jaartal in dit dossier is ${deathWhen}.`, `The last date in this record is ${deathWhen}.`)
              : t(`Meer over ${name} moet nog uit de akten komen.`, `More about ${name} has yet to emerge from the records.`)),
        ],
      ],
    };
  }

  /* 10. Finale */
  const relation = describeRelationToRoot(rootId, person.id, peopleById, lang, branches);
  const root = peopleById.get(rootId);
  const related = root && root.id !== person.id && relation && relation !== branchLabel;
  const legacy: SceneDraft = {
    sceneType: 'legacy_constellation',
    mood: 'triumphant',
    chapterLabel: t('Nalatenschap', 'Legacy'),
    eyebrow: t('Verbonden met het heden', 'Connected to the present'),
    headline: name,
    subline: [ref.years, related ? `${relation} ${t('van', 'of')} ${personName(root)}` : ''].filter(Boolean).join(' · ') || undefined,
    ...legacyFields(person, [person], archive, peopleById, lang, branchLabel),
    say: [
      [
        'narrator_main',
        t(
          `${name}${sources.length ? `, vastgelegd in ${sources.length} ${sources.length === 1 ? 'bron' : 'bronnen'}` : ''}. Een van de ${archive.people.length} namen in dit archief.`,
          `${name}${sources.length ? `, recorded in ${sources.length} ${sources.length === 1 ? 'source' : 'sources'}` : ''}. One of ${archive.people.length} names in this archive.`
        ),
      ],
    ],
  };

  const scenes = arrange([title, tree, map, timeline, duet, archival, quote, wall, second, legacy], 10);
  return finishScript({
    id: `film-person-${person.id}`,
    kind: 'person',
    title: name,
    subtitle: ref.years || branchLabel,
    branchLabel,
    accentHex: pal.accent,
    tintHex: pal.tint,
    personId: person.id,
    branchId: person.branch,
    curated: false,
    scenes: scenes.map((s, i) => buildScene(person.id, i, s)),
  });
}

/* ------------------------------------------------------------------ */
/* Branch film                                                         */
/* ------------------------------------------------------------------ */

/** The longest parent-to-child line inside the branch that reaches the present family, else the longest line. */
function longestLine(members: Person[], people: People, archive: FamilyArchiveDataset): Person[] {
  const inBranch = new Set(members.map((p) => p.id));
  const climb = (start: Person): Person[] => {
    const memo = new Map<string, Person[]>();
    const up = (p: Person, depth: number): Person[] => {
      const known = memo.get(p.id);
      if (known) return known;
      memo.set(p.id, [p]);
      if (depth > 24) return [p];
      const best = resolve([p.fatherId, p.motherId], people)
        .filter((x) => inBranch.has(x.id))
        .map((x) => up(x, depth + 1))
        .sort((a, b) => b.length - a.length)[0];
      const path = best ? [...best, p] : [p];
      memo.set(p.id, path);
      return path;
    };
    return up(start, 0);
  };
  const fromPresent = resolve(presentIds(archive), people)
    .flatMap((p) => {
      // Walk up from today until the branch begins.
      const seen = new Set([p.id]);
      const queue = [p];
      const entries: Person[] = [];
      for (let i = 0; i < queue.length; i++) {
        if (inBranch.has(queue[i].id)) entries.push(queue[i]);
        else
          for (const x of resolve([queue[i].fatherId, queue[i].motherId], people))
            if (!seen.has(x.id)) {
              seen.add(x.id);
              queue.push(x);
            }
      }
      return entries;
    })
    .map(climb)
    .sort((a, b) => b.length - a.length)[0];
  if (fromPresent && fromPresent.length >= 3) return fromPresent;
  return members.map(climb).sort((a, b) => b.length - a.length)[0] ?? [];
}

export function composeBranchFilm(
  branch: LineageBranch,
  archive: FamilyArchiveDataset,
  lang: Lang,
  branches?: readonly ArchiveBranchConfig[],
): FilmScript | null {
  const meta = getBranchFilmCatalog(branches).find((b) => b.branch === branch);
  if (!meta) return null;
  const members = archive.people.filter((p) => p.branch === branch);
  if (members.length === 0) return null;

  const people: People = new Map(archive.people.map((p) => [p.id, p]));
  const nl = lang === 'nl';
  const t = (a: string, b: string) => (nl ? a : b);
  const label = nl ? meta.titleNl : meta.titleEn;
  const look = { accent: meta.accentHex, tint: meta.tintHex, branchLabel: label };

  const curated = findCurated(archive, 'branch', branch);
  if (curated) return composeCurated(curated, archive, people, lang, look);

  const ids = new Set(members.map((p) => p.id));
  const count = (list: string[]) => list.filter((id) => ids.has(id)).length;
  const places = archive.places
    .map((pl) => ({ pl, n: count(pl.personIds) }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
    .map((x) => x.pl);
  const heroPlaces = places.filter((p) => p.heroImageUrl);
  const artifacts = archive.artifacts
    .filter((a) => a.imageUrl && count(a.linkedPersonIds ?? []) > 0)
    .sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999));
  const scans = artifacts.filter((a) => a.category !== 'Portrait' && (a.summary || a.summaryNl));
  const stories = archive.stories.filter((s) => s.branch === branch);
  const topStories = [...stories]
    .sort((a, b) => (b.bodyNl || b.body).length - (a.bodyNl || a.body).length)
    .slice(0, 6)
    .sort((a, b) => a.year - b.year);
  const portraits = members.filter((p) => p.portrait && p.portraitProvenance?.status === 'verified').sort(byBirth);
  const years = members.map((p) => p.birthYear).filter((y): y is number => !!y);
  const firstYear = years.length ? Math.min(...years) : Number(/\d{4}/.exec(meta.eraLabel)?.[0] ?? archive.meta.stats.earliestYear);
  const lastYear = Number(meta.eraLabel.match(/\d{4}/g)?.pop() ?? archive.meta.stats.latestYear);
  const eraLabel = meta.eraLabel || [firstYear, lastYear].filter(Boolean).join(' – ');
  const sourceTotal = new Set(members.flatMap((p) => p.sourceIds)).size;

  const title: SceneDraft = {
    sceneType: 'chapter_title',
    mood: 'dramatic',
    chapterLabel: t('Proloog', 'Prologue'),
    eyebrow: `${t('Familiedocumentaire', 'Family documentary')} · ${eraLabel}`,
    headline: label,
    subline: nl ? meta.subtitleNl : meta.subtitleEn,
    imageUrl: heroPlaces[0]?.heroImageUrl ?? artifacts[0]?.imageUrl,
    yearStart: firstYear,
    yearEnd: lastYear,
    say: [
      ['narrator_main', `${nl ? meta.subtitleNl : meta.subtitleEn}.`],
      ['narrator_female', t(`${members.length} mensen in deze tak, teruggevonden in ${sourceTotal} bronnen.`, `${members.length} people in this branch, traced through ${sourceTotal} sources.`)],
    ],
  };

  const line = longestLine(members, people, archive);
  const wanted = Math.min(6, line.length);
  // Oldest first; consecutive picks stay parent and child as far as six nodes allow.
  const climbers = line.length <= 6 ? line : [line[0], ...line.slice(line.length - wanted + 1)];
  const tree: SceneDraft | null =
    climbers.length >= 2
      ? {
          sceneType: 'tree_climb',
          mood: 'triumphant',
          chapterLabel: t('Stamlijn', 'Bloodline'),
          eyebrow: t('Van ouder op kind', 'From parent to child'),
          headline: t('Klim door de stamboom', 'Climbing the family tree'),
          ...buildTree(
            climbers.map((p) => ({ person: p, role: shortRole(pickLang(lang, p.occupationNl, p.occupationEn, p.occupation), 40) })),
            climbers[climbers.length - 1].id,
            lang
          ),
          say: [
            ['narrator_main', t(`Deze lijn begint bij ${personName(line[0])}.`, `This line starts with ${personName(line[0])}.`)],
            ['narrator_female', t(`Van ouder op kind loopt die door tot ${personName(line[line.length - 1])}.`, `From parent to child it runs on to ${personName(line[line.length - 1])}.`)],
          ],
        }
      : null;

  // Date a place by the first branch member born there, never by the oldest record of the town itself.
  const firstBirth = new Map<string, number>();
  for (const p of members) {
    const pl = p.birthYear ? findPlace(p.birthPlace, places) : undefined;
    if (pl) firstBirth.set(pl.id, Math.min(firstBirth.get(pl.id) ?? 9999, p.birthYear!));
  }
  const mapped = heroPlaces.slice(0, 5).sort((a, b) => (firstBirth.get(a.id) ?? 9999) - (firstBirth.get(b.id) ?? 9999));
  const map: SceneDraft | null = mapped.length
    ? {
        sceneType: 'journey_map',
        mood: 'warm',
        chapterLabel: t('Reiskaart', 'Journey'),
        eyebrow: t('De plaatsen van de tak', 'The places of the branch'),
        headline: t('Een spoor over de kaart', 'A trail across the map'),
        mapStops: mapped.map((pl) => ({
          name: placeName(pl, lang),
          lat: pl.lat,
          lng: pl.lng,
          year: firstBirth.has(pl.id) ? String(firstBirth.get(pl.id)) : undefined,
          label: placeCaption(pl, lang),
          imageUrl: pl.heroImageUrl,
        })),
        say: [
          ['narrator_main', t(`De akten wijzen naar ${joinNames(mapped.map((p) => placeName(p, lang)), lang)}.`, `The records point to ${joinNames(mapped.map((p) => placeName(p, lang)), lang)}.`)],
          ['narrator_female', firstSentences(pickLang(lang, mapped[0].summaryNl, mapped[0].summaryEn, mapped[0].summary), 210)],
        ],
      }
    : null;

  const own: FilmMilestone[] = topStories.slice(0, 5).map((s) => ({ year: s.year, yearLabel: String(s.year), label: clip(storyTitle(s, lang), 62) }));
  const flags = worldFlags(own, lang);
  const timeline: SceneDraft | null = own.length
    ? {
        sceneType: 'timeline_rush',
        mood: 'dramatic',
        chapterLabel: t('Tijdbalk', 'Timeline'),
        eyebrow: t('Familie en wereldgeschiedenis', 'Family and world history'),
        headline: t('Door de eeuwen', 'Through the centuries'),
        milestones: [...own, ...flags].sort((a, b) => a.year - b.year),
        say: [
          ['historian', own.slice(0, 2).map((m) => `${m.yearLabel}: ${m.label}.`).join(' ')],
          ['historian', own.slice(2, 5).map((m) => `${m.yearLabel}: ${m.label}.`).join(' ')],
        ],
      }
    : null;

  const couple = [...portraits, ...members]
    .flatMap((p) => resolve(p.spouseIds, people).map((s): [Person, Person] => [p, s]))
    .filter(([a, b]) => !isFormerCouple(a, b))
    .sort((x, y) => Number(!!y[0].portrait) + Number(!!y[1].portrait) - Number(!!x[0].portrait) - Number(!!x[1].portrait))[0];
  const duet: SceneDraft | null = couple
    ? {
        sceneType: 'portrait_duet',
        mood: 'intimate',
        chapterLabel: t('Samen', 'Together'),
        eyebrow: t('Twee families, één gezin', 'Two families, one household'),
        headline: `${couple[0].firstName.split(' ')[0]} ${t('en', 'and')} ${couple[1].firstName.split(' ')[0]}`,
        left: personRef(couple[0], lang),
        right: personRef(couple[1], lang),
        relationKind: 'marriage',
        relationBadge: t('Partners', 'Partners'),
        say: [
          [
            'narrator_female',
            firstSentences(pickLang(lang, couple[0].bioNl, couple[0].bioEn, couple[0].bio), 230) ||
              t(`${personName(couple[0])} en ${personName(couple[1])}.`, `${personName(couple[0])} and ${personName(couple[1])}.`),
          ],
        ],
      }
    : null;

  const archivalScene = (a: Artifact | undefined): SceneDraft | null => {
    if (!a) return null;
    const { text, ...fields } = archivalFromArtifact(a, lang);
    return {
      sceneType: 'archival_zoom',
      mood: 'solemn',
      chapterLabel: t('Bewijsstuk', 'Evidence'),
      eyebrow: t('Uit het archief', 'From the archive'),
      ...fields,
      headline: fields.headline ?? '',
      say: [['historian', text]],
    };
  };
  const branchCard = recordCardOf(archive.sources.filter((s) => members.some((p) => p.sourceIds.includes(s.id))));
  const archival: SceneDraft | null =
    archivalScene(scans[0]) ??
    (branchCard
      ? {
          sceneType: 'archival_zoom',
          mood: 'solemn',
          chapterLabel: t('Bron', 'Source'),
          eyebrow: t('Bronkaart', 'Source card'),
          headline: t('Waar dit op rust', 'What this rests on'),
          recordCard: branchCard,
          highlightText: cardHighlight(branchCard, lang),
          sourceLabel: branchCard.repository,
          say: [['historian', t(`Een van de ${sourceTotal} bronnen onder deze tak: ${branchCard.title}.`, `One of the ${sourceTotal} sources behind this branch: ${branchCard.title}.`)]],
        }
      : null);

  let quote: SceneDraft | null = null;
  const pull = branchQuote(branch, archive, lang);
  if (pull) {
    quote = {
      sceneType: 'voice_quote',
      mood: 'intimate',
      chapterLabel: t('Citaat', 'Quotation'),
      eyebrow: t('Uit de bronnen', 'From the sources'),
      headline: '',
      quoteText: pull.text,
      quoteAuthor: pull.author,
      say: [['narrator_main', pull.text]],
    };
  } else {
    const hit = stories.map((s) => ({ s, q: mineQuote(pickLang(lang, s.bodyNl, s.bodyEn, s.body)) })).find((x) => x.q);
    if (hit?.q)
      quote = {
        sceneType: 'voice_quote',
        mood: 'intimate',
        chapterLabel: t('Citaat', 'Quotation'),
        eyebrow: `${t('Uit de bronnen', 'From the sources')} · ${storyWhen(hit.s, lang)}`,
        headline: storyTitle(hit.s, lang),
        quoteText: hit.q,
        quoteAuthor: clip(storyTitle(hit.s, lang), 70),
        sourceLabel: clip(hit.s.sourceCitation, 110),
        say: [['narrator_main', hit.q]],
      };
  }

  const wallItems = uniqueBy(
    [
      ...portraits.map((p) => ({ imageUrl: p.portrait!, caption: `${personName(p)}${lifespan(p, lang) ? ` · ${lifespan(p, lang)}` : ''}` })),
      ...heroPlaces.slice(1).map((pl) => ({ imageUrl: pl.heroImageUrl!, caption: `${placeName(pl, lang)} · ${placeCaption(pl, lang)}` })),
    ],
    (g) => g.imageUrl
  ).slice(0, 6);
  const wall: SceneDraft | null =
    wallItems.length >= 3
      ? {
          sceneType: 'photo_wall',
          mood: 'warm',
          chapterLabel: t('Fotowand', 'Photo wall'),
          eyebrow: t('Beelden uit het archief', 'Images from the archive'),
          headline: t('Gezichten en plaatsen', 'Faces and places'),
          galleryItems: wallItems,
          say: [['narrator_female', `${wallItems.slice(0, 4).map((g) => g.caption.split(' · ')[0]).join('. ')}.`]],
        }
      : null;

  const turning = [...topStories].sort((a, b) => (b.bodyNl || b.body).length - (a.bodyNl || a.body).length)[0];
  let chapter: SceneDraft | null = null;
  if (turning) {
    const [a = '', ...b] = splitSentences(storyText(turning, lang));
    chapter = {
      sceneType: 'chapter_title',
      mood: 'dramatic',
      chapterLabel: t('Kantelpunt', 'Turning point'),
      eyebrow: [storyWhen(turning, lang), localPlace(turning.place, archive.places, lang)].filter(Boolean).join(' · '),
      headline: clip(storyTitle(turning, lang), 80),
      yearStart: turning.year - 40,
      yearEnd: turning.year,
      imageUrl:
        archive.artifacts.find((x) => x.id === turning.artifactId)?.imageUrl ??
        turning.thumbnailUrl ??
        findPlace(turning.place, archive.places)?.heroImageUrl ??
        heroPlaces[1]?.heroImageUrl,
      sourceLabel: clip(turning.sourceCitation, 90),
      say: [
        ['narrator_main', clip(a, 260)],
        ['narrator_female', firstSentences(b.join(' '), 220)],
      ],
    };
  }

  const legacy: SceneDraft = {
    sceneType: 'legacy_constellation',
    mood: 'triumphant',
    chapterLabel: t('Slot', 'Epilogue'),
    eyebrow: t('Verbonden met het heden', 'Connected to the present'),
    headline: label,
    subline: eraLabel,
    ...legacyFields(undefined, members, archive, people, lang, label),
    say: [['narrator_main', t(`${label}. ${members.length} namen, bewaard in het familiearchief.`, `${label}. ${members.length} names, kept in the family archive.`)]],
  };

  const scenes = arrange([title, tree, map, timeline, duet, archival, quote, chapter, wall, legacy], 10);
  return finishScript({
    id: `film-branch-${branch}`,
    kind: 'branch',
    title: label,
    subtitle: `${eraLabel} · ${members.length} ${t('personen', 'people')}`,
    branchLabel: label,
    accentHex: meta.accentHex,
    tintHex: meta.tintHex,
    branchId: branch,
    curated: false,
    scenes: scenes.map((s, i) => buildScene(branch, i, s)),
  });
}
