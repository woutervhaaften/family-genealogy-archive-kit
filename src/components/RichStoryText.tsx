import React, { useMemo } from 'react';
import { Lang, LineageBranch, Person, TimelineStory } from '../types/genealogy';
import { HoverPreviewCard } from './chat/HoverPreviewCard';
import { ArchiveLookupContext } from './chat/types';
import { TREE_SCOPES } from '../utils/i18n';

export const BRANCH_KEYS: LineageBranch[] = [...TREE_SCOPES, 'core'];

export function parseBranch(raw?: string | null): LineageBranch | undefined {
  const key = raw?.trim().toLowerCase().replace(/[\s_]+/g, '-');
  return BRANCH_KEYS.find((branch) => branch === key);
}

// Only a missing tag may inherit the primary subject's branch.
export function storyBranch(story: TimelineStory, peopleById: Map<string, Person>): LineageBranch {
  if (story.branch?.trim()) return parseBranch(story.branch) ?? 'core';
  return peopleById.get(story.linkedPersonIds?.[0])?.branch ?? 'core';
}

export interface RichStoryTextProps {
  text?: string | null;
  variant?: 'reader' | 'card' | 'compact';
  leadFirstParagraph?: boolean;
  className?: string;
  /** Optional map of visible archive people for hover-portrait linking in story prose. */
  peopleById?: Map<string, Person>;
  /** People explicitly linked to this story (take precedence when matching prose mentions). */
  priorityPeople?: Person[];
  /** Extra people this text is known to be about; weighs like `priorityPeople`. */
  preferredPersonIds?: Iterable<string>;
  /** Years the text covers, as [from, to] or a list of years. */
  contextYears?: [number, number] | number[] | null;
  archiveLookup?: ArchiveLookupContext;
  lang?: Lang;
  onSelectPerson?: (personId: string) => void;
}

type StoryBlock =
  | { kind: 'hr' }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'blockquote'; lines: string[] }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[] }
  | { kind: 'paragraph'; text: string; hasLeadIn: boolean };

const HR_RE = /^\s*(?:---+|\*\*\*+|___+)\s*$/;
const HEADING_RE = /^\s*(#{1,6})\s+(.+?)\s*#*$/;
const STANDALONE_BOLD_RE = /^\s*\*\*([^*\n]{2,140})\*\*\s*$/;
const BOLD_LEADIN_RE = /^\*\*[^*\n]{2,120}\*\*(?:\s+|$)/;
const QUOTE_RE = /^\s*>\s?(.*)$/;
const UL_RE = /^\s*[-*•]\s+(.*)$/;
const OL_RE = /^\s*\d+[.)]\s+(.*)$/;
const HONORIFIC_PREFIX_RE = /^(?:prof\.?\s+|dr\.?\s+|ds\.?\s+|mr\.?\s+|ir\.?\s+|jhr\.?\s+|jkvr\.?\s+)+/i;
const ABBREVIATION_RE =
  /^(prof|dr|ds|mr|geb|ged|overl|resp|afd|blz|jhr|mevr|dhr|wed|sept|oct|nov|dec|jan|feb|mrt|apr|aug|capt|rev|hon|ca|st|nr|etc|bijv|o\.a|m\.a\.w)$/i;

/**
 * Strip markdown tokens into clean plain text for teasers, accessibility labels,
 * search snippets, and reading-time estimates. Zero raw `**` or `#` ever leak.
 */
