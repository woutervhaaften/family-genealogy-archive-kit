import { getArchivistName, useArchiveConfig } from '../../utils/archiveConfig';
import React, { useMemo, useState } from 'react';
import {
  Archive,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  ExternalLink,
  FileText,
  Loader2,
  MapPin,
  RotateCcw,
  Square,
  User,
  Volume2,
} from 'lucide-react';
import { safeHref } from '../../utils/safeUrl';
import { citationToPreviewTarget, HoverPreviewCard } from './HoverPreviewCard';
import { GroupedToolCalls, InlineToolCall, isSuggestionCall, ToolBlock } from './InlineToolCall';
import { EditorialProse, hasCitationTarget, openCitationTarget } from './markdown';
import {
  ArchiveLookupContext,
  ChatNavigationHandlers,
  getMessageCombinedText,
  MessageBlock,
  normalizeMessageBlocks,
  ArchivistCitation,
  ArchivistMessage,
} from './types';

interface AssistantMessageProps {
  message: ArchivistMessage;
  lang: 'nl' | 'en';
  archivistName?: string;
  archivistAvatar?: string;
  nav: ChatNavigationHandlers;
  archive?: ArchiveLookupContext;
  isSpeaking: boolean;
  isLoadingSpeech?: boolean;
  copied: boolean;
  canRegenerate: boolean;
  onCopy: () => void;
  onToggleSpeak: () => void;
  onRegenerate: () => void;
}

type RenderSegment =
  | { kind: 'text'; block: Extract<MessageBlock, { type: 'text' }>; origIdx: number }
  | { kind: 'tool_group'; blocks: ToolBlock[] };

/**
 * Builds a clean, deduplicated 1..N citation list from message.citations
 * (or synthesizes one from legacy sources/artifacts/people if older D1 message).
 */
function buildNumberedCitations(message: ArchivistMessage): ArchivistCitation[] {
  const direct = (message.citations ?? []).filter(
    (c): c is ArchivistCitation => Boolean(c && typeof c === 'object' && c.title),
  );
  if (direct.length > 0) {
    return direct.map((c, idx) => ({
      ...c,
      index: typeof c.index === 'number' && c.index > 0 ? c.index : idx + 1,
    }));
  }

  // Fallback for legacy messages without `citations`: convert `sources`
  const legacySources = (message.sources ?? []).filter(Boolean);
  if (legacySources.length > 0) {
    return legacySources.map((s, idx) => ({
      index: idx + 1,
      id: s.id,
      kind: s.kind || 'source',
      title: s.title,
      url: s.url,
      personId: s.personId,
      artifactId: s.artifactId,
    }));
  }

  return [];
}

function getCitationIcon(kind: ArchivistCitation['kind']) {
  if (kind === 'person' || kind === 'lineage') {
    return <User className="w-3 h-3 text-[#1F514C] shrink-0" />;
  }
  if (kind === 'artifact') return <Archive className="w-3 h-3 text-[#8A5A2B] shrink-0" />;
  if (kind === 'pdf' || kind === 'document') {
    return <FileText className="w-3 h-3 text-[#2B5D7A] shrink-0" />;
  }
  if (kind === 'place') return <MapPin className="w-3 h-3 text-[#8A5A2B] shrink-0" />;
  return <BookOpen className="w-3 h-3 text-[#6E685F] shrink-0" />;
}

