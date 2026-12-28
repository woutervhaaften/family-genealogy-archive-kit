import React from 'react';
import { Archive, BookOpen, FileText, Film, ScrollText, User } from 'lucide-react';
import { LineageBranch } from '../../types/genealogy';
import { safeHref } from '../../utils/safeUrl';
import { citationToPreviewTarget, HoverPreviewCard, PreviewTarget } from './HoverPreviewCard';
import { ArchiveLookupContext, ChatNavigationHandlers, ArchivistCitation } from './types';

type MarkdownBlock =
  | { kind: 'hr' }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'blockquote'; lines: string[] }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[] }
  | {
      kind: 'table';
      headers: string[];
      alignments: Array<'left' | 'center' | 'right'>;
      rows: string[][];
    }
  | { kind: 'paragraph'; lines: string[] };

const HR_RE = /^\s*(?:---+|\*\*\*+|___+)\s*$/;
const HEADING_RE = /^\s*(#{1,4})\s+(.+?)\s*#*$/;
const QUOTE_RE = /^\s*>\s?(.*)$/;
const UL_RE = /^\s*[-*•]\s+(.*)$/;
const OL_RE = /^\s*\d+[.)]\s+(.*)$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/;

/**
 * Splits a GFM pipe-table row into cells without splitting on `|` inside
 * `[[person:id|Label]]` tokens or escaped `\|`.
 */
function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let cur = '';
  let bracketDepth = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    const next = trimmed[i + 1];
    if (ch === '\\' && next === '|') {
      cur += '|';
      i++;
      continue;
    }
    if (ch === '[' && next === '[') {
      bracketDepth++;
      cur += '[[';
      i++;
      continue;
    }
    if (ch === ']' && next === ']' && bracketDepth > 0) {
      bracketDepth--;
      cur += ']]';
      i++;
      continue;
    }
    if (ch === '|' && bracketDepth === 0) {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function parseTableAlignments(sepLine: string): Array<'left' | 'center' | 'right'> {
  return splitTableRow(sepLine).map((cell) => {
    const c = cell.trim();
    const left = c.startsWith(':');
    const right = c.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    return 'left';
  });
}

function isTableStart(lines: string[], idx: number): boolean {
  if (idx + 1 >= lines.length) return false;
  const header = lines[idx];
  const sep = lines[idx + 1];
  return header.includes('|') && TABLE_SEP_RE.test(sep);
}

/**
 * Line-by-line Markdown block parser that handles single-newline transitions cleanly
 * (e.g., `### Heading\nParagraph`, `---\n### Heading`, or paragraph followed directly by `- list`).
 */
function parseMarkdownBlocks(raw: string): MarkdownBlock[] {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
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

    if (QUOTE_RE.test(line)) {
      const qLines: string[] = [];
      while (i < lines.length && QUOTE_RE.test(lines[i])) {
        const m = QUOTE_RE.exec(lines[i]);
        if (m && m[1].trim()) qLines.push(m[1]);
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
        if (m) items.push(m[1]);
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
        if (m) items.push(m[1]);
        i++;
      }
      if (items.length > 0) {
        blocks.push({ kind: 'ol', items });
      }
      continue;
    }

    if (isTableStart(lines, i)) {
      const headers = splitTableRow(lines[i]);
      const alignments = parseTableAlignments(lines[i + 1]);
      i += 2;
      const rows: string[][] = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        lines[i].includes('|') &&
        !HR_RE.test(lines[i]) &&
        !HEADING_RE.test(lines[i])
      ) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push({ kind: 'table', headers, alignments, rows });
      continue;
    }

    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !HR_RE.test(lines[i]) &&
      !HEADING_RE.test(lines[i]) &&
      !QUOTE_RE.test(lines[i]) &&
      !UL_RE.test(lines[i]) &&
      !OL_RE.test(lines[i]) &&
      !isTableStart(lines, i)
    ) {
      pLines.push(lines[i]);
      i++;
    }
    if (pLines.length > 0) {
      blocks.push({ kind: 'paragraph', lines: pLines });
    }
  }

  return blocks;
}

