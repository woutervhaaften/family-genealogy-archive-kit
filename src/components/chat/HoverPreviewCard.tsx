import { useArchiveConfig, type ArchiveBranchConfig } from '../../utils/archiveConfig';
import { getBranchStyle } from '../../utils/i18n';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Archive,
  BookOpen,
  ExternalLink,
  FileText,
  MapPin,
  User,
  X,
} from 'lucide-react';
import { Artifact, PdfDossier, Person, SourceRecord } from '../../types/genealogy';
import { safeHref } from '../../utils/safeUrl';
import { ArchiveLookupContext, SourceKind, ArchivistCitation } from './types';

export interface PreviewTarget {
  kind?: SourceKind;
  id?: string;
  personId?: string;
  artifactId?: string;
  title?: string;
  year?: string | number;
  repository?: string;
  summary?: string;
  url?: string;
  archivedCopyUrl?: string;
  pdfUrl?: string;
  imageUrl?: string;
  thumbnailUrl?: string;
  citationIndex?: number;
}

interface ResolvedPreview {
  variant: 'person' | 'artifact' | 'pdf' | 'source';
  title: string;
  subtitle?: string;
  meta?: string;
  summary?: string;
  imageUrl?: string;
  initials?: string;
  branchColor?: string;
  badgeText?: string;
  actionUrl?: string;
  actionPersonId?: string;
  actionArtifactId?: string;
}

