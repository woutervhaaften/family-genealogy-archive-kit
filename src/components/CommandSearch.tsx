import { useArchiveConfig } from '../utils/archiveConfig';
import React, { useState, useMemo, useEffect, useRef, useDeferredValue } from 'react';
import { Search, User, FileText, MapPin, BookOpen, X } from 'lucide-react';
import { FamilyArchiveDataset, Person } from '../types/genealogy';
import { formatLifespanWithAge, getBranchColor, getInitials } from '../utils/treeLayout';
import { pickLang, translateArtifactCategory, useLanguage } from '../utils/i18n';
import { formatRecordDate, localizePlace, PersonAvatar, personName } from './PersonDrawer';
import { HoverPreviewCard } from './chat/HoverPreviewCard';
import { ArchiveLookupContext } from './chat/types';

interface CommandSearchProps {
  dataset: FamilyArchiveDataset;
  onClose: () => void;
  onSelectPerson: (id: string) => void;
  onOpenArtifact: (id: string) => void;
  onSelectPlace?: (id: string) => void;
  onSelectStory?: (id: string) => void;
  onJumpToTab: (tab: 'tree' | 'artifacts' | 'timeline' | 'places' | 'summary') => void;
}

const hasVerifiedPortrait = (p: Person) =>
  Boolean(p.portrait) && (!p.portraitProvenance || p.portraitProvenance.status === 'verified');

