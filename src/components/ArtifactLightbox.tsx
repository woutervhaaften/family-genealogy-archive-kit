import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Crosshair,
  Columns2,
  Info,
  ArrowUpRight,
  Archive,
  Users,
  Sparkles,
} from 'lucide-react';
import { Artifact, ArtifactCallout, Lang, Person } from '../types/genealogy';
import { pickLang, translateArtifactCategory, useLanguage } from '../utils/i18n';
import { safeExternalUrl, safeLocalPath } from '../utils/safeUrl';
import { localizeArtifactDate } from './ArtifactsView';
import { canPrefetch, useDeferredDetail } from '../utils/archiveHydrate';
import { formatRecordDate, PersonAvatar, personName } from './PersonDrawer';

interface ArtifactLightboxProps {
  artifact: Artifact;
  allArtifacts: Artifact[];
  archiveArtifacts?: Artifact[];
  peopleById: Map<string, Person>;
  onClose: () => void;
  onSelectArtifact: (id: string) => void;
  onEnsureArtifactText?: (id: string) => Promise<void>;
  onSelectPerson: (personId: string) => void;
}

const FILMSTRIP_SIZE = 11;

/** Matches Tailwind's `lg` breakpoint: sidebar from here up, bottom sheet below. */
const isDesktopViewport = () => typeof window !== 'undefined' && window.innerWidth >= 1024;

const clampZoom = (z: number) => Math.max(0.6, Math.min(5.5, Number(z.toFixed(2))));

const touchDistance = (touches: React.TouchList) =>
  Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);

/** Normalize straight/curly quotes and whitespace for callout dictionary lookup. */
function normalizeCalloutKey(raw: string): string {
  return raw
    .trim()
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ');
}

/** Dutch museum translations for English callout labels across the archive. */
const CALLOUT_LABEL_NL: Record<string, string> = {
  'Oak for the frames': 'Eiken voor de spanten',
  'The approval': 'De keuring',
  'Station B': 'Meetpunt B',
  'Three readings': 'Drie peilen',
  'Seven petals': 'Zeven bloembladen',
  'The order of the washes': 'De volgorde van de verf',
  Parents: 'Ouders',
  Signature: 'Handtekening',
  'Date and address': 'Datum en adres',
  Name: 'Naam',
  Title: 'Titel',
  Caption: 'Bijschrift',
  Date: 'Datum',
  Place: 'Plaats',
  Letterhead: 'Briefhoofd',
  'Letterhead and date': 'Briefhoofd en datum',
  'Date of birth': 'Geboortedatum',
  'Archive heading': 'Archiefkop',
  'Archive seal': 'Archiefzegel',
  'Archive reference': 'Archiefverwijzing',
  Address: 'Adres',
  Photograph: 'Foto',
  Subtitle: 'Ondertitel',
  Introduction: 'Inleiding',
  'The attribution': 'De toeschrijving',
  'On the signature': 'Over de signatuur',
};

function localizeCalloutLabel(callout: ArtifactCallout, lang: Lang): string {
  if (lang === 'en') return callout.labelEn || callout.label;
  if (callout.labelNl) return callout.labelNl;
  const key = normalizeCalloutKey(callout.label);
  return CALLOUT_LABEL_NL[key] ?? callout.label;
}

function formatArtifactDate(date: string | undefined, lang: Lang): string {
  return date ? formatRecordDate(localizeArtifactDate(date, lang), lang) : '';
}

function calloutDetail(callout: ArtifactCallout, lang: Lang): string {
  const alt = callout as ArtifactCallout & {
    description?: string;
    descriptionNl?: string;
    descriptionEn?: string;
  };
  return pickLang(
    lang,
    callout.detailNl || alt.descriptionNl,
    callout.detailEn || alt.descriptionEn,
    callout.detail || alt.description,
  );
}

function normalizeComparableText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .trim();
}

/** Returns true only when `parsedText` adds real transcription content beyond `summary`. */
function isDistinctTranscription(parsedText: string | undefined, summary: string | undefined): boolean {
  const pt = (parsedText || '').trim();
  if (!pt) return false;
  const sum = (summary || '').trim();
  if (!sum) return true;
  const nPt = normalizeComparableText(pt);
  const nSum = normalizeComparableText(sum);
  if (!nPt) return false;
  if (nPt === nSum) return false;
  if (nSum.length > 24 && (nPt.includes(nSum) || nSum.includes(nPt))) {
    const ratio = Math.max(nPt.length, nSum.length) / Math.max(1, Math.min(nPt.length, nSum.length));
    if (ratio < 1.15) return false;
  }
  return true;
}

