import React, { useState } from 'react';
import {
  Archive,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  FileText,
  GitBranch,
  MapPin,
  Search,
  User,
} from 'lucide-react';
import { safeHref } from '../../utils/safeUrl';
import { HoverPreviewCard } from './HoverPreviewCard';
import {
  ArchiveLookupContext,
  ChatNavigationHandlers,
  MessageBlock,
  ToolPreviewItem,
} from './types';

export type ToolBlock = Extract<MessageBlock, { type: 'tool' }>;

export function isSuggestionCall(block: ToolBlock): boolean {
  return (block.name || '').toLowerCase().includes('submit_archive_suggestion');
}

interface InlineToolCallProps {
  block: ToolBlock;
  lang: 'nl' | 'en';
  nav: ChatNavigationHandlers;
  archive?: ArchiveLookupContext;
}

interface GroupedToolCallsProps {
  blocks: ToolBlock[];
  lang: 'nl' | 'en';
  nav: ChatNavigationHandlers;
  archive?: ArchiveLookupContext;
}

function getFriendlyToolLabel(name: string, lang: 'nl' | 'en', running: boolean): string {
  const n = (name || '').toLowerCase();
  if (n.includes('submit_archive_suggestion') || n.includes('suggestion') || n.includes('contribution')) {
    return running
      ? lang === 'nl'
        ? 'Suggestie vastleggen voor beoordeling…'
        : 'Recording suggestion for review…'
      : lang === 'nl'
        ? 'Suggestie opgeslagen voor beoordeling'
        : 'Suggestion saved for review';
  }
  if (n.includes('person') || n.includes('dossier')) {
    return running
      ? lang === 'nl'
        ? 'Bekijkt persoonsdossier…'
        : 'Reading person dossier…'
      : lang === 'nl'
        ? 'Persoonsdossier bekeken'
        : 'Read person dossier';
  }
  if (n.includes('lineage') || n.includes('kinship')) {
    return running
      ? lang === 'nl'
        ? 'Volgt stamboomlijn…'
        : 'Tracing family line…'
      : lang === 'nl'
        ? 'Stamboomlijn gevolgd'
        : 'Traced family line';
  }
  if (n.includes('read_document') || n.includes('document_content')) {
    return running
      ? lang === 'nl'
        ? 'Leest origineel document…'
        : 'Reading original document…'
      : lang === 'nl'
        ? 'Origineel document gelezen'
        : 'Read original document';
  }
  if (n.includes('query_family_tree')) {
    return running
      ? lang === 'nl'
        ? 'Analyseert stamboom…'
        : 'Analyzing family tree…'
      : lang === 'nl'
        ? 'Stamboom geanalyseerd'
        : 'Analyzed family tree';
  }
  if (n.includes('place') || n.includes('location')) {
    return running
      ? lang === 'nl'
        ? 'Zoekt plaatsgeschiedenis op…'
        : 'Exploring place history…'
      : lang === 'nl'
        ? 'Plaatsgeschiedenis opgezocht'
        : 'Explored place history';
  }
  if (n.includes('source') || n.includes('document')) {
    return running
      ? lang === 'nl'
        ? 'Doorzoekt brondocumenten…'
        : 'Searching source documents…'
      : lang === 'nl'
        ? 'Brondocumenten doorzocht'
        : 'Searched source documents';
  }
  if (n.includes('story') || n.includes('media')) {
    return running
      ? lang === 'nl'
        ? 'Doorzoekt verhalen en media…'
        : 'Searching stories and media…'
      : lang === 'nl'
        ? 'Verhalen en media doorzocht'
        : 'Searched stories and media';
  }
  return running
    ? lang === 'nl'
      ? 'Doorzoekt archief…'
      : 'Searching archive…'
    : lang === 'nl'
      ? 'Archief doorzocht'
      : 'Searched archive';
}

function isTechnicalSnakeCase(val?: string): boolean {
  return Boolean(val && /^[a-z]+(?:_[a-z0-9]+)+$/.test(val.trim()));
}

function resolveToolLabel(block: ToolBlock, lang: 'nl' | 'en'): string {
  const isRunning = block.status === 'running';
  const rawLabel = (lang === 'nl' ? block.labelNl : block.labelEn) || block.label || '';
  const base =
    rawLabel && !isTechnicalSnakeCase(rawLabel)
      ? rawLabel
      : getFriendlyToolLabel(block.name, lang, isRunning);

  // If the label doesn't already contain the concise query/subject, append it cleanly
  const q = (block.query || '').trim();
  if (q && q.length <= 42 && !base.toLowerCase().includes(q.toLowerCase()) && !base.includes(':')) {
    return `${base.replace(/…$/, '')}: ${q}${isRunning ? '…' : ''}`;
  }
  return base;
}