export function stripStoryMarkdown(text?: string | null): string {
  const raw = String(text ?? '').trim();
  if (!raw) return '';
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/^\s*(?:---+|\*\*\*+|___+)\s*$/gm, ' ')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/\*\*([^*\n]+?)\*\*/g, '$1')
    .replace(/__([^_\n]+?)__/g, '$1')
    .replace(/(^|[^\w*])\*([^*\n]+?)\*(?!\*)/g, '$1$2')
    .replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, '$1$2')
    .replace(/`([^`\n]+?)`/g, '$1')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Realistic reading time in minutes (minimum 1 min) from cleaned prose. */
export function estimateReadingMinutes(text?: string | null): number {
  const plain = stripStoryMarkdown(text);
  if (!plain) return 1;
  const words = plain.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 210));
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function cleanCandidateName(raw: string): string {
  return raw
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/['‘’"“”]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/* ------------------------------------------------------------------ */
/* Sentence boundaries                                                 */
/* ------------------------------------------------------------------ */

/** Abbreviations whose full stop never ends a sentence. */
const SENTENCE_ABBREVIATION_RE =
  /^(?:prof|dr|ds|mr|mrs|ms|ir|ing|drs|jhr|jkvr|mevr|mej|dhr|st|ste|ca|geb|ged|overl|begr|wed|resp|bijv|vgl|fol|blz|afb|inv|kapt|lt|kol|maj|sgt|capt|gen|rev|hon|zgn|enz|vs|nr|nrs)$/i;
/** These only abbreviate when a number follows ("KB nr. 5", "Decree no. 5", "22 okt. 1965"). */
const NUMERIC_ABBREVIATION_RE =
  /^(?:no|nos|art|p|pp|act|akte|jan|feb|mrt|mar|apr|jun|jul|aug|sep|sept|okt|oct|nov|dec)$/i;

/**
 * Splits prose into [start, end) sentence spans without breaking inside "KB nr. 5", "Dr. Hendriks",
 * "J.M. de Vries" or "o.a.". Newlines always end a sentence.
 */
export function splitSentenceSpans(text: string): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = [];
  const push = (from: number, to: number) => {
    let a = from;
    let b = to;
    while (a < b && /\s/.test(text[a])) a++;
    while (b > a && /\s/.test(text[b - 1])) b--;
    if (b > a) spans.push({ start: a, end: b });
  };
  let start = 0;
  for (const m of text.matchAll(/([.!?…]+)["'’”»)\]*]*\s+|\n+/g)) {
    const at = m.index;
    const end = at + m[0].length;
    if (m[1] === '.' && !m[0].includes('\n')) {
      const word = text.slice(Math.max(start, at - 24), at).match(/[\p{L}\p{N}.]+$/u)?.[0] ?? '';
      const next = text.slice(end, end + 1);
      if (/\p{Ll}/u.test(next)) continue;
      if (/^(?:\p{L}{1,2}\.)*\p{L}$/u.test(word) || SENTENCE_ABBREVIATION_RE.test(word)) continue;
      if (NUMERIC_ABBREVIATION_RE.test(word) && /\d/.test(next)) continue;
    }
    push(start, end);
    start = end;
  }
  push(start, text.length);
  return spans;
}

/* ------------------------------------------------------------------ */
/* Person mentions: alias index                                        */
/* ------------------------------------------------------------------ */

export interface PersonAliasEntry {
  person: Person;
  /** 'exact' = cleaned displayName or full firstName+lastName; 'short' = drops middle names; 'variant' = maiden/birth/nickname */
  tier: 'exact' | 'short' | 'variant';
}

export interface PersonMentionIndex {
  byAlias: Map<string, PersonAliasEntry[]>;
  /** Lowercase aliases that are the exact displayName / full name of at least one person. */
  exactAliases: Set<string>;
  regex: RegExp | null;
  /** Lowercase first names, used to recognise a match that is only the tail of a longer name. */
  firstNames?: Set<string>;
}

export interface MentionDisambiguationContext {
  peopleById?: Map<string, Person>;
  priorityPersonIds?: Set<string>;
  /** Already-resolved or clearly referenced anchor people in the same paragraph/sentence */
  contextPersonIds?: Set<string>;
  /** Anchors named in the same sentence before the mention: grammatically the closest. */
  sentencePersonIds?: Set<string>;
  /** Whom the text is about (the "he/she" of a biography). */
  subjectPersonIds?: Set<string>;
  /** Place/story/person year span [minYear, maxYear] */
  yearRange?: [number, number] | null;
  /** Full sentence or paragraph containing the mention */
  fullText: string;
  /** Start character index of the matched name inside fullText */
  matchStart: number;
  /** End character index of the matched name inside fullText */
  matchEnd: number;
}

const TIER_RANK: Record<PersonAliasEntry['tier'], number> = { exact: 0, short: 1, variant: 2 };
/** Placeholders for people whose first name is unknown; "Zoon de Vries" is prose, not a name. */
const PLACEHOLDER_FIRST_NAME_RE =
  /^(?:n\.?n\.?|onbekend|onbekende|unknown|unnamed|naamloos|kind|zoon|dochter|child|son|daughter|levenloos|doodgeboren|stillborn|familie|family|weduwe|widow)$/i;

const cleanUntitledName = (raw?: string | null) =>
  cleanCandidateName(String(raw ?? '')).replace(HONORIFIC_PREFIX_RE, '').trim();

/** Every name a person is written under, each with the strongest tier it qualifies for. */
function personAliases(p: Person): Map<string, PersonAliasEntry['tier']> {
  const out = new Map<string, PersonAliasEntry['tier']>();
  const add = (candidate: string, tier: PersonAliasEntry['tier']) => {
    const cleaned = candidate.replace(/\s+/g, ' ').trim();
    const words = cleaned.split(' ');
    if (cleaned.length < 6 || words.length < 2) return;
    // A capitalized start keeps lowercase phrases out.
    if (!/^\p{Lu}/u.test(cleaned) || PLACEHOLDER_FIRST_NAME_RE.test(words[0])) return;
    const key = cleaned.toLowerCase();
    const known = out.get(key);
    if (!known || TIER_RANK[tier] < TIER_RANK[known]) out.set(key, tier);
  };

  const display = String(p.displayName ?? '');
  const first = cleanUntitledName(p.firstName);
  const firstWord = first.split(' ')[0] ?? '';
  const last = cleanCandidateName(String(p.lastName ?? ''));
  const maiden = cleanCandidateName(String(p.maidenName ?? ''));

  add(cleanUntitledName(display), 'exact');
  if (first && last) add(`${first} ${last}`, 'exact');
  // An initial ("J. Bos") is too thin to stand for a whole first name.
  if (firstWord.replace(/\./g, '').length >= 2 && last) add(`${firstWord} ${last}`, 'short');

  // A birth surname can also occur directly after the given name.
  const born = display.match(/\((?:born|geb\.?|geboren)\s+(\p{Lu}[^)]+)\)/iu)?.[1];
  for (const birthName of [born && cleanCandidateName(born), maiden]) {
    if (!birthName || !firstWord) continue;
    add(`${firstWord} ${birthName}`, 'variant');
    if (first !== firstWord) add(`${first} ${birthName}`, 'variant');
    if (last) add(`${firstWord} ${last}-${birthName}`, 'variant');
  }

  const nicknames = [
    cleanCandidateName(String(p.nickname ?? '')),
    display.match(/['‘"“](\p{Lu}\p{Ll}{2,})['’"”]/u)?.[1] ?? '',
  ];
  for (const nick of nicknames) {
    if (nick.length < 3) continue;
    if (last) add(`${nick} ${last}`, 'variant');
    if (maiden) add(`${nick} ${maiden}`, 'variant');
  }
  return out;
}

/**
 * Longest-first alternation, grouped by first word. Only names sharing a first word compete, so
 * grouping keeps "Hendrik Jan Bakker" ahead of "Hendrik Bakker" while thousands of names stay fast.
 */
function compileAliasRegex(aliases: Iterable<string>): RegExp | null {
  const groups = new Map<string, string[]>();
  for (const alias of aliases) {
    const cut = alias.indexOf(' ');
    const head = alias.slice(0, cut);
    const rest = groups.get(head);
    if (rest) rest.push(alias.slice(cut + 1));
    else groups.set(head, [alias.slice(cut + 1)]);
  }
  if (groups.size === 0) return null;
  const pattern = [...groups]
    .map(([head, rests]) => {
      const tails = rests.sort((a, b) => b.length - a.length).map(escapeRegExp);
      return `${escapeRegExp(head)} (?:${tails.join('|')})`;
    })
    .join('|');
  try {
    return new RegExp(`(?<![\\p{L}\\p{N}])(?:${pattern})(?![\\p{L}\\p{N}])`, 'giu');
  } catch {
    return null;
  }
}

/** The index over the whole archive is the same for every text, so it is built once per people map. */
const mentionIndexCache = new WeakMap<Map<string, Person>, { size: number; index: PersonMentionIndex }>();

export function buildPersonMentionIndex(
  peopleById?: Map<string, Person>,
  priorityPeople?: Person[],
): PersonMentionIndex {
  // Priority people outside the map (hidden or loaded later) still need their names indexed.
  const extra = (priorityPeople ?? []).filter((p) => p?.id && !peopleById?.has(p.id));
  const cached = peopleById && extra.length === 0 ? mentionIndexCache.get(peopleById) : undefined;
  if (cached && cached.size === peopleById!.size) return cached.index;

  const byAlias = new Map<string, PersonAliasEntry[]>();
  const exactAliases = new Set<string>();
  const firstNames = new Set<string>();
  const seen = new Set<string>();
  const register = (person: Person) => {
    if (!person?.id || seen.has(person.id)) return;
    seen.add(person.id);
    const firstWord = cleanUntitledName(person.firstName).split(' ')[0];
    if (firstWord.length >= 3) firstNames.add(firstWord.toLowerCase());
    for (const [alias, tier] of personAliases(person)) {
      if (tier === 'exact') exactAliases.add(alias);
      const entries = byAlias.get(alias);
      if (entries) entries.push({ person, tier });
      else byAlias.set(alias, [{ person, tier }]);
    }
  };
  extra.forEach(register);
  peopleById?.forEach(register);

  const index: PersonMentionIndex = { byAlias, exactAliases, regex: compileAliasRegex(byAlias.keys()), firstNames };
  if (peopleById && extra.length === 0) mentionIndexCache.set(peopleById, { size: peopleById.size, index });
  return index;
}

/* ------------------------------------------------------------------ */
/* Person mentions: family graph                                       */
/* ------------------------------------------------------------------ */

interface FamilyLinks {
  size: number;
  children: Map<string, Set<string>>;
  parents: Map<string, Set<string>>;
}

const familyLinksCache = new WeakMap<Map<string, Person>, FamilyLinks>();

/** Parent and child ids, read from both sides: some records list a link on one side only. */
function getFamilyLinks(peopleById: Map<string, Person>): FamilyLinks {
  const cached = familyLinksCache.get(peopleById);
  if (cached && cached.size === peopleById.size) return cached;
  const links: FamilyLinks = { size: peopleById.size, children: new Map(), parents: new Map() };
  const add = (map: Map<string, Set<string>>, key: string, value: string) => {
    const set = map.get(key);
    if (set) set.add(value);
    else map.set(key, new Set([value]));
  };
  const link = (parentId: string | undefined, childId: string) => {
    if (!parentId) return;
    add(links.children, parentId, childId);
    add(links.parents, childId, parentId);
  };
  for (const p of peopleById.values()) {
    link(p.fatherId, p.id);
    link(p.motherId, p.id);
    for (const c of p.childrenIds ?? []) link(p.id, c);
  }
  familyLinksCache.set(peopleById, links);
  return links;
}

type MentionRelation =
  | 'child'
  | 'grandchild'
  | 'parent'
  | 'grandparent'
  | 'spouse'
  | 'sibling'
  | 'cousin'
  /** Dutch "neef"/"nicht" is both cousin and nephew/niece. */
  | 'collateral'
  | 'descendant'
  | 'ancestor';

const RELATION_SCORE: Record<MentionRelation, number> = {
  grandchild: 1500,
  child: 1300,
  parent: 1300,
  grandparent: 1300,
  spouse: 1300,
  descendant: 1100,
  ancestor: 1100,
  sibling: 900,
  cousin: 900,
  collateral: 900,
};

function isRelativeOf(
  candidate: Person,
  anchor: Person,
  relation: MentionRelation,
  peopleById: Map<string, Person>,
): boolean {
  const links = getFamilyLinks(peopleById);
  const childrenOf = (id: string) => [...(links.children.get(id) ?? [])];
  const parentsOf = (id: string) => [...(links.parents.get(id) ?? [])];
  const siblingsOf = (id: string) => parentsOf(id).flatMap(childrenOf).filter((s) => s !== id);
  const isGrandchild = (younger: Person, older: Person) =>
    parentsOf(younger.id).flatMap(parentsOf).includes(older.id);
  const isDescendant = (younger: Person, older: Person) => {
    let level = new Set([older.id]);
    for (let depth = 1; depth <= 12 && level.size > 0; depth++) {
      level = new Set([...level].flatMap(childrenOf));
      // Closer generations have their own words, so "voorouder van" starts at great-grandchildren.
      if (depth >= 3 && level.has(younger.id)) return true;
    }
    return false;
  };
  const isUncleOf = (older: Person, younger: Person) =>
    parentsOf(younger.id).flatMap(siblingsOf).includes(older.id);
  const isCousin = () =>
    !siblingsOf(anchor.id).includes(candidate.id) &&
    parentsOf(anchor.id).flatMap(siblingsOf).flatMap(childrenOf).includes(candidate.id);

  switch (relation) {
    case 'child':
      return childrenOf(anchor.id).includes(candidate.id);
    case 'parent':
      return childrenOf(candidate.id).includes(anchor.id);
    case 'grandchild':
      return isGrandchild(candidate, anchor);
    case 'grandparent':
      return isGrandchild(anchor, candidate);
    case 'spouse':
      return [
        ...(anchor.spouseIds ?? []),
        ...(anchor.formerSpouseIds ?? []),
      ].includes(candidate.id) || [
        ...(candidate.spouseIds ?? []),
        ...(candidate.formerSpouseIds ?? []),
      ].includes(anchor.id);
    case 'sibling':
      return siblingsOf(anchor.id).includes(candidate.id);
    case 'cousin':
      return isCousin();
    case 'collateral':
      return isCousin() || isUncleOf(candidate, anchor) || isUncleOf(anchor, candidate);
    case 'descendant':
      return isDescendant(candidate, anchor);
    case 'ancestor':
      return isDescendant(anchor, candidate);
  }
}

/* ------------------------------------------------------------------ */
/* Person mentions: reading the prose around a name                    */
/* ------------------------------------------------------------------ */

const NOT_IN_WORD = '(?<![\\p{L}-])';
const cue = (words: string, tail: string) => new RegExp(`${NOT_IN_WORD}(?:${words})${tail}$`, 'iu');
/** "zoon van de kapper Hendrik": an article and occupation may stand between cue and name. */
const DESCRIPTOR = '(?:(?:de|het|een|the|an?)\\s+(?:[\\p{Ll}-]+\\s+){1,3})?';
const OF = `(?:\\s+en\\s+naamgenoot|\\s+and\\s+namesake)?\\s+(?:van|of)\\s+${DESCRIPTOR}`;
const SIDE = '(?:\\s+van\\s+(?:vaders|moeders)\\s?(?:kant|zijde))?';
/** "zijn zoon Jan", "his son, Jan", "zijn ouders waren Jan": the name itself is the relative. */
const NAMED = `(?:\\s*,|\\s+(?:waren|was|were|heette|heetten))?\\s+${DESCRIPTOR}`;

/** What the named person is to the anchor, read from the words directly before the name. */
const RELATION_CUES: [RegExp, MentionRelation][] = [
  [cue('grootouders|grootvader|grootmoeder|opa|oma|grandparents?|grandfather|grandmother', `${SIDE}${OF}`), 'grandchild'],
  [cue('ouders|vader|moeder|parents?|father|mother', OF), 'child'],
  [cue('kleinzoon|kleindochter|kleinkind|grandson|granddaughter|grandchild', OF), 'grandparent'],
  [cue('zoon|zoontje|zonen|zoons|dochter|dochtertje|dochters|kind|kinderen|sons?|daughters?|child|children', OF), 'parent'],
  [cue('(?:(?:bet|oud)?over)groot(?:ouders|vader|moeder)|stam(?:vader|moeder)|voorouders?|voorvader|(?:great-)+grand(?:parents?|father|mother)|ancestors?|forefather', `${SIDE}${OF}`), 'descendant'],
  [cue('(?:achter)+klein(?:zoon|dochter|kind)|nakomelingen|nakomeling|afstammelingen|afstammeling|(?:great-)+grand(?:son|daughter|child)|descendants?', OF), 'ancestor'],
  [cue('echtgenoot|echtgenote|weduwe|weduwnaar|partner|verloofde|wife|husband|widow|widower|spouse|fianc[ée]e?', OF), 'spouse'],
  [cue('(?:her)?trouwde|(?:her)?trouwt|(?:her)?trouwden|huwde|huwt|(?:ge|her)trouwd|gehuwd|huwelijk|verloofde', `\\b[^.;:]{0,60}?\\smet\\s+${DESCRIPTOR}`), 'spouse'],
  [cue('married|marries|marriage|engaged|wed', `(?:\\s+to)?\\s+${DESCRIPTOR}`), 'spouse'],
  [cue('broer|zus|zuster|halfbroer|halfzus|tweelingbroer|tweelingzus|brother|sister|half-brother|half-sister', OF), 'sibling'],
  [cue('volle\\s+(?:neef|nicht)|(?:first\\s+)?cousin', OF), 'cousin'],
  [cue('neef|nicht|oom|tante|nephew|niece|uncle|aunt', OF), 'collateral'],

  [cue('grootvader|grootmoeder|opa|oma|grootouders|grandfather|grandmother|grandparents', NAMED), 'grandparent'],
  [cue('vader|moeder|ouders|father|mother|parents', NAMED), 'parent'],
  [cue('kleinzoon|kleindochter|kleinkinderen|grandson|granddaughter|grandchildren', NAMED), 'grandchild'],
  [cue('zoon|zoontje|dochter|dochtertje|zonen|zoons|dochters|kinderen|son|daughter|sons|daughters|children', NAMED), 'child'],
  [cue('echtgenoot|echtgenote|(?:zijn|haar)\\s+(?:vrouw|man)|wife|husband|widow|widower|weduwe|weduwnaar', NAMED), 'spouse'],
  [cue('broer|zus|zuster|broers|zussen|brother|sister|brothers|sisters', NAMED), 'sibling'],
  [cue('volle\\s+(?:neef|nicht)|cousin', NAMED), 'cousin'],
  [cue('neef|nicht|oom|tante|nephew|niece|uncle|aunt', NAMED), 'collateral'],
];

const TRAILING_HONORIFIC_RE =
  /(?<![\p{L}])(?:(?:prof|dr|ds|mr|ir|drs|jhr|jkvr|mevr|dhr|mrs|kapitein|kolonel|majoor|generaal|luitenant|captain|colonel|major|general|lieutenant|reverend|baron|barones)\.?\s+)+$/iu;
/** Names listed before this one: the cue of "ouders van Jan en Pieter" also holds for Pieter. */
const COORDINATED_NAMES_RE =
  /(?:\p{Lu}[\p{L}.'’-]*(?:\s+(?:van|de|der|den|von|ten|ter|la|le|\p{Lu}[\p{L}.'’-]*)){0,6}(?:\s*\([^()]{0,40}\))?(?:\s*,\s*|\s+(?:en|and|&)\s+))+$/u;

function readRelationCue(sentenceBefore: string): MentionRelation | null {
  const near = sentenceBefore.slice(-140).replace(/[*_"'“”‘]+$/g, '').replace(TRAILING_HONORIFIC_RE, '');
  for (const text of [near, near.replace(COORDINATED_NAMES_RE, '')]) {
    for (const [re, relation] of RELATION_CUES) if (re.test(text)) return relation;
  }
  return null;
}

const LATER_GENERATION = new Set<MentionRelation>(['child', 'grandchild', 'descendant']);
const EARLIER_GENERATION = new Set<MentionRelation>(['parent', 'grandparent', 'ancestor']);
/** Contemporaries at most: a sentence about one of them need not fall within the life of the other. */
const SAME_GENERATION = new Set<MentionRelation>(['sibling', 'cousin', 'collateral']);
/** People in these roles have reached adulthood, which rules out namesakes who died as children. */
const ADULT_ROLE = new Set<MentionRelation>(['parent', 'grandparent', 'ancestor', 'spouse']);

const DASH = '[–\\-−—]';
const LIFESPAN_RE = new RegExp(`\\([^()]{0,30}?\\d{4}\\s*${DASH}[^()]{0,30}\\)`, 'g');
const MARRIAGE_RE = /\b(?:(?:her)?trouwde\w*|(?:her)?trouwt|getrouwd|gehuwd|huwde\w*|huwelijk\w*|bruiloft|married|marriage|wedding)\b/i;

/** Years in running text, without the lifespans in brackets that belong to other people. */
function extractYears(text: string): number[] {
  return [
    ...text
      .replace(LIFESPAN_RE, ' ')
      .matchAll(/(?<![\d.,/:\-])(1[5-9]\d{2}|20[0-3]\d)(?![\d/]|[.,:]\d)/g),
  ].map((m) => Number(m[1]));
}

interface AttachedYears {
  birth?: number;
  death?: number;
}

/** Birth and death years the prose ties to this very mention. */
function readAttachedYears(before: string, after: string, isRelative: boolean): AttachedYears {
  const tail = after.replace(/^[*_"'”’]+/, '');
  const day = '(?:\\d{1,2}\\s+\\p{L}+\\.?\\s+|\\d{1,2}[-/]\\d{1,2}[-/])?';
  const circa = '(?:ca\\.?\\s*|c\\.\\s*|circa\\s+)?';
  const bracket = tail.match(
    new RegExp(
      `^\\s*\\((?:geb\\.?\\s*|geboren\\s+|born\\s+|\\*\\s*)?${circa}${day}(\\d{4})(?:\\s*${DASH}\\s*${circa}${day}(\\d{4}))?`,
      'iu',
    ),
  );
  if (bracket) return { birth: Number(bracket[1]), death: bracket[2] ? Number(bracket[2]) : undefined };
  const diedBracket = tail.match(new RegExp(`^\\s*\\((?:†|overl\\.?|overleden|died|d\\.)\\s*${circa}${day}(\\d{4})`, 'iu'));
  if (diedBracket) return { death: Number(diedBracket[1]) };

  const year = '(1[5-9]\\d{2}|20[0-3]\\d)(?!\\d)';
  const gap = (max: number) => `(?:(?!\\d{4}|\\s(?:en|and)\\s)[^,.;:()]){0,${max}}?`;
  // "zoon van Jan en Maria, geboren in 1916" dates the son; "Jan, geboren in 1916" dates Jan himself.
  const participle = isRelative ? '^\\s*' : '^\\s*,?\\s*';
  const lead = `(?:^\\s*,?\\s*(?:de|het|een|the|an?)?\\s*(?:[\\p{Ll}-]+\\s+)?(?:die|who)\\s+(?:(?:werd|was|is)\\s+)?|^\\s*(?:werd|was|is)\\s+)`;
  const clause = (verbs: string, finite: string): number | undefined => {
    const all = finite ? `${verbs}|${finite}` : verbs;
    const direct =
      tail.match(new RegExp(`(?:${lead}|${participle})(?:${verbs})\\s+${gap(45)}${year}`, 'iu')) ??
      (finite ? tail.match(new RegExp(`(?:${lead}|^\\s*)(?:${finite})\\s+${gap(45)}${year}`, 'iu')) : null);
    if (direct) return Number(direct[1]);
    // "werd op 14 maart 1884 in Utrecht geboren", "die in 1875 was geboren"
    const verbLast = tail.match(new RegExp(`${lead}(?:op|in|on)\\s+${gap(25)}${year}${gap(40)}\\s(?:${all})(?!\\p{L})`, 'iu'));
    if (verbLast) return Number(verbLast[1]);
    // "In 1891 werd Pieter de Vries geboren"
    if (new RegExp(`^\\s+(?:in\\s+\\p{Lu}[\\p{L}' -]{2,30}?\\s+)?(?:${verbs})(?!\\p{L})`, 'u').test(tail)) {
      const inverted = before.match(new RegExp(`${year}\\s+(?:werd|is|was)\\s+(?:\\p{Lu}\\p{L}*\\.\\s+)*$`, 'u'));
      if (inverted) return Number(inverted[1]);
    }
    return undefined;
  };
  // "de in 1891 geboren Pieter", "geboren op 2 september 1891 als Pieter"
  const birthBefore =
    before.match(new RegExp(`${year}\\s+(?:[^,.;:()]{0,20}\\s)?geboren\\s+$`, 'u')) ??
    before.match(new RegExp(`(?:geboren|born)\\s+(?:(?:op|in|on)\\s+[^,.;:()\\n]{0,20}?)?${year}\\s+(?:als|as)\\s+$`, 'iu'));
  return {
    birth: birthBefore ? Number(birthBefore[1]) : clause('geboren|born', ''),
    death: clause('overleden', 'overleed|overlijdt|stierf|died|dies'),
  };
}

/* ------------------------------------------------------------------ */
/* Person mentions: decision                                           */
/* ------------------------------------------------------------------ */

const MIN_SCORE = 250;
const MIN_MARGIN = 150;
const isYear = (y?: number | null): y is number => typeof y === 'number' && Number.isFinite(y);
const lastPossibleYear = (p: Person) => p.deathYear ?? (isYear(p.birthYear) ? p.birthYear + 95 : undefined);

function decideMention(entries: PersonAliasEntry[], ctx: MentionDisambiguationContext): Person | null {
  if (entries.length === 0) return null;
  const { fullText, matchStart, matchEnd, peopleById } = ctx;
  const priority = ctx.priorityPersonIds ?? new Set<string>();
  const context = ctx.contextPersonIds ?? new Set<string>();
  const subjects = ctx.subjectPersonIds ?? new Set<string>();
  const near = ctx.sentencePersonIds ?? new Set<string>();

  const spans = splitSentenceSpans(fullText);
  const at = spans.findIndex((s) => matchStart >= s.start && matchStart < s.end);
  const span = spans[at] ?? { start: 0, end: fullText.length };
  const before = fullText.slice(span.start, matchStart);
  const after = fullText.slice(matchEnd, Math.max(span.end, matchEnd));
  const relation = readRelationCue(before);
  const attached = readAttachedYears(before, after, relation !== null);
  const suffix = after.match(/^\s+(jr|sr|junior|senior)\b/i)?.[1]?.toLowerCase()[0];
  const title = before.match(/(?<!\p{L})(prof|dr|ds|mr|ir|jhr|jkvr)\.?\s+$/iu)?.[1]?.toLowerCase();

  const attachedConflict = (p: Person, limit: number) =>
    (isYear(attached.birth) && isYear(p.birthYear) && Math.abs(p.birthYear - attached.birth) > limit) ||
    (isYear(attached.death) && isYear(p.deathYear) && Math.abs(p.deathYear - attached.death) > limit) ||
    (isYear(attached.birth) && isYear(p.deathYear) && p.deathYear < attached.birth - 1) ||
    (isYear(attached.death) && isYear(p.birthYear) && p.birthYear > attached.death + 1);
  const birthMatch = (p: Person) =>
    isYear(attached.birth) && isYear(p.birthYear) && Math.abs(p.birthYear - attached.birth) <= 1;
  const deathMatch = (p: Person) =>
    isYear(attached.death) && isYear(p.deathYear) && Math.abs(p.deathYear - attached.death) <= 1;
  const attachedMatch = (p: Person) => !attachedConflict(p, 2) && (birthMatch(p) || deathMatch(p));

  // A full name beats a name with the middle names left out, unless the text itself points there.
  const hasExact = entries.some((e) => e.tier === 'exact');
  const pool = entries.filter(
    (e) => !hasExact || e.tier === 'exact' || priority.has(e.person.id) || attachedMatch(e.person),
  );

  // The couple's wedding dates the generations after it: the latest one told before this name.
  const previous = at > 0 ? fullText.slice(spans[at - 1].start, spans[at - 1].end) : '';
  const weddingYears = [previous, before].filter((s) => MARRIAGE_RE.test(s)).flatMap(extractYears);
  const weddingYear = weddingYears.length > 0 ? Math.max(...weddingYears) : undefined;

  const sentenceText = fullText.slice(span.start, span.end);
  const sentenceYears = extractYears(sentenceText);
  const paragraphYears = sentenceYears.length > 0 ? [] : extractYears(fullText);
  const isBirthSentence = /\b(?:geboren|geboorte|gedoopt|doop|born|birth|baptis)/i.test(sentenceText);

  const anchors = new Map<string, Person>();
  if (peopleById) {
    for (const id of [...subjects, ...near, ...context, ...priority]) {
      const anchor = peopleById.get(id);
      if (anchor) anchors.set(id, anchor);
    }
  }

  const relationScore = (p: Person): number => {
    if (!relation || !peopleById) return 0;
    let best = 0;
    for (const [id, anchor] of anchors) {
      if (id === p.id || !isRelativeOf(p, anchor, relation, peopleById)) continue;
      if (relation === 'child' && isYear(p.birthYear)) {
        const tooEarly = isYear(anchor.birthYear) && p.birthYear < anchor.birthYear + 14;
        const tooLate = isYear(anchor.deathYear) && p.birthYear > anchor.deathYear + 1;
        if (tooEarly || tooLate) continue;
      }
      best = Math.max(best, RELATION_SCORE[relation] + (near.has(id) || subjects.has(id) ? 200 : 0));
    }
    return best;
  };

  const impossible = (p: Person): boolean => {
    if (attachedConflict(p, 2)) return true;
    const ownSuffix = String(p.displayName ?? '').match(/\b(jr|sr|junior|senior)\b/i)?.[1]?.toLowerCase()[0];
    if (suffix && ownSuffix && suffix !== ownSuffix) return true;
    if (relation && ADULT_ROLE.has(relation) && isYear(p.birthYear) && isYear(p.deathYear) && p.deathYear - p.birthYear < 14) {
      return true;
    }
    if (relation === 'grandchild' && isYear(weddingYear)) {
      if (isYear(p.birthYear) && p.birthYear < weddingYear + 10) return true;
      if (isYear(p.deathYear) && p.deathYear < weddingYear + 20) return true;
    }
    return false;
  };

  const aliveIn = (p: Person, y: number, slack = 0) => {
    const end = lastPossibleYear(p);
    return (!isYear(p.birthYear) || p.birthYear <= y + slack) && (end === undefined || end >= y - slack);
  };
  const isDated = (p: Person) => isYear(p.birthYear) || isYear(p.deathYear);

  const scoreOf = ({ person: p, tier }: PersonAliasEntry): number => {
    let score = tier === 'exact' ? 200 : 0;
    if (attachedMatch(p)) {
      const complete =
        (!isYear(attached.birth) || birthMatch(p)) && (!isYear(attached.death) || deathMatch(p));
      score += complete ? 1400 : 1000;
    }
    if (priority.has(p.id)) score += 700;
    const kin = relationScore(p);
    score += kin;
    // Nobody is their own father or brother.
    if (relation && kin === 0 && subjects.has(p.id)) score -= 700;
    // The same name earlier in this text usually still means the same person.
    if (!relation && context.has(p.id)) score += 450;
    if (suffix && new RegExp(`\\b${suffix}(?:r|unior|enior)\\b`, 'i').test(String(p.displayName ?? ''))) score += 600;
    if (title && new RegExp(`^${title}\\b`, 'i').test(String(p.displayName ?? ''))) score += 200;

    if (!isDated(p)) return score;
    if (relation && LATER_GENERATION.has(relation)) return score; // The years are those of the elders.
    if (relation && EARLIER_GENERATION.has(relation)) {
      // Dates tell when the younger one acted, so the elder only has to be born well before.
      if (sentenceYears.length > 0 && isYear(p.birthYear)) {
        const y = Math.min(...sentenceYears);
        score += p.birthYear > y - 14 ? -400 : p.birthYear >= y - 110 ? 150 : 0;
      }
    } else if (relation && SAME_GENERATION.has(relation)) {
      if (sentenceYears.some((y) => aliveIn(p, y))) score += 100;
    } else if (sentenceYears.length > 0) {
      const alive = sentenceYears.filter((y) => aliveIn(p, y)).length / sentenceYears.length;
      if (alive === 1) {
        score += 350;
        // A birth sentence is about the newborn; any other one about somebody grown up.
        const fits =
          isBirthSentence && !relation
            ? sentenceYears.some((y) => p.birthYear === y)
            : sentenceYears.every((y) => !isYear(p.birthYear) || y - p.birthYear >= 14);
        if (fits) score += 250;
      } else if (sentenceYears.every((y) => !aliveIn(p, y, 2))) {
        score -= 400;
      } else if (alive < 0.5) {
        score -= 200;
      }
    } else if (paragraphYears.length > 0) {
      if (paragraphYears.every((y) => aliveIn(p, y))) score += 200;
      else if (paragraphYears.every((y) => !aliveIn(p, y, 2))) score -= 200;
    }
    if (ctx.yearRange) {
      const end = lastPossibleYear(p);
      const [from, to] = ctx.yearRange;
      if ((!isYear(p.birthYear) || p.birthYear <= to) && (end === undefined || end >= from)) score += 120;
    }
    return score;
  };

  const remaining = pool.filter((e) => !impossible(e.person));
  if (remaining.length === 0) return null;

  if (remaining.length === 1) {
    const [only] = remaining;
    const { person: p, tier } = only;
    // Dates in the text that ruled out the namesakes cannot confirm someone without any dates.
    if (pool.length > 1 && (isYear(attached.birth) || isYear(attached.death)) && !attachedMatch(p)) return null;
    // Namesakes with a middle name were left out above; if the text fits one of them better, it is unclear.
    const score = scoreOf(only);
    if (entries.some((e) => e.person.id !== p.id && !impossible(e.person) && scoreOf(e) >= score + MIN_MARGIN)) {
      return null;
    }
    if (relationScore(p) > 0 || priority.has(p.id) || attachedMatch(p)) return p;
    const years = sentenceYears.length > 0 ? sentenceYears : paragraphYears;
    if (tier !== 'exact') {
      // A shortened name is shared by many people outside this archive, so something has to support it.
      if (context.has(p.id)) return p;
      if (!isYear(p.birthYear) || relation) return null;
      const dates = years.length > 0 ? years : (ctx.yearRange ?? []);
      return dates.length > 0 && dates.every((y) => aliveIn(p, y) && y - p.birthYear! >= 14) ? p : null;
    }
    // Nobody acts before being born, though a full name may still be recalled after death.
    const looksAhead = relation && LATER_GENERATION.has(relation);
    const bornLater = years.length > 0 && isYear(p.birthYear) && years.every((y) => p.birthYear! > y + 2);
    return bornLater && !looksAhead ? null : p;
  }

  const ranked = remaining
    .map((e) => ({ person: e.person, score: scoreOf(e) }))
    .sort((a, b) => b.score - a.score);
  const [top, second] = ranked;
  return top.score >= MIN_SCORE && top.score - second.score >= MIN_MARGIN ? top.person : null;
}

/**
 * Who a name in running text refers to, or null when the evidence does not single out one person:
 * plain text is always better than a link to the wrong ancestor.
 */
export function resolvePersonMention(
  matchedText: string,
  index: PersonMentionIndex,
  ctx: MentionDisambiguationContext,
): Person | null {
  const name = matchedText.replace(/\s+/g, ' ').trim();
  const entries = index.byAlias.get(name.toLowerCase()) ?? index.byAlias.get(cleanUntitledName(name).toLowerCase());
  if (!entries) return null;

  // "Pieter de Vries" inside "Adriaan Pieter de Vries" or "Anna de Vries-Bos" is someone else.
  const before = ctx.fullText.slice(0, ctx.matchStart);
  const after = ctx.fullText.slice(ctx.matchEnd);
  const secondSurname = after.match(/^[-‐‑](\p{Lu}[\p{L}]+)/u)?.[1]?.toLowerCase();
  const previousWord = before.match(/(?:^|[^\p{L}.])((?:\p{Lu}\.)+|\p{Lu}[\p{Ll}'’-]+)\s+$/u)?.[1];
  if (previousWord && !TRAILING_HONORIFIC_RE.test(`${previousWord} `)) {
    if (previousWord.endsWith('.') || index.firstNames?.has(previousWord.toLowerCase())) return null;
  }
  if (!secondSurname) return decideMention(entries, ctx);
  // "Maria Bakker-Jansen" is only the Maria Bakker whose parents or partner are called Jansen.
  const withSurname = entries.filter(({ person: p }) =>
    [p.fatherId, p.motherId, ...(p.spouseIds ?? [])].some((id) =>
      String((id && ctx.peopleById?.get(id)?.lastName) ?? '').toLowerCase().endsWith(secondSurname),
    ),
  );
  return decideMention(withSurname, ctx);
}

/** Same decision for callers that already hold the candidates of one matched name. */
export function pickBestCandidatePerson(
  candidates: Person[],
  priorityIds: Set<string>,
  yearRange: [number, number] | null,
  followingText: string,
  extraCtx: Partial<MentionDisambiguationContext> & { matchedText?: string } = {},
): Person | null {
  const { matchedText = '', ...ctx } = extraCtx;
  const alias = cleanUntitledName(matchedText).toLowerCase();
  const entries = candidates.map(
    (person): PersonAliasEntry => ({ person, tier: (alias && personAliases(person).get(alias)) || 'exact' }),
  );
  const hasText = ctx.fullText !== undefined && ctx.matchStart !== undefined;
  const matchStart = hasText ? ctx.matchStart! : 0;
  return decideMention(entries, {
    ...ctx,
    priorityPersonIds: priorityIds,
    yearRange,
    fullText: hasText ? ctx.fullText! : `${matchedText}${followingText}`,
    matchStart,
    matchEnd: ctx.matchEnd ?? matchStart + matchedText.length,
  });
}

export interface ResolvedPersonMention {
  start: number;
  end: number;
  text: string;
  person: Person;
}

/**
 * All person mentions of one paragraph that can be resolved safely. The first pass finds the people
 * who are clear on their own; the second reads the remaining names in the light of those.
 */
export function resolveParagraphMentions(
  text: string,
  index: PersonMentionIndex,
  ctx: Omit<MentionDisambiguationContext, 'fullText' | 'matchStart' | 'matchEnd'> = {},
): ResolvedPersonMention[] {
  if (!index.regex || !text) return [];
  const found: { start: number; end: number; text: string }[] = [];
  for (const m of text.matchAll(index.regex)) {
    // Capitals at both ends of the name, so ordinary lowercase words never become a link.
    if (!/^\p{Lu}/u.test(m[0]) || !/\p{Lu}/u.test(m[0].slice(m[0].lastIndexOf(' ')))) continue;
    found.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
  }
  if (found.length === 0) return [];

  const resolve = (m: (typeof found)[number], extra?: Partial<MentionDisambiguationContext>) =>
    resolvePersonMention(m.text, index, { ...ctx, ...extra, fullText: text, matchStart: m.start, matchEnd: m.end });
  const firstPass = found.map((m) => resolve(m));
  const spans = splitSentenceSpans(text);

  return found.flatMap((m, i) => {
    const contextPersonIds = new Set(ctx.contextPersonIds);
    const sentencePersonIds = new Set(ctx.sentencePersonIds);
    const span = spans.find((s) => m.start >= s.start && m.start < s.end);
    firstPass.forEach((p, j) => {
      if (!p || j === i) return;
      contextPersonIds.add(p.id);
      if (span && j < i && found[j].start >= span.start) sentencePersonIds.add(p.id);
    });
    const person = resolve(m, { contextPersonIds, sentencePersonIds });
    if (!person) return [];
    // "Dr. Pieter Marinus de Vries" reads as one link, title included.
    const honorific = text.slice(0, m.start).match(TRAILING_HONORIFIC_RE)?.[0] ?? '';
    const start = /^\p{Lu}/u.test(honorific) ? m.start - honorific.length : m.start;
    return [{ start, end: m.end, text: text.slice(start, m.end), person }];
  });
}

/**
 * Splits a very long unbroken prose paragraph cleanly between sentences so legacy
 * single-block essays remain comfortable to read.
 */
function splitLongProse(block: string): string[] {
  if (block.length < 740) return [block];
  const out: string[] = [];
  let start = 0;
  for (const m of block.matchAll(/([a-zà-ÿ]{2,}|\d{4})[.!?]['’"”)]?\s+(?=[A-ZÀ-Þ'‘"“*])/g)) {
    const idx = m.index ?? 0;
    const end = idx + m[0].length;
    if (ABBREVIATION_RE.test(m[1]) || end - start < 390 || block.length - end < 160) continue;
    out.push(block.slice(start, end).trim());
    start = end;
  }
  const tail = block.slice(start).trim();
  if (tail) out.push(tail);
  return out.length > 0 ? out : [block];
}

/**
 * Normalizes line breaks and promotes inline bold section headers (such as
 * `**Van der Meer: de werf.**` appearing inside
 * a wall of text or after a single newline) into clean separate paragraphs.
 */
function preprocessStoryText(raw: string): string {
  let s = raw.replace(/\r\n?/g, '\n').trim();

  // Single newline directly before a bold lead-in starts a new paragraph.
  s = s.replace(/\n(?=[ \t]*\*\*[^*\n]{2,120}\*\*)/g, '\n\n');

  // Inline bold section lead-in right after sentence-ending punctuation -> new paragraph.
  s = s.replace(
    /([.!?]["'”’)]?)[ \t]+(?=\*\*[^*\n]{3,110}[.:!?]\*\*|\*\*[^*\n]{3,110}(?::|→|–|—)[^*\n]*\*\*)/g,
    '$1\n\n',
  );

  // Collapse 3+ blank lines to a double newline.
  s = s.replace(/\n{3,}/g, '\n\n');
  return s;
}

function parseStoryBlocks(raw: string): StoryBlock[] {
  const normalized = preprocessStoryText(raw);
  if (!normalized) return [];

  const lines = normalized.split('\n');
  const blocks: StoryBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    if (HR_RE.test(line)) {
      blocks.push({ kind: 'hr' });
      i++;
      continue;
    }

    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch) {
      blocks.push({
        kind: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2].trim(),
      });
      i++;
      continue;
    }

    const standaloneBold = STANDALONE_BOLD_RE.exec(line);
    if (standaloneBold) {
      blocks.push({
        kind: 'heading',
        level: 3,
        text: standaloneBold[1].trim(),
      });
      i++;
      continue;
    }

    if (QUOTE_RE.test(line)) {
      const qLines: string[] = [];
      while (i < lines.length && QUOTE_RE.test(lines[i])) {
        const m = QUOTE_RE.exec(lines[i]);
        if (m && m[1].trim()) qLines.push(m[1].trim());
        i++;
      }
      if (qLines.length > 0) {
        blocks.push({ kind: 'blockquote', lines: qLines });
      }
      continue;
    }

    if (UL_RE.test(line)) {
      const items: string[] = [];
      while (i < lines.length && UL_RE.test(lines[i])) {
        const m = UL_RE.exec(lines[i]);
        if (m && m[1].trim()) items.push(m[1].trim());
        i++;
      }
      if (items.length > 0) {
        blocks.push({ kind: 'ul', items });
      }
      continue;
    }

    if (OL_RE.test(line)) {
      const items: string[] = [];
      while (i < lines.length && OL_RE.test(lines[i])) {
        const m = OL_RE.exec(lines[i]);
        if (m && m[1].trim()) items.push(m[1].trim());
        i++;
      }
      if (items.length > 0) {
        blocks.push({ kind: 'ol', items });
      }
      continue;
    }

    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !HR_RE.test(lines[i]) &&
      !HEADING_RE.test(lines[i]) &&
      !STANDALONE_BOLD_RE.test(lines[i]) &&
      !QUOTE_RE.test(lines[i]) &&
      !UL_RE.test(lines[i]) &&
      !OL_RE.test(lines[i])
    ) {
      pLines.push(lines[i].trim());
      i++;
    }

    if (pLines.length > 0) {
      const joined = pLines.join(' ');
      const chunks = splitLongProse(joined);
      for (const chunk of chunks) {
        blocks.push({
          kind: 'paragraph',
          text: chunk,
          hasLeadIn: BOLD_LEADIN_RE.test(chunk),
        });
      }
    }
  }

  return blocks;
}

/** Shared look of a person's name inside prose. Opens the hover preview; activating it goes to the person. */
export const PersonMentionLink: React.FC<{
  person: Person;
  archiveLookup?: ArchiveLookupContext;
  lang: Lang;
  onSelectPerson: (personId: string) => void;
  children: React.ReactNode;
}> = ({ person, archiveLookup, lang, onSelectPerson, children }) => {
  const onActivate = () => onSelectPerson(person.id);
  return (
    <HoverPreviewCard
      target={{ kind: 'person', id: person.id, personId: person.id, title: person.displayName }}
      archive={archiveLookup}
      lang={lang}
      onActivate={onActivate}
    >
      <button
        type="button"
        onClick={onActivate}
        className="inline cursor-pointer rounded-xs text-left font-inherit text-inherit underline decoration-[#1F514C]/35 decoration-[1.5px] underline-offset-[3px] transition-colors hover:text-[#1F514C] hover:decoration-[#1F514C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1F514C]"
      >
        {children}
      </button>
    </HoverPreviewCard>
  );
};

interface InlineLinkContext {
  /** Resolved people per source line, in the coordinates of that line. */
  mentions: Map<string, ResolvedPersonMention[]>;
  archiveLookup?: ArchiveLookupContext;
  lang: Lang;
  onSelectPerson: (personId: string) => void;
}

/** Renders raw[from, to) with its person mentions as links; stray `**` markers are dropped. */
function linkPersonMentions(
  raw: string,
  from: number,
  to: number,
  ctx: InlineLinkContext | undefined,
  keyPrefix: string,
): React.ReactNode {
  const plain = (a: number, b: number) => raw.slice(a, b).replace(/\*\*/g, '');
  const mentions = ctx?.mentions.get(raw)?.filter((m) => m.start >= from && m.end <= to) ?? [];
  if (!ctx || mentions.length === 0) return plain(from, to);

  const nodes: React.ReactNode[] = [];
  let last = from;
  mentions.forEach((m, i) => {
    if (m.start > last) {
      nodes.push(<React.Fragment key={`${keyPrefix}-t-${i}`}>{plain(last, m.start)}</React.Fragment>);
    }
    nodes.push(
      <PersonMentionLink
        key={`${keyPrefix}-p-${i}`}
        person={m.person}
        archiveLookup={ctx.archiveLookup}
        lang={ctx.lang}
        onSelectPerson={ctx.onSelectPerson}
      >
        {m.text}
      </PersonMentionLink>,
    );
    last = m.end;
  });
  if (last < to) nodes.push(<React.Fragment key={`${keyPrefix}-tail`}>{plain(last, to)}</React.Fragment>);
  return nodes;
}

/**
 * Renders inline markdown (`**bold**`, `__bold__`, `*italic*`, `_italic_`, `` `code` ``)
 * with clean archival typography, strips accidental unmatched `**` markers, and optionally
 * turns recognized person names into hover-previewable click-through links.
 */
function renderInline(
  raw: string,
  linkCtx?: InlineLinkContext,
  allowPersonLinks = true,
): React.ReactNode {
  const tokenRe =
    /(\*\*[^*\n]+?\*\*|__[^_\n]+?__|\*(?!\s)[^*\n]+?(?<!\s)\*|(?<![\w])_(?!\s)[^_\n]+?(?<!\s)_(?![\w])|`[^`\n]+?`)/g;
  const ctx = allowPersonLinks ? linkCtx : undefined;
  const parts: React.ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRe.exec(raw)) !== null) {
    if (match.index > last) {
      const plain = raw.slice(last, match.index).replace(/\*\*/g, '');
      if (plain) {
        parts.push(
          <React.Fragment key={key++}>
            {linkPersonMentions(raw, last, match.index, ctx, `p${key}`)}
          </React.Fragment>,
        );
      }
    }

    const seg = match[0];
    if (
      (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) ||
      (seg.startsWith('__') && seg.endsWith('__') && seg.length > 4)
    ) {
      parts.push(
        <strong key={key++} className="font-semibold text-[#1C1A17]">
          {seg.slice(2, -2)}
        </strong>,
      );
    } else if (
      (seg.startsWith('*') && seg.endsWith('*') && seg.length > 2) ||
      (seg.startsWith('_') && seg.endsWith('_') && seg.length > 2)
    ) {
      parts.push(
        <em key={key++} className="italic text-[#2F2B25]">
          {linkPersonMentions(raw, match.index + 1, match.index + seg.length - 1, ctx, `e${key}`)}
        </em>,
      );
    } else if (seg.startsWith('`') && seg.endsWith('`') && seg.length > 2) {
      parts.push(
        <code
          key={key++}
          className="rounded bg-[#EFECE5] px-1.5 py-0.5 font-mono text-[0.85em] text-[#2C2824]"
        >
          {seg.slice(1, -1)}
        </code>,
      );
    } else {
      const cleaned = seg.replace(/\*\*/g, '');
      parts.push(<React.Fragment key={key++}>{cleaned}</React.Fragment>);
    }

    last = match.index + seg.length;
  }

  if (last < raw.length) {
    const tail = raw.slice(last).replace(/\*\*/g, '');
    if (tail) {
      parts.push(
        <React.Fragment key={key++}>
          {linkPersonMentions(raw, last, raw.length, ctx, `t${key}`)}
        </React.Fragment>,
      );
    }
  }

  return parts;
}

const VARIANT_STYLES: Record<
  NonNullable<RichStoryTextProps['variant']>,
  {
    wrapper: string;
    heading1: string;
    heading2: string;
    heading3: string;
    leadParagraph: string;
  }
> = {
  reader: {
    wrapper: 'font-serif-editorial text-[18px] sm:text-[19px] leading-[1.78] text-[#282520] space-y-5',
    heading1: 'font-serif-editorial text-[25px] sm:text-[27px] font-medium leading-snug tracking-tight text-[#1C1A17] pt-3',
    heading2: 'font-serif-editorial text-[22px] sm:text-[24px] font-medium leading-snug tracking-tight text-[#1C1A17] pt-3',
    heading3: 'font-serif-editorial text-[19px] sm:text-[21px] font-semibold leading-snug text-[#1C1A17] pt-2.5',
    leadParagraph: 'text-[#1C1A17] text-[19.5px] sm:text-[21px] leading-[1.68]',
  },
  card: {
    wrapper: 'text-[15px] leading-relaxed text-[#3D3A34] space-y-3',
    heading1: 'font-serif-editorial text-[20px] font-medium leading-snug text-[#1C1A17] pt-2',
    heading2: 'font-serif-editorial text-[18px] font-medium leading-snug text-[#1C1A17] pt-2',
    heading3: 'font-serif-editorial text-[16.5px] font-semibold leading-snug text-[#1C1A17] pt-1.5',
    leadParagraph: 'text-[#1C1A17] text-[16px] leading-relaxed',
  },
  compact: {
    wrapper: 'text-[14px] leading-relaxed text-[#4C4840] space-y-2.5',
    heading1: 'font-serif-editorial text-[18px] font-medium leading-snug text-[#1C1A17] pt-1.5',
    heading2: 'font-serif-editorial text-[16.5px] font-medium leading-snug text-[#1C1A17] pt-1.5',
    heading3: 'font-serif-editorial text-[15px] font-semibold leading-snug text-[#1C1A17] pt-1',
    leadParagraph: 'text-[#2B2823]',
  },
};

export const RichStoryText: React.FC<RichStoryTextProps> = ({
  text,
  variant = 'card',
  leadFirstParagraph = false,
  className = '',
  peopleById,
  priorityPeople,
  preferredPersonIds,
  contextYears,
  archiveLookup,
  lang = 'nl',
  onSelectPerson,
}) => {
  const safeText = String(text ?? '');
  const blocks = useMemo(() => parseStoryBlocks(safeText), [safeText]);

  // Callers often pass fresh arrays, so the resolved names depend on the contents instead.
  const priorityKey = [
    ...new Set([...(priorityPeople ?? []).map((p) => p?.id), ...(preferredPersonIds ?? [])].filter(Boolean)),
  ].join('\n');
  const years = (contextYears ?? []).filter((y) => Number.isFinite(y));
  const yearFrom = years.length > 0 ? Math.min(...years) : undefined;
  const yearTo = years.length > 0 ? Math.max(...years) : undefined;
  const canLink = !!onSelectPerson;

  const mentions = useMemo(() => {
    const byLine = new Map<string, ResolvedPersonMention[]>();
    if (!canLink) return byLine;
    const index = buildPersonMentionIndex(peopleById, priorityPeople);
    // People named earlier in the story stay in mind: "zij werden de grootouders van ..." refers back to them.
    const contextPersonIds = new Set<string>();
    for (const block of blocks) {
      const lines =
        block.kind === 'paragraph'
          ? [block.text]
          : block.kind === 'blockquote'
          ? block.lines
          : block.kind === 'ul' || block.kind === 'ol'
          ? block.items
          : [];
      for (const line of lines) {
        const resolved = resolveParagraphMentions(line, index, {
          peopleById,
          priorityPersonIds: new Set(priorityKey.split('\n').filter(Boolean)),
          contextPersonIds,
          yearRange: yearFrom !== undefined && yearTo !== undefined ? [yearFrom, yearTo] : null,
        });
        byLine.set(line, resolved);
        resolved.forEach((m) => contextPersonIds.add(m.person.id));
      }
    }
    return byLine;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- priorityKey stands for priorityPeople
  }, [canLink, blocks, peopleById, priorityKey, yearFrom, yearTo]);

  const linkCtx = useMemo<InlineLinkContext | undefined>(
    () =>
      onSelectPerson && mentions.size > 0
        ? { mentions, archiveLookup: archiveLookup ?? { peopleById }, lang, onSelectPerson }
        : undefined,
    [mentions, onSelectPerson, archiveLookup, peopleById, lang],
  );

  if (blocks.length === 0) return null;

  const styles = VARIANT_STYLES[variant];
  let paragraphCount = 0;

  return (
    <div className={`${styles.wrapper} ${className}`.trim()}>
      {blocks.map((block, idx) => {
        if (block.kind === 'hr') {
          return (
            <hr
              key={idx}
              className="my-5 border-0 border-t border-[#E6E2D8]"
            />
          );
        }

        if (block.kind === 'heading') {
          const cls =
            block.level === 1
              ? styles.heading1
              : block.level === 2
              ? styles.heading2
              : styles.heading3;
          return (
            <h4 key={idx} className={cls}>
              {renderInline(block.text, linkCtx, false)}
            </h4>
          );
        }

        if (block.kind === 'blockquote') {
          return (
            <blockquote
              key={idx}
              className="border-l-2 border-[#D2C9B8] py-0.5 pl-4 text-[#4C4840] italic space-y-1.5"
            >
              {block.lines.map((line, li) => (
                <p key={li}>{renderInline(line, linkCtx, true)}</p>
              ))}
            </blockquote>
          );
        }

        if (block.kind === 'ul') {
          return (
            <ul
              key={idx}
              className="list-disc space-y-1.5 pl-5 marker:text-[#9A9286]"
            >
              {block.items.map((item, li) => (
                <li key={li}>{renderInline(item, linkCtx, true)}</li>
              ))}
            </ul>
          );
        }

        if (block.kind === 'ol') {
          return (
            <ol
              key={idx}
              className="list-decimal space-y-1.5 pl-5 marker:text-[#8A8277]"
            >
              {block.items.map((item, li) => (
                <li key={li}>{renderInline(item, linkCtx, true)}</li>
              ))}
            </ol>
          );
        }

        const isFirstParagraph = paragraphCount === 0;
        paragraphCount += 1;
        const applyLead = leadFirstParagraph && isFirstParagraph && !block.hasLeadIn && blocks.length > 1;
        const sectionLeadSpacing = block.hasLeadIn && idx > 0 ? 'pt-1' : '';

        return (
          <p
            key={idx}
            className={`${applyLead ? styles.leadParagraph : ''} ${sectionLeadSpacing}`.trim() || undefined}
          >
            {renderInline(block.text, linkCtx, true)}
          </p>
        );
      })}
    </div>
  );
};