export const AssistantMessage: React.FC<AssistantMessageProps> = ({
  message,
  lang,
  archivistName: archivistNameProp,
  archivistAvatar: archivistAvatarProp,
  nav,
  archive,
  isSpeaking,
  isLoadingSpeech = false,
  copied,
  canRegenerate,
  onCopy,
  onToggleSpeak,
  onRegenerate,
}) => {
  const { site } = useArchiveConfig();
  const archivistName = archivistNameProp || getArchivistName(site, lang);
  const archivistAvatar = archivistAvatarProp || site.archivist.avatarUrl || '/archivist-avatar.svg';
  const [sourcesExpanded, setSourcesExpanded] = useState(false);
  const [mentionedExpanded, setMentionedExpanded] = useState(false);
  const [thinkingExpanded, setThinkingExpanded] = useState(false);

  const blocks = normalizeMessageBlocks(message, lang);
  const citations = useMemo(() => buildNumberedCitations(message), [message]);
  const combinedText = getMessageCombinedText(message);
  const thinkingText = (message.thinking || '').trim();

  // For legacy saved turns lacking inline [1] citations, collect linked people & artifacts
  // into a compact collapsible toggle instead of a noisy multi-row pile.
  const hasInlineCitations =
    citations.length > 0 && /\[\d{1,3}(?:\s*[-–—,;]\s*\d{1,3})*\]/.test(combinedText);
  const legacyPeople = !hasInlineCitations ? (message.people ?? []).filter(Boolean) : [];
  const legacyArtifacts = !hasInlineCitations ? (message.artifacts ?? []).filter(Boolean) : [];
  const legacyMentionCount = legacyPeople.length + legacyArtifacts.length;

  // Keep suggestion confirmations visible even when surrounded by lookup steps.
  const segments = useMemo<RenderSegment[]>(() => {
    const out: RenderSegment[] = [];
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.type === 'tool') {
        const last = out[out.length - 1];
        if (last?.kind === 'tool_group' && !isSuggestionCall(last.blocks[0]) && !isSuggestionCall(b)) {
          last.blocks.push(b);
        } else {
          out.push({ kind: 'tool_group', blocks: [b] });
        }
      } else {
        out.push({ kind: 'text', block: b, origIdx: i });
      }
    }
    return out;
  }, [blocks]);

  let lastTextBlockIdx = -1;
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (blocks[i].type === 'text' && (blocks[i] as { text: string }).text.length > 0) {
      lastTextBlockIdx = i;
      break;
    }
  }

  const hasRunningTool = blocks.some((b) => b.type === 'tool' && b.status === 'running');
  const hasAnyProse = lastTextBlockIdx >= 0;
  const showLiveStatus = Boolean(
    message.streaming &&
      !message.background &&
      !hasRunningTool &&
      (!hasAnyProse || message.statusPhase === 'thinking'),
  );

  if (message.error) {
    return (
      <div className="py-1">
        <div className="rounded-2xl bg-[#FDF1EE] border border-[#F3C9BE] px-4 py-3 text-[14px] text-[#9A3412] leading-relaxed">
          {message.text ||
            (lang === 'nl'
              ? `${archivistName} kon dit antwoord niet afmaken. Probeer het opnieuw.`
              : `${archivistName} could not finish this answer. Please try again.`)}
        </div>
      </div>
    );
  }

  const liveThoughtSnippet = thinkingText
    ? thinkingText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(-1)[0] || ''
    : '';

  return (
    <article className="group py-1.5 space-y-1.5">
      {/* Subtle Archivist attribution header */}
      <div className="flex items-center gap-2 mb-1">
        <img
          src={archivistAvatar}
          alt={archivistName}
          loading="lazy"
          decoding="async"
          className="w-6 h-6 rounded-full object-cover ring-1 ring-[#DFC097]/80 shrink-0"
        />
        <span className="font-serif-editorial text-[14px] font-medium text-[#4A453D]">
          {archivistName}
        </span>
      </div>

      {/* Ordered Interleaved Blocks: live thinking/status -> text -> grouped tool calls -> text */}
      <div className="pl-0 sm:pl-8 space-y-2">
        {(showLiveStatus || thinkingText.length > 0) && (
          <div className="font-sans">
            {thinkingText.length > 0 ? (
              <div className="rounded-xl border border-[#ECE8DF] bg-[#F5F3ED]/60 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setThinkingExpanded((v) => !v)}
                  aria-expanded={thinkingExpanded}
                  className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-[12px] text-[#7D776D] hover:bg-[#EFECE4]/60 transition-colors"
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    {message.streaming && !hasAnyProse ? (
                      <span className="inline-flex items-center gap-0.5 shrink-0" aria-hidden="true">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#B8633C] animate-bounce [animation-delay:-0.25s]" />
                        <span className="w-1.5 h-1.5 rounded-full bg-[#B8633C]/70 animate-bounce [animation-delay:-0.12s]" />
                        <span className="w-1.5 h-1.5 rounded-full bg-[#B8633C]/45 animate-bounce" />
                      </span>
                    ) : null}
                    <span className="truncate italic">
                      {message.streaming && !hasAnyProse
                        ? liveThoughtSnippet ||
                          message.statusLabel ||
                          (lang === 'nl' ? 'De archivaris denkt na…' : 'The archivist is thinking…')
                        : lang === 'nl'
                          ? 'Redeneerstappen bekijken'
                          : 'View reasoning'}
                    </span>
                  </span>
                  <ChevronRight
                    className={`w-3.5 h-3.5 text-[#9A9286] shrink-0 transition-transform duration-150 ${
                      thinkingExpanded ? 'rotate-90' : ''
                    }`}
                  />
                </button>
                {thinkingExpanded && (
                  <div className="px-3.5 py-2.5 border-t border-[#ECE8DF] bg-[#FAF9F5] text-[12px] text-[#6E685F] leading-relaxed whitespace-pre-wrap max-h-56 overflow-y-auto">
                    {thinkingText}
                  </div>
                )}
              </div>
            ) : showLiveStatus ? (
              <div
                role="status"
                aria-live="polite"
                className="inline-flex items-center gap-2.5 py-1 text-[12px] text-[#7B756A]"
              >
                <span className="inline-flex items-center gap-1" aria-hidden="true">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#B8633C] animate-bounce [animation-delay:-0.25s]" />
                  <span className="w-1.5 h-1.5 rounded-full bg-[#B8633C]/75 animate-bounce [animation-delay:-0.12s]" />
                  <span className="w-1.5 h-1.5 rounded-full bg-[#B8633C]/50 animate-bounce" />
                </span>
                <span className="font-serif-editorial italic text-[14.5px]">
                  {message.statusLabel ||
                    (lang === 'nl' ? 'De archivaris denkt na…' : 'The archivist is thinking…')}
                </span>
              </div>
            ) : null}
          </div>
        )}

        {segments.map((seg, sIdx) => {
          if (seg.kind === 'tool_group') {
            if (seg.blocks.length === 1) {
              return (
                <InlineToolCall
                  key={seg.blocks[0].id}
                  block={seg.blocks[0]}
                  lang={lang}
                  nav={nav}
                  archive={archive}
                />
              );
            }
            return (
              <GroupedToolCalls
                key={`tg-${seg.blocks[0].id}-${sIdx}`}
                blocks={seg.blocks}
                lang={lang}
                nav={nav}
                archive={archive}
              />
            );
          }

          if (!seg.block.text) return null;
          return (
            <EditorialProse
              key={seg.block.id}
              text={seg.block.text}
              nav={nav}
              citations={citations}
              archive={archive}
              lang={lang}
              streamingCursor={Boolean(
                message.streaming && !message.background && !hasRunningTool && seg.origIdx === lastTextBlockIdx,
              )}
            />
          );
        })}

        {/* The live stream dropped, but the server is still writing: calm pulse, no error */}
        {message.streaming && message.background && (
          <div
            role="status"
            className="flex items-center gap-2.5 py-1 font-serif-editorial italic text-[14.5px] text-[#7B756A]"
          >
            <span
              aria-hidden="true"
              className="h-2 w-2 shrink-0 rounded-full bg-[#1B433B] animate-pulse"
            />
            <span>
              {lang === 'nl'
                ? `${archivistName} werkt op de achtergrond aan je antwoord...`
                : `${archivistName} is finishing your answer in the background...`}
            </span>
          </div>
        )}

        {/* Clean Claude.ai Action Row + Compact Collapsible Numbered References Toggle */}
        {!message.streaming && combinedText && (
          <div className="pt-2 flex flex-wrap items-center justify-between gap-2 font-sans">
            <div className="flex items-center gap-0.5 -ml-1.5">
              <button
                type="button"
                onClick={onCopy}
                title={lang === 'nl' ? 'Kopieer antwoord' : 'Copy answer'}
                aria-label={lang === 'nl' ? 'Kopieer antwoord' : 'Copy answer'}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[12px] text-[#7D776D] hover:text-[#1C1A17] hover:bg-[#EFECE4] transition-colors"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-[#1F514C]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>
                  {copied
                    ? lang === 'nl'
                      ? 'Gekopieerd'
                      : 'Copied'
                    : lang === 'nl'
                      ? 'Kopieer'
                      : 'Copy'}
                </span>
              </button>

              <button
                type="button"
                onClick={onToggleSpeak}
                title={lang === 'nl' ? 'Voorlezen' : 'Read aloud'}
                aria-label={lang === 'nl' ? 'Voorlezen' : 'Read aloud'}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[12px] transition-colors ${
                  isSpeaking
                    ? 'bg-[#1F514C] text-[#FAF9F5]'
                    : isLoadingSpeech
                      ? 'bg-[#EFECE4] text-[#4A453D]'
                      : 'text-[#7D776D] hover:text-[#1C1A17] hover:bg-[#EFECE4]'
                }`}
              >
                {isLoadingSpeech ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#B8633C]" />
                ) : isSpeaking ? (
                  <Square className="w-3 h-3 fill-current" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" />
                )}
                <span>
                  {isLoadingSpeech
                    ? lang === 'nl'
                      ? 'Laden…'
                      : 'Loading…'
                    : isSpeaking
                      ? lang === 'nl'
                        ? 'Stop'
                        : 'Stop'
                      : lang === 'nl'
                        ? 'Voorlezen'
                        : 'Listen'}
                </span>
              </button>

              {canRegenerate && (
                <button
                  type="button"
                  onClick={onRegenerate}
                  title={lang === 'nl' ? 'Opnieuw genereren' : 'Regenerate response'}
                  aria-label={lang === 'nl' ? 'Opnieuw genereren' : 'Regenerate response'}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[12px] text-[#7D776D] hover:text-[#1C1A17] hover:bg-[#EFECE4] transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">
                    {lang === 'nl' ? 'Opnieuw' : 'Retry'}
                  </span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {legacyMentionCount > 0 && (
                <button
                  type="button"
                  onClick={() => setMentionedExpanded((v) => !v)}
                  aria-expanded={mentionedExpanded}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px] font-medium text-[#5C564C] hover:text-[#1C1A17] bg-[#F3F1EB]/70 hover:bg-[#EAE6DC] border border-[#E6E2D8] transition-colors"
                >
                  <User className="w-3 h-3 text-[#1F514C]" />
                  <span>
                    {lang === 'nl' ? 'Genoemd' : 'Mentioned'} ({legacyMentionCount})
                  </span>
                  {mentionedExpanded ? (
                    <ChevronUp className="w-3 h-3" />
                  ) : (
                    <ChevronDown className="w-3 h-3" />
                  )}
                </button>
              )}

              {citations.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSourcesExpanded((v) => !v)}
                  aria-expanded={sourcesExpanded}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px] font-medium text-[#5C564C] hover:text-[#1C1A17] bg-[#F3F1EB]/70 hover:bg-[#EAE6DC] border border-[#E6E2D8] transition-colors"
                >
                  <BookOpen className="w-3 h-3 text-[#1F514C]" />
                  <span>
                    {lang === 'nl' ? 'Bronnen' : 'Sources'}{' '}
                    {citations.length === 1 ? '[1]' : `[1–${citations.length}]`}
                  </span>
                  {sourcesExpanded ? (
                    <ChevronUp className="w-3 h-3" />
                  ) : (
                    <ChevronDown className="w-3 h-3" />
                  )}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Compact horizontal collapsible people & artifacts tray for legacy saved turns */}
        {!message.streaming && mentionedExpanded && legacyMentionCount > 0 && (
          <div className="mt-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 font-sans">
            {legacyPeople.map((person) => {
              const openPerson = () => {
                nav.onOpenPerson(person.id);
                nav.onCloseMobilePanel?.();
              };
              return (
                <HoverPreviewCard
                  key={`lp-${person.id}`}
                  target={{ kind: 'person', id: person.id, personId: person.id, title: person.displayName }}
                  archive={archive}
                  lang={lang}
                  onActivate={openPerson}
                  className="shrink-0"
                >
                  <button
                    type="button"
                    onClick={openPerson}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white hover:bg-[#F3F1EB] border border-[#E3DDD1] text-[12px] text-[#24211E] whitespace-nowrap transition-colors"
                  >
                    <User className="w-3 h-3 text-[#1F514C] shrink-0" />
                    <span className="font-medium">{person.displayName}</span>
                    {person.years && <span className="text-[11px] text-[#847D72]">{person.years}</span>}
                  </button>
                </HoverPreviewCard>
              );
            })}
            {legacyArtifacts.map((art) => {
              const safeUrl = safeHref(art.url);
              const openArt = nav.onOpenArtifact
                ? () => {
                    nav.onOpenArtifact?.(art.id);
                    nav.onCloseMobilePanel?.();
                  }
                : undefined;
              return (
                <HoverPreviewCard
                  key={`la-${art.id}`}
                  target={{ kind: 'artifact', id: art.id, artifactId: art.id, title: art.title, year: art.year, url: safeUrl }}
                  archive={archive}
                  lang={lang}
                  onActivate={openArt}
                  className="shrink-0"
                >
                  {openArt ? (
                    <button
                      type="button"
                      onClick={openArt}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white hover:bg-[#F3F1EB] border border-[#E3DDD1] text-[12px] text-[#24211E] whitespace-nowrap transition-colors"
                    >
                      <Archive className="w-3 h-3 text-[#8A5A2B] shrink-0" />
                      <span className="max-w-[200px] truncate">{art.title}</span>
                    </button>
                  ) : safeUrl ? (
                    <a
                      href={safeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white hover:bg-[#F3F1EB] border border-[#E3DDD1] text-[12px] text-[#24211E] whitespace-nowrap transition-colors"
                    >
                      <Archive className="w-3 h-3 text-[#8A5A2B] shrink-0" />
                      <span className="max-w-[200px] truncate">{art.title}</span>
                    </a>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#F5F3ED] border border-[#E8E3D8] text-[12px] text-[#4A453D] whitespace-nowrap">
                      <Archive className="w-3 h-3 text-[#8A5A2B] shrink-0" />
                      <span className="max-w-[200px] truncate">{art.title}</span>
                    </span>
                  )}
                </HoverPreviewCard>
              );
            })}
          </div>
        )}

        {/* Compact Expandable Numbered Reference List (with rich visual HoverPreviewCard!) */}
        {!message.streaming && sourcesExpanded && citations.length > 0 && (
          <div className="mt-1.5 rounded-xl border border-[#E6E2D8] bg-white/85 divide-y divide-[#F0ECE3] font-sans overflow-hidden">
            {citations.map((cit) => {
              const hasAction = hasCitationTarget(cit, nav);
              const metaParts = [cit.year, cit.repository].filter(Boolean).join(' · ');

              const rowInner = (
                <div className="flex items-center justify-between gap-2.5 px-3 py-2 text-left hover:bg-[#FAF9F5] transition-colors">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-[#EFECE3] text-[#57524A] text-[11px] font-semibold shrink-0">
                      {cit.index}
                    </span>
                    {getCitationIcon(cit.kind)}
                    <div className="min-w-0">
                      <div className="text-[12px] font-medium text-[#24211E] truncate">
                        {cit.title}
                      </div>
                      {metaParts && (
                        <div className="text-[11px] text-[#847D72] truncate">{metaParts}</div>
                      )}
                    </div>
                  </div>
                  {hasAction && (
                    <ExternalLink className="w-3 h-3 text-[#A29B8F] shrink-0" />
                  )}
                </div>
              );

              return (
                <HoverPreviewCard
                  key={`${cit.index}-${cit.id || cit.title}`}
                  target={citationToPreviewTarget(cit)}
                  archive={archive}
                  lang={lang}
                  onActivate={hasAction ? () => openCitationTarget(cit, nav) : undefined}
                  touchVariant="sheet"
                  className="block"
                >
                  {hasAction ? (
                    <button
                      type="button"
                      onClick={() => openCitationTarget(cit, nav)}
                      className="w-full block text-left"
                    >
                      {rowInner}
                    </button>
                  ) : (
                    rowInner
                  )}
                </HoverPreviewCard>
              );
            })}
          </div>
        )}
      </div>
    </article>
  );
};