function formatCountBadge(block: ToolBlock, lang: 'nl' | 'en'): string {
  // De-emphasize 0-result lookups so rows stay clean and uncluttered
  if (block.status === 'running' || typeof block.count !== 'number' || block.count <= 0) {
    return '';
  }
  return ` (${block.count} ${
    lang === 'nl'
      ? block.count === 1
        ? 'resultaat'
        : 'resultaten'
      : block.count === 1
        ? 'result'
        : 'results'
  })`;
}

function getPreviewItemIcon(kind?: ToolPreviewItem['kind']) {
  if (kind === 'person') return <User className="w-3 h-3 text-[#1F514C] shrink-0" />;
  if (kind === 'lineage') return <GitBranch className="w-3 h-3 text-[#1F514C] shrink-0" />;
  if (kind === 'place') return <MapPin className="w-3 h-3 text-[#8A5A2B] shrink-0" />;
  if (kind === 'artifact') return <Archive className="w-3 h-3 text-[#8A5A2B] shrink-0" />;
  if (kind === 'document' || kind === 'source' || kind === 'pdf') {
    return <FileText className="w-3 h-3 text-[#2B5D7A] shrink-0" />;
  }
  return <BookOpen className="w-3 h-3 text-[#6E685F] shrink-0" />;
}

const ToolPreviewList: React.FC<{
  items: ToolPreviewItem[];
  lang: 'nl' | 'en';
  nav: ChatNavigationHandlers;
  archive?: ArchiveLookupContext;
}> = ({ items, lang, nav, archive }) => {
  if (items.length === 0) return null;
  return (
    <div className="space-y-1 pt-0.5">
      <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#8E877C]">
        {lang === 'nl' ? 'Gevonden in het archief' : 'Found in archive'}
      </div>
      <div className="grid grid-cols-1 gap-1">
        {items.slice(0, 8).map((item, idx) => {
          const targetPersonId =
            item.personId ||
            (item.kind === 'person' || item.kind === 'lineage' ? item.id : undefined);
          const targetArtifactId =
            item.artifactId || (item.kind === 'artifact' ? item.id : undefined);
          const safeUrl = safeHref(item.url);

          const openItem = targetPersonId
            ? () => {
                nav.onOpenPerson(targetPersonId);
                nav.onCloseMobilePanel?.();
              }
            : targetArtifactId && nav.onOpenArtifact
              ? () => {
                  nav.onOpenArtifact?.(targetArtifactId);
                  nav.onCloseMobilePanel?.();
                }
              : undefined;

          const inner = (
            <div className="flex items-start justify-between gap-2 min-w-0">
              <div className="flex items-start gap-2 min-w-0">
                <span className="mt-0.5">{getPreviewItemIcon(item.kind)}</span>
                <div className="min-w-0">
                  <div className="font-medium text-[12px] text-[#24211E] truncate">
                    {item.title}
                  </div>
                  {(item.subtitle || item.snippet) && (
                    <div className="text-[11px] text-[#767067] line-clamp-1">
                      {item.subtitle || item.snippet}
                    </div>
                  )}
                </div>
              </div>
              {safeUrl && !openItem && (
                <ExternalLink className="w-3 h-3 text-[#9A9286] shrink-0 mt-0.5" />
              )}
            </div>
          );

          const content = openItem ? (
            <button
              type="button"
              onClick={openItem}
              className="w-full text-left px-2.5 py-1.5 rounded-lg bg-white hover:bg-[#F3F0E8] border border-[#EAE5DA] hover:border-[#1F514C]/35 transition-colors"
            >
              {inner}
            </button>
          ) : safeUrl ? (
            <a
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="block px-2.5 py-1.5 rounded-lg bg-white hover:bg-[#F3F0E8] border border-[#EAE5DA] hover:border-[#2B5D7A]/35 transition-colors"
            >
              {inner}
            </a>
          ) : (
            <div className="px-2.5 py-1.5 rounded-lg bg-white/80 border border-[#ECE7DD]">
              {inner}
            </div>
          );

          return (
            <HoverPreviewCard
              key={item.id || idx}
              target={{
                kind: item.kind,
                id: item.id,
                personId: targetPersonId,
                artifactId: targetArtifactId,
                title: item.title,
                summary: item.snippet || item.subtitle,
                url: safeUrl,
              }}
              archive={archive}
              lang={lang}
              onActivate={openItem}
              className="block"
            >
              {content}
            </HoverPreviewCard>
          );
        })}
      </div>
    </div>
  );
};

