import type { ArchiveBranchConfig } from './archiveConfig';
import { getBranchStyle } from './i18n';
import * as d3 from 'd3';
import { FamilyArchiveDataset, Lang, LineageBranch, Person, SourceRecord } from '../types/genealogy';

export interface FanNode {
  ahnentafel: number; // 1 = root, 2 = father, 3 = mother, 2n = father, 2n+1 = mother
  generation: number; // 0 = root, 1 = parents, 2 = grandparents...
  person: Person;
  startAngle: number; // radians, 0 = top-ish, we map -125deg to +125deg
  endAngle: number;
  quadrant: 0 | 1 | 2 | 3; // 0=pat-pat, 1=pat-mat, 2=mat-pat, 3=mat-mat
  pathToRoot: string[];
  relationshipLabel: string;
}

export function getRelationshipLabel(
  generation: number,
  gender?: 'M' | 'F' | 'U',
  lang: Lang = 'nl'
): string {
  const male = gender === 'M';
  const female = gender === 'F';
  if (lang === 'nl') {
    if (generation === 0) return 'Geselecteerde persoon';
    if (generation === 1) return male ? 'Vader' : female ? 'Moeder' : 'Ouder';
    if (generation === 2) return male ? 'Grootvader' : female ? 'Grootmoeder' : 'Grootouder';
    if (generation === 3) return male ? 'Overgrootvader' : female ? 'Overgrootmoeder' : 'Overgrootouder';
    if (generation === 4) return male ? 'Betovergrootvader' : female ? 'Betovergrootmoeder' : 'Betovergrootouder';
    if (generation === 5) return male ? 'Oudvader' : female ? 'Oudmoeder' : 'Oudouder';
    if (generation === 6) return male ? 'Oudgrootvader' : female ? 'Oudgrootmoeder' : 'Oudgrootouder';
    if (generation === 7) return male ? 'Oudovergrootvader' : female ? 'Oudovergrootmoeder' : 'Oudovergrootouder';
    if (generation === 8) return male ? 'Oudbetovergrootvader' : female ? 'Oudbetovergrootmoeder' : 'Oudbetovergrootouder';
    return male
      ? `Voorvader (${generation}e generatie)`
      : female
      ? `Voormoeder (${generation}e generatie)`
      : `Voorouder (${generation}e generatie)`;
  }
  if (generation === 0) return 'Selected root';
  if (generation === 1) return male ? 'Father' : female ? 'Mother' : 'Parent';
  if (generation === 2) return male ? 'Grandfather' : female ? 'Grandmother' : 'Grandparent';
  if (generation === 3) return male ? 'Great-grandfather' : female ? 'Great-grandmother' : 'Great-grandparent';
  const n = generation - 2;
  const ord =
    n % 100 >= 11 && n % 100 <= 13
      ? `${n}th`
      : n % 10 === 1
      ? `${n}st`
      : n % 10 === 2
      ? `${n}nd`
      : n % 10 === 3
      ? `${n}rd`
      : `${n}th`;
  return male ? `${ord} great-grandfather` : female ? `${ord} great-grandmother` : `${ord} great-grandparent`;
}