export type ChipKind =
  | 'person'
  | 'artifact'
  | 'source'
  | 'story'
  | 'doc'
  | 'branch_film'
  | 'person_film';

export type InlineNode =
  | { type: 'text'; value: string }
  | { type: 'break' }
  | { type: 'code'; value: string }
  | { type: 'strong' | 'em'; children: InlineNode[] }
  | { type: 'link'; href: string; children: InlineNode[] }
  | { type: 'chip'; chip: ChipKind; target: string; label: string }
  /** `word` and `punct` are the text glued to the badges, so they never wrap apart. */
  | { type: 'citation'; nums: number[]; word: string; punct: string };

type StarRun = { type: 'stars'; size: number; before: string; after: string };

const CHIP_KINDS: Record<string, ChipKind> = {
  person: 'person',
  artifact: 'artifact',
  source: 'source',
  story: 'story',
  doc: 'doc',
  'film:branch': 'branch_film',
  'film:person': 'person_film',
};
const CHIP_PREFIX_RE = /^(film:branch|film:person|person|artifact|source|story|doc):/;
const UNFINISHED_CHIP_RE =
  /^\[\[(?:film:branch|film:person|person|artifact|source|story|doc):[^|\]\n]*(?:\|([^\]\n]*)\]?)?$/;
const LINK_RE = /\[((?:[^[\]\n]|\[[^[\]\n]*\])+)\]\(((?:[^()\n]|\([^()\n]*\))+)\)/y;
// At most three digits, so an editorial year such as [1828] stays normal text.
const CITE_PART = String.raw`(?:ref:\s*)?\d{1,3}(?:\s*[-–—]\s*(?:ref:\s*)?\d{1,3})?`;
const CITE_RE = new RegExp(String.raw`\[\s*${CITE_PART}(?:\s*[,;]\s*${CITE_PART})*\s*\]`, 'y');

/**
 * Expands `[5]`, `[1, 2]`, `[1–3]` or `[1-3, 7]` into its source numbers.
 * Returns null for anything that is not a citation (`[sic]`, `[1828]`, `[0]`).
 */
export function expandCitationBracket(raw: string): number[] | null {
  const inner = raw.trim().replace(/^\[(.*)\]$/, '$1');
  const nums = new Set<number>();
  for (const part of inner.split(/[,;]/)) {
    const m = /^\s*(?:ref:\s*)?(\d{1,3})(?:\s*[-–—]\s*(?:ref:\s*)?(\d{1,3}))?\s*$/.exec(part);
    if (!m) return null;
    const a = Number(m[1]);
    const b = m[2] === undefined ? a : Number(m[2]);
    if (a < 1 || b < 1) return null;
    for (let n = Math.min(a, b); n <= Math.max(a, b); n++) nums.add(n);
  }
  return [...nums];
}