export const InlineToolCall: React.FC<InlineToolCallProps> = ({
  block,
  lang,
  nav,
  archive,
}) => {
  const [expanded, setExpanded] = useState(false);

  const isRunning = block.status === 'running';
  const previewItems = block.previewItems ?? [];
  const labelText = resolveToolLabel(block, lang);
  const countSuffix = formatCountBadge(block, lang);
  const detailText =
    block.summary ||
    (lang === 'nl' ? block.detailNl : block.detailEn) ||
    '';

  const isSuggestionTool = isSuggestionCall(block);
  const hasDetails = Boolean(block.query || detailText || previewItems.length > 0);
  const isZeroResult = !isRunning && block.count === 0 && previewItems.length === 0;

  if (isRunning) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="my-2 inline-flex items-center gap-2.5 max-w-full px-3 py-1.5 rounded-xl bg-[#F3F1EB] border border-[#E6E2D8] text-[12.5px] text-[#57524A] font-sans"
      >
        <span className="inline-flex items-center gap-0.5 shrink-0" aria-hidden="true">
          <span className="w-1.5 h-1.5 rounded-full bg-[#B8633C] animate-bounce [animation-delay:-0.25s]" />
          <span className="w-1.5 h-1.5 rounded-full bg-[#B8633C]/75 animate-bounce [animation-delay:-0.12s]" />
          <span className="w-1.5 h-1.5 rounded-full bg-[#B8633C]/50 animate-bounce" />
        </span>
        <span className="truncate font-medium">{labelText}</span>
      </div>
    );
  }

  // Subtle emerald confirmation card for Archivist's archive contribution write tool
  if (isSuggestionTool && block.status === 'done') {
    const suggestionTitle =
      previewItems[0]?.title || block.query || detailText || '';
    return (
      <div className="my-2.5 rounded-2xl border border-[#C6E2D6] bg-[#F0F7F4] px-3.5 py-2.5 font-sans">
        <div className="flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-[#1F6E54] shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1">
            <div className="text-[12.5px] font-semibold text-[#164A39]">
              {lang === 'nl'
                ? 'Suggestie opgeslagen voor beoordeling'
                : 'Suggestion saved for review'}
            </div>
            {suggestionTitle && (
              <div className="text-[12.5px] text-[#244338] mt-0.5 leading-snug">
                {suggestionTitle}
              </div>
            )}
            <div className="mt-1 inline-flex items-center px-2 py-0.5 rounded-full bg-white/80 border border-[#CFE6DC] text-[11px] font-medium text-[#2A6854]">
              {lang === 'nl'
                ? 'In afwachting van goedkeuring door de beheerder'
                : 'Pending administrator approval'}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`my-2 font-sans ${isZeroResult ? 'opacity-70' : ''}`}>
      <div className="rounded-xl border border-[#E6E2D8] bg-[#F5F3ED]/85 overflow-hidden transition-colors hover:border-[#D7D1C4]">
        <button
          type="button"
          onClick={() => hasDetails && setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="w-full flex items-center justify-between gap-2.5 px-3 py-1.5 text-left text-[12.5px] text-[#57524A] hover:bg-[#EFECE4]/70 transition-colors"
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-[2px] text-[#9A9286] shrink-0" aria-hidden="true">
              <span className="w-1 h-1 rounded-full bg-[#9A9286]" />
              <span className="w-1 h-1 rounded-full bg-[#9A9286]" />
              <span className="w-1 h-1 rounded-full bg-[#9A9286]" />
            </span>
            <span className="truncate text-[#3A352E] font-medium">
              {labelText}
              {countSuffix && (
                <span className="font-normal text-[#736D63]">{countSuffix}</span>
              )}
            </span>
          </span>

          {hasDetails && (
            <ChevronRight
              className={`w-3.5 h-3.5 text-[#8E877C] shrink-0 transition-transform duration-150 ${
                expanded ? 'rotate-90' : ''
              }`}
            />
          )}
        </button>

        {expanded && hasDetails && (
          <div className="px-3.5 py-2.5 border-t border-[#E8E3D8] bg-[#FAF9F5] space-y-2 text-[12px]">
            {block.query && (
              <div className="flex items-center gap-1.5 text-[12px] text-[#5C564C]">
                <Search className="w-3.5 h-3.5 text-[#8E877C] shrink-0" />
                <span className="truncate">
                  {lang === 'nl' ? 'Gezocht op' : 'Searched for'}{' '}
                  <span className="font-medium text-[#1C1A17]">“{block.query}”</span>
                </span>
              </div>
            )}

            {detailText && (
              <p className="text-[12px] text-[#5C564C] leading-relaxed">{detailText}</p>
            )}

            <ToolPreviewList items={previewItems} lang={lang} nav={nav} archive={archive} />
          </div>
        )}
      </div>
    </div>
  );
};

/**
 * Groups 2+ consecutive tool calls into a single sleek collapsible Claude.ai container
 * so multi-step lookups never stack 5 separate rows in the conversation.
 */
export const GroupedToolCalls: React.FC<GroupedToolCallsProps> = ({
  blocks,
  lang,
  nav,
  archive,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [expandedStepId, setExpandedStepId] = useState<string | null>(null);

  const runningBlock = [...blocks].reverse().find((b) => b.status === 'running');
  const isRunning = Boolean(runningBlock);
  const totalCount = blocks.length;

  const summaryLabel = isRunning
    ? resolveToolLabel(runningBlock!, lang)
    : lang === 'nl'
      ? `${totalCount} archiefstappen uitgevoerd`
      : `${totalCount} archive steps completed`;

  return (
    <div className="my-2 font-sans">
      <div className="rounded-xl border border-[#E6E2D8] bg-[#F5F3ED]/85 overflow-hidden transition-colors hover:border-[#D7D1C4]">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="w-full flex items-center justify-between gap-2.5 px-3 py-1.5 text-left text-[12.5px] text-[#57524A] hover:bg-[#EFECE4]/70 transition-colors"
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            {isRunning ? (
              <span className="inline-flex items-center gap-0.5 shrink-0" aria-hidden="true">
                <span className="w-1.5 h-1.5 rounded-full bg-[#B8633C] animate-bounce [animation-delay:-0.25s]" />
                <span className="w-1.5 h-1.5 rounded-full bg-[#B8633C]/75 animate-bounce [animation-delay:-0.12s]" />
                <span className="w-1.5 h-1.5 rounded-full bg-[#B8633C]/50 animate-bounce" />
              </span>
            ) : (
              <span className="inline-flex items-center gap-[2px] text-[#9A9286] shrink-0" aria-hidden="true">
                <span className="w-1 h-1 rounded-full bg-[#9A9286]" />
                <span className="w-1 h-1 rounded-full bg-[#9A9286]" />
                <span className="w-1 h-1 rounded-full bg-[#9A9286]" />
              </span>
            )}
            <span className="truncate text-[#3A352E] font-medium">{summaryLabel}</span>
          </span>

          <ChevronRight
            className={`w-3.5 h-3.5 text-[#8E877C] shrink-0 transition-transform duration-150 ${
              expanded ? 'rotate-90' : ''
            }`}
          />
        </button>

        {expanded && (
          <div className="border-t border-[#E8E3D8] bg-[#FAF9F5] divide-y divide-[#EFEBE2]">
            {blocks.map((step) => {
              const stepItems = step.previewItems ?? [];
              const stepRunning = step.status === 'running';
              const stepLabel = resolveToolLabel(step, lang);
              const stepCount = formatCountBadge(step, lang);
              const stepZero = !stepRunning && step.count === 0 && stepItems.length === 0;
              const stepHasDetails = Boolean(step.summary || stepItems.length > 0);
              const stepOpen = expandedStepId === step.id;

              return (
                <div key={step.id} className={stepZero ? 'opacity-65' : ''}>
                  <button
                    type="button"
                    onClick={() =>
                      stepHasDetails &&
                      setExpandedStepId((cur) => (cur === step.id ? null : step.id))
                    }
                    className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-left text-[12px] hover:bg-[#F4F1EA]/70 transition-colors"
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          stepRunning ? 'bg-[#B8633C] animate-pulse' : 'bg-[#A69F93]'
                        }`}
                      />
                      <span className="truncate text-[#2C2824] font-medium">
                        {stepLabel}
                        {stepCount && (
                          <span className="font-normal text-[#7B756A]">{stepCount}</span>
                        )}
                      </span>
                    </span>
                    {stepHasDetails && (
                      <ChevronRight
                        className={`w-3 h-3 text-[#9A9286] shrink-0 transition-transform ${
                          stepOpen ? 'rotate-90' : ''
                        }`}
                      />
                    )}
                  </button>

                  {stepOpen && stepHasDetails && (
                    <div className="px-4 pb-2.5 pt-1 space-y-2 bg-[#FAF9F5]">
                      {step.summary && (
                        <p className="text-[11.5px] text-[#5C564C] leading-relaxed">
                          {step.summary}
                        </p>
                      )}
                      <ToolPreviewList
                        items={stepItems}
                        lang={lang}
                        nav={nav}
                        archive={archive}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