export function getInitials(name: string): string {
  const skip = ['van', 'de', 'der', 'den', 'ten', 'ter', 'het', 'en', 'dr.', 'mr.', 'prof.'];
  const parts = compactName(name)
    .replace(/["'()]/g, '')
    .split(/\s+/)
    .filter((p) => p && !skip.includes(p.toLowerCase()));
  if (parts.length === 0) return name.slice(0, 2).toUpperCase();
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function parseIsoYmd(dateStr?: string): { y: number; m: number; d: number } | null {
  if (!dateStr) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  // Validate actual calendar date (rejects impossible dates like 2020-02-31 or 2025-02-29)
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
    return null;
  }
  return { y, m: mo, d };
}

/**
 * Computes exact live age for living people (auto-updating on every birthday),
 * or exact age at death for deceased people when both ISO birth & death dates are known.
 * Leap-day (Feb 29) birthdays increment on March 1 in non-leap years (standard civil rule).
 * Uses UTC-normalized calendar day arithmetic so daylight-saving transitions never skew day counts.
 */
export function formatDynamicAge(
  p: Person,
  now: Date = new Date(),
  lang: Lang = 'nl',
  compact = false
): string | null {
  const b = parseIsoYmd(p.birthDate);
  if (p.isLiving) {
    if (!b) return null;
    const ny = now.getFullYear();
    const nm = now.getMonth() + 1;
    const nd = now.getDate();
    let years = ny - b.y;
    if (nm < b.m || (nm === b.m && nd < b.d)) years -= 1;
    if (years < 0) return null;
    if (years === 0) {
      let months = (ny - b.y) * 12 + (nm - b.m);
      if (nd < b.d) months -= 1;
      if (months <= 0) {
        const diffDays = Math.max(
          0,
          Math.floor((Date.UTC(ny, nm - 1, nd) - Date.UTC(b.y, b.m - 1, b.d)) / 86400000),
        );
        if (compact) return lang === 'en' ? `${diffDays}d` : `${diffDays} d`;
        if (lang === 'en') return diffDays === 1 ? '1 day' : `${diffDays} days`;
        return diffDays === 1 ? '1 dag' : `${diffDays} dagen`;
      }
      if (compact) return lang === 'en' ? `${months} mo` : `${months} mnd`;
      if (lang === 'en') return months === 1 ? '1 month' : `${months} months`;
      return months === 1 ? '1 maand' : `${months} maanden`;
    }
    if (compact) return lang === 'en' ? `${years} yr` : `${years} jr`;
    if (lang === 'en') return years === 1 ? '1 year' : `${years} years`;
    return `${years} jaar`;
  }
  const d = parseIsoYmd(p.deathDate);
  if (!b || !d) return null;
  let years = d.y - b.y;
  if (d.m < b.m || (d.m === b.m && d.d < b.d)) years -= 1;
  if (years < 0 || years > 125) return null;
  if (compact) return lang === 'en' ? `${years} yr` : `${years} jr`;
  if (lang === 'en') return years === 1 ? '1 year' : `${years} years`;
  return `${years} jaar`;
}

export function formatLifespan(p: Person, lang: Lang = 'nl'): string {
  if (p.isLiving) {
    if (p.birthYear) return lang === 'nl' ? `geb. ${p.birthYear}` : `b. ${p.birthYear}`;
    return lang === 'nl' ? 'Levend' : 'Living';
  }
  const bApprox = Boolean(p.birthDate && /^ca?\.\s*/i.test(p.birthDate.trim()));
  const dApprox = Boolean(p.deathDate && /^ca?\.\s*/i.test(p.deathDate.trim()));
  const b = p.birthYear ? `${bApprox ? 'ca. ' : ''}${p.birthYear}` : '';
  const d = p.deathYear ? `${dApprox ? 'ca. ' : ''}${p.deathYear}` : '';
  if (b && d) return `${b} – ${d}`;
  if (b) return lang === 'nl' ? `Geb. ${b}` : `Born ${b}`;
  if (d) return lang === 'nl' ? `Overl. ${d}` : `Died ${d}`;
  return '';
}

export function formatLifespanWithAge(p: Person, lang: Lang = 'nl', compact = false): string {
  const base = formatLifespan(p, lang);
  const age = formatDynamicAge(p, new Date(), lang, compact);
  if (!age) return base;
  return base ? `${base} (${age})` : age;
}

/** Total opening of the fan: 228°, symmetric around 12 o'clock. */
export const FAN_SPAN_RAD = (228 * Math.PI) / 180;

/**
 * Build the ancestor fan.
 *
 * A classic fan halves the angle every generation, which leaves generation 12 with wedges
 * thinner than a pixel. Here each wedge is shared between the *known* parents, weighted by how
 * many ancestral lines continue behind them, so deep lines keep enough width to be labelled.
 * Child wedges always partition their parent wedge exactly, hence wedges can never overlap.
 */
export function buildFanNodes(
  rootId: string,
  peopleById: Map<string, Person>,
  maxGenerations: number,
  lang: Lang = 'nl'
): FanNode[] {
  if (!peopleById.has(rootId)) return [];

  const lineCount = (personId: string, gen: number): number => {
    const p = peopleById.get(personId);
    if (!p || gen >= maxGenerations) return 1;
    let sum = 0;
    if (p.fatherId && peopleById.has(p.fatherId)) sum += lineCount(p.fatherId, gen + 1);
    if (p.motherId && peopleById.has(p.motherId)) sum += lineCount(p.motherId, gen + 1);
    return Math.max(1, sum);
  };

  const nodes: FanNode[] = [];

  function walk(
    personId: string,
    ahn: number,
    gen: number,
    startAngle: number,
    endAngle: number,
    path: string[]
  ) {
    const person = peopleById.get(personId);
    if (!person || gen > maxGenerations) return;

    // Quadrant follows the bloodline (which grandparent), not the angle.
    let quadrant: 0 | 1 | 2 | 3 = 0;
    if (gen === 1) {
      quadrant = ahn === 2 ? 0 : 2;
    } else if (gen >= 2) {
      quadrant = (Math.floor(ahn / Math.pow(2, gen - 2)) - 4) as 0 | 1 | 2 | 3;
    }

    const nextPath = [...path, person.id];
    nodes.push({
      ahnentafel: ahn,
      generation: gen,
      person,
      startAngle,
      endAngle,
      quadrant,
      pathToRoot: nextPath,
      relationshipLabel: getRelationshipLabel(gen, person.gender, lang),
    });

    if (gen >= maxGenerations) return;
    const parents: { id: string; ahn: number; weight: number }[] = [];
    // Gentler weighting near the centre keeps the inner rings close to the classic halves.
    const exponent = gen < 2 ? 0.5 : 0.75;
    if (person.fatherId && peopleById.has(person.fatherId)) {
      const id = person.fatherId;
      parents.push({ id, ahn: ahn * 2, weight: Math.pow(lineCount(id, gen + 1), exponent) });
    }
    if (person.motherId && peopleById.has(person.motherId)) {
      const id = person.motherId;
      parents.push({ id, ahn: ahn * 2 + 1, weight: Math.pow(lineCount(id, gen + 1), exponent) });
    }
    const total = parents.reduce((sum, p) => sum + p.weight, 0);
    let cursor = startAngle;
    parents.forEach((p, i) => {
      // Parents and grandparents always keep a fair slice, however little is known behind them.
      const share = gen < 2 ? Math.min(0.76, Math.max(0.24, p.weight / total)) : p.weight / total;
      const end = i === parents.length - 1 ? endAngle : cursor + (endAngle - startAngle) * share;
      walk(p.id, p.ahn, gen + 1, cursor, end, nextPath);
      cursor = end;
    });
  }

  walk(rootId, 1, 0, -FAN_SPAN_RAD / 2, FAN_SPAN_RAD / 2, []);
  return nodes;
}

// Paternal grandparents first, then maternal grandparents.
const QUADRANTS = ['van-der-meer', 'bakker', 'de-vries', 'jansen'] as const;

export function getQuadrantColor(
  quadrant: 0 | 1 | 2 | 3,
  generation: number,
  isHighlighted: boolean,
  isSelected: boolean,
  branch: LineageBranch = QUADRANTS[quadrant],
  branches?: readonly ArchiveBranchConfig[],
): string {
  const style = getBranchStyle(branch, branches);
  if (isSelected || isHighlighted) {
    return d3.interpolateRgb(style.border, style.accent)(isSelected ? 0.35 : 0.18);
  }
  return d3.interpolateRgb(style.border, style.tint)(Math.min(1, Math.max(0, generation - 2) / 10));
}

export function getBranchColor(branch: LineageBranch, branches?: readonly ArchiveBranchConfig[]): string {
  return getBranchStyle(branch, branches).accent;
}

export function getBranchLabel(
  branch: LineageBranch,
  lang: Lang = 'nl',
  branches?: readonly ArchiveBranchConfig[],
): string {
  const style = getBranchStyle(branch, branches);
  return lang === 'nl' ? style.labelNl : style.labelEn;
}

/** Find all ancestral paths from rootId up to targetId (handles pedigree collapse!) */
export function findAllAncestralPaths(
  rootId: string,
  targetId: string,
  peopleById: Map<string, Person>,
  maxDepth = 19
): string[][] {
  const results: string[][] = [];
  function dfs(currId: string, path: string[], depth: number) {
    if (depth > maxDepth) return;
    if (currId === targetId) {
      results.push([...path]);
      return;
    }
    const p = peopleById.get(currId);
    if (!p) return;
    if (p.fatherId && !path.includes(p.fatherId)) {
      dfs(p.fatherId, [...path, p.fatherId], depth + 1);
    }
    if (p.motherId && !path.includes(p.motherId)) {
      dfs(p.motherId, [...path, p.motherId], depth + 1);
    }
  }
  dfs(rootId, [rootId], 0);
  return results;
}

/** Shortest line of descent root → … → target, or [] when target does not descend from root. */
export function findDescendantPath(
  rootId: string,
  targetId: string,
  peopleById: Map<string, Person>,
  maxDepth = 19
): string[] {
  const paths = findAllDescendantPaths(rootId, targetId, peopleById, maxDepth);
  return paths.length ? paths.reduce((a, b) => (a.length <= b.length ? a : b)) : [];
}

/** Every line of descent root → … → target (cousin marriages can produce several). */
export function findAllDescendantPaths(
  rootId: string,
  targetId: string,
  peopleById: Map<string, Person>,
  maxDepth = 19
): string[][] {
  return findAllAncestralPaths(targetId, rootId, peopleById, maxDepth).map((p) => [...p].reverse());
}

/** Divorced, according to either partner's record. */
export function isFormerCouple(a: Person, b: Person): boolean {
  return !!a.formerSpouseIds?.includes(b.id) || !!b.formerSpouseIds?.includes(a.id);
}

export interface Partner {
  person: Person;
  married: boolean;
  former: boolean;
}

/** Spouses (current and former) plus any co-parent of this person's children, in record order. */
export function getPartners(person: Person, peopleById: Map<string, Person>): Partner[] {
  const out = new Map<string, Partner>();
  for (const id of [...person.spouseIds, ...(person.formerSpouseIds ?? [])]) {
    const p = peopleById.get(id);
    if (!p) continue;
    const former = isFormerCouple(person, p);
    out.set(id, { person: p, married: !former, former });
  }
  for (const cid of person.childrenIds) {
    const c = peopleById.get(cid);
    const otherId = c?.fatherId === person.id ? c?.motherId : c?.fatherId;
    const other = otherId && otherId !== person.id ? peopleById.get(otherId) : undefined;
    if (other && !out.has(other.id)) {
      out.set(other.id, { person: other, married: false, former: isFormerCouple(person, other) });
    }
  }
  return [...out.values()];
}

const byBirthYear = (a: Person, b: Person) => (a.birthYear ?? 9999) - (b.birthYear ?? 9999);

export interface Sibling {
  person: Person;
  /** Only true when the records name a different father or mother; an unknown parent proves nothing. */
  half: boolean;
}

/** Everyone who shares a recorded father or mother with this person, oldest first. */
export function getSiblings(person: Person, peopleById: Map<string, Person>): Sibling[] {
  const ids = new Set(
    [person.fatherId, person.motherId].flatMap((id) => (id && peopleById.get(id)?.childrenIds) || [])
  );
  ids.delete(person.id);
  const differs = (a?: string, b?: string) => !!a && !!b && a !== b;
  return [...ids]
    .map((id) => peopleById.get(id))
    .filter((p): p is Person => !!p)
    .sort(byBirthYear)
    .map((p) => ({
      person: p,
      half: differs(p.fatherId, person.fatherId) || differs(p.motherId, person.motherId),
    }));
}

const pickByGender = (g: Person['gender'], male: string, female: string, unknown: string) =>
  g === 'M' ? male : g === 'F' ? female : unknown;

export function getSiblingLabel({ person, half }: Sibling, lang: Lang = 'nl'): string {
  if (lang === 'en') {
    return (half ? 'half-' : '') + pickByGender(person.gender, 'brother', 'sister', 'sibling');
  }
  return (half ? 'half' : '') + pickByGender(person.gender, 'broer', 'zus', half ? '-broer/zus' : 'broer/zus');
}

export function getChildLabel(person: Person, lang: Lang = 'nl'): string {
  if (lang === 'en') return pickByGender(person.gender, 'son', 'daughter', 'child');
  return pickByGender(person.gender, 'zoon', 'dochter', 'kind');
}

function siblingCountLabel(siblings: Person[], lang: Lang = 'nl'): string {
  const one = siblings.length === 1;
  if (lang === 'en') {
    if (siblings.every((p) => p.gender === 'M')) return one ? '1 brother' : `${siblings.length} brothers`;
    if (siblings.every((p) => p.gender === 'F')) return one ? '1 sister' : `${siblings.length} sisters`;
    return one ? '1 sibling' : `${siblings.length} siblings`;
  }
  if (siblings.every((p) => p.gender === 'M')) return one ? '1 broer' : `${siblings.length} broers`;
  if (siblings.every((p) => p.gender === 'F')) return one ? '1 zus' : `${siblings.length} zussen`;
  return one ? '1 broer/zus' : `${siblings.length} broers/zussen`;
}

/**
 * All person IDs on every bloodline between root and the selected person, in either direction.
 * Someone who only married into the line resolves to their partner's path plus themselves.
 * Empty when the two are not connected through a direct line.
 */
export function computeLineageIds(
  rootId: string,
  selectedId: string | null,
  peopleById: Map<string, Person>
): Set<string> {
  const selected = selectedId ? peopleById.get(selectedId) : undefined;
  if (!selected) return new Set();
  const direct = (id: string) =>
    new Set([
      ...findAllAncestralPaths(rootId, id, peopleById).flat(),
      ...findAllDescendantPaths(rootId, id, peopleById).flat(),
    ]);
  const ids = direct(selected.id);
  if (ids.size > 0) return ids;
  for (const { person } of getPartners(selected, peopleById)) {
    direct(person.id).forEach((id) => ids.add(id));
  }
  if (ids.size > 0) ids.add(selected.id);
  return ids;
}

export function countDescendants(personId: string, peopleById: Map<string, Person>): number {
  const seen = new Set<string>();
  const stack = [personId];
  while (stack.length) {
    for (const cid of peopleById.get(stack.pop()!)?.childrenIds ?? []) {
      if (cid !== personId && !seen.has(cid) && peopleById.has(cid)) {
        seen.add(cid);
        stack.push(cid);
      }
    }
  }
  return seen.size;
}

export interface Progenitor {
  person: Person;
  descendantCount: number;
  /** True when at least one generation between the two is only a probable link. */
  viaProbable: boolean;
}

/**
 * Earliest progenitors behind a person: each family-name line of the nearest four generations is
 * followed from father to father up to the earliest individually confirmed ancestor. Lines that
 * cross a merely probable generation are flagged instead of being presented as fully proven.
 */
export function findProgenitors(
  rootId: string,
  peopleById: Map<string, Person>,
  limit = 4
): Progenitor[] {
  const tops = new Map<string, { person: Person; viaProbable: boolean }>();
  const visit = (id: string | undefined, gen: number) => {
    const p = id ? peopleById.get(id) : undefined;
    if (!p || gen > 4) return;
    if (gen > 0 && p.confidence === 'confirmed') {
      let top = { person: p, viaProbable: false };
      let crossedProbable = false;
      const seen = new Set<string>();
      let current: Person | undefined = p;
      while (current && !seen.has(current.id)) {
        seen.add(current.id);
        if (current.confidence === 'confirmed') {
          top = { person: current, viaProbable: crossedProbable };
        } else {
          crossedProbable = true;
        }
        current = current.fatherId ? peopleById.get(current.fatherId) : undefined;
      }
      tops.set(top.person.id, top);
    }
    visit(p.fatherId, gen + 1);
    visit(p.motherId, gen + 1);
  };
  visit(rootId, 0);
  const minimum = countDescendants(rootId, peopleById);
  return [...tops.values()]
    .map((t) => ({ ...t, descendantCount: countDescendants(t.person.id, peopleById) }))
    .filter((p) => p.descendantCount > Math.max(2, minimum))
    .sort(
      (a, b) =>
        b.descendantCount - a.descendantCount ||
        (a.person.birthYear ?? 9999) - (b.person.birthYear ?? 9999)
    )
    .slice(0, limit);
}

export function getDescendantLabel(
  generation: number,
  gender?: 'M' | 'F' | 'U',
  lang: Lang = 'nl'
): string {
  if (lang === 'nl') {
    if (generation === 0) return 'Geselecteerde persoon';
    const noun = gender === 'M' ? 'zoon' : gender === 'F' ? 'dochter' : 'kind';
    if (generation === 1) return noun[0].toUpperCase() + noun.slice(1);
    if (generation === 2) return `Klein${noun}`;
    if (generation === 3) return `Achterklein${noun}`;
    return `Nazaat (${generation}e generatie)`;
  }
  if (generation === 0) return 'Selected root';
  const noun = gender === 'M' ? 'son' : gender === 'F' ? 'daughter' : 'child';
  if (generation === 1) return noun[0].toUpperCase() + noun.slice(1);
  if (generation === 2) return `Grand${noun}`;
  if (generation === 3) return `Great-grand${noun}`;
  return getRelationshipLabel(generation, 'M', 'en').replace('grandfather', `grand${noun}`);
}

/** Sources linked to a person, strongest evidence first. */
export function getLinkedSources(
  person: Person,
  sourcesById: Map<string, SourceRecord>
): SourceRecord[] {
  const rank: Record<SourceRecord['type'], number> = {
    primary_archive: 0,
    newspaper: 1,
    family_archive: 2,
    published_genealogy: 3,
    monograph: 4,
    oral_testimony: 5,
  };
  return [...new Set(person.sourceIds)]
    .map((id) => sourcesById.get(id))
    .filter((s): s is SourceRecord => !!s)
    .sort((a, b) => rank[a.type] - rank[b.type]);
}

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Place a floating card beside an anchor: first side with enough room wins, clamped along the
 * other axis. If no side has room (anchor larger than the screen) it falls back to `pointer`.
 */
export function placePopover(
  anchor: Box,
  size: { w: number; h: number },
  viewport: Box,
  sides: ('left' | 'right' | 'top' | 'bottom')[],
  pointer?: { x: number; y: number }
): { left: number; top: number } {
  const GAP = 12;
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(Math.max(lo, hi), v));
  const alongX = (a: Box) =>
    clamp((a.left + a.right - size.w) / 2, viewport.left, viewport.right - size.w);
  const alongY = (a: Box) =>
    clamp((a.top + a.bottom - size.h) / 2, viewport.top, viewport.bottom - size.h);
  const tryAnchor = (a: Box) => {
    for (const side of sides) {
      if (side === 'right' && a.right + GAP + size.w <= viewport.right)
        return { left: Math.max(viewport.left, a.right + GAP), top: alongY(a) };
      if (side === 'left' && a.left - GAP - size.w >= viewport.left)
        return { left: Math.min(viewport.right, a.left - GAP) - size.w, top: alongY(a) };
      if (side === 'bottom' && a.bottom + GAP + size.h <= viewport.bottom)
        return { left: alongX(a), top: Math.max(viewport.top, a.bottom + GAP) };
      if (side === 'top' && a.top - GAP - size.h >= viewport.top)
        return { left: alongX(a), top: Math.min(viewport.bottom, a.top - GAP) - size.h };
    }
    return null;
  };
  const p = pointer ?? { x: (anchor.left + anchor.right) / 2, y: (anchor.top + anchor.bottom) / 2 };
  const nearPointer = { left: p.x - 8, right: p.x + 8, top: p.y - 8, bottom: p.y + 8 };
  return (
    tryAnchor(anchor) ??
    tryAnchor(nearPointer) ?? { left: alongX(nearPointer), top: alongY(nearPointer) }
  );
}

export type VerificationKind = 'context' | 'primary' | 'family' | 'probable' | 'open';
export type ConfidenceLevel = 'very_high' | 'high' | 'medium' | 'low';

export function getConfidenceCategory(
  score: number,
  lang: Lang = 'nl'
): {
  level: ConfidenceLevel;
  label: string;
  barColor: string;
  barWidth: string;
  pillCls: string;
  textCls: string;
} {
  if (score >= 95) {
    return {
      level: 'very_high',
      label: lang === 'nl' ? 'Zeer hoog' : 'Very high',
      barColor: '#2E6254',
      barWidth: '96%',
      pillCls: 'bg-[#E8F1EE] text-[#2E6254]',
      textCls: 'text-[#2E6254]',
    };
  }
  if (score >= 85) {
    return {
      level: 'high',
      label: lang === 'nl' ? 'Hoog' : 'High',
      barColor: '#3B7A82',
      barWidth: '78%',
      pillCls: 'bg-[#E8F2F3] text-[#2C626A]',
      textCls: 'text-[#3B7A82]',
    };
  }
  if (score >= 68) {
    return {
      level: 'medium',
      label: lang === 'nl' ? 'Gemiddeld' : 'Medium',
      barColor: '#9E783B',
      barWidth: '55%',
      pillCls: 'bg-[#F5EFE2] text-[#7D5E2A]',
      textCls: 'text-[#7D5E2A]',
    };
  }
  return {
    level: 'low',
    label: lang === 'nl' ? 'Laag' : 'Low',
    barColor: '#A0523D',
    barWidth: '28%',
    pillCls: 'bg-[#F2ECE8] text-[#8C4E3C]',
    textCls: 'text-[#8C4E3C]',
  };
}

/** Single source of truth for the evidence badge shown in the drawer and hover cards. */
export function getVerification(
  person: Person,
  sources: SourceRecord[],
  lang: Lang = 'nl'
): { kind: VerificationKind; label: string; score?: number } {
  const score = person.verificationScore;
  const tierText = typeof score === 'number' ? ` · ${getConfidenceCategory(score, lang).label}` : '';
  if (person.confidence === 'context_unlinked' || person.linkedToFamily === false) {
    return {
      kind: 'context',
      label: (lang === 'nl' ? 'Historische context (niet gekoppeld)' : 'Historical context (unlinked)') + tierText,
      score,
    };
  }
  if (sources.length && sources.every((s) => s.type === 'oral_testimony')) {
    return { kind: 'open', label: lang === 'nl' ? 'Mondelinge overlevering' : 'Oral testimony', score };
  }
  if (person.confidence === 'confirmed') {
    const isPrim = sources.some((s) => s.type === 'primary_archive' || s.type === 'newspaper');
    return isPrim
      ? {
          kind: 'primary',
          label: (lang === 'nl' ? 'Bevestigd door een originele bron' : 'Verified primary archive') + tierText,
          score,
        }
      : {
          kind: 'family',
          label: (lang === 'nl' ? 'Bevestigd familiearchief' : 'Family archive record') + tierText,
          score,
        };
  }
  if (person.confidence === 'probable') {
    return {
      kind: 'probable',
      label: (lang === 'nl' ? 'Waarschijnlijk (secundair)' : 'Probable compilation') + tierText,
      score,
    };
  }
  return {
    kind: 'open',
    label: (lang === 'nl' ? 'Open archiefbrug' : 'Open archival bridge') + tierText,
    score,
  };
}

/** Find relationship text from root to any person (ancestor, descendant, spouse, sibling, collateral) */
export function describeRelationToRoot(
  rootId: string,
  targetId: string,
  peopleById: Map<string, Person>,
  lang: Lang = 'nl',
  branches?: readonly ArchiveBranchConfig[],
): string {
  if (rootId === targetId) return lang === 'nl' ? 'Startpersoon' : 'Root person';
  const root = peopleById.get(rootId);
  const target = peopleById.get(targetId);
  if (!root || !target) return '';

  // Direct ancestor?
  const paths = findAllAncestralPaths(rootId, targetId, peopleById, 18);
  if (paths.length > 0) {
    const shortest = paths.reduce((a, b) => (a.length <= b.length ? a : b));
    return getRelationshipLabel(shortest.length - 1, target.gender, lang);
  }
  // Spouse of root?
  if (isFormerCouple(root, target)) return lang === 'nl' ? 'Voormalig partner' : 'Former spouse';
  if (root.spouseIds.includes(targetId)) return lang === 'nl' ? 'Partner' : 'Spouse';
  // Child of root?
  if (root.childrenIds.includes(targetId)) {
    if (lang === 'nl') return target.gender === 'F' ? 'Dochter' : target.gender === 'M' ? 'Zoon' : 'Kind';
    return target.gender === 'F' ? 'Daughter' : target.gender === 'M' ? 'Son' : 'Child';
  }
  // Sibling of root?
  if (
    (root.fatherId && target.fatherId === root.fatherId) ||
    (root.motherId && target.motherId === root.motherId)
  ) {
    if (lang === 'nl') return target.gender === 'F' ? 'Zus' : target.gender === 'M' ? 'Broer' : 'Broer/zus';
    return target.gender === 'F' ? 'Sister' : target.gender === 'M' ? 'Brother' : 'Sibling';
  }
  // Check reverse (root is ancestor of target)
  const descPaths = findAllAncestralPaths(targetId, rootId, peopleById, 18);
  if (descPaths.length > 0) {
    return getDescendantLabel(Math.min(...descPaths.map((p) => p.length)) - 1, target.gender, lang);
  }
  return getBranchLabel(target.branch, lang, branches);
}

/* ------------------------------------------------------------------ */
/* Text fitting                                                        */
/* ------------------------------------------------------------------ */

/** Average glyph advance (em) used for the character budget of a label. */
const CHAR_EM = 0.58;

/** Conservative width estimate for Inter, so labels are sized without touching the DOM. */
export function estimateTextWidth(text: string, fontSize: number): number {
  let em = 0;
  for (const ch of text) {
    if (/[iljtfrI.,'’()|:;!-]/.test(ch)) em += 0.4;
    else if (/[mwMW…]/.test(ch)) em += 0.95;
    else if (ch === ' ') em += 0.3;
    else if (/[A-Z0-9–]/.test(ch)) em += 0.72;
    else em += 0.61;
  }
  return em * fontSize;
}

function textFits(text: string, maxWidth: number, fontSize: number): boolean {
  return (
    text.length <= Math.floor(maxWidth / (fontSize * CHAR_EM)) &&
    estimateTextWidth(text, fontSize) <= maxWidth
  );
}

/** Shorten with an ellipsis; '' when fewer than `minChars` characters would survive. */
export function truncateToWidth(
  text: string,
  maxWidth: number,
  fontSize: number,
  minChars = 4
): string {
  if (textFits(text, maxWidth, fontSize)) return text;
  for (let n = text.length - 1; n >= minChars; n--) {
    const cut = `${text.slice(0, n).trimEnd()}…`;
    if (textFits(cut, maxWidth, fontSize)) return cut;
  }
  return '';
}

/** Wrap into at most two lines, ellipsising the second. */
export function wrapToTwoLines(text: string, maxWidth: number, fontSize: number): string[] {
  if (textFits(text, maxWidth, fontSize)) return [text];
  const words = text.split(' ');
  let n = words.length - 1;
  while (n > 0 && !textFits(words.slice(0, n).join(' '), maxWidth, fontSize)) n--;
  if (n === 0) return [truncateToWidth(text, maxWidth, fontSize)];
  return [
    words.slice(0, n).join(' '),
    truncateToWidth(words.slice(n).join(' '), maxWidth, fontSize, 1),
  ];
}

/** English place and country names in the records with a different established Dutch name. */
const DUTCH_PLACE_NAMES: [RegExp, string][] = [
  [/\bThe Hague\b/g, 'Den Haag'],
  [/\bCologne\b/g, 'Keulen'],
  [/\bBrussels\b/g, 'Brussel'],
  [/\bLondon(?=\)|, (?:UK|England|United Kingdom)\b)/g, 'Londen'],
  [/\bDutch East Indies\b/g, 'Nederlands-Indië'],
  [/\bNorth Sumatra\b/g, 'Noord-Sumatra'],
  [/\bSouth Africa\b/g, 'Zuid-Afrika'],
  [/\bUnited Kingdom\b|\bUK\b/g, 'Verenigd Koninkrijk'],
  [/\bNetherlands\b/g, 'Nederland'],
  [/\bEngland\b/g, 'Engeland'],
  [/\bScotland\b/g, 'Schotland'],
  [/\bGermany\b/g, 'Duitsland'],
  [/\bPrussia\b/g, 'Pruisen'],
  [/\bWestphalia\b/g, 'Westfalen'],
  [/\bPoland\b/g, 'Polen'],
  [/\bFrance\b/g, 'Frankrijk'],
  [/\(probably\)/g, '(waarschijnlijk)'],
];

/** Recorded place in the interface language; the archive mixes "The Hague" and "Den Haag". */
export function localizePlace(place: string, lang: Lang = 'nl'): string {
  return lang === 'nl'
    ? DUTCH_PLACE_NAMES.reduce((s, [from, to]) => s.replace(from, to), place)
    : place.replace(/^(?:Den Haag|['’]s-Gravenhage)(?![\w-])/, 'The Hague');
}

/** Keeps the surname when space runs out. */
function initialledName(p: Person): string {
  const full = compactName(p.displayName);
  const last = compactName(p.lastName);
  if (!last || !full.endsWith(` ${last}`)) return full;
  const [first, ...middle] = full.slice(0, -last.length).trim().split(' ');
  // Lower-case particles ("van", "de") are not given names and stay as they are.
  return [first, ...middle.map((w) => (/^\p{Lu}[^.]/u.test(w) ? `${w[0]}.` : w)), last].join(' ');
}

/** Card name on at most two lines; drops nicknames, then middle names, before using an ellipsis. */
export function cardNameLines(p: Person, maxWidth: number, fontSize: number): string[] {
  let lines: string[] = [];
  for (const name of [cardName(p), compactName(p.displayName), initialledName(p)]) {
    lines = wrapToTwoLines(name, maxWidth, fontSize);
    if (!lines[lines.length - 1].endsWith('…')) break;
  }
  return lines;
}

/** Display name without a trailing "(1867–1943)"-style note; dates are shown separately. */
export function cardName(p: Person): string {
  return p.displayName.replace(/\s*\((?=[^)]*\d|collateral|born |later )[^)]*\)\s*$/i, '');
}

/** Display name without any parenthesised variants, for tight labels. */
export function compactName(name: string): string {
  return name.replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
}

export interface WedgeLabel {
  orientation: 'tangential' | 'radial';
  cx: number;
  cy: number;
  rotateDeg: number;
  fontSize: number;
  name: string;
  /** Present only when the wedge is thick enough for a second line. */
  years: string | null;
  opacity: number;
}

/**
 * Fit a label inside an annular wedge. `scale` is the current zoom: thresholds are screen
 * pixels, geometry is chart units. The text box is inscribed in the wedge (outer corners inside
 * the outer arc, inner corners inside both sides), so labels in different wedges cannot touch.
 */
export function fitWedgeLabel(
  person: Person,
  wedge: { inner: number; outer: number; startAngle: number; endAngle: number },
  scale: number
): WedgeLabel | null {
  const PAD = 3.5;
  const { inner, outer } = wedge;
  const span = wedge.endAngle - wedge.startAngle;
  const midR = (inner + outer) / 2;
  const midAngle = (wedge.startAngle + wedge.endAngle) / 2;
  const tanHalf = span / 2 < 1.5 ? Math.tan(span / 2) : Infinity;
  const ring = outer - inner;
  const tangential = midR * span >= ring * 1.25;

  // Thickness = room across the text direction. Radial text is limited by its inner end.
  const thickness = tangential
    ? ring - PAD * 2
    : Math.min(midR * span, 2 * (inner + PAD) * tanHalf) - 1.2;
  const px = thickness * scale;
  if (px < 9) return null;

  /** Longest straight text box of height h that stays inside the wedge. */
  const maxLength = (h: number) =>
    tangential
      ? 2 *
        Math.min(
          Math.sqrt(Math.max(0, (outer - PAD) ** 2 - (midR + h / 2) ** 2)),
          (midR - h / 2) * tanHalf - PAD
        )
      : ring - PAD * 2;

  // 13px on screen while zoomed out, 13 chart units (growing with zoom) beyond 100%.
  const cap = Math.min(24, 13 / Math.min(1, scale));
  const last = compactName(person.lastName);
  const first =
    compactName(person.firstName)
      .split(' ')
      .find((w) => !/^(dr|mr|prof|ir|drs)\.?$/i.test(w)) ?? '';
  const full = compactName(person.displayName);
  const short = first && last ? `${first} ${last}` : last || full;
  // Preferred wording first; each may shrink to its ratio, or further while still 6.4px on screen.
  const variants: { text: string; minRatio: number; maxRatio: number }[] = [
    { text: full, minRatio: 0.8, maxRatio: 1 },
    { text: short, minRatio: 0.68, maxRatio: 1 },
  ];
  if (first && last) variants.push({ text: `${first[0]}. ${last}`, minRatio: 0.68, maxRatio: 1 });
  // A lone first name fits almost anywhere; keep it from outshouting its neighbours.
  if (first) variants.push({ text: first, minRatio: 0.6, maxRatio: 0.76 });

  const lifespan = formatLifespan(person);
  const attempt = (twoLines: boolean): WedgeLabel | null => {
    const maxFont = Math.min(cap, thickness * (twoLines ? 0.42 : 0.56));
    const lengthAt = (f: number) => maxLength(f * (twoLines ? 2.15 : 1.15));
    const yearsFit = (f: number) => !twoLines || textFits(lifespan, lengthAt(f), f * 0.78);
    const result = (name: string, fontSize: number): WedgeLabel | null => {
      if (fontSize * scale < 5.4) return null;
      const deg = (midAngle * 180) / Math.PI;
      const rotateDeg = tangential
        ? deg > 90
          ? deg - 180
          : deg < -90
          ? deg + 180
          : deg
        : deg >= 0
        ? deg - 90
        : deg + 90;
      return {
        orientation: tangential ? 'tangential' : 'radial',
        cx: Math.sin(midAngle) * midR,
        cy: -Math.cos(midAngle) * midR,
        rotateDeg,
        fontSize,
        name,
        years: twoLines ? lifespan : null,
        opacity: Math.min(1, 0.6 + (px - 9) * 0.2),
      };
    };
    for (const { text, minRatio, maxRatio } of variants) {
      const floor = Math.min(maxFont * minRatio, Math.max(maxFont * 0.45, 6.4 / scale));
      for (let f = maxFont * maxRatio; f >= floor - 1e-6; f -= maxFont * 0.04) {
        if (textFits(text, lengthAt(f), f) && yearsFit(f)) return result(text, f);
      }
    }
    const f = maxFont * 0.72;
    const cut = truncateToWidth(short, lengthAt(f), f);
    return cut && yearsFit(f) ? result(cut, f) : null;
  };

  return (px >= 24 && lifespan ? attempt(true) : null) ?? attempt(false);
}

/* ------------------------------------------------------------------ */
/* Pedigree / descendants tree layout                                  */
/* ------------------------------------------------------------------ */

export type TreeOrientation = 'horizontal' | 'vertical';

export interface TreeCell {
  person: Person;
  /**
   * 'line' = blood relative of the root, 'partner' = married/partnered into the line,
   * 'collateral' = a revealed sibling or child beside the pedigree line.
   */
  role: 'line' | 'partner' | 'collateral';
  married: boolean;
  former: boolean;
  /** Collateral cards: how they relate to the card they sit beside, e.g. "zus". */
  relation?: string;
  x: number;
  y: number;
}

export interface TreePartnerBond {
  key: string;
  personId: string;
  partnerId: string;
  /** SVG path in unit-local coordinates. */
  d: string;
  /** Badge centre in unit-local coordinates. */
  badge: { x: number; y: number };
  married: boolean;
  former: boolean;
  /** True when the unit mixes current and former partners, so current gets an explicit status label. */
  showStatusLabel: boolean;
  isLivingCouple: boolean;
}

export interface TreeChildGroupTag {
  key: string;
  parentId: string;
  partnerId: string;
  /** Short localized attribution label, e.g. "met Clara" / "with Clara". */
  label: string;
  former: boolean;
  x: number;
  y: number;
  childIds: string[];
}

export interface TreeUnit {
  key: string;
  depth: number;
  x: number;
  y: number;
  w: number;
  h: number;
  cells: TreeCell[];
  /** Partner connector lines + badges inside a descendants unit. */
  bonds: TreePartnerBond[];
  /** Recorded relatives exist beyond the last generation shown. */
  hasMore: boolean;
  pills: CollateralPill[];
  /** Set on collateral cards only. */
  collateral?: { key: string; hostName: string; kind?: 'sibling' | 'child' | 'partner' };
}

/** The "+N broers/zussen", "+N kinderen", and "+1 partner" toggles on a pedigree card. */
export interface CollateralPill {
  kind: 'siblings' | 'children' | 'partners';
  /** Collateral cards this pill controls, see `collateralKey`. */
  keys: string[];
  label: string;
  /** Every card behind this pill is currently on screen. */
  open: boolean;
}

/** Joins the parents of one pedigree card, or a revealed partner in pedigree mode. */
export interface TreeCouple {
  key: string;
  d: string;
  former: boolean;
  personIds: [string, string];
  /** Centre of the "gescheiden"/"divorced" or marriage-rings badge. */
  tag: { x: number; y: number };
  showStatusLabel?: boolean;
  isLivingCouple?: boolean;
  collateral?: boolean;
}

/** Ties a collateral card to the pedigree card it belongs with. */
export interface TreeBracket {
  key: string;
  d: string;
  half: boolean;
}

export interface CollateralOptions {
  isShown: (key: string) => boolean;
  /** Keep this unit's centre at a fixed breadth, so expanding never moves the clicked card. */
  pin?: { unitKey: string; at: number };
}

export interface TreeLink {
  key: string;
  sourceId: string;
  targetId: string;
  /** Partner id who co-parents targetId with sourceId, when displayed in the source unit. */
  coParentId?: string;
  formerCouple?: boolean;
  d: string;
}

export interface TreeLayoutResult {
  units: TreeUnit[];
  links: TreeLink[];
  couples: TreeCouple[];
  brackets: TreeBracket[];
  childGroupTags: TreeChildGroupTag[];
  /** Position of each generation along the growth axis. */
  levels: { depth: number; start: number; size: number; count: number }[];
  bounds: { x0: number; y0: number; x1: number; y1: number };
  cellW: number;
  cellH: number;
  /** Portrait above the text (narrow cards, vertical trees) instead of beside it. */
  stacked: boolean;
}

interface TreeItem {
  key: string;
  person: Person;
  partners: Partner[];
  /** Revealed non-co-parent partners in pedigree mode (e.g. a divorced parent's current partner). */
  otherPartners: Partner[];
  /** True in pedigree mode when the displayed co-parent of this person's pedigree child is a former spouse. */
  hasFormerCoParent: boolean;
  children: TreeItem[];
  hasMore: boolean;
  /** Revealed siblings; fathers keep them before their card, mothers after, so couples stay adjacent. */
  siblings: Sibling[];
  siblingsBefore: boolean;
  pills: CollateralPill[];
}

/** Crisp connector + interlocking rings badge for a single current/married couple. */
const SINGLE_PARTNER_GUTTER = 48;
/** Wide enough for the dashed "gescheiden"/"divorced" or solid "⚭ partner"/"⚭ gehuwd" pill + visible tails. */
const LABELLED_PARTNER_GUTTER_V = 98;
const LABELLED_PARTNER_GUTTER_H = 116;
const PARTNER_STACK_GAP_H = 16;
const PARTNER_STACK_GAP_V = 16;
const PEDIGREE_PARTNER_GAP_H = 40;
/** Distance between a card edge and the bracket that gathers its siblings. */
const BRACKET = 12;
/** Room between the generations of a vertical pedigree; tight enough to frame five at once. */
const PEDIGREE_LEVEL_GAP_V = 60;
/** Space between two parents in a horizontal pedigree: hanging pills plus the marriage rings. */
const PEDIGREE_COUPLE_GAP_H = 30;

/** Identifies a collateral card by the pedigree person it belongs with; stable across re-rooting. */
export const collateralKey = (kind: 'sibling' | 'child' | 'partner', hostId: string, id: string) =>
  `${hostId}${kind === 'sibling' ? '|' : kind === 'child' ? '>' : '='}${id}`;

function shortPartnerGivenName(p: Person, allPartners: Person[]): string {
  const firstOf = (person: Person) =>
    compactName(person.firstName)
      .split(/\s+/)
      .find((w) => w && !/^(dr|mr|prof|ir|drs|jr|sr)\.?$/i.test(w)) ||
    compactName(person.displayName).split(/\s+/)[0] ||
    cardName(person);
  const first = firstOf(p);
  const duplicates = allPartners.filter((o) => o.id !== p.id && firstOf(o).toLowerCase() === first.toLowerCase());
  if (duplicates.length > 0 && p.lastName) {
    return `${first} ${compactName(p.lastName)}`;
  }
  return first;
}

/** Order a person's partners chronologically: former spouses first, then by earliest shared child. */
function orderPartnersForTree(person: Person, partners: Partner[], peopleById: Map<string, Person>): Partner[] {
  if (partners.length <= 1) return partners;
  const earliestChildYear = (partnerId: string): number => {
    let min = 9999;
    for (const cid of person.childrenIds) {
      const c = peopleById.get(cid);
      if (!c) continue;
      const other = c.fatherId === person.id ? c.motherId : c.fatherId;
      if (other === partnerId && typeof c.birthYear === 'number') {
        min = Math.min(min, c.birthYear);
      }
    }
    return min;
  };
  return partners
    .map((p, idx) => ({ p, idx, childYear: earliestChildYear(p.person.id) }))
    .sort((a, b) => {
      if (a.p.former !== b.p.former) return a.p.former ? -1 : 1;
      if (a.childYear !== b.childYear) return a.childYear - b.childYear;
      const by = (a.p.person.birthYear ?? 9999) - (b.p.person.birthYear ?? 9999);
      return by !== 0 ? by : a.idx - b.idx;
    })
    .map((x) => x.p);
}

export function buildTreeLayout(
  mode: 'pedigree' | 'descendants',
  rootId: string,
  peopleById: Map<string, Person>,
  maxGenerations: number,
  orientation: TreeOrientation,
  /** People shown regardless of maxGenerations, so a selected bloodline is never cut off. */
  alwaysShow: ReadonlySet<string> = new Set(),
  collaterals?: CollateralOptions,
  lang: Lang = 'nl'
): TreeLayoutResult | null {
  const pedigree = mode === 'pedigree';
  const isShown = (key: string) => pedigree && !!collaterals?.isShown(key);

  const coParentOf = (parent: Person, child: Person): string | undefined => {
    const other = child.fatherId === parent.id ? child.motherId : child.fatherId;
    return other && other !== parent.id ? other : undefined;
  };

  /** Siblings, other children, and other/current partners of a pedigree card. */
  const buildPills = (
    person: Person,
    siblings: Sibling[],
    otherPartners: Partner[],
    childId?: string
  ): CollateralPill[] => {
    const kids = person.childrenIds
      .map((id) => peopleById.get(id))
      .filter((p): p is Person => !!p && p.id !== childId);
    const siblingKeys = siblings.map((s) => collateralKey('sibling', person.id, s.person.id));
    // Other children of an ancestor are siblings of the card one generation down.
    const kidKeys = kids.map((k) =>
      childId ? collateralKey('sibling', childId, k.id) : collateralKey('child', person.id, k.id)
    );
    const partnerKeys = otherPartners.map((pt) => collateralKey('partner', person.id, pt.person.id));
    const pills: CollateralPill[] = [];
    if (siblings.length) {
      pills.push({
        kind: 'siblings',
        keys: siblingKeys,
        label: siblingCountLabel(
          siblings.map((s) => s.person),
          lang
        ),
        open: siblingKeys.every(isShown),
      });
    }
    if (kids.length) {
      pills.push({
        kind: 'children',
        keys: kidKeys,
        label:
          lang === 'en'
            ? kids.length === 1
              ? '1 child'
              : `${kids.length} children`
            : kids.length === 1
            ? '1 kind'
            : `${kids.length} kinderen`,
        open: kidKeys.every(isShown),
      });
    }
    if (otherPartners.length) {
      const onlyFormer = otherPartners.every((pt) => pt.former);
      const label =
        otherPartners.length === 1
          ? onlyFormer
            ? lang === 'en'
              ? '1 former'
              : '1 ex-partner'
            : '1 partner'
          : `${otherPartners.length} partners`;
      pills.push({
        kind: 'partners',
        keys: partnerKeys,
        label,
        open: partnerKeys.every(isShown),
      });
    }
    return pills;
  };

  const build = (id: string, depth: number, trail: string[]): TreeItem | null => {
    const person = peopleById.get(id);
    if (!person || trail.includes(id)) return null;
    if (depth > maxGenerations && !alwaysShow.has(id)) return null;
    const nextTrail = [...trail, id];
    const partners =
      mode === 'descendants' ? orderPartnersForTree(person, getPartners(person, peopleById), peopleById) : [];

    let nextIds: string[];
    if (pedigree) {
      nextIds = [person.fatherId, person.motherId].filter((x): x is string => !!x);
    } else if (partners.length >= 2) {
      // Group children strictly in partner order (left→right / top→bottom) so couple stems never cross.
      const partnerIndex = new Map(partners.map((pt, idx) => [pt.person.id, idx]));
      const fallbackSlot = orientation === 'vertical' ? 0.5 : partners.length;
      nextIds = [...person.childrenIds].sort((a, b) => {
        const ca = peopleById.get(a);
        const cb = peopleById.get(b);
        const pa = ca ? coParentOf(person, ca) : undefined;
        const pb = cb ? coParentOf(person, cb) : undefined;
        const ga = pa !== undefined && partnerIndex.has(pa) ? partnerIndex.get(pa)! : fallbackSlot;
        const gb = pb !== undefined && partnerIndex.has(pb) ? partnerIndex.get(pb)! : fallbackSlot;
        if (ga !== gb) return ga - gb;
        return (ca?.birthYear ?? 9999) - (cb?.birthYear ?? 9999);
      });
    } else {
      nextIds = [...person.childrenIds].sort(
        (a, b) => (peopleById.get(a)?.birthYear ?? 9999) - (peopleById.get(b)?.birthYear ?? 9999)
      );
    }

    const children = nextIds
      .map((nid) => build(nid, depth + 1, nextTrail))
      .filter((x): x is TreeItem => x !== null);
    const siblings = pedigree ? getSiblings(person, peopleById) : [];
    const childId = trail[trail.length - 1];
    const pedigreeChild = childId ? peopleById.get(childId) : undefined;
    const displayedCoParentId = pedigreeChild ? coParentOf(person, pedigreeChild) : undefined;
    const displayedCoParent = displayedCoParentId ? peopleById.get(displayedCoParentId) : undefined;
    const hasFormerCoParent = Boolean(displayedCoParent && isFormerCouple(person, displayedCoParent));
    // Current partners first (closest to the person card), then any other former spouses.
    const allOtherPartners = pedigree
      ? getPartners(person, peopleById)
          .filter((pt) => pt.person.id !== displayedCoParentId)
          .sort((a, b) => Number(a.former) - Number(b.former))
      : [];
    const shownOtherPartners = allOtherPartners.filter((pt) =>
      isShown(collateralKey('partner', id, pt.person.id))
    );

    return {
      key: nextTrail.join('>'),
      person,
      partners,
      otherPartners: shownOtherPartners,
      hasFormerCoParent,
      children,
      hasMore: children.length < nextIds.filter((nid) => peopleById.has(nid)).length,
      siblings: siblings.filter((s) => isShown(collateralKey('sibling', id, s.person.id))),
      siblingsBefore: !!pedigreeChild && pedigreeChild.fatherId === id,
      pills: pedigree ? buildPills(person, siblings, allOtherPartners, childId) : [],
    };
  };
  const data = build(rootId, 0, []);
  if (!data) return null;

  const horizontal = orientation === 'horizontal';
  // Vertical portrait cards carry a tinted header band, large circular portrait, serif name, lifespan & birthplace.
  const cellW = horizontal ? (pedigree ? 210 : 198) : pedigree ? 186 : 164;
  const cellH = horizontal ? 62 : pedigree ? 166 : 152;

  const verticalPartnerGutter = (p: Partner, all: Partner[]) => {
    if (p.former) return LABELLED_PARTNER_GUTTER_V;
    if (all.length > 1 && all.some((x) => x.former)) return LABELLED_PARTNER_GUTTER_V;
    return SINGLE_PARTNER_GUTTER;
  };
  const horizontalPartnerGutter = (all: Partner[]) => {
    if (all.length === 0) return 0;
    if (all.length === 1 && !all[0].former) return SINGLE_PARTNER_GUTTER;
    return LABELLED_PARTNER_GUTTER_H;
  };
  const pedigreePartnerGap = (p: Partner, hasFormer: boolean) =>
    horizontal
      ? PEDIGREE_PARTNER_GAP_H
      : p.former || hasFormer
      ? LABELLED_PARTNER_GUTTER_V
      : SINGLE_PARTNER_GUTTER;

  const unitW = (d: TreeItem): number => {
    const n = d.partners.length;
    if (n === 0) return cellW;
    if (horizontal) return cellW * 2 + horizontalPartnerGutter(d.partners);
    if (n === 1) return cellW * 2 + verticalPartnerGutter(d.partners[0], d.partners);
    // Vertical 2+ partners: partner[0] flanks on the left, line in the center, partner[1..] on the right.
    const gL = verticalPartnerGutter(d.partners[0], d.partners);
    const rightPartners = d.partners.slice(1);
    const gR = Math.max(
      ...rightPartners.map((p) => verticalPartnerGutter(p, d.partners)),
      rightPartners.length > 1 ? LABELLED_PARTNER_GUTTER_V : SINGLE_PARTNER_GUTTER
    );
    return cellW * 3 + gL + gR;
  };

  const unitH = (d: TreeItem): number => {
    const n = d.partners.length;
    if (n === 0) return cellH;
    if (horizontal) return n * (cellH + PARTNER_STACK_GAP_H) - PARTNER_STACK_GAP_H;
    if (n <= 2) return cellH;
    const rightCount = n - 1;
    return rightCount * (cellH + PARTNER_STACK_GAP_V) - PARTNER_STACK_GAP_V;
  };

  const breadth = (d: TreeItem) => (horizontal ? unitH(d) : unitW(d));
  const length = (d: TreeItem) => (horizontal ? unitW(d) : unitH(d));

  // Tidy tree with real card sizes: neighbours at one level are always half+half+gap apart.
  // In a horizontal pedigree the pills hang 8 units below each card.
  const gap = horizontal ? (pedigree ? 22 : 18) : 28;
  const siblingStep = (horizontal ? cellH : cellW) + gap;

  const sideSpan = (d: TreeItem): number => {
    const hasFormer = d.hasFormerCoParent || d.otherPartners.some((p) => p.former);
    const partnerSpan = d.otherPartners.reduce(
      (sum, p) => sum + (horizontal ? cellH : cellW) + pedigreePartnerGap(p, hasFormer),
      0
    );
    return partnerSpan + d.siblings.length * siblingStep;
  };

  const hierarchy = d3.hierarchy(data);
  // d3 calls separation with its arguments in either order; revealed collaterals make cards lopsided.
  const order = new Map<TreeItem, number>();
  hierarchy.each((n) => order.set(n.data, order.size));
  const tree = d3
    .tree<TreeItem>()
    .nodeSize([1, 1])
    .separation((a, b) => {
      const [first, second] = order.get(a.data)! < order.get(b.data)! ? [a, b] : [b, a];
      const extraBetween =
        (first.data.siblingsBefore ? 0 : sideSpan(first.data)) +
        (second.data.siblingsBefore ? sideSpan(second.data) : 0);
      const tagRoom =
        pedigree && a.parent === b.parent && isFormerCouple(a.data.person, b.data.person)
          ? horizontal
            ? 46
            : LABELLED_PARTNER_GUTTER_V
          : 0;
      // Add subtle Gestalt grouping separation between half-siblings from different partners in Descendants mode.
      const halfSiblingGap =
        !pedigree &&
        a.parent &&
        a.parent === b.parent &&
        a.parent.data.partners.length >= 2 &&
        coParentOf(a.parent.data.person, a.data.person) !== coParentOf(a.parent.data.person, b.data.person)
          ? horizontal
            ? 34
            : 48
          : 0;
      return (
        (breadth(a.data) + breadth(b.data)) / 2 +
        extraBetween +
        Math.max(
          tagRoom,
          halfSiblingGap,
          a.parent !== b.parent ? gap * 1.8 : pedigree && horizontal ? PEDIGREE_COUPLE_GAP_H : gap
        )
      );
    })(hierarchy);

  const pin = collaterals?.pin;
  if (pin) {
    const pinned = tree.descendants().find((n) => n.data.key === pin.unitKey);
    const shift = pinned ? pin.at - pinned.x : 0;
    tree.each((n) => (n.x += shift));
  }

  // Per-level gap: give extra vertical room after any level that has a multi-partner parent with children
  // so partner-grouped child rails & attribution pills sit comfortably clear of cards & buttons.
  const levelHasMultiPartnerChildren = new Set<number>();
  tree.each((n) => {
    if (!pedigree && n.data.partners.length >= 2 && (n.children?.length ?? 0) > 0) {
      levelHasMultiPartnerChildren.add(n.depth);
    }
  });
  const gapAfterLevel = (depth: number): number => {
    if (horizontal) return levelHasMultiPartnerChildren.has(depth) ? 92 : 76;
    if (pedigree) return PEDIGREE_LEVEL_GAP_V;
    return levelHasMultiPartnerChildren.has(depth) ? 114 : 88;
  };

  const levels: TreeLayoutResult['levels'] = [];
  tree.each((n) => {
    const lv = (levels[n.depth] ??= { depth: n.depth, start: 0, size: 0, count: 0 });
    lv.size = Math.max(lv.size, length(n.data));
    lv.count += 1;
  });
  levels.forEach((lv, i) => {
    if (i > 0) lv.start = levels[i - 1].start + levels[i - 1].size + gapAfterLevel(i - 1);
  });
  // A vertical pedigree climbs: root at the bottom, ancestors above.
  const climbs = !horizontal && pedigree;
  if (climbs) levels.forEach((lv) => (lv.start = -lv.start - lv.size));
  // The root's own children get a generation of their own on the near side of the root.
  const rootChildren = pedigree
    ? data.person.childrenIds
        .map((id) => peopleById.get(id))
        .filter((p): p is Person => !!p && isShown(collateralKey('child', rootId, p.id)))
        .sort(byBirthYear)
    : [];
  if (rootChildren.length) {
    const size = horizontal ? cellW : cellH;
    const baseGap = horizontal ? 76 : PEDIGREE_LEVEL_GAP_V;
    const start = horizontal ? -size - baseGap : baseGap;
    levels.push({ depth: -1, start, size, count: rootChildren.length });
  }

  const unitByNode = new Map<d3.HierarchyPointNode<TreeItem>, TreeUnit>();
  tree.each((n) => {
    const w = unitW(n.data);
    const h = unitH(n.data);
    const lv = levels[n.depth];
    const x = horizontal ? lv.start : n.x - w / 2;
    const y = horizontal ? n.x - h / 2 : climbs ? lv.start + lv.size - h : lv.start;
    const partners = n.data.partners;
    const hasFormer = partners.some((p) => p.former);
    const showCurrentStatus = partners.length > 1 && hasFormer;

    let cells: TreeCell[];
    const bonds: TreePartnerBond[] = [];

    if (partners.length === 0) {
      cells = [{ person: n.data.person, role: 'line', married: false, former: false, x, y }];
    } else if (horizontal) {
      const g = horizontalPartnerGutter(partners);
      const lineY = y + (h - cellH) / 2;
      const lineMidY = (h - cellH) / 2 + cellH / 2;
      const partnerX = x + cellW + g;
      cells = [
        { person: n.data.person, role: 'line', married: false, former: false, x, y: lineY },
        ...partners.map((p, i) => ({
          person: p.person,
          role: 'partner' as const,
          married: p.married,
          former: p.former,
          x: partnerX,
          y: y + i * (cellH + PARTNER_STACK_GAP_H),
        })),
      ];
      partners.forEach((p, i) => {
        const left = cellW;
        const right = cellW + g;
        const pMidY = i * (cellH + PARTNER_STACK_GAP_H) + cellH / 2;
        const mx = (left + right) / 2;
        const d =
          Math.abs(lineMidY - pMidY) < 1
            ? `M${left},${lineMidY} L${right},${pMidY}`
            : `M${left},${lineMidY} C${mx},${lineMidY} ${mx},${pMidY} ${right},${pMidY}`;
        bonds.push({
          key: `${n.data.key}=${p.person.id}`,
          personId: n.data.person.id,
          partnerId: p.person.id,
          d,
          badge: { x: mx, y: (lineMidY + pMidY) / 2 },
          married: p.married,
          former: p.former,
          showStatusLabel: showCurrentStatus && !p.former,
          isLivingCouple: Boolean(n.data.person.isLiving || p.person.isLiving),
        });
      });
    } else if (partners.length === 1) {
      const p = partners[0];
      const g = verticalPartnerGutter(p, partners);
      const midY = cellH / 2;
      cells = [
        { person: n.data.person, role: 'line', married: false, former: false, x, y },
        {
          person: p.person,
          role: 'partner',
          married: p.married,
          former: p.former,
          x: x + cellW + g,
          y,
        },
      ];
      bonds.push({
        key: `${n.data.key}=${p.person.id}`,
        personId: n.data.person.id,
        partnerId: p.person.id,
        d: `M${cellW},${midY} L${cellW + g},${midY}`,
        badge: { x: cellW + g / 2, y: midY },
        married: p.married,
        former: p.former,
        showStatusLabel: false,
        isLivingCouple: Boolean(n.data.person.isLiving || p.person.isLiving),
      });
    } else {
      // Vertical 2+ partners: partner[0] flanks on the left, bloodline person in the center, partner[1..] on the right.
      const leftP = partners[0];
      const rightPartners = partners.slice(1);
      const gL = verticalPartnerGutter(leftP, partners);
      const gR = Math.max(
        ...rightPartners.map((p) => verticalPartnerGutter(p, partners)),
        rightPartners.length > 1 ? LABELLED_PARTNER_GUTTER_V : SINGLE_PARTNER_GUTTER
      );
      const lineRelX = cellW + gL;
      const lineRelY = (h - cellH) / 2;
      const lineMidY = lineRelY + cellH / 2;
      const rightRelX = lineRelX + cellW + gR;

      cells = [
        { person: n.data.person, role: 'line', married: false, former: false, x: x + lineRelX, y: y + lineRelY },
        {
          person: leftP.person,
          role: 'partner',
          married: leftP.married,
          former: leftP.former,
          x,
          y: y + lineRelY,
        },
        ...rightPartners.map((p, i) => ({
          person: p.person,
          role: 'partner' as const,
          married: p.married,
          former: p.former,
          x: x + rightRelX,
          y: y + (rightPartners.length === 1 ? lineRelY : i * (cellH + PARTNER_STACK_GAP_V)),
        })),
      ];

      // Left partner bond (horizontal straight line from partner[0] right edge to line left edge)
      bonds.push({
        key: `${n.data.key}=${leftP.person.id}`,
        personId: n.data.person.id,
        partnerId: leftP.person.id,
        d: `M${cellW},${lineMidY} L${lineRelX},${lineMidY}`,
        badge: { x: cellW + gL / 2, y: lineMidY },
        married: leftP.married,
        former: leftP.former,
        showStatusLabel: showCurrentStatus && !leftP.former,
        isLivingCouple: Boolean(n.data.person.isLiving || leftP.person.isLiving),
      });

      // Right partner bond(s) (straight when 1 right partner, smooth Bezier curves when 2+ stacked right partners)
      rightPartners.forEach((p, i) => {
        const pRelY = rightPartners.length === 1 ? lineRelY : i * (cellH + PARTNER_STACK_GAP_V);
        const pMidY = pRelY + cellH / 2;
        const startX = lineRelX + cellW;
        const endX = rightRelX;
        const mx = (startX + endX) / 2;
        const isStraight = Math.abs(lineMidY - pMidY) < 1;
        const d = isStraight
          ? `M${startX},${lineMidY} L${endX},${pMidY}`
          : `M${startX},${lineMidY} C${mx},${lineMidY} ${mx},${pMidY} ${endX},${pMidY}`;
        // For 2+ stacked right partners, place each badge at a distinct t along its cubic Bezier curve
        // so vertical child drop stems descend straight from dead-center behind their own badge without overlapping!
        const t =
          rightPartners.length <= 1
            ? 0.5
            : 0.34 + (0.32 * i) / Math.max(1, rightPartners.length - 1);
        const mt = 1 - t;
        const badgeX = isStraight
          ? mx
          : mt * mt * mt * startX + 3 * mt * mt * t * mx + 3 * mt * t * t * mx + t * t * t * endX;
        const badgeY = isStraight
          ? (lineMidY + pMidY) / 2
          : mt * mt * mt * lineMidY +
            3 * mt * mt * t * lineMidY +
            3 * mt * t * t * pMidY +
            t * t * t * pMidY;
        bonds.push({
          key: `${n.data.key}=${p.person.id}`,
          personId: n.data.person.id,
          partnerId: p.person.id,
          d,
          badge: { x: badgeX, y: badgeY },
          married: p.married,
          former: p.former,
          showStatusLabel: showCurrentStatus && !p.former,
          isLivingCouple: Boolean(n.data.person.isLiving || p.person.isLiving),
        });
      });
    }

    unitByNode.set(n, {
      key: n.data.key,
      depth: n.depth,
      x,
      y,
      w,
      h,
      hasMore: n.data.hasMore,
      pills: n.data.pills,
      cells,
      bonds,
    });
  });

  const collateralUnits: TreeUnit[] = [];
  const brackets: TreeBracket[] = [];
  const couples: TreeCouple[] = [];

  /**
   * Place a sibling or root child and tie it to its host with a rounded bracket. Coordinates are
   * (along, across): along = growth axis, across = the axis cards of one generation share.
   */
  const addCollateral = (
    host: TreeUnit,
    person: Person,
    c: { key: string; relation: string; half: boolean; depth: number; kind: 'sibling' | 'child' | 'partner'; withBracket?: boolean },
    across: number
  ): TreeUnit => {
    const lv = levels.find((l) => l.depth === c.depth)!;
    const [x, y] = horizontal ? [lv.start, across - cellH / 2] : [across - cellW / 2, lv.start];
    const unit: TreeUnit = {
      key: `${host.key}+${c.key}`,
      depth: c.depth,
      x,
      y,
      w: cellW,
      h: cellH,
      hasMore: false,
      pills: [],
      bonds: [],
      collateral: { key: c.key, hostName: cardName(host.cells[0].person), kind: c.kind },
      cells: [
        { person, role: 'collateral', married: false, former: false, relation: c.relation, x, y },
      ],
    };
    collateralUnits.push(unit);

    if (c.withBracket !== false) {
      // Ancestors lie to the right in a horizontal tree and above in a vertical one.
      const dir = horizontal ? 1 : -1;
      const far = (start: number) => (horizontal ? start + cellW : start);
      const near = (start: number) => (horizontal ? start : start + cellH);
      const hostStart = levels[host.depth].start;
      const from = far(lv.start);
      const to = c.depth === host.depth ? from : near(hostStart);
      const spine = from + dir * (c.depth === host.depth ? BRACKET : (horizontal ? 76 : PEDIGREE_LEVEL_GAP_V) / 2);
      const hostAcross = horizontal ? host.y + host.h / 2 : host.x + host.w / 2;
      const r = Math.min(8, Math.abs(hostAcross - across));
      const turn = across + Math.sign(hostAcross - across) * r;
      const pt = (along: number, acr: number) => (horizontal ? `${along},${acr}` : `${acr},${along}`);
      brackets.push({
        key: `${host.key}+${c.key}`,
        half: c.half,
        d:
          `M${pt(from, across)} L${pt(spine - dir * r, across)} Q${pt(spine, across)} ${pt(spine, turn)} ` +
          `L${pt(spine, hostAcross)} L${pt(to, hostAcross)}`,
      });
    }
    return unit;
  };

  tree.each((n) => {
    const { person, siblings, siblingsBefore, otherPartners, hasFormerCoParent } = n.data;
    const host = unitByNode.get(n)!;
    const cardBreadth = horizontal ? cellH : cellW;
    const isRoot = n.depth === 0;
    const hasAnyFormer = hasFormerCoParent || otherPartners.some((p) => p.former);

    // For root in pedigree: revealed partners sit on the +1 side (right/below), siblings on the -1 side (left/above).
    // For ancestors: both revealed partners (inner) and siblings (outer) sit on the outer side so parent couples stay adjacent.
    const partnerDir = isRoot ? 1 : siblingsBefore ? -1 : 1;
    const siblingDir = isRoot ? -1 : siblingsBefore ? -1 : 1;

    let partnerCursor = n.x;
    otherPartners.forEach((pt, idx) => {
      const pGap = pedigreePartnerGap(pt, hasAnyFormer);
      const nextAcross = partnerCursor + partnerDir * (cardBreadth + pGap);
      const rel = pt.former
        ? lang === 'en'
          ? 'former spouse'
          : 'voormalig partner'
        : lang === 'en'
        ? 'partner'
        : 'partner';
      const pUnit = addCollateral(
        host,
        pt.person,
        {
          key: collateralKey('partner', person.id, pt.person.id),
          relation: rel,
          half: false,
          depth: n.depth,
          kind: 'partner',
          withBracket: false,
        },
        nextAcross
      );

      // Connect host directly to the revealed partner with a crisp couple connector line + badge.
      const showStatusLabel = hasAnyFormer && !pt.former;
      const isLivingCouple = Boolean(person.isLiving || pt.person.isLiving);
      if (horizontal) {
        const fixedX = host.x + cellW / 2;
        if (idx === 0) {
          const lo = partnerDir > 0 ? host.y + host.h : pUnit.y + pUnit.h;
          const hi = partnerDir > 0 ? pUnit.y : host.y;
          couples.push({
            key: `${host.key}+partner=${pt.person.id}`,
            former: pt.former,
            personIds: [person.id, pt.person.id],
            d: `M${fixedX},${lo} L${fixedX},${hi}`,
            tag: { x: fixedX, y: (lo + hi) / 2 },
            showStatusLabel,
            isLivingCouple,
            collateral: true,
          });
        } else {
          // Secondary revealed partner: clean outer-edge curved bridge that never crosses partner 0.
          const edgeX = host.x + cellW;
          const sy = host.y + host.h / 2;
          const ty = pUnit.y + pUnit.h / 2;
          const bowX = edgeX + 26;
          couples.push({
            key: `${host.key}+partner=${pt.person.id}`,
            former: pt.former,
            personIds: [person.id, pt.person.id],
            d: `M${edgeX},${sy} C${bowX},${sy} ${bowX},${ty} ${edgeX},${ty}`,
            tag: { x: bowX - 4, y: (sy + ty) / 2 },
            showStatusLabel,
            isLivingCouple,
            collateral: true,
          });
        }
      } else {
        const midY = host.y + host.h / 2;
        if (idx === 0) {
          const lo = partnerDir > 0 ? host.x + host.w : pUnit.x + pUnit.w;
          const hi = partnerDir > 0 ? pUnit.x : host.x;
          couples.push({
            key: `${host.key}+partner=${pt.person.id}`,
            former: pt.former,
            personIds: [person.id, pt.person.id],
            d: `M${lo},${midY} L${hi},${midY}`,
            tag: { x: (lo + hi) / 2, y: midY },
            showStatusLabel,
            isLivingCouple,
            collateral: true,
          });
        } else {
          const sy = host.y + host.h;
          const sx = host.x + host.w / 2;
          const tx = pUnit.x + pUnit.w / 2;
          const bowY = sy + 24;
          couples.push({
            key: `${host.key}+partner=${pt.person.id}`,
            former: pt.former,
            personIds: [person.id, pt.person.id],
            d: `M${sx},${sy} C${sx},${bowY} ${tx},${bowY} ${tx},${sy}`,
            tag: { x: (sx + tx) / 2, y: bowY - 2 },
            showStatusLabel,
            isLivingCouple,
            collateral: true,
          });
        }
      }
      partnerCursor = nextAcross;
    });

    // Place siblings cleanly beyond any revealed partners on the same side.
    const siblingBase = siblingDir === partnerDir ? partnerCursor : n.x;
    siblings.forEach((s, i) => {
      // Oldest first in reading order on either side of the card.
      const offsetSteps = siblingDir < 0 ? i - siblings.length : i + 1;
      addCollateral(
        host,
        s.person,
        {
          key: collateralKey('sibling', person.id, s.person.id),
          relation: getSiblingLabel(s, lang),
          half: s.half,
          depth: n.depth,
          kind: 'sibling',
        },
        siblingBase + offsetSteps * siblingStep
      );
    });
  });

  rootChildren.forEach((child, i) =>
    addCollateral(
      unitByNode.get(tree)!,
      child,
      {
        key: collateralKey('child', rootId, child.id),
        relation: getChildLabel(child, lang),
        half: false,
        depth: -1,
        kind: 'child',
      },
      tree.x + (i - (rootChildren.length - 1) / 2) * siblingStep
    )
  );

  if (pedigree) {
    tree.each((n) => {
      if (n.children?.length !== 2) return;
      const [a, b] = n.children.map((c) => unitByNode.get(c)!);
      const [pa, pb] = [a.cells[0].person, b.cells[0].person];
      const former = isFormerCouple(pa, pb);
      if (!former && !pa.spouseIds.includes(pb.id) && !pb.spouseIds.includes(pa.id)) return;
      const [lo, hi] = horizontal ? [a.y + a.h, b.y] : [a.x + a.w, b.x];
      const fixed = horizontal ? a.x + 40 : a.y + a.h / 2;
      // Center both marriage rings and divorced pills directly between the two parent cards.
      // Between tightly stacked cards, stay below the pills that hang 8 units from the upper one.
      const tagAt = (lo + hi) / 2 + (horizontal && hi - lo < 50 ? 4 : 0);
      couples.push({
        key: `${n.data.key}=`,
        former,
        personIds: [pa.id, pb.id],
        d: horizontal ? `M${fixed},${lo} L${fixed},${hi}` : `M${lo},${fixed} L${hi},${fixed}`,
        tag: horizontal ? { x: fixed, y: tagAt } : { x: tagAt, y: fixed },
        isLivingCouple: Boolean(pa.isLiving || pb.isLiving),
      });
    });
  }

  const links: TreeLink[] = [];
  const childGroupTags: TreeChildGroupTag[] = [];

  if (horizontal) {
    for (const l of tree.links()) {
      const s = unitByNode.get(l.source)!;
      const t = unitByNode.get(l.target)!;
      const stem = l.source.data.siblings.length ? BRACKET : 0;
      const targetLine = t.cells[0];
      const tx = targetLine.x;
      const ty = targetLine.y + cellH / 2;

      let sx = s.x + s.w;
      let sy = s.cells[0].y + cellH / 2;
      let coParentId: string | undefined;
      let formerCouple = false;

      if (!pedigree && s.cells.length > 1) {
        const cp = coParentOf(l.source.data.person, l.target.data.person);
        const partnerCell = cp ? s.cells.find((c) => c.role === 'partner' && c.person.id === cp) : undefined;
        if (partnerCell) {
          coParentId = partnerCell.person.id;
          formerCouple = partnerCell.former;
          // Branch children directly from their own co-parent partner card's right edge!
          sx = partnerCell.x + cellW;
          sy = partnerCell.y + cellH / 2;
        } else {
          // Single-partner fallback or child with unknown co-parent
          sx = s.x + s.w;
          sy = s.y + s.h / 2;
        }
      } else {
        sx = s.cells[0].x + cellW;
        sy = s.cells[0].y + cellH / 2;
      }

      const edge = levels[s.depth].start + levels[s.depth].size + stem;
      const mx = (edge + tx) / 2;
      const d = `M${sx},${sy} L${edge},${sy} C${mx},${sy} ${mx},${ty} ${tx},${ty}`;
      links.push({
        key: t.key,
        sourceId: l.source.data.person.id,
        targetId: l.target.data.person.id,
        coParentId,
        formerCouple,
        d,
      });
    }
  } else if (pedigree) {
    // Vertical Pedigree (climbs upward from child to father & mother)
    for (const l of tree.links()) {
      const s = unitByNode.get(l.source)!;
      const t = unitByNode.get(l.target)!;
      const stem = l.source.data.siblings.length ? BRACKET : 0;
      const sx = s.cells[0].x + cellW / 2;
      const tx = t.cells[0].x + cellW / 2;
      const sy = s.y;
      const ty = t.y + t.h;
      const edge = levels[s.depth].start - stem;
      const my = (edge + ty) / 2;
      const dx = tx - sx;
      let d: string;
      if (Math.abs(dx) < 2) {
        d = `M${sx},${sy} L${tx},${ty}`;
      } else {
        const dirX = Math.sign(dx);
        const dirY = Math.sign(ty - sy);
        const r = Math.min(8, Math.abs(dx) / 2, Math.abs(my - sy), Math.abs(ty - my));
        d =
          `M${sx},${sy} L${sx},${my - dirY * r} ` +
          `Q${sx},${my} ${sx + dirX * r},${my} ` +
          `L${tx - dirX * r},${my} ` +
          `Q${tx},${my} ${tx},${my + dirY * r} ` +
          `L${tx},${ty}`;
      }
      links.push({
        key: t.key,
        sourceId: l.source.data.person.id,
        targetId: l.target.data.person.id,
        d,
      });
    }
  } else {
    // Vertical Descendants: anchor each child stem cleanly to its couple's partner bond,
    // and add clean partner-grouped attribution tags whenever a parent has 2+ partners!
    const linksBySource = new Map<
      d3.HierarchyPointNode<TreeItem>,
      d3.HierarchyPointLink<TreeItem>[]
    >();
    for (const l of tree.links()) {
      const arr = linksBySource.get(l.source) ?? [];
      arr.push(l);
      linksBySource.set(l.source, arr);
    }

    for (const [sourceNode, outgoing] of linksBySource.entries()) {
      const s = unitByNode.get(sourceNode)!;
      const lineCell = s.cells[0];
      const partnerCells = s.cells.slice(1);
      const multiPartner = partnerCells.length >= 2;
      const edge = levels[s.depth].start + levels[s.depth].size;
      const nextLv = levels[s.depth + 1];
      const gapY = nextLv ? nextLv.start - edge : 88;

      // Group outgoing children by co-parent partner id (preserving partner order)
      const groups = new Map<
        string,
        {
          partnerId?: string;
          partnerCell?: TreeCell;
          bond?: TreePartnerBond;
          items: { link: d3.HierarchyPointLink<TreeItem>; targetUnit: TreeUnit; tx: number; ty: number }[];
        }
      >();

      for (const l of outgoing) {
        const t = unitByNode.get(l.target)!;
        const targetLine = t.cells[0];
        const tx = targetLine.x + cellW / 2;
        const ty = targetLine.y;
        const cp = coParentOf(sourceNode.data.person, l.target.data.person);
        let partnerCell = cp ? partnerCells.find((c) => c.person.id === cp) : undefined;
        // When a person has only 1 partner and a child lacks the other parent id in the record, still drop cleanly from the line card
        if (!partnerCell && partnerCells.length === 1 && !cp) {
          partnerCell = undefined;
        }
        const key = partnerCell ? partnerCell.person.id : '__single__';
        let grp = groups.get(key);
        if (!grp) {
          const bond = partnerCell ? s.bonds.find((b) => b.partnerId === partnerCell!.person.id) : undefined;
          grp = { partnerId: partnerCell?.person.id, partnerCell, bond, items: [] };
          groups.set(key, grp);
        }
        grp.items.push({ link: l, targetUnit: t, tx, ty });
      }

      const baseRailY = edge + Math.round(gapY * (multiPartner ? 0.47 : 0.5));
      const maxRailY = (nextLv ? nextLv.start : edge + gapY) - 18;
      const placedRails: { y: number; minX: number; maxX: number }[] = [];
      const allPartnerPersons = partnerCells.map((c) => c.person);

      for (const grp of groups.values()) {
        let sx = lineCell.x + cellW / 2;
        let sy = lineCell.y + cellH;

        if (grp.bond && grp.partnerCell) {
          // Drop straight from dead-center behind this couple's badge through the open gutter!
          sx = s.x + grp.bond.badge.x;
          sy = s.y + grp.bond.badge.y;
        }

        const childXs = grp.items.map((it) => it.tx);
        const spanMin = Math.min(sx, ...childXs);
        const spanMax = Math.max(sx, ...childXs);

        // Compute optional attribution pill when the parent has 2+ partners
        let tagLabel: string | null = null;
        let tagX = 0;
        let tagHalfW = 0;
        if (multiPartner && grp.partnerCell) {
          const shortName = shortPartnerGivenName(grp.partnerCell.person, allPartnerPersons);
          tagLabel = lang === 'en' ? `with ${shortName}` : `met ${shortName}`;
          tagHalfW = (estimateTextWidth(tagLabel, 9) + 18) / 2;
          const cMin = Math.min(...childXs);
          const cMax = Math.max(...childXs);
          tagX =
            childXs.length >= 2
              ? (cMin + cMax) / 2
              : Math.abs(sx - childXs[0]) >= 52
              ? (sx + childXs[0]) / 2
              : childXs[0];
        }

        const effectiveMin = tagLabel ? Math.min(spanMin, tagX - tagHalfW - 8) : spanMin - 10;
        const effectiveMax = tagLabel ? Math.max(spanMax, tagX + tagHalfW + 8) : spanMax + 10;

        // Avoid any horizontal rail or tag overlap with earlier partner groups of the same parent
        let my = baseRailY;
        while (
          my + 18 <= maxRailY &&
          placedRails.some(
            (r) => Math.abs(r.y - my) < 18 && !(effectiveMax < r.minX || effectiveMin > r.maxX)
          )
        ) {
          my += 22;
        }
        placedRails.push({ y: my, minX: effectiveMin, maxX: effectiveMax });

        for (const it of grp.items) {
          const dx = it.tx - sx;
          let d: string;
          if (Math.abs(dx) < 2) {
            d = `M${sx},${sy} L${it.tx},${it.ty}`;
          } else {
            const dirX = Math.sign(dx);
            const dirY = Math.sign(it.ty - sy);
            const r = Math.min(8, Math.abs(dx) / 2, Math.abs(my - sy), Math.abs(it.ty - my));
            d =
              `M${sx},${sy} L${sx},${my - dirY * r} ` +
              `Q${sx},${my} ${sx + dirX * r},${my} ` +
              `L${it.tx - dirX * r},${my} ` +
              `Q${it.tx},${my} ${it.tx},${my + dirY * r} ` +
              `L${it.tx},${it.ty}`;
          }
          links.push({
            key: it.targetUnit.key,
            sourceId: sourceNode.data.person.id,
            targetId: it.link.target.data.person.id,
            coParentId: grp.partnerId,
            formerCouple: grp.partnerCell?.former ?? false,
            d,
          });
        }

        if (tagLabel && grp.partnerCell) {
          childGroupTags.push({
            key: `${s.key}~${grp.partnerCell.person.id}`,
            parentId: sourceNode.data.person.id,
            partnerId: grp.partnerCell.person.id,
            label: tagLabel,
            former: grp.partnerCell.former,
            x: tagX,
            y: my,
            childIds: grp.items.map((it) => it.link.target.data.person.id),
          });
        }
      }
    }
  }

  const units = [...unitByNode.values(), ...collateralUnits];
  return {
    units,
    links,
    couples,
    brackets,
    childGroupTags,
    levels,
    bounds: {
      x0: Math.min(...units.map((u) => u.x)),
      y0: Math.min(...units.map((u) => u.y)),
      x1: Math.max(...units.map((u) => u.x + u.w)),
      y1: Math.max(...units.map((u) => u.y + u.h)),
    },
    cellW,
    cellH,
    stacked: !horizontal,
  };
}

/** Generate standard GEDCOM 5.5.1 text for download */
export function exportToGedcom(dataset: FamilyArchiveDataset): string {
  const lines: string[] = [
    '0 HEAD',
    '1 SOUR FAMILYARCHIVE',
    '2 VERS 1.0',
    '2 NAME Family Archive',
    '1 DEST ANY',
    `1 DATE ${new Date().toISOString().slice(0, 10)}`,
    '1 SUBM @SUBM1@',
    '1 GEDC',
    '2 VERS 5.5.1',
    '2 FORM LINEAGE-LINKED',
    '1 CHAR UTF-8',
    '0 @SUBM1@ SUBM',
    '1 NAME Family Archive',
  ];

  const idToIndi = new Map<string, string>();
  dataset.people.forEach((p, idx) => idToIndi.set(p.id, `@I${idx + 1}@`));

  // Build unique family records
  const famMap = new Map<string, { id: string; husb?: string; wife?: string; children: string[] }>();
  let famSeq = 1;
  const getOrCreateFam = (fId?: string, mId?: string) => {
    const key = `${fId || ''}|${mId || ''}`;
    if (!famMap.has(key)) {
      famMap.set(key, { id: `@F${famSeq++}@`, husb: fId, wife: mId, children: [] });
    }
    return famMap.get(key)!;
  };

  for (const p of dataset.people) {
    if (p.fatherId || p.motherId) {
      const fam = getOrCreateFam(p.fatherId, p.motherId);
      if (!fam.children.includes(p.id)) fam.children.push(p.id);
    }
  }

  for (const p of dataset.people) {
    const indi = idToIndi.get(p.id)!;
    lines.push(`0 ${indi} INDI`);
    lines.push(`1 NAME ${p.firstName} /${p.lastName}/`);
    if (p.gender === 'M' || p.gender === 'F') lines.push(`1 SEX ${p.gender}`);
    if (p.birthDate || p.birthPlace) {
      lines.push('1 BIRT');
      if (p.birthDate) lines.push(`2 DATE ${p.birthDate}`);
      if (p.birthPlace) lines.push(`2 PLAC ${p.birthPlace}`);
    }
    if (!p.isLiving && (p.deathDate || p.deathPlace)) {
      lines.push('1 DEAT');
      if (p.deathDate) lines.push(`2 DATE ${p.deathDate}`);
      if (p.deathPlace) lines.push(`2 PLAC ${p.deathPlace}`);
    }
    if (p.occupation) lines.push(`1 OCCU ${p.occupation}`);
    if (p.bio) lines.push(`1 NOTE ${p.bio.replace(/\r?\n/g, ' ')}`);
    if (p.fatherId || p.motherId) {
      const fam = famMap.get(`${p.fatherId || ''}|${p.motherId || ''}`);
      if (fam) lines.push(`1 FAMC ${fam.id}`);
    }
  }

  for (const fam of famMap.values()) {
    lines.push(`0 ${fam.id} FAM`);
    if (fam.husb && idToIndi.has(fam.husb)) lines.push(`1 HUSB ${idToIndi.get(fam.husb)}`);
    if (fam.wife && idToIndi.has(fam.wife)) lines.push(`1 WIFE ${idToIndi.get(fam.wife)}`);
    for (const c of fam.children) {
      if (idToIndi.has(c)) lines.push(`1 CHIL ${idToIndi.get(c)}`);
    }
  }

  lines.push('0 TRLR');
  return lines.join('\n');
}