function parseChip(inner: string): InlineNode | null {
  const prefix = CHIP_PREFIX_RE.exec(inner)?.[1];
  const rest = prefix ? inner.slice(prefix.length + 1) : inner;
  const pipe = rest.indexOf('|');
  if (!prefix && pipe < 1) return null;
  const target = (pipe >= 0 ? rest.slice(0, pipe) : rest).trim();
  const label = (pipe >= 0 ? rest.slice(pipe + 1) : '').replace(/[*`]+/g, '').trim();
  if (!target) return label ? { type: 'text', value: label } : null;

  // Shorthand [[id|Label]] is a person, [[/path|Label]] and [[https://…|Label]] a document.
  const isUrl = target.startsWith('/') || /^https:\/\//i.test(target);
  const chip = prefix ? CHIP_KINDS[prefix] : isUrl ? 'doc' : 'person';
  if (chip === 'doc') {
    const safe = safeHref(target);
    return safe
      ? { type: 'chip', chip, target: safe, label: label || target }
      : { type: 'text', value: label };
  }
  return { type: 'chip', chip, target, label };
}

/**
 * Genealogists write `* 1828` or `(*1828)` for "born". That star is content, not
 * emphasis, unless a closing star follows later on the same line.
 */
function isBirthStar(text: string, at: number): boolean {
  const before = text[at - 1];
  if (before !== undefined && !/[\s(]/.test(before)) return false;
  const rest = text.slice(at + 1).split('\n', 1)[0];
  return /^\s?(?:ca\.?\s*|circa\s+|±\s*)?\d/i.test(rest) && !/[^\s*(]\*(?!\*)/.test(rest);
}

function lexInline(text: string, labelOnly: boolean): Array<InlineNode | StarRun> {
  const out: Array<InlineNode | StarRun> = [];
  let buf = '';
  const push = (token: InlineNode | StarRun) => {
    if (buf) out.push({ type: 'text', value: buf });
    buf = '';
    out.push(token);
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i];

    if (ch === '\\' && /[*_`[\]\\|]/.test(text[i + 1] ?? '')) {
      buf += text[i + 1];
      i += 2;
      continue;
    }
    if (ch === '\n') {
      buf = buf.trimEnd();
      push({ type: 'break' });
      i++;
      continue;
    }
    if (ch === '`') {
      const fence = /^`+/.exec(text.slice(i))![0];
      const end = text.indexOf(fence, i + fence.length);
      if (end > i + fence.length) {
        push({ type: 'code', value: text.slice(i + fence.length, end) });
        i = end + fence.length;
      } else {
        buf += fence;
        i += fence.length;
      }
      continue;
    }
    if (ch === '*') {
      let size = 1;
      while (text[i + size] === '*') size++;
      if (size === 1 && isBirthStar(text, i)) buf += '*';
      else push({ type: 'stars', size, before: text[i - 1] ?? '', after: text[i + size] ?? '' });
      i += size;
      continue;
    }
    if (ch === '[' && !labelOnly) {
      if (text[i + 1] === '[') {
        const end = text.indexOf(']]', i + 2);
        const inner = end < 0 ? '' : text.slice(i + 2, end);
        if (inner && !inner.includes('\n') && !inner.includes('[[')) {
          const nums = expandCitationBracket(inner);
          const token: InlineNode | null = nums
            ? { type: 'citation', nums, word: '', punct: '' }
            : parseChip(inner);
          if (token) {
            push(token);
            i = end + 2;
            continue;
          }
        }
        // While streaming, show only the label of a chip that is still being written.
        const unfinished = end < 0 ? UNFINISHED_CHIP_RE.exec(text.slice(i)) : null;
        if (unfinished) {
          buf += (unfinished[1] ?? '').replace(/\*+/g, '');
          break;
        }
      }
      CITE_RE.lastIndex = i;
      const cite = CITE_RE.exec(text);
      const nums = cite ? expandCitationBracket(cite[0]) : null;
      LINK_RE.lastIndex = i;
      const link = LINK_RE.exec(text);
      const address = link?.[2].trim().replace(/\s+"[^"]*"$/, '') ?? '';
      const href = safeHref(address);
      // Only an address makes a link: "[sic](toelichting)" is prose. An unsafe address keeps its label.
      if (link && (href || /^(?:[a-z][a-z\d+.-]*:|[/#.]|www\.)/i.test(address))) {
        const children = buildInline(lexInline(link[1], true));
        if (href) push({ type: 'link', href, children });
        else for (const child of children) push(child);
        i += link[0].length;
        continue;
      }
      if (cite && nums) {
        push({ type: 'citation', nums, word: '', punct: '' });
        i += cite[0].length;
        continue;
      }
    }
    buf += ch;
    i++;
  }
  if (buf) out.push({ type: 'text', value: buf });
  return out;
}

type Frame = { type: 'root' | 'strong' | 'em'; run: number; children: InlineNode[] };

/**
 * Pairs star runs with a stack. Every run is consumed here: it opens, closes or, when it
 * has no partner, disappears. It is never copied to the output, so it cannot leak.
 */
function buildInline(tokens: Array<InlineNode | StarRun>): InlineNode[] {
  const frames: Frame[] = [{ type: 'root', run: -1, children: [] }];
  const top = () => frames[frames.length - 1];
  const lastOpen = (type: 'strong' | 'em') => frames.map((f) => f.type).lastIndexOf(type);
  const dissolveTop = () => {
    const orphan = frames.pop()!;
    top().children.push(...orphan.children);
  };
  const close = (type: 'strong' | 'em') => {
    const at = lastOpen(type);
    // `***` opens both at once; let either one close first.
    if (at === frames.length - 2 && frames[at].run === top().run) {
      frames[at].type = type === 'strong' ? 'em' : 'strong';
      top().type = type;
    }
    while (lastOpen(type) < frames.length - 1) dissolveTop();
    const done = frames.pop()!;
    if (done.children.length > 0) top().children.push({ type, children: done.children });
  };

  tokens.forEach((token, run) => {
    if (token.type !== 'stars') {
      top().children.push(token);
      return;
    }
    const spaceBefore = !token.before.trim();
    const spaceAfter = !token.after.trim();
    const loose = token.size > 1 && (spaceAfter || /[.,;:!?)]/.test(token.after));
    const canClose = !spaceBefore || loose;
    const canOpen = !spaceAfter || (token.size > 1 && spaceBefore);

    let left = token.size;
    while (left > 0) {
      const strongAt = left >= 2 ? lastOpen('strong') : -1;
      const emAt = left !== 2 || !canOpen ? lastOpen('em') : -1;
      if (canClose && (strongAt > 0 || emAt > 0)) {
        if (strongAt > emAt || (left === 2 && strongAt > 0)) {
          close('strong');
          left -= 2;
        } else {
          close('em');
          left -= 1;
        }
        continue;
      }
      if (!canOpen) break;
      if (left >= 2) {
        frames.push({ type: 'strong', run, children: [] });
        left -= 2;
      }
      if (left === 1) {
        frames.push({ type: 'em', run, children: [] });
        left -= 1;
      }
    }
  });

  while (frames.length > 1) dissolveTop();
  return frames[0].children;
}

/** Merges text, drops sources we do not have, and glues badges to the words around them. */
function tidyInline(
  nodes: InlineNode[],
  hasCitation: ((n: number) => boolean) | undefined,
): InlineNode[] {
  const merged: InlineNode[] = [];
  for (const raw of nodes) {
    const node: InlineNode =
      raw.type === 'strong' || raw.type === 'em'
        ? { type: raw.type, children: tidyInline(raw.children, hasCitation) }
        : { ...raw };
    if ('children' in node && node.children.length === 0) continue;
    const prev = merged[merged.length - 1];
    if (node.type === 'text' && prev?.type === 'text') {
      prev.value += node.value;
      continue;
    }
    if (node.type === 'citation') {
      // `[1] [2]` and `[1], [2]` are one run of badges.
      const beforeGap = merged[merged.length - 2];
      if (prev?.type === 'citation') {
        prev.nums = [...new Set([...prev.nums, ...node.nums])];
        continue;
      }
      if (prev?.type === 'text' && /^\s*[,;]?\s*$/.test(prev.value) && beforeGap?.type === 'citation') {
        merged.pop();
        beforeGap.nums = [...new Set([...beforeGap.nums, ...node.nums])];
        continue;
      }
    }
    merged.push(node);
  }

  const out: InlineNode[] = [];
  for (let i = 0; i < merged.length; i++) {
    const node = merged[i];
    if (node.type !== 'citation') {
      const last = out[out.length - 1];
      if (node.type === 'text' && last?.type === 'text') last.value += node.value;
      else if (node.type !== 'text' || node.value) out.push(node);
      continue;
    }

    const nums = hasCitation ? node.nums.filter(hasCitation) : node.nums;
    const prev = out[out.length - 1];
    const next = merged[i + 1];
    if (nums.length === 0) {
      const nextText = next?.type === 'text' ? next : undefined;
      if (prev?.type === 'text' && /\($/.test(prev.value) && nextText?.value.startsWith(')')) {
        prev.value = prev.value.slice(0, -1);
        nextText.value = nextText.value.slice(1);
      }
      if (prev?.type === 'text' && (!next || next.type === 'break' || /^[\s.,;:!?)\]]/.test(nextText?.value ?? ''))) {
        prev.value = prev.value.trimEnd();
      } else if ((!prev || prev.type === 'break') && nextText) {
        nextText.value = nextText.value.trimStart();
      }
      if (prev?.type === 'text' && !prev.value) out.pop();
      continue;
    }

    let word = '';
    if (prev?.type === 'text') {
      const trimmed = prev.value.trimEnd();
      word = /\S{1,24}$/.exec(trimmed)?.[0] ?? '';
      prev.value = trimmed.slice(0, trimmed.length - word.length);
      if (!prev.value) out.pop();
    }
    let punct = '';
    if (next?.type === 'text') {
      const m = /^(?:\s*[.,;:!?]|[)\]”’"'])+/.exec(next.value);
      if (m) {
        punct = m[0].replace(/\s+/g, '');
        next.value = next.value.slice(m[0].length);
      }
    }
    out.push({ type: 'citation', nums, word, punct });
  }
  return out;
}

/**
 * Parses one run of inline Markdown into a tree. Bold, italic, code, links, entity chips
 * and citations may be nested in any order. Pass `hasCitation` to drop the numbers of
 * sources that do not exist.
 */
export function parseInlineTokens(
  text: string,
  hasCitation?: (n: number) => boolean,
): InlineNode[] {
  return tidyInline(buildInline(lexInline(text, false)), hasCitation);
}

/** Source number -> citation: the explicit index when present, otherwise the list position. */
export function buildCitationMap(citations: ArchivistCitation[] | undefined): Map<number, ArchivistCitation> {
  const map = new Map<number, ArchivistCitation>();
  (citations ?? []).forEach((c, i) => {
    if (c) map.set(typeof c.index === 'number' && c.index > 0 ? c.index : i + 1, c);
  });
  return map;
}

export function hasCitationTarget(citation: ArchivistCitation, nav: ChatNavigationHandlers): boolean {
  return Boolean(
    citation.personId ||
      ((citation.kind === 'person' || citation.kind === 'lineage') && citation.id) ||
      ((citation.artifactId || (citation.kind === 'artifact' && citation.id)) && nav.onOpenArtifact) ||
      (citation.kind === 'story' && citation.id) ||
      safeHref(citation.archivedCopyUrl || citation.pdfUrl || citation.url),
  );
}

/** Stories open by address, in a new tab, so the chat stays where it is. */
function storyHref(storyId: string): string {
  return `/?tab=stories&story=${encodeURIComponent(storyId)}`;
}

export function openCitationTarget(citation: ArchivistCitation, nav: ChatNavigationHandlers): void {
  const pid =
    citation.personId ||
    (citation.kind === 'person' || citation.kind === 'lineage' ? citation.id : undefined);
  if (pid) {
    nav.onOpenPerson(pid);
    nav.onCloseMobilePanel?.();
    return;
  }
  const aid = citation.artifactId || (citation.kind === 'artifact' ? citation.id : undefined);
  if (aid && nav.onOpenArtifact) {
    nav.onOpenArtifact(aid);
    nav.onCloseMobilePanel?.();
    return;
  }
  const url =
    safeHref(citation.archivedCopyUrl || citation.pdfUrl || citation.url) ||
    (citation.kind === 'story' && citation.id ? storyHref(citation.id) : undefined);
  if (url) {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

interface InlineContext {
  nav: ChatNavigationHandlers;
  citationMap: Map<number, ArchivistCitation>;
  archive?: ArchiveLookupContext;
  lang: 'nl' | 'en';
}

const CHIP_BASE =
  'font-sans inline-flex items-center gap-1 mx-0.5 px-2 py-0.5 rounded-full font-medium text-[12px] leading-tight transition-colors align-baseline border';
const CHIP_TONES = {
  green: 'bg-[#1F514C]/10 hover:bg-[#1F514C]/18 text-[#163F3B] border-[#1F514C]/15',
  brown: 'bg-[#8A5A2B]/12 hover:bg-[#8A5A2B]/20 text-[#6B421A] border-[#8A5A2B]/20',
  blue: 'bg-[#2B5D7A]/10 hover:bg-[#2B5D7A]/18 text-[#1D465E] border-[#2B5D7A]/15',
};

/** Readable fallback for a chip without a label: "anna-de-vries" -> "Anna de vries". */
function labelFromId(id: string): string {
  const words = id.replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const EntityChip: React.FC<
  InlineContext & { node: Extract<InlineNode, { type: 'chip' }> }
> = ({ node, nav, archive, lang }) => {
  const { chip, target: id } = node;

  if (chip === 'branch_film' || chip === 'person_film') {
    return (
      <button
        type="button"
        onClick={() => {
          nav.onCloseMobilePanel?.();
          if (chip === 'branch_film') nav.onPlayBranchFilm(id as LineageBranch);
          else nav.onPlayPersonFilm(id);
        }}
        className={`${CHIP_BASE} ${CHIP_TONES.brown}`}
      >
        <Film className="w-3 h-3 shrink-0" />
        <span>{node.label || labelFromId(id)}</span>
      </button>
    );
  }

  let title = node.label;
  let tone = CHIP_TONES.brown;
  let Icon = Archive;
  let preview: PreviewTarget;
  let open: (() => void) | undefined;
  let href: string | undefined;

  if (chip === 'person') {
    title = title || archive?.peopleById?.get(id)?.displayName || labelFromId(id);
    tone = CHIP_TONES.green;
    Icon = User;
    preview = { kind: 'person', personId: id, id, title };
    open = () => {
      nav.onOpenPerson(id);
      nav.onCloseMobilePanel?.();
    };
  } else if (chip === 'artifact') {
    const artifact = archive?.artifactsById?.get(id);
    title = title || artifact?.title || labelFromId(id);
    preview = { kind: 'artifact', artifactId: id, id, title };
    if (nav.onOpenArtifact) {
      open = () => {
        nav.onOpenArtifact?.(id);
        nav.onCloseMobilePanel?.();
      };
    } else {
      href = safeHref(artifact?.archivedCopyUrl || artifact?.sourceUrl);
    }
  } else if (chip === 'source') {
    const source = archive?.sourcesById?.get(id);
    title = title || source?.title || labelFromId(id);
    tone = CHIP_TONES.blue;
    Icon = BookOpen;
    preview = { kind: 'source', id, title };
    href = safeHref(source?.archivedCopyUrl || source?.pdfUrl || source?.url);
  } else if (chip === 'story') {
    title = title || labelFromId(id);
    Icon = ScrollText;
    href = storyHref(id);
    preview = { kind: 'story', id, title, url: href };
  } else {
    tone = CHIP_TONES.blue;
    Icon = FileText;
    href = id;
    preview = { kind: /\.pdf(?:$|\?)/i.test(id) ? 'pdf' : 'document', url: id, title };
  }

  const inner = (
    <>
      <Icon className="w-3 h-3 shrink-0" />
      <span>{title}</span>
    </>
  );
  return (
    <HoverPreviewCard target={preview} archive={archive} lang={lang} onActivate={open}>
      {open ? (
        <button type="button" onClick={open} className={`${CHIP_BASE} ${tone}`}>
          {inner}
        </button>
      ) : href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className={`${CHIP_BASE} ${tone}`}
        >
          {inner}
        </a>
      ) : (
        <span className={`${CHIP_BASE} ${tone}`}>{inner}</span>
      )}
    </HoverPreviewCard>
  );
};

const CitationBadge: React.FC<InlineContext & { num: number }> = ({
  num,
  nav,
  citationMap,
  archive,
  lang,
}) => {
  const cit = citationMap.get(num);
  if (!cit) return null;
  const open = hasCitationTarget(cit, nav) ? () => openCitationTarget(cit, nav) : undefined;
  return (
    <HoverPreviewCard
      target={{ ...citationToPreviewTarget(cit), citationIndex: num }}
      archive={archive}
      lang={lang}
      onActivate={open}
      touchVariant="sheet"
    >
      {/* Raised with top (not align-super) so it never grows the line; before: enlarges the tap area */}
      <button
        type="button"
        onClick={open}
        aria-label={`${lang === 'nl' ? 'Bron' : 'Source'} ${num}: ${cit.title}`}
        className="font-sans not-italic relative -top-[0.6em] inline-flex items-center justify-center min-w-[16px] h-[16px] px-[3px] mx-[1px] rounded-full bg-[#EFECE3] hover:bg-[#1F514C] text-[#57524A] hover:text-white border border-[#DED8CC] hover:border-[#1F514C] text-[11px] font-semibold leading-none transition-colors cursor-pointer align-baseline before:absolute before:-inset-x-[2px] before:-inset-y-[10px] before:content-['']"
      >
        {num}
      </button>
    </HoverPreviewCard>
  );
};

function renderInlineNodes(nodes: InlineNode[], ctx: InlineContext): React.ReactNode {
  return nodes.map((node, i) => {
    switch (node.type) {
      case 'text':
        return <React.Fragment key={i}>{node.value}</React.Fragment>;
      case 'break':
        return <br key={i} />;
      case 'strong':
        return (
          <strong key={i} className="font-semibold text-[#151310]">
            {renderInlineNodes(node.children, ctx)}
          </strong>
        );
      case 'em':
        return (
          <em key={i} className="italic text-[#38332C]">
            {renderInlineNodes(node.children, ctx)}
          </em>
        );
      case 'code':
        return (
          <code
            key={i}
            className="font-mono text-[0.84em] px-1.5 py-0.5 rounded bg-[#EFECE5] text-[#2C2824]"
          >
            {node.value}
          </code>
        );
      case 'link':
        return (
          <HoverPreviewCard
            key={i}
            target={{
              title: inlineText(node.children),
              url: node.href,
              kind: /\.pdf(?:$|\?)/i.test(node.href) ? 'pdf' : 'source',
            }}
            archive={ctx.archive}
            lang={ctx.lang}
          >
            <a
              href={node.href}
              target="_blank"
              rel="noopener noreferrer"
              className="underline decoration-[#1F514C]/40 underline-offset-2 text-[#1F514C] hover:decoration-[#1F514C] transition-colors"
            >
              {renderInlineNodes(node.children, ctx)}
            </a>
          </HoverPreviewCard>
        );
      case 'chip':
        return <EntityChip key={i} node={node} {...ctx} />;
      case 'citation':
        // A long run such as [1–12] must be able to wrap on a phone.
        return (
          <span key={i} className={node.nums.length <= 4 ? 'whitespace-nowrap' : undefined}>
            {node.word}
            {node.nums.map((num) => (
              <CitationBadge key={num} num={num} {...ctx} />
            ))}
            {node.punct}
          </span>
        );
    }
  });
}

function inlineText(nodes: InlineNode[]): string {
  return nodes
    .map((n) => ('children' in n ? inlineText(n.children) : 'value' in n ? n.value : ''))
    .join('');
}

interface EditorialProseProps {
  text: string;
  nav: ChatNavigationHandlers;
  citations?: ArchivistCitation[];
  archive?: ArchiveLookupContext;
  lang?: 'nl' | 'en';
  streamingCursor?: boolean;
  compact?: boolean;
}

export const EditorialProse: React.FC<EditorialProseProps> = ({
  text,
  nav,
  citations,
  archive,
  lang = 'nl',
  streamingCursor = false,
  compact = false,
}) => {
  const safeText = String(text ?? '');
  if (!safeText.trim()) return null;

  const blocks = parseMarkdownBlocks(safeText);
  if (blocks.length === 0) return null;

  const citationMap = buildCitationMap(citations);
  const ctx: InlineContext = { nav, citationMap, archive, lang };
  const inline = (raw: string) =>
    renderInlineNodes(parseInlineTokens(raw, (n) => citationMap.has(n)), ctx);

  let lastTextIdx = -1;
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (blocks[i].kind !== 'hr') {
      lastTextIdx = i;
      break;
    }
  }

  return (
    <div
      className={
        compact
          ? 'font-serif-editorial text-[14.5px] leading-[1.65] text-[#24211E] space-y-2'
          : 'font-serif-editorial text-[15.5px] sm:text-[16px] leading-[1.72] text-[#1C1A17] space-y-3'
      }
    >
      {blocks.map((block, bi) => {
        const showCaret = streamingCursor && bi === lastTextIdx;

        if (block.kind === 'hr') {
          return <div key={bi} aria-hidden="true" className="my-2.5" />;
        }

        if (block.kind === 'table') {
          const alignClass = (a?: 'left' | 'center' | 'right') =>
            a === 'right' ? 'text-right' : a === 'center' ? 'text-center' : 'text-left';
          return (
            <div
              key={bi}
              className="my-2.5 overflow-x-auto rounded-xl border border-[#E6E2D8] bg-white/85 font-sans"
            >
              <table className="w-full border-collapse text-[12px] leading-snug text-[#24211E]">
                <thead>
                  <tr className="bg-[#F4F1EA] border-b border-[#E6E2D8]">
                    {block.headers.map((cell, ci) => (
                      <th
                        key={ci}
                        className={`px-3 py-2 font-semibold text-[#3A352E] whitespace-nowrap ${alignClass(
                          block.alignments[ci],
                        )}`}
                      >
                        {inline(cell)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEBE2]">
                  {block.rows.map((row, ri) => (
                    <tr key={ri} className="hover:bg-[#FAF9F5] transition-colors">
                      {block.headers.map((_, ci) => (
                        <td
                          key={ci}
                          className={`px-3 py-2 align-top ${alignClass(block.alignments[ci])}`}
                        >
                          {inline(row[ci] ?? '')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        if (block.kind === 'heading') {
          const sizeClass =
            block.level === 1
              ? 'text-[20px] sm:text-[21px] pt-2.5 pb-0.5'
              : block.level === 2
                ? 'text-[18px] sm:text-[19px] pt-2.5 pb-0.5'
                : block.level === 3
                  ? 'text-[16.5px] sm:text-[17px] pt-2 pb-0.5'
                  : 'text-[15.5px] pt-1.5';
          return (
            <h3
              key={bi}
              className={`font-serif-editorial font-semibold text-[#171512] tracking-tight leading-snug ${sizeClass}`}
            >
              {inline(block.text)}
              {showCaret && <StreamingCaret />}
            </h3>
          );
        }

        if (block.kind === 'blockquote') {
          return (
            <blockquote
              key={bi}
              className="border-l-2 border-[#C8BFB0] pl-3.5 py-0.5 text-[#4A453D] italic space-y-1"
            >
              {block.lines.map((line, li) => (
                <p key={li}>
                  {inline(line)}
                  {showCaret && li === block.lines.length - 1 && <StreamingCaret />}
                </p>
              ))}
            </blockquote>
          );
        }

        if (block.kind === 'ul') {
          return (
            <ul key={bi} className="space-y-1.5 pl-5 list-disc marker:text-[#9A9286]">
              {block.items.map((item, li) => (
                <li key={li}>
                  {inline(item)}
                  {showCaret && li === block.items.length - 1 && <StreamingCaret />}
                </li>
              ))}
            </ul>
          );
        }

        if (block.kind === 'ol') {
          return (
            <ol key={bi} className="space-y-1.5 pl-5 list-decimal marker:text-[#8A8277]">
              {block.items.map((item, li) => (
                <li key={li}>
                  {inline(item)}
                  {showCaret && li === block.items.length - 1 && <StreamingCaret />}
                </li>
              ))}
            </ol>
          );
        }

        return (
          <p key={bi}>
            {/* Parsed as one text, so emphasis may run across a line break */}
            {inline(block.lines.join('\n'))}
            {showCaret && <StreamingCaret />}
          </p>
        );
      })}
    </div>
  );
};

const StreamingCaret: React.FC = () => (
  <span
    aria-hidden="true"
    className="inline-block w-[2px] h-[1em] ml-0.5 align-[-0.12em] bg-[#B8633C] animate-pulse rounded-full"
  />
);
