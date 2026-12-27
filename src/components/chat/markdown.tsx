import React from 'react';
import { FileText, Film, User } from 'lucide-react';
import { LineageBranch } from '../../types/genealogy';
import { safeHref } from '../../utils/safeUrl';
import { citationToPreviewTarget, HoverPreviewCard } from './HoverPreviewCard';
import { ArchiveLookupContext, ChatNavigationHandlers, ArchivistCitation } from './types';

type TokenPart =
  | { kind: 'text'; value: string }
  | { kind: 'person'; id: string; label: string }
  | { kind: 'branch_film'; branch: LineageBranch; label: string }
  | { kind: 'person_film'; personId: string; label: string }
  | { kind: 'doc'; url: string; label: string };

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

/**
 * Parses BOTH canonical [[person:id|Label]] AND shorthand [[id|Label]]
 * so raw brackets never leak into rendered prose.
 */
export function parseArchivistTokens(text: string): TokenPart[] {
  const re = /\[\[(?:(person|film:branch|film:person|doc):)?([^|\]]+)\|([^\]]+)\]\]/g;
  const parts: TokenPart[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) {
      parts.push({ kind: 'text', value: text.slice(last, m.index) });
    }
    const rawKind = m[1];
    const target = m[2].trim();
    const label = m[3].trim();

    if (rawKind === 'film:branch') {
      parts.push({ kind: 'branch_film', branch: target as LineageBranch, label });
    } else if (rawKind === 'film:person') {
      parts.push({ kind: 'person_film', personId: target, label });
    } else if (
      rawKind === 'doc' ||
      (!rawKind && (target.startsWith('/') || /^https:\/\//i.test(target)))
    ) {
      const safe = safeHref(target);
      if (safe) {
        parts.push({ kind: 'doc', url: safe, label });
      } else {
        parts.push({ kind: 'text', value: label });
      }
    } else {
      parts.push({ kind: 'person', id: target, label });
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) {
    parts.push({ kind: 'text', value: text.slice(last) });
  }
  return parts;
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
  const url = safeHref(citation.archivedCopyUrl || citation.pdfUrl || citation.url);
  if (url) {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

const FORMATTED_RE = /^(?:\*|`|\[[^\]]+\]\()/;
const CITATION_RE = /^\[(\d+(?:\s*,\s*\d+)*)\]$/;

/** Returns the numbers in a `[1]` / `[1, 2]` segment when at least one is a known source. */
function parseCitationNumbers(
  seg: string | undefined,
  citationMap: Map<number, ArchivistCitation>,
): number[] | null {
  const m = CITATION_RE.exec(seg ?? '');
  if (!m) return null;
  const nums = m[1]
    .split(',')
    .map((n) => parseInt(n.trim(), 10))
    .filter((n) => !Number.isNaN(n) && n > 0);
  return nums.some((n) => citationMap.has(n)) ? nums : null;
}

function renderInlineFormatting(
  raw: string,
  nav: ChatNavigationHandlers,
  citationMap: Map<number, ArchivistCitation>,
  archive: ArchiveLookupContext | undefined,
  lang: 'nl' | 'en',
): React.ReactNode {
  // Split markdown links [label](url), bold **...**, italic *...*, inline code `...`,
  // and inline numbered citations like [1], [2], [1, 2]
  const segs = raw.split(
    /(\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[\d+(?:\s*,\s*\d+)*\])/g,
  ).filter(Boolean);

  // Attach citations to the word before them and the punctuation after them, so
  // "ontkomen [1] [3] ." renders as one flush, unbreakable run.
  const runs = new Map<number, { word: string; nums: number[]; punct: string }>();
  for (let i = 0; i < segs.length; i++) {
    const firstNums = parseCitationNumbers(segs[i], citationMap);
    if (!firstNums) continue;
    const start = i;
    const nums = [...firstNums];
    for (;;) {
      const gap = segs[i + 1]?.trim() === '' ? 1 : 0;
      const more = parseCitationNumbers(segs[i + 1 + gap], citationMap);
      if (!more) break;
      nums.push(...more);
      segs[i + 1] = '';
      segs[i + 1 + gap] = '';
      i += 1 + gap;
    }

    let word = '';
    const prev = segs[start - 1];
    if (prev && !FORMATTED_RE.test(prev)) {
      const trimmed = prev.trimEnd();
      word = /[^\s]{1,24}$/.exec(trimmed)?.[0] ?? '';
      segs[start - 1] = trimmed.slice(0, trimmed.length - word.length);
    }

    let punct = '';
    const next = segs[i + 1];
    if (next && !FORMATTED_RE.test(next)) {
      const m = /^(?:\s*[.,;:!?]|[)\]”’"'])+/.exec(next);
      if (m) {
        punct = m[0].replace(/\s+/g, '');
        segs[i + 1] = next.slice(m[0].length);
      }
    }
    runs.set(start, { word, nums: [...new Set(nums)], punct });
  }

  return segs.map((seg, si) => {
    if (!seg) return null;

    // Inline numbered citation: [1] or [1, 2]
    const run = runs.get(si);
    if (run) {
      return (
        <span key={si} className="whitespace-nowrap">
          {run.word}
          {run.nums.map((num) => {
            const cit = citationMap.get(num);
            if (!cit) {
              return (
                <sup key={num} className="text-[10px] text-[#8E877C] font-sans">
                  [{num}]
                </sup>
              );
            }
            return (
              <HoverPreviewCard
                key={num}
                target={citationToPreviewTarget(cit)}
                archive={archive}
                lang={lang}
                onActivate={() => openCitationTarget(cit, nav)}
              >
                {/* Raised with top (not align-super) so it never grows the line; before: enlarges the tap area */}
                <button
                  type="button"
                  onClick={() => openCitationTarget(cit, nav)}
                  aria-label={`${lang === 'nl' ? 'Bron' : 'Source'} ${num}: ${cit.title}`}
                  className="font-sans relative -top-[0.6em] inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 mx-[1px] rounded-full bg-[#EFECE3] hover:bg-[#1F514C] text-[#57524A] hover:text-white border border-[#DED8CC] hover:border-[#1F514C] text-[10px] font-semibold leading-none transition-colors cursor-pointer align-baseline before:absolute before:-inset-x-[2px] before:-inset-y-[10px] before:content-['']"
                >
                  {num}
                </button>
              </HoverPreviewCard>
            );
          })}
          {run.punct}
        </span>
      );
    }

    if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
      return (
        <strong key={si} className="font-semibold text-[#151310]">
          {seg.slice(2, -2)}
        </strong>
      );
    }
    if (seg.startsWith('*') && seg.endsWith('*') && seg.length > 2) {
      return (
        <em key={si} className="italic text-[#38332C]">
          {seg.slice(1, -1)}
        </em>
      );
    }
    if (seg.startsWith('`') && seg.endsWith('`') && seg.length > 2) {
      return (
        <code
          key={si}
          className="font-mono text-[0.84em] px-1.5 py-0.5 rounded bg-[#EFECE5] text-[#2C2824]"
        >
          {seg.slice(1, -1)}
        </code>
      );
    }
    const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(seg);
    if (linkMatch) {
      const safe = safeHref(linkMatch[2].trim());
      if (safe) {
        return (
          <HoverPreviewCard
            key={si}
            target={{ title: linkMatch[1], url: safe, kind: /\.pdf(?:$|\?)/i.test(safe) ? 'pdf' : 'source' }}
            archive={archive}
            lang={lang}
          >
            <a
              href={safe}
              target="_blank"
              rel="noopener noreferrer"
              className="underline decoration-[#1F514C]/40 underline-offset-2 text-[#1F514C] hover:decoration-[#1F514C] transition-colors"
            >
              {linkMatch[1]}
            </a>
          </HoverPreviewCard>
        );
      }
      return <React.Fragment key={si}>{linkMatch[1]}</React.Fragment>;
    }
    return <React.Fragment key={si}>{seg}</React.Fragment>;
  });
}

function renderTokenLine(
  line: string,
  nav: ChatNavigationHandlers,
  citationMap: Map<number, ArchivistCitation>,
  archive: ArchiveLookupContext | undefined,
  lang: 'nl' | 'en',
): React.ReactNode {
  const parts = parseArchivistTokens(line);
  return parts.map((p, idx) => {
    if (p.kind === 'text') {
      return (
        <React.Fragment key={idx}>
          {renderInlineFormatting(p.value, nav, citationMap, archive, lang)}
        </React.Fragment>
      );
    }
    if (p.kind === 'person') {
      const openPerson = () => {
        nav.onOpenPerson(p.id);
        nav.onCloseMobilePanel?.();
      };
      return (
        <HoverPreviewCard
          key={idx}
          target={{ kind: 'person', personId: p.id, id: p.id, title: p.label }}
          archive={archive}
          lang={lang}
          onActivate={openPerson}
        >
          <button
            type="button"
            onClick={openPerson}
            className="font-sans inline-flex items-center gap-1 mx-0.5 px-2 py-0.5 rounded-full bg-[#1F514C]/10 hover:bg-[#1F514C]/18 text-[#163F3B] font-medium text-[12.5px] leading-tight transition-colors align-baseline border border-[#1F514C]/15"
          >
            <User className="w-3 h-3 shrink-0" />
            <span>{p.label}</span>
          </button>
        </HoverPreviewCard>
      );
    }
    if (p.kind === 'branch_film') {
      return (
        <button
          key={idx}
          type="button"
          onClick={() => {
            nav.onCloseMobilePanel?.();
            nav.onPlayBranchFilm(p.branch);
          }}
          className="font-sans inline-flex items-center gap-1 mx-0.5 px-2 py-0.5 rounded-full bg-[#8A5A2B]/12 hover:bg-[#8A5A2B]/20 text-[#6B421A] font-medium text-[12.5px] leading-tight transition-colors align-baseline border border-[#8A5A2B]/20"
        >
          <Film className="w-3 h-3 shrink-0" />
          <span>{p.label}</span>
        </button>
      );
    }
    if (p.kind === 'person_film') {
      return (
        <button
          key={idx}
          type="button"
          onClick={() => {
            nav.onCloseMobilePanel?.();
            nav.onPlayPersonFilm(p.personId);
          }}
          className="font-sans inline-flex items-center gap-1 mx-0.5 px-2 py-0.5 rounded-full bg-[#8A5A2B]/12 hover:bg-[#8A5A2B]/20 text-[#6B421A] font-medium text-[12.5px] leading-tight transition-colors align-baseline border border-[#8A5A2B]/20"
        >
          <Film className="w-3 h-3 shrink-0" />
          <span>{p.label}</span>
        </button>
      );
    }
    return (
      <HoverPreviewCard
        key={idx}
        target={{
          kind: /\.pdf(?:$|\?)/i.test(p.url) ? 'pdf' : 'document',
          url: p.url,
          title: p.label,
        }}
        archive={archive}
        lang={lang}
      >
        <a
          href={p.url}
          target="_blank"
          rel="noopener noreferrer"
          className="font-sans inline-flex items-center gap-1 mx-0.5 px-2 py-0.5 rounded-full bg-[#2B5D7A]/10 hover:bg-[#2B5D7A]/18 text-[#1D465E] font-medium text-[12.5px] leading-tight transition-colors align-baseline border border-[#2B5D7A]/15"
        >
          <FileText className="w-3 h-3 shrink-0" />
          <span>{p.label}</span>
        </a>
      </HoverPreviewCard>
    );
  });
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

  const citationMap = new Map<number, ArchivistCitation>();
  for (const c of citations ?? []) {
    if (c && typeof c.index === 'number') {
      citationMap.set(c.index, c);
    }
  }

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
              <table className="w-full border-collapse text-[13px] leading-snug text-[#24211E]">
                <thead>
                  <tr className="bg-[#F4F1EA] border-b border-[#E6E2D8]">
                    {block.headers.map((cell, ci) => (
                      <th
                        key={ci}
                        className={`px-3 py-2 font-semibold text-[#3A352E] whitespace-nowrap ${alignClass(
                          block.alignments[ci],
                        )}`}
                      >
                        {renderTokenLine(cell, nav, citationMap, archive, lang)}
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
                          {renderTokenLine(row[ci] ?? '', nav, citationMap, archive, lang)}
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
              {renderTokenLine(block.text, nav, citationMap, archive, lang)}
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
                  {renderTokenLine(line, nav, citationMap, archive, lang)}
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
                  {renderTokenLine(item, nav, citationMap, archive, lang)}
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
                  {renderTokenLine(item, nav, citationMap, archive, lang)}
                  {showCaret && li === block.items.length - 1 && <StreamingCaret />}
                </li>
              ))}
            </ol>
          );
        }

        return (
          <p key={bi}>
            {block.lines.map((line, li) => (
              <React.Fragment key={li}>
                {renderTokenLine(line, nav, citationMap, archive, lang)}
                {li < block.lines.length - 1 ? <br /> : null}
              </React.Fragment>
            ))}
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