export const CommandSearch: React.FC<CommandSearchProps> = ({
  dataset,
  onClose,
  onSelectPerson,
  onOpenArtifact,
  onSelectPlace,
  onSelectStory,
  onJumpToTab,
}) => {
  const { lang, t } = useLanguage();
  const { branches } = useArchiveConfig();
  const [q, setQ] = useState('');
  const deferredQ = useDeferredValue(q);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const archiveLookup = useMemo<ArchiveLookupContext>(() => {
    const peopleById = new Map(dataset.people.map((p) => [p.id, p]));
    const artifactsById = new Map(dataset.artifacts.map((a) => [a.id, a]));
    const sourcesById = new Map(dataset.sources.map((s) => [s.id, s]));
    const pdfs = dataset.pdfDossiers ?? [];
    const pdfDossiersById = new Map(pdfs.map((d) => [d.id, d]));
    const pdfDossiersByUrl = new Map(pdfs.map((d) => [d.pdfUrl, d]));
    const artifactsByUrl = new Map<string, (typeof dataset.artifacts)[number]>();
    for (const a of dataset.artifacts) {
      if (a.sourceUrl) artifactsByUrl.set(a.sourceUrl, a);
      if (a.archivedCopyUrl) artifactsByUrl.set(a.archivedCopyUrl, a);
    }
    return {
      peopleById,
      artifactsById,
      sourcesById,
      pdfDossiersById,
      pdfDossiersByUrl,
      artifactsByUrl,
    };
  }, [dataset]);

  // Precompute normalized search strings once per dataset/language when CommandSearch opens.
  const searchIndex = useMemo(() => {
    const people = dataset.people.map((p) => ({
      item: p,
      text: `${p.displayName} ${p.maidenName || ''} ${p.birthPlace || ''} ${p.deathPlace || ''} ${p.occupation || ''} ${p.occupationNl || ''} ${p.birthYear || ''} ${p.bio} ${p.bioNl || ''}`.toLowerCase(),
    }));
    const artifacts = dataset.artifacts.map((a) => ({
      item: a,
      text: `${a.title} ${a.titleNl || ''} ${a.titleEn || ''} ${a.date} ${formatRecordDate(a.date, lang)} ${a.summary} ${a.summaryNl || ''} ${a.archiveSource}`.toLowerCase(),
    }));
    const places = dataset.places.map((pl) => ({
      item: pl,
      text: `${pl.name} ${pl.nameNl || ''} ${pl.region} ${pl.country}`.toLowerCase(),
    }));
    const stories = dataset.stories.map((s) => ({
      item: s,
      text: `${s.title} ${s.titleNl || ''} ${s.summary} ${s.summaryNl || ''} ${s.yearLabel}`.toLowerCase(),
    }));
    const defaultPeople: Person[] = [];
    for (let i = 0; i < dataset.people.length && defaultPeople.length < 6; i += 1) {
      const p = dataset.people[i]!;
      if (p.bio.length > 40) defaultPeople.push(p);
    }
    return {
      people,
      artifacts,
      places,
      stories,
      defaultResults: {
        people: defaultPeople,
        artifacts: dataset.artifacts.slice(0, 4),
        places: dataset.places.slice(0, 4),
        stories: dataset.stories.slice(0, 3),
      },
    };
  }, [dataset, lang]);

  const results = useMemo(() => {
    const term = deferredQ.trim().toLowerCase();
    if (!term) return searchIndex.defaultResults;

    const people: Person[] = [];
    for (let i = 0; i < searchIndex.people.length && people.length < 10; i += 1) {
      const entry = searchIndex.people[i]!;
      if (entry.text.includes(term)) people.push(entry.item);
    }
    const artifacts: typeof dataset.artifacts = [];
    for (let i = 0; i < searchIndex.artifacts.length && artifacts.length < 6; i += 1) {
      const entry = searchIndex.artifacts[i]!;
      if (entry.text.includes(term)) artifacts.push(entry.item);
    }
    const places: typeof dataset.places = [];
    for (let i = 0; i < searchIndex.places.length && places.length < 5; i += 1) {
      const entry = searchIndex.places[i]!;
      if (entry.text.includes(term)) places.push(entry.item);
    }
    const stories: typeof dataset.stories = [];
    for (let i = 0; i < searchIndex.stories.length && stories.length < 5; i += 1) {
      const entry = searchIndex.stories[i]!;
      if (entry.text.includes(term)) stories.push(entry.item);
    }
    return { people, artifacts, places, stories };
  }, [deferredQ, searchIndex, dataset]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/25 p-3 pt-[8vh] backdrop-blur-[2px] sm:p-6 sm:pt-[12vh]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('Zoeken in het archief', 'Search the archive')}
        className="pill-shadow flex max-h-[80dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-[#ECE8DF] py-2 pr-2 pl-4 sm:py-2.5">
          <Search className="h-4 w-4 shrink-0 text-[#8C867B]" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('Zoek personen, jaartallen, plaatsen en bronnen…', 'Search people, dates, places and sources…')}
            className="min-w-0 flex-1 bg-transparent py-1.5 text-base text-ellipsis text-[#1C1A17] placeholder:text-[#9A958A] focus:outline-none sm:text-[14px]"
          />
          <button
            onClick={onClose}
            aria-label={t('Sluiten', 'Close')}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#8C867B] hover:bg-[#F2F0E9] hover:text-[#1C1A17] sm:h-8 sm:w-8"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto overscroll-contain p-2.5 pt-4 sm:p-4">
          {results.people.length > 0 && (
            <div>
              <div className="mb-1.5 flex items-center gap-1.5 px-2 text-[11px] font-semibold tracking-wider text-[#8C867B] uppercase">
                <User className="h-3 w-3" /> {t('Personen', 'People')} ({results.people.length})
              </div>
              <div className="space-y-0.5">
                {results.people.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => {
                      onSelectPerson(p.id);
                      onClose();
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-2.5 py-3 text-left transition hover:bg-[#F6F4EE] sm:py-2.5"
                  >
                    {hasVerifiedPortrait(p) ? (
                      <PersonAvatar
                        person={p}
                        className="h-8 w-8 ring-1 ring-[#E6E2D8]"
                        textClassName="text-[11px] font-semibold"
                      />
                    ) : (
                      <span
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-[#2A2722]"
                        style={{ backgroundColor: `${getBranchColor(p.branch, branches)}38` }}
                      >
                        {getInitials(p.displayName)}
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12px] font-medium text-[#1C1A17]">
                        {personName(p, lang)}
                      </div>
                      <div className="truncate text-[11px] text-[#7B756A]">
                        {[
                          formatLifespanWithAge(p, lang),
                          localizePlace(p.birthPlace, lang),
                          pickLang(lang, p.occupationNl, p.occupationEn, p.occupation),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {results.artifacts.length > 0 && (
            <div>
              <div className="mb-1.5 flex items-center gap-1.5 px-2 text-[11px] font-semibold tracking-wider text-[#8C867B] uppercase">
                <FileText className="h-3 w-3" /> {t('Archiefstukken', 'Primary Artifacts')}
              </div>
              <div className="space-y-0.5">
                {results.artifacts.map((art) => {
                  const title = pickLang(lang, art.titleNl, art.titleEn, art.title);
                  const localizedDate = art.date ? formatRecordDate(art.date, lang) : art.year ? String(art.year) : '';
                  const openArt = () => {
                    onOpenArtifact(art.id);
                    onClose();
                  };
                  return (
                    <HoverPreviewCard
                      key={art.id}
                      target={{
                        kind: 'artifact',
                        id: art.id,
                        artifactId: art.id,
                        title,
                        year: localizedDate || art.year,
                        repository: art.archiveSource,
                        summary: pickLang(lang, art.summaryNl, art.summaryEn, art.summary),
                        imageUrl: art.imageUrl,
                        archivedCopyUrl: art.archivedCopyUrl,
                        url: art.sourceUrl,
                      }}
                      archive={archiveLookup}
                      lang={lang}
                      onActivate={openArt}
                      className="block w-full"
                    >
                      <button
                        onClick={openArt}
                        className="flex w-full items-center gap-3 rounded-xl px-2.5 py-3 text-left transition hover:bg-[#F6F4EE] sm:py-2.5"
                      >
                        <img
                          src={art.imageUrl}
                          alt={title}
                          loading="lazy"
                          decoding="async"
                          className="h-8 w-8 shrink-0 rounded object-cover ring-1 ring-[#E6E2D8]"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[12px] font-medium text-[#1C1A17]">
                            {title}
                          </div>
                          <div className="truncate text-[11px] text-[#7B756A]">
                            {[localizedDate, translateArtifactCategory(art.category, lang)]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        </div>
                      </button>
                    </HoverPreviewCard>
                  );
                })}
              </div>
            </div>
          )}

          {results.places.length > 0 && (
            <div>
              <div className="mb-1.5 flex items-center gap-1.5 px-2 text-[11px] font-semibold tracking-wider text-[#8C867B] uppercase">
                <MapPin className="h-3 w-3" /> {t('Plaatsen', 'Places')}
              </div>
              <div className="flex flex-wrap gap-1.5 px-2">
                {results.places.map((pl) => (
                  <button
                    key={pl.id}
                    onClick={() => {
                      if (onSelectPlace) onSelectPlace(pl.id);
                      else onJumpToTab('places');
                      onClose();
                    }}
                    className="inline-flex max-w-full items-center gap-1 rounded-full bg-[#F4F2EC] px-3 py-2 text-[12px] whitespace-nowrap text-[#2A2722] hover:bg-[#EAE6DC] sm:py-1"
                  >
                    <span className="truncate">{pickLang(lang, pl.nameNl, pl.nameEn, pl.name)}</span>
                    <span className="shrink-0 text-[#8C867B]">({pl.yearMin}–{pl.yearMax})</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {results.stories.length > 0 && (
            <div>
              <div className="mb-1.5 flex items-center gap-1.5 px-2 text-[11px] font-semibold tracking-wider text-[#8C867B] uppercase">
                <BookOpen className="h-3 w-3" /> {t('Verhalen', 'Stories')}
              </div>
              <div className="space-y-0.5">
                {results.stories.map((st) => (
                  <button
                    key={st.id}
                    onClick={() => {
                      if (onSelectStory) onSelectStory(st.id);
                      else onJumpToTab('timeline');
                      onClose();
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-2.5 py-3 text-left transition hover:bg-[#F6F4EE] sm:py-2.5"
                  >
                    <span className="max-w-[40%] shrink-0 truncate font-serif-editorial text-[14px] text-[#7B756A]">
                      {formatRecordDate(st.yearLabel, lang)}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-[#1C1A17]">
                      {pickLang(lang, st.titleNl, st.titleEn, st.title)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
