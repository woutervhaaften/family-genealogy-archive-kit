import React from 'react';
import type { LineageBranch } from '../types/genealogy';
import { TREE_SCOPES } from '../utils/i18n';

export const BRANCH_KEYS: LineageBranch[] = [...TREE_SCOPES, 'core'];

export function parseBranch(raw?: string | null): LineageBranch | undefined {
  const key = raw?.trim().toLowerCase().replace(/[\s_]+/g, '-');
  return BRANCH_KEYS.find((branch) => branch === key);
}

export interface RichStoryTextProps {
  text?: string | null;
  variant?: 'reader' | 'card' | 'compact';
  leadFirstParagraph?: boolean;
  className?: string;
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
 * `**Van der Meer: de werf.**` or `**De Vries: het water.**` appearing inside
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

/**
 * Renders inline markdown (`**bold**`, `__bold__`, `*italic*`, `_italic_`, `` `code` ``)
 * with clean archival typography and strips any accidental unmatched `**` markers.
 */
function renderInline(raw: string): React.ReactNode {
  const tokenRe =
    /(\*\*[^*\n]+?\*\*|__[^_\n]+?__|\*(?!\s)[^*\n]+?(?<!\s)\*|(?<![\w])_(?!\s)[^_\n]+?(?<!\s)_(?![\w])|`[^`\n]+?`)/g;
  const parts: React.ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRe.exec(raw)) !== null) {
    if (match.index > last) {
      const plain = raw.slice(last, match.index).replace(/\*\*/g, '');
      if (plain) parts.push(<React.Fragment key={key++}>{plain}</React.Fragment>);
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
          {seg.slice(1, -1)}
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
      parts.push(<React.Fragment key={key++}>{seg.replace(/\*\*/g, '')}</React.Fragment>);
    }

    last = match.index + seg.length;
  }

  if (last < raw.length) {
    const tail = raw.slice(last).replace(/\*\*/g, '');
    if (tail) parts.push(<React.Fragment key={key++}>{tail}</React.Fragment>);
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
}) => {
  const safeText = String(text ?? '');
  if (!safeText.trim()) return null;

  const blocks = parseStoryBlocks(safeText);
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
              {renderInline(block.text)}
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
                <p key={li}>{renderInline(line)}</p>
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
                <li key={li}>{renderInline(item)}</li>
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
                <li key={li}>{renderInline(item)}</li>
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
            {renderInline(block.text)}
          </p>
        );
      })}
    </div>
  );
};