function getInitials(name: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'W';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatLifespan(p: Person): string {
  const b = p.birthYear ? String(p.birthYear) : p.birthDate ? p.birthDate.slice(0, 4) : '';
  const d = p.isLiving
    ? ''
    : p.deathYear
      ? String(p.deathYear)
      : p.deathDate
        ? p.deathDate.slice(0, 4)
        : '';
  if (b && d) return `${b} – ${d}`;
  if (b && p.isLiving) return `* ${b}`;
  if (b) return `${b} – ?`;
  if (d) return `† ${d}`;
  return '';
}

export function resolvePreviewData(
  target: PreviewTarget,
  archive: ArchiveLookupContext | undefined,
  lang: 'nl' | 'en',
  branches: readonly ArchiveBranchConfig[] = [],
): ResolvedPreview {
  const peopleById = archive?.peopleById;
  const artifactsById = archive?.artifactsById;
  const sourcesById = archive?.sourcesById;
  const pdfDossiersById = archive?.pdfDossiersById;
  const pdfDossiersByUrl = archive?.pdfDossiersByUrl;
  const artifactsByUrl = archive?.artifactsByUrl;

  // 1. Resolve Person
  const pid = target.personId || (target.kind === 'person' || target.kind === 'lineage' ? target.id : undefined);
  const person: Person | undefined = pid ? peopleById?.get(pid) : undefined;
  if (person) {
    const bio = (lang === 'nl' ? person.bioNl : person.bioEn) || person.bio || '';
    const occ = (lang === 'nl' ? person.occupationNl : person.occupationEn) || person.occupation || '';
    const lifespan = formatLifespan(person);
    const portraitOk =
      Boolean(person.portrait) &&
      (!person.portraitProvenance || person.portraitProvenance.status === 'verified' || person.portraitProvenance.status === 'inferred');
    return {
      variant: 'person',
      title: person.displayName,
      subtitle: [lifespan, occ].filter(Boolean).join(' · ') || undefined,
      summary: bio.replace(/\s+/g, ' ').trim().slice(0, 160) || target.summary,
      imageUrl: portraitOk ? person.portrait : undefined,
      initials: getInitials(person.displayName),
      branchColor: getBranchStyle(person.branch, branches).accent,
      badgeText: lang === 'nl' ? 'Persoon' : 'Person',
      actionPersonId: person.id,
    };
  }

  // 2. Resolve Artifact
  const aid = target.artifactId || (target.kind === 'artifact' ? target.id : undefined);
  let artifact: Artifact | undefined = aid ? artifactsById?.get(aid) : undefined;
  if (!artifact && target.url) {
    artifact = artifactsByUrl?.get(target.url);
  }
  if (!artifact && target.archivedCopyUrl) {
    artifact = artifactsByUrl?.get(target.archivedCopyUrl);
  }
  if (artifact) {
    const title = (lang === 'nl' ? artifact.titleNl : artifact.titleEn) || artifact.title;
    const summary = (lang === 'nl' ? artifact.summaryNl : artifact.summaryEn) || artifact.summary;
    return {
      variant: 'artifact',
      title,
      subtitle: [artifact.year || artifact.date, artifact.archiveSource].filter(Boolean).join(' · '),
      summary: summary?.slice(0, 160) || target.summary,
      imageUrl: artifact.imageUrl || target.imageUrl || target.thumbnailUrl,
      badgeText: lang === 'nl' ? 'Archiefstuk' : 'Artifact',
      actionArtifactId: artifact.id,
      actionUrl: safeHref(artifact.archivedCopyUrl || artifact.sourceUrl),
    };
  }

  // 3. Resolve PDF Dossier
  const candidatePdfUrl = target.pdfUrl || target.url;
  let pdf: PdfDossier | undefined =
    (target.kind === 'pdf' && target.id ? pdfDossiersById?.get(target.id) : undefined) ||
    (candidatePdfUrl ? pdfDossiersByUrl?.get(candidatePdfUrl) : undefined);
  if (pdf) {
    const title = (lang === 'nl' ? pdf.titleNl : pdf.titleEn) || pdf.title;
    const sizeLabel =
      pdf.fileSizeKb >= 1024
        ? `${(pdf.fileSizeKb / 1024).toFixed(1)} MB`
        : `${Math.max(1, Math.round(pdf.fileSizeKb))} KB`;
    return {
      variant: 'pdf',
      title,
      subtitle: [pdf.year, pdf.archiveSource].filter(Boolean).join(' · '),
      meta: `PDF · ${sizeLabel}`,
      summary: target.summary,
      imageUrl: pdf.previewImageUrl || target.thumbnailUrl || target.imageUrl,
      badgeText: 'PDF',
      actionUrl: safeHref(pdf.pdfUrl),
    };
  }

  // 4. Resolve SourceRecord
  const source: SourceRecord | undefined = target.id ? sourcesById?.get(target.id) : undefined;
  if (source) {
    const img = source.scanImageUrl || target.imageUrl || target.thumbnailUrl;
    return {
      variant: img ? 'artifact' : source.pdfUrl ? 'pdf' : 'source',
      title: source.title || target.title || (lang === 'nl' ? 'Archiefbron' : 'Archival source'),
      subtitle: [source.year || target.year, source.repository || target.repository]
        .filter(Boolean)
        .join(' · '),
      summary: source.reference || target.summary,
      imageUrl: img,
      badgeText: source.pdfUrl
        ? 'PDF'
        : img
          ? lang === 'nl'
            ? 'Scan'
            : 'Scan'
          : lang === 'nl'
            ? 'Bron'
            : 'Source',
      actionUrl: safeHref(source.archivedCopyUrl || source.pdfUrl || source.url || target.url),
    };
  }

  // 5. Fallback directly from citation / chip metadata
  const img = target.imageUrl || target.thumbnailUrl;
  const isPdf =
    target.kind === 'pdf' ||
    Boolean(target.pdfUrl) ||
    Boolean(target.url && /\.pdf(?:$|\?)/i.test(target.url));

  return {
    variant:
      target.kind === 'person' || target.kind === 'lineage'
        ? 'person'
        : isPdf
          ? 'pdf'
          : img || target.kind === 'artifact'
            ? 'artifact'
            : 'source',
    title: target.title || (lang === 'nl' ? 'Archiefbron' : 'Archive source'),
    subtitle: [target.year, target.repository].filter(Boolean).join(' · ') || undefined,
    summary: target.summary?.slice(0, 160),
    imageUrl: img,
    initials: target.title ? getInitials(target.title) : undefined,
    badgeText: isPdf
      ? 'PDF'
      : target.kind === 'artifact'
        ? lang === 'nl'
          ? 'Archiefstuk'
          : 'Artifact'
        : target.kind === 'place'
          ? lang === 'nl'
            ? 'Plaats'
            : 'Place'
          : target.kind === 'story'
            ? lang === 'nl'
              ? 'Verhaal'
              : 'Story'
            : lang === 'nl'
              ? 'Bron'
              : 'Source',
    actionPersonId: pid,
    actionArtifactId: aid,
    actionUrl: safeHref(target.archivedCopyUrl || target.pdfUrl || target.url),
  };
}

export function citationToPreviewTarget(c: ArchivistCitation): PreviewTarget {
  return {
    kind: c.kind,
    id: c.id,
    personId: c.personId,
    artifactId: c.artifactId,
    title: c.title,
    year: c.year,
    repository: c.repository,
    summary: c.summary,
    url: c.url,
    archivedCopyUrl: c.archivedCopyUrl,
    pdfUrl: c.pdfUrl,
    imageUrl: c.imageUrl,
    thumbnailUrl: c.thumbnailUrl,
    citationIndex: c.index,
  };
}

interface HoverPreviewCardProps {
  target: PreviewTarget;
  archive?: ArchiveLookupContext;
  lang: 'nl' | 'en';
  onActivate?: () => void;
  children: React.ReactNode;
  className?: string;
}

const CARD_WIDTH = 296;

export const HoverPreviewCard: React.FC<HoverPreviewCardProps> = ({
  target,
  archive,
  lang,
  onActivate,
  children,
  className,
}) => {
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const touchRef = useRef(false);
  const [visible, setVisible] = useState(false);
  const [viaTouch, setViaTouch] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [coords, setCoords] = useState<{ left: number; top: number }>({ left: 12, top: 12 });

  const { branches } = useArchiveConfig();
  const resolved = useMemo(
    () => resolvePreviewData(target, archive, lang, branches),
    [target, archive, lang, branches],
  );
  const hasValidImage = Boolean(resolved.imageUrl && !imgFailed);

  const clearTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const scheduleOpen = useCallback(() => {
    clearTimers();
    openTimerRef.current = window.setTimeout(() => {
      setViaTouch(false);
      setVisible(true);
    }, 110);
  }, [clearTimers]);

  const scheduleClose = useCallback(() => {
    clearTimers();
    closeTimerRef.current = window.setTimeout(() => {
      setVisible(false);
    }, 140);
  }, [clearTimers]);

  useEffect(() => {
    return () => clearTimers();
  }, [clearTimers]);

  // Place the card from its measured height: above the trigger when it fits below the
  // panel header, otherwise flipped below, and always clamped inside the viewport.
  useLayoutEffect(() => {
    const el = triggerRef.current;
    const card = cardRef.current;
    if (!visible || !el || !card) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cardW = card.offsetWidth;
    const cardH = card.offsetHeight;
    const scroller = el.closest('.overflow-y-auto');
    const minTop = Math.max(12, (scroller?.getBoundingClientRect().top ?? 0) + 8);
    const above = rect.top - 8 - cardH;
    const below = rect.bottom + 8;
    const fitsAbove = above >= minTop;
    const fitsBelow = below + cardH <= vh - 12;
    const preferred =
      fitsAbove || (!fitsBelow && rect.top - minTop > vh - rect.bottom) ? above : below;
    setCoords({
      left: Math.max(12, Math.min(vw - cardW - 12, rect.left + rect.width / 2 - cardW / 2)),
      top: Math.max(12, Math.min(vh - cardH - 12, preferred)),
    });
  }, [visible, hasValidImage, resolved]);

  useEffect(() => {
    if (!visible) return;
    const onScrollOrResize = () => setVisible(false);
    const onPointerDown = (e: PointerEvent) => {
      const node = e.target as Node;
      if (!cardRef.current?.contains(node) && !triggerRef.current?.contains(node)) {
        setVisible(false);
      }
    };
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [visible]);

  // Touch has no hover, so the first tap shows the preview; its button opens the item.
  // React bubbles portal events through here too, so ignore anything outside the trigger.
  const handleClickCapture = (e: React.MouseEvent) => {
    if (!touchRef.current || !triggerRef.current?.contains(e.target as Node)) return;
    if (onActivate || resolved.actionUrl) {
      e.preventDefault();
      e.stopPropagation();
    }
    clearTimers();
    setViaTouch(true);
    setVisible((v) => !v);
  };

  const cardNode =
    visible && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={cardRef}
            role={viaTouch ? 'dialog' : 'tooltip'}
            aria-label={viaTouch ? resolved.title : undefined}
            onPointerEnter={(e) => e.pointerType === 'mouse' && clearTimers()}
            onPointerLeave={(e) => e.pointerType === 'mouse' && scheduleClose()}
            style={{
              position: 'fixed',
              left: `${coords.left}px`,
              top: `${coords.top}px`,
              width: `${Math.min(CARD_WIDTH, window.innerWidth - 24)}px`,
            }}
            className="z-[95] rounded-2xl bg-[#FAF9F5] border border-[#DED8CC] shadow-[0_14px_40px_rgba(24,20,15,0.2)] overflow-hidden font-sans text-[#1C1A17] transition-opacity duration-150 starting:opacity-0"
          >
            {viaTouch && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setVisible(false);
                }}
                aria-label={lang === 'nl' ? 'Voorbeeld sluiten' : 'Close preview'}
                className="absolute right-1.5 top-1.5 z-10 flex h-9 w-9 items-center justify-center rounded-full border border-[#DED8CC] bg-[#FAF9F5]/95 text-[#4A453D] shadow-xs"
              >
                <X className="w-4 h-4" />
              </button>
            )}
            {/* Visual Thumbnail Header (Artifact / Scan / PDF Cover) */}
            {(resolved.variant === 'artifact' || resolved.variant === 'pdf') && hasValidImage && (
              <div className="w-full h-[152px] bg-[#EFECE3] border-b border-[#E6E2D8] overflow-hidden">
                {/* Fill the header from the top of the scan, so narrow scans get no side bars */}
                <img
                  src={resolved.imageUrl}
                  alt={resolved.title}
                  loading="lazy"
                  decoding="async"
                  onError={() => setImgFailed(true)}
                  className="block w-full h-full object-cover object-top"
                />
              </div>
            )}

            {/* Editorial PDF Cover Fallback when no preview image */}
            {resolved.variant === 'pdf' && !hasValidImage && (
              <div className={`${viaTouch ? 'pr-12 pl-3.5' : 'px-3.5'} py-3 bg-[#F3F0E7] border-b border-[#E6E2D8] flex items-center gap-2.5`}>
                <div className="w-9 h-11 rounded-md bg-white border border-[#DED8CC] shadow-2xs flex flex-col items-center justify-center shrink-0">
                  <FileText className="w-4 h-4 text-[#8A5A2B]" />
                  <span className="text-[8px] font-bold tracking-wider text-[#8A5A2B] mt-0.5">
                    PDF
                  </span>
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8A5A2B]">
                    {resolved.meta || 'PDF Dossier'}
                  </div>
                  <div className="text-[12.5px] font-medium text-[#1C1A17] line-clamp-2 leading-snug">
                    {resolved.title}
                  </div>
                </div>
              </div>
            )}

            {/* Body */}
            <div className="p-3 space-y-1.5">
              {resolved.variant === 'person' ? (
                <div className={`flex items-start gap-2.5 ${viaTouch ? 'pr-9' : ''}`}>
                  {hasValidImage ? (
                    <img
                      src={resolved.imageUrl}
                      alt={resolved.title}
                      loading="lazy"
                      decoding="async"
                      onError={() => setImgFailed(true)}
                      className="w-12 h-12 rounded-full object-cover ring-2 ring-[#E5DFD3] shrink-0"
                    />
                  ) : (
                    <div
                      className="w-11 h-11 rounded-full flex items-center justify-center text-[13px] font-semibold text-white shrink-0"
                      style={{ backgroundColor: resolved.branchColor || '#1F514C' }}
                    >
                      {resolved.initials || <User className="w-4 h-4" />}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: resolved.branchColor || '#1F514C' }}
                      />
                      <span className="font-serif-editorial text-[14.5px] font-semibold text-[#171512] leading-tight truncate">
                        {resolved.title}
                      </span>
                    </div>
                    {resolved.subtitle && (
                      <div className="text-[11.5px] text-[#6E685F] mt-0.5 line-clamp-1">
                        {resolved.subtitle}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className={viaTouch && resolved.variant !== 'pdf' && !hasValidImage ? 'pr-9' : undefined}>
                  <div className="flex items-center justify-between gap-2 mb-0.5">
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-[#847D72]">
                      {resolved.variant === 'artifact' ? (
                        <Archive className="w-3 h-3 text-[#8A5A2B]" />
                      ) : resolved.variant === 'pdf' ? (
                        <FileText className="w-3 h-3 text-[#8A5A2B]" />
                      ) : target.kind === 'place' ? (
                        <MapPin className="w-3 h-3 text-[#8A5A2B]" />
                      ) : (
                        <BookOpen className="w-3 h-3 text-[#1F514C]" />
                      )}
                      <span>
                        {target.citationIndex ? `[${target.citationIndex}] ` : ''}
                        {resolved.badgeText}
                      </span>
                    </span>
                    {resolved.meta && resolved.variant !== 'pdf' && (
                      <span className="text-[10.5px] text-[#8E877C]">{resolved.meta}</span>
                    )}
                  </div>
                  {!(resolved.variant === 'pdf' && !hasValidImage) && (
                    <div className="font-serif-editorial text-[14px] font-semibold text-[#171512] leading-snug line-clamp-2">
                      {resolved.title}
                    </div>
                  )}
                  {resolved.subtitle && (
                    <div className="text-[11.5px] text-[#6E685F] mt-0.5 line-clamp-1">
                      {resolved.subtitle}
                    </div>
                  )}
                </div>
              )}

              {resolved.summary && (
                <p className="text-[12px] text-[#4A453D] leading-relaxed line-clamp-3">
                  {resolved.summary}
                </p>
              )}

              {(onActivate || resolved.actionUrl) && (
                <div className="pt-1 flex items-center justify-end">
                  {onActivate ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setVisible(false);
                        onActivate();
                      }}
                      className="inline-flex items-center gap-1 -m-2 p-2 text-[11.5px] font-medium text-[#1F514C] hover:text-[#143734] transition-colors"
                    >
                      <span>{lang === 'nl' ? 'Openen' : 'Open'}</span>
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  ) : resolved.actionUrl ? (
                    <a
                      href={resolved.actionUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setVisible(false)}
                      className="inline-flex items-center gap-1 -m-2 p-2 text-[11.5px] font-medium text-[#1F514C] hover:text-[#143734] transition-colors"
                    >
                      <span>{lang === 'nl' ? 'Bekijk bron' : 'View source'}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  ) : null}
                </div>
              )}
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <span
      ref={triggerRef}
      onPointerDownCapture={(e) => {
        touchRef.current = e.pointerType !== 'mouse';
      }}
      onKeyDownCapture={() => {
        touchRef.current = false;
      }}
      onPointerEnter={(e) => e.pointerType === 'mouse' && scheduleOpen()}
      onPointerLeave={(e) => e.pointerType === 'mouse' && scheduleClose()}
      onFocus={() => !touchRef.current && scheduleOpen()}
      onBlur={() => !touchRef.current && scheduleClose()}
      onClickCapture={handleClickCapture}
      className={className || 'inline'}
    >
      {children}
      {cardNode}
    </span>
  );
};