export const ArtifactLightbox: React.FC<ArtifactLightboxProps> = ({
  artifact,
  allArtifacts,
  archiveArtifacts,
  peopleById,
  onClose,
  onSelectArtifact,
  onEnsureArtifactText,
  onSelectPerson,
}) => {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [activeCallout, setActiveCallout] = useState<ArtifactCallout | null>(() => {
    const c = new URLSearchParams(window.location.search).get('callout');
    if (c !== null && (artifact.callouts ?? [])[Number(c)]) return (artifact.callouts ?? [])[Number(c)];
    return null;
  });
  const { lang: appLang, t } = useLanguage();
  const [lang, setLang] = useState<'en' | 'nl'>(appLang);
  useEffect(() => setLang(appLang), [appLang]);
  const [fullTextMode, setFullTextMode] = useState(false);
  const [showSidebar, setShowSidebar] = useState(isDesktopViewport);
  const dialogRef = React.useRef<HTMLDivElement>(null);
  const prevArtifactIdRef = React.useRef<string>(artifact.id);
  const imageRef = React.useRef<HTMLImageElement | null>(null);
  const filmstripRef = React.useRef<HTMLDivElement | null>(null);
  const touchStartRef = React.useRef<{ x: number; y: number; t: number; panX: number; panY: number } | null>(null);
  const pinchRef = React.useRef<{ dist: number; zoom: number } | null>(null);
  const suppressClickUntilRef = React.useRef<number>(0);
  const sheetTouchYRef = React.useRef<number | null>(null);

  const currentIdx = useMemo(
    () => allArtifacts.findIndex((a) => a.id === artifact.id),
    [allArtifacts, artifact.id]
  );

  const pendingId = artifact.hasParsedText && !artifact.parsedTextLoaded ? artifact.id : null;
  const { pending, failed, retry } = useDeferredDetail(pendingId, onEnsureArtifactText);
  const prev = allArtifacts[currentIdx - 1];
  const next = currentIdx >= 0 ? allArtifacts[currentIdx + 1] : undefined;
  const prevId = prev?.hasParsedText && !prev.parsedTextLoaded ? prev.id : null;
  const nextId = next?.hasParsedText && !next.parsedTextLoaded ? next.id : null;
  useEffect(() => {
    if (!canPrefetch()) return;
    for (const id of [prevId, nextId]) {
      if (id) void onEnsureArtifactText?.(id).catch(() => {});
    }
  }, [prevId, nextId, onEnsureArtifactText]);

  // Reset pan/zoom/callout ONLY when switching to a different artifact
  useEffect(() => {
    if (prevArtifactIdRef.current !== artifact.id) {
      prevArtifactIdRef.current = artifact.id;
      setZoom(1);
      setPan({ x: 0, y: 0 });
      setActiveCallout(null);
      setFullTextMode(false);
    }
  }, [artifact.id]);

  useEffect(() => {
    const opener = document.activeElement;
    dialogRef.current?.focus({ preventScroll: true });
    return () => {
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, []);

  // Keyboard navigation
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!['Escape', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      const top = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
      if (top && !dialogRef.current?.contains(top)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape') {
        if (e.repeat) return;
        if (fullTextMode && showSidebar) setFullTextMode(false);
        else if (showSidebar && !isDesktopViewport()) setShowSidebar(false);
        else onClose();
      }
      if (e.key === 'ArrowLeft' && currentIdx > 0) onSelectArtifact(allArtifacts[currentIdx - 1].id);
      if (e.key === 'ArrowRight' && currentIdx < allArtifacts.length - 1)
        onSelectArtifact(allArtifacts[currentIdx + 1].id);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, currentIdx, allArtifacts, onSelectArtifact, fullTextMode, showSidebar]);

  // Keep the active thumbnail centered whenever the filmstrip overflows
  useEffect(() => {
    const strip = filmstripRef.current;
    const active = strip?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!strip || !active) return;
    strip.scrollLeft = active.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2;
  }, [currentIdx]);

  const filmstrip = useMemo(() => {
    const start = Math.max(
      0,
      Math.min(currentIdx - Math.floor(FILMSTRIP_SIZE / 2), allArtifacts.length - FILMSTRIP_SIZE)
    );
    return allArtifacts.slice(start, start + FILMSTRIP_SIZE);
  }, [allArtifacts, currentIdx]);

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const zoomBy = (delta: number) => {
    setZoom((z) => {
      const next = clampZoom(z + delta);
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  };

  // Touch: swipe browses at rest, one finger pans when zoomed, two fingers pinch
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length >= 2) {
      touchStartRef.current = null;
      pinchRef.current = { dist: touchDistance(e.touches), zoom };
      suppressClickUntilRef.current = Date.now() + 450;
      setIsDragging(true);
      return;
    }
    const { clientX, clientY } = e.touches[0];
    touchStartRef.current = { x: clientX, y: clientY, t: Date.now(), panX: pan.x, panY: pan.y };
    if (zoom > 1.05) setIsDragging(true);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (pinchRef.current && e.touches.length >= 2) {
      const next = clampZoom((pinchRef.current.zoom * touchDistance(e.touches)) / pinchRef.current.dist);
      setZoom(next);
      if (next <= 1) setPan({ x: 0, y: 0 });
      suppressClickUntilRef.current = Date.now() + 450;
      return;
    }
    const start = touchStartRef.current;
    if (!start) return;
    const { clientX, clientY } = e.touches[0];
    if (Math.hypot(clientX - start.x, clientY - start.y) > 10) {
      suppressClickUntilRef.current = Date.now() + 450;
    }
    if (zoom <= 1.05) return;
    setPan({ x: start.panX + clientX - start.x, y: start.panY + clientY - start.y });
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    setIsDragging(false);
    if (pinchRef.current) {
      if (e.touches.length < 2) pinchRef.current = null;
      if (zoom <= 1.05) resetView();
      suppressClickUntilRef.current = Date.now() + 450;
      return;
    }
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || zoom > 1.05) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    const isSwipe = Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2;
    // A long hold that drifts is not a swipe
    if (!isSwipe || Date.now() - start.t > 1500) return;
    suppressClickUntilRef.current = Date.now() + 450;
    const target = allArtifacts[currentIdx + (dx < 0 ? 1 : -1)];
    if (target) onSelectArtifact(target.id);
  };

  const handleTouchCancel = () => {
    touchStartRef.current = null;
    pinchRef.current = null;
    setIsDragging(false);
  };

  const focusCallout = (c: ArtifactCallout) => {
    if (activeCallout === c) {
      setActiveCallout(null);
      resetView();
      return;
    }
    setActiveCallout(c);
    // The mobile sheet would cover the highlight it points to
    if (!isDesktopViewport()) setShowSidebar(false);
    // Zoom smoothly toward the callout region
    const targetZoom = Math.min(3.2, Math.max(1.85, 75 / Math.max(c.box.w, c.box.h)));
    const cx = c.box.x + c.box.w / 2; // 0..100
    const cy = c.box.y + c.box.h / 2;
    setZoom(targetZoom);
    // Center the region, based on the rendered scan size at this viewport
    setPan({
      x: ((50 - cx) / 100) * (imageRef.current?.offsetWidth ?? 420) * targetZoom,
      y: ((50 - cy) / 100) * (imageRef.current?.offsetHeight ?? 520) * targetZoom,
    });
  };

  const comparePool = archiveArtifacts ?? allArtifacts;
  const compareArtifacts = useMemo(
    () =>
      (artifact.compareIds ?? [])
        .map((id) => comparePool.find((a) => a.id === id))
        .filter((a): a is Artifact => !!a),
    [artifact.compareIds, comparePool]
  );

  const linkedPeople = useMemo(
    () =>
      (artifact.linkedPersonIds ?? [])
        .map((id) => peopleById.get(id))
        .filter((p): p is Person => !!p),
    [artifact.linkedPersonIds, peopleById]
  );

  const summaryText = pickLang(lang, artifact.summaryNl, artifact.summaryEn, artifact.summary);
  const familyRelevance = pickLang(
    lang,
    artifact.familyRelevanceNl || artifact.relevanceNl,
    artifact.familyRelevanceEn || artifact.relevanceEn,
    '',
  );
  // Compare each language independently. One translation can repeat its summary.
  const texts = useMemo(() => {
    const nl = pickLang('nl', artifact.summaryNl, artifact.summaryEn, artifact.summary);
    const en = pickLang('en', artifact.summaryNl, artifact.summaryEn, artifact.summary);
    return {
      nl: isDistinctTranscription(artifact.parsedTextNl, nl) ? artifact.parsedTextNl : '',
      en: isDistinctTranscription(artifact.parsedTextEn, en) ? artifact.parsedTextEn : '',
      original: [artifact.parsedText, artifact.ocrText].find(
        (text) => isDistinctTranscription(text, nl) && isDistinctTranscription(text, en),
      ),
    };
  }, [artifact]);
  const parsedText = texts[lang] || texts.nl || texts.en || texts.original;
  const effectiveFullTextMode = fullTextMode && !!parsedText;
  const languageSwitch = texts.nl && texts.en ? (
    <div className="flex rounded-full bg-[#242320] p-0.5 text-[11px]">
      {(['nl', 'en'] as const).map((code) => (
        <button
          key={code}
          onClick={() => setLang(code)}
          aria-pressed={lang === code}
          className={`min-h-10 max-sm:min-w-10 rounded-full px-2.5 transition sm:min-h-0 sm:py-0.5 ${lang === code ? 'bg-[#3A3833] text-white' : 'text-[#9A958A] hover:text-white'}`}
        >
          {code === 'nl' ? 'Nederlands' : 'English'}
        </button>
      ))}
    </div>
  ) : (
    <span className="text-[11px] text-[#9A958A]">{texts.nl ? 'Nederlands' : texts.en ? 'English' : ''}</span>
  );
  const originalSourceUrl = safeExternalUrl(artifact.sourceUrl);
  const localCopyUrl = safeLocalPath(artifact.archivedCopyUrl);

  // Shared by the desktop sidebar and the mobile bottom sheet
  const inspectorContent = !effectiveFullTextMode ? (
    <div className="min-h-0 flex-auto space-y-5 overflow-y-auto overscroll-contain px-5 sm:px-6">
      <div>
        <div className="text-[11px] font-medium text-[#9A958A]">
          {translateArtifactCategory(artifact.category, lang)} · {formatArtifactDate(artifact.date, lang)}
        </div>
        <h2 className="mt-1 font-serif-editorial text-2xl font-normal text-[#F7F4EC]">
          {pickLang(lang, artifact.titleNl, artifact.titleEn, artifact.title)}
        </h2>
        {summaryText && (
          <p className="mt-2.5 text-[12px] leading-relaxed text-[#C8C3B8]">
            {summaryText}
          </p>
        )}
      </div>

      {/* Prominent Warm Editorial Family Relevance Callout */}
      {familyRelevance && (
        <div className="rounded-xl border border-[#E5C97B]/25 bg-gradient-to-br from-[#27231B] to-[#1D1B17] px-4 py-3.5 shadow-[inset_0_1px_0_rgba(245,232,192,0.06)]">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-[#E5C97B] uppercase">
            <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{lang === 'nl' ? 'Relevantie voor de familie' : 'Family relevance'}</span>
          </div>
          <p className="mt-1.5 font-serif-editorial text-[14px] leading-[1.6] text-[#F1ECE0]">
            {familyRelevance}
          </p>
        </div>
      )}

      {/* Active callout explanation */}
      {activeCallout && (
        <div className="rounded-xl border border-[#E5C97B]/40 bg-[#292519] p-3 text-[12px] text-[#F5E8C0]">
          <div className="font-semibold text-[#F6D986]">{localizeCalloutLabel(activeCallout, lang)}</div>
          <p className="mt-1 leading-relaxed text-[#E7DCB8]">
            {calloutDetail(activeCallout, lang)}
          </p>
        </div>
      )}

      {/* Interactive Callout Highlight Buttons */}
      {(artifact.callouts ?? []).length > 0 && (
        <div className="space-y-1.5">
          {(artifact.callouts ?? []).map((c, index) => {
            const active = activeCallout === c;
            const calloutTitle = localizeCalloutLabel(c, lang);
            return (
              <button
                key={c.id ?? index}
                aria-pressed={active}
                onClick={() => focusCallout(c)}
                className={`flex max-sm:min-h-10 w-full items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-left text-[12px] transition ${
                  active
                    ? 'bg-[#363228] text-[#F6E3A6] ring-1 ring-[#E5C97B]/50'
                    : 'bg-[#22211E] text-[#DEDAD0] hover:bg-[#2B2926]'
                }`}
              >
                <Crosshair className="h-3.5 w-3.5 shrink-0 text-[#B4AD9E]" />
                <span className="truncate font-medium">{calloutTitle}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Compare Related Artifacts */}
      {compareArtifacts.length > 0 && (
        <div className="space-y-1.5">
          {compareArtifacts.map((comp) => (
            <button
              key={comp.id}
              onClick={() => {
                if (!isDesktopViewport()) setShowSidebar(false);
                onSelectArtifact(comp.id);
              }}
              className="flex max-sm:min-h-10 w-full items-center gap-2.5 rounded-xl bg-[#22211E] px-3.5 py-2.5 text-left text-[12px] text-[#DEDAD0] transition hover:bg-[#2B2926]"
            >
              <Columns2 className="h-3.5 w-3.5 shrink-0 text-[#8F8A80]" />
              <span className="truncate">
                <span className="text-[#8F8A80]">{t('Vergelijk · ', 'Compare · ')}</span>
                {pickLang(lang, comp.titleNl, comp.titleEn, comp.title)}
              </span>
            </button>
          ))}
        </div>
      )}

      {(parsedText || pending || failed) && (
        <div className="border-t border-white/10 pt-4">
          <div className="flex min-h-11 items-center justify-between gap-2 sm:min-h-7">
            <span className="text-[12px] font-medium text-[#9A958A]">{t('Transcriptie', 'Parsed text')}</span>
            {parsedText && languageSwitch}
          </div>
          {parsedText ? (
            <>
              <p className="mt-2.5 line-clamp-5 min-h-[6.25rem] text-[12px] leading-relaxed whitespace-pre-line text-[#D8D4CA]">
                {parsedText}
              </p>
              <button
                onClick={() => setFullTextMode(true)}
                className="mt-2 inline-flex h-10 items-center text-[12px] font-medium text-[#F2EFE8] underline underline-offset-4 hover:text-[#E5C97B] sm:h-6"
              >
                {t('Lees volledige transcriptie', 'Read full transcription')}
              </button>
            </>
          ) : failed ? (
            <>
              <p role="status" className="mt-2.5 min-h-[6.25rem] text-[12px] text-[#D8D4CA]">
                {t('De transcriptie kon niet worden geladen.', 'The transcription could not be loaded.')}
              </p>
              <button
                onClick={retry}
                className="mt-2 inline-flex h-10 items-center text-[12px] text-[#F2EFE8] underline underline-offset-4 hover:text-[#E5C97B] sm:h-6"
              >
                {t('Opnieuw proberen', 'Try again')}
              </button>
            </>
          ) : (
            <div role="status" className="mt-2.5 motion-safe:animate-pulse">
              <span className="sr-only">{t('Transcriptie laden…', 'Loading transcription…')}</span>
              <div aria-hidden="true" className="flex h-[6.25rem] flex-col justify-around">
                {['w-full', 'w-5/6', 'w-11/12', 'w-full', 'w-2/3'].map((width, i) => (
                  <div key={i} className={`h-2 rounded-full bg-[#36332E] ${width}`} />
                ))}
              </div>
              <div className="mt-2 flex h-10 items-center sm:h-6">
                <div className="h-2 w-36 rounded-full bg-[#443F34]" />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Source */}
      <div className="border-t border-white/10 pt-4">
        <div className="text-[11px] font-medium text-[#8F8A80]">{t('Bron', 'Source')}</div>
        <div className="mt-1 text-[12px] leading-relaxed text-[#D8D4CA]">{artifact.archiveSource}</div>
        {(originalSourceUrl || localCopyUrl) && (
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2.5">
            {originalSourceUrl && (
              <a
                href={originalSourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex max-sm:min-h-10 items-center gap-1.5 rounded-full bg-[#F2EFE8] px-3.5 py-2 text-[12px] font-medium text-[#171614] transition hover:bg-white focus-visible:ring-2 focus-visible:ring-[#E5C97B] focus-visible:outline-none"
              >
                {t('Originele bron bekijken', 'View original source')}
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            )}
            {localCopyUrl && (
              <a
                href={localCopyUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex max-sm:min-h-10 items-center gap-1.5 rounded-sm text-[12px] text-[#C8C3B8] underline decoration-white/25 underline-offset-4 transition hover:text-white hover:decoration-white/60 focus-visible:ring-2 focus-visible:ring-[#E5C97B] focus-visible:outline-none"
              >
                <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                {t('Lokale archiefkopie', 'Local archive copy')}
              </a>
            )}
          </div>
        )}
      </div>

      {/* Linked People */}
      {linkedPeople.length > 0 && (
        <div className="border-t border-white/10 pt-4">
          <div className="flex items-center justify-between">
            <span className="font-serif-editorial text-lg text-[#F2EFE8]">
              {t('Gekoppelde personen', 'Linked people')}
            </span>
            <span className="inline-flex items-center gap-1 text-[12px] text-[#8F8A80]">
              <Users className="h-3 w-3" /> {linkedPeople.length}
            </span>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {linkedPeople.map((p) => (
              <button
                key={p.id}
                onClick={() => {
                  onClose();
                  onSelectPerson(p.id);
                }}
                className="inline-flex max-sm:min-h-10 max-w-full items-center gap-2 rounded-full bg-[#242320] py-1 pr-3 pl-1 text-[12px] text-[#EAE6DC] transition hover:bg-[#33312C]"
              >
                {/* Light backing keeps the dark initials legible on this panel */}
                <span className="shrink-0 rounded-full bg-[#F2EFE8]">
                  <PersonAvatar
                    person={p}
                    className="h-6 w-6 ring-1 ring-white/10"
                    textClassName="text-[9px] font-semibold"
                  />
                </span>
                <span className="truncate whitespace-nowrap">{personName(p, lang)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  ) : (
    /* Full Parsed Text Slide-In View */
    <div className="flex min-h-0 flex-auto flex-col overflow-hidden px-5 sm:px-6">
      <button
        onClick={() => setFullTextMode(false)}
        className="mb-3 inline-flex max-sm:min-h-10 items-center gap-1.5 text-[12px] text-[#A39E93] hover:text-white"
      >
        <ChevronLeft className="h-3.5 w-3.5" /> {t('Terug naar archiefstuk', 'Back to artifact')}
      </button>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-serif-editorial text-2xl text-[#F7F4EC]">{t('Transcriptie', 'Parsed text')}</h3>
        {languageSwitch}
      </div>
      <div className="min-h-0 flex-auto overflow-y-auto overscroll-contain pr-2 text-[12px] leading-relaxed whitespace-pre-line text-[#E3DFD6]">
        {parsedText}
      </div>
    </div>
  );

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={pickLang(lang, artifact.titleNl, artifact.titleEn, artifact.title)}
      className="fixed inset-0 z-50 flex bg-[#0D0D0C] text-[#F2EFE8] select-none"
    >
      {/* Top Bar Counter & Controls */}
      <div className="pointer-events-none fixed top-4 right-4 left-4 z-20 flex items-center justify-between sm:top-5 sm:right-6 sm:left-6">
        <div className="pointer-events-auto rounded-full bg-[#0D0D0C]/75 px-2.5 py-1 font-mono text-[12px] tracking-wider whitespace-nowrap text-[#9A958A]">
          {String(currentIdx + 1).padStart(4, '0')} &nbsp;/&nbsp; {String(allArtifacts.length).padStart(4, '0')}
        </div>
        <div className="pointer-events-auto flex items-center gap-2">
          <a
            href={artifact.imageUrl}
            target="_blank"
            rel="noreferrer"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-[#1E1D1B] text-[#CFCBC2] transition hover:bg-[#2C2A27] hover:text-white sm:h-9 sm:w-9"
            title={t('Open volledige scan in nieuw tabblad', 'Open full scan in new tab')}
            aria-label={t('Open volledige scan in nieuw tabblad', 'Open full scan in new tab')}
          >
            <ArrowUpRight className="h-4 w-4" />
          </a>
          <button
            onClick={() => setShowSidebar((v) => !v)}
            className={`flex h-10 w-10 items-center justify-center rounded-full transition sm:h-9 sm:w-9 ${
              showSidebar ? 'bg-[#F2EFE8] text-[#141311]' : 'bg-[#1E1D1B] text-[#CFCBC2] hover:bg-[#2C2A27]'
            }`}
            title={t('Details tonen of verbergen', 'Toggle details panel')}
            aria-label={t('Details tonen of verbergen', 'Toggle details panel')}
            aria-expanded={showSidebar}
          >
            <Info className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-[#1E1D1B] text-[#CFCBC2] transition hover:bg-[#2C2A27] hover:text-white sm:h-9 sm:w-9"
            title={t('Sluiten', 'Close')}
            aria-label={t('Sluiten', 'Close')}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Main Document Canvas */}
      <div
        className="relative flex min-w-0 flex-1 touch-none flex-col overflow-hidden"
        onWheel={(e) => {
          e.preventDefault();
          zoomBy(e.deltaY < 0 ? 0.25 : -0.25);
        }}
        onMouseDown={(e) => {
          if (zoom <= 1) return;
          setIsDragging(true);
          setDragStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
        }}
        onMouseMove={(e) => {
          if (!isDragging) return;
          suppressClickUntilRef.current = Date.now() + 250;
          setPan({ x: e.clientX - dragStart.x, y: e.clientY - dragStart.y });
        }}
        onMouseUp={() => setIsDragging(false)}
        onMouseLeave={() => setIsDragging(false)}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchCancel}
      >
        {/* Prev / Next Arrows: beside the zoom pill on phones, so they never cover the scan */}
        {currentIdx > 0 && (
          <button
            onClick={() => onSelectArtifact(allArtifacts[currentIdx - 1].id)}
            className="absolute bottom-[calc(1rem+env(safe-area-inset-bottom,0px))] left-4 z-20 flex h-10 w-10 sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-[#F2EFE8] ring-1 ring-white/15 backdrop-blur-md transition hover:bg-black/75 hover:text-white sm:left-5 sm:h-11 sm:w-11"
            title={t('Vorige', 'Previous')}
            aria-label={t('Vorige', 'Previous')}
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}
        {currentIdx < allArtifacts.length - 1 && (
          <button
            onClick={() => onSelectArtifact(allArtifacts[currentIdx + 1].id)}
            className="absolute bottom-[calc(1rem+env(safe-area-inset-bottom,0px))] right-4 z-20 flex h-10 w-10 sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-[#F2EFE8] ring-1 ring-white/15 backdrop-blur-md transition hover:bg-black/75 hover:text-white sm:right-5 sm:h-11 sm:w-11"
            title={t('Volgende', 'Next')}
            aria-label={t('Volgende', 'Next')}
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}

        {/* Stage: a size container, so the scan always fits the space left by the caption */}
        <div
          className="min-h-0 w-full flex-1 px-4 pt-18 pb-3 sm:px-18"
          onClick={(event) => {
            // Only empty stage space is a backdrop, never the scan, controls or a pan/swipe.
            if (event.target === event.currentTarget && Date.now() >= suppressClickUntilRef.current) onClose();
          }}
        >
          <div className="pointer-events-none flex h-full w-full items-center justify-center [container-type:size]">
            {/* Zoomable Scan Container */}
            <div
              className={`pointer-events-auto relative shrink-0 transition-transform ${
                isDragging ? 'duration-0 cursor-grabbing' : 'duration-300 ease-out'
              } ${zoom > 1 ? 'cursor-grab' : 'cursor-zoom-in'}`}
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              }}
              onClick={() => {
                if (Date.now() < suppressClickUntilRef.current) return;
                if (zoom === 1) setZoom(2);
              }}
            >
              <img
                ref={imageRef}
                src={artifact.imageUrl}
                alt={pickLang(lang, artifact.titleNl, artifact.titleEn, artifact.title)}
                decoding="async"
                draggable={false}
                className="h-auto max-h-[100cqh] w-auto max-w-[100cqw] rounded-sm object-contain shadow-2xl"
              />
              {/* Highlighted Callout Box */}
              {activeCallout && (
                <div
                  className="pointer-events-none absolute rounded-sm border-2 border-[#E5C97B] bg-[#F3DC8C]/35 shadow-[0_0_24px_rgba(243,220,140,0.4)] transition-all duration-300"
                  style={{
                    left: `${activeCallout.box.x}%`,
                    top: `${activeCallout.box.y}%`,
                    width: `${activeCallout.box.w}%`,
                    height: `${activeCallout.box.h}%`,
                  }}
                />
              )}
            </div>
          </div>
        </div>

        {/* Bottom Filmstrip, Caption & Zoom Pill */}
        <div className="relative z-10 flex shrink-0 flex-col items-center gap-2.5 bg-[#0D0D0C]/95 px-4 pt-2 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] sm:px-14 sm:pb-5">
          {/* Callout explanation, for when the inspector is out of view */}
          {activeCallout && (
            <div
              className={`pointer-events-none absolute bottom-full left-1/2 mb-2 w-[min(32rem,calc(100%-2rem))] -translate-x-1/2 rounded-xl border border-[#E5C97B]/40 bg-[#292519]/95 px-3 py-2 text-[12px] ${
                showSidebar ? 'lg:hidden' : ''
              }`}
            >
              <div className="truncate font-semibold text-[#F6D986]">{localizeCalloutLabel(activeCallout, lang)}</div>
              <p className="mt-0.5 line-clamp-3 leading-relaxed text-[#E7DCB8]">
                {calloutDetail(activeCallout, lang)}
              </p>
            </div>
          )}

          {filmstrip.length > 1 && (
            <div
              ref={filmstripRef}
              className="relative hidden max-w-[min(560px,60vw)] items-center gap-1.5 overflow-x-auto px-1 py-1 [scrollbar-width:none] sm:[@media(min-height:560px)]:flex [&::-webkit-scrollbar]:hidden"
              onWheel={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
            >
              {filmstrip.map((a) => {
                const active = a.id === artifact.id;
                const title = pickLang(lang, a.titleNl, a.titleEn, a.title);
                return (
                  <button
                    key={a.id}
                    onClick={() => onSelectArtifact(a.id)}
                    className={`h-10 w-10 shrink-0 overflow-hidden rounded-md bg-[#1E1D1B] transition ${
                      active ? 'ring-2 ring-[#E5C97B]' : 'opacity-55 ring-1 ring-white/10 hover:opacity-100'
                    }`}
                    title={title}
                    aria-label={title}
                    aria-current={active ? 'true' : undefined}
                  >
                    <img
                      src={a.imageUrl}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      draggable={false}
                      className="h-full w-full object-cover"
                    />
                  </button>
                );
              })}
            </div>
          )}

          {/* Equal outer columns keep the caption optically centered beside the zoom pill */}
          <div className="flex w-full flex-col items-center gap-2.5 sm:grid sm:grid-cols-[8.5rem_minmax(0,1fr)_8.5rem] sm:items-end sm:gap-3">
            <div className="w-full min-w-0 text-center sm:col-start-2">
              <div className="line-clamp-2 font-serif-editorial text-base leading-snug italic text-[#F5F2EB] sm:text-lg">
                {pickLang(lang, artifact.titleNl, artifact.titleEn, artifact.title)}
              </div>
              <div className="mx-auto mt-0.5 max-w-xl truncate text-[11px] text-[#8F8A80]">
                {formatArtifactDate(artifact.date, lang)} · {artifact.archiveSource}
              </div>
            </div>
            <div className="flex items-center rounded-full bg-[#1A1917] p-0.5 text-[12px] text-[#CFCBC2] ring-1 ring-white/10 sm:justify-self-end">
              <button
                onClick={() => zoomBy(-0.35)}
                className="flex h-10 w-10 items-center justify-center rounded-full transition hover:text-white sm:h-8 sm:w-8"
                aria-label={t('Uitzoomen', 'Zoom out')}
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => {
                  resetView();
                  setActiveCallout(null);
                }}
                className="h-10 min-w-[44px] sm:h-8 text-center font-mono text-[11px] transition hover:text-white"
                title={t('Zoom herstellen', 'Reset zoom')}
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                onClick={() => zoomBy(0.35)}
                className="flex h-10 w-10 items-center justify-center rounded-full transition hover:text-white sm:h-8 sm:w-8"
                aria-label={t('Inzoomen', 'Zoom in')}
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {showSidebar && (
        <>
          {/* Desktop: Right Dark Archival Inspector Panel */}
          <aside className="hidden w-[390px] shrink-0 flex-col border-l border-white/10 bg-[#171614] pt-18 pb-6 lg:flex">
            {inspectorContent}
          </aside>

          {/* Mobile & tablet: bottom sheet over the scan */}
          <div
            className="fixed inset-0 z-[25] bg-black/60 transition-opacity duration-300 motion-reduce:transition-none lg:hidden starting:opacity-0"
            onClick={() => setShowSidebar(false)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-label={t('Details', 'Details')}
            className="fixed inset-x-0 bottom-0 z-30 flex max-h-[76dvh] flex-col rounded-t-3xl border-t border-white/15 bg-[#171614] pb-5 shadow-2xl transition-transform duration-300 ease-out motion-reduce:transition-none lg:hidden starting:translate-y-full"
          >
            <div
              className="shrink-0 touch-none px-5 pt-2.5 pb-3 sm:px-6"
              onTouchStart={(e) => {
                sheetTouchYRef.current = e.touches[0].clientY;
              }}
              onTouchEnd={(e) => {
                const startY = sheetTouchYRef.current;
                sheetTouchYRef.current = null;
                if (startY !== null && e.changedTouches[0].clientY - startY > 48) setShowSidebar(false);
              }}
            >
              <div className="mx-auto h-1 w-10 rounded-full bg-white/20" />
              <div className="mt-2 flex items-center justify-between">
                <span className="text-[12px] font-medium text-[#9A958A]">{t('Details', 'Details')}</span>
                <button
                  onClick={() => setShowSidebar(false)}
                  className="-mr-2 flex h-10 w-10 items-center justify-center rounded-full text-[#CFCBC2] transition hover:bg-[#2C2A27] hover:text-white"
                  aria-label={t('Sluiten', 'Close')}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            {inspectorContent}
          </div>
        </>
      )}
    </div>
  );
};
