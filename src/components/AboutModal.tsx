import { useArchiveConfig } from '../utils/archiveConfig';
import React, { useEffect } from 'react';
import { X, ShieldCheck, BookOpen, HelpCircle, Library } from 'lucide-react';
import { FamilyArchiveDataset } from '../types/genealogy';
import { getPublishedCollection } from './SummaryView';
import { getConfidenceCategory } from '../utils/treeLayout';
import { pickLang, useLanguage } from '../utils/i18n';

interface AboutModalProps {
  dataset: FamilyArchiveDataset;
  onClose: () => void;
}

export const AboutModal: React.FC<AboutModalProps> = ({ dataset, onClose }) => {
  const { lang, t } = useLanguage();
  const { site } = useArchiveConfig();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const { stats, validationSummary } = dataset.meta;
  const num = (n: number) => n.toLocaleString(lang === 'nl' ? 'nl-NL' : 'en-GB');
  const collection = getPublishedCollection(dataset.sources);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-3 backdrop-blur-[2px] sm:p-6"
      onClick={onClose}
    >
      <div
        className="pill-shadow max-h-[90dvh] w-full max-w-2xl overflow-x-hidden overflow-y-auto overscroll-contain rounded-2xl bg-[#FAF9F5]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-2 border-b border-[#E8E5DC] bg-white px-4 py-4 sm:px-6 sm:py-5">
          <div className="flex min-w-0 items-center gap-3 sm:gap-4">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full font-serif text-lg text-white" style={{ backgroundColor: site.theme.accent }}>
              {site.monogram}
            </span>
            <div className="min-w-0">
              <h2 className="font-serif-editorial text-xl leading-tight text-[#1C1A17] sm:text-2xl">
                {t(site.titleNl, site.titleEn)}
              </h2>
              <p className="mt-0.5 text-xs text-[#6B665D]">
                {t(site.subtitleNl, site.subtitleEn)}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label={t('Sluiten', 'Close')}
            className="-mt-1.5 -mr-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#6B665D] hover:bg-[#F2F0E9] hover:text-[#1C1A17] sm:h-8 sm:w-8"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-4 py-4 text-xs leading-relaxed break-words text-[#4C4840] sm:space-y-6 sm:px-6 sm:py-5">
          {/* Stats Strip */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
            {[
              [t('Personen', 'People'), num(stats.totalPeople)],
              [t('Tijdspanne', 'Time span'), `${stats.earliestYear}–${stats.latestYear}`],
              [t('Generaties', 'Generations'), stats.maxGenerations],
              [t('Archiefstukken', 'Artifacts'), stats.totalArtifacts],
            ].map(([label, val]) => (
              <div key={String(label)} className="rounded-xl border border-[#E8E5DC] bg-white px-2 py-3 text-center">
                <div className="font-serif-editorial text-xl whitespace-nowrap text-[#1C1A17] sm:text-2xl">{val}</div>
                <div className="mt-0.5 truncate text-[10px] tracking-wider text-[#8C867B] uppercase">{label}</div>
              </div>
            ))}
          </div>

          {/* Confidence & Source Validation Summary */}
          {validationSummary && (() => {
            const overallConf = getConfidenceCategory(validationSummary.meanScore, lang);
            return (
            <div className="rounded-xl border border-[#DCEAE4] bg-[#F4FAF7] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-[#1C1A17]">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-[#2E6254]" />
                  {t('Zekerheid & bronvalidatie', 'Confidence & Source Validation')}
                </div>
                <span className="rounded-full bg-[#2E6254] px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap text-white">
                  {t('Zekerheid', 'Confidence')}: {overallConf.label}
                </span>
              </div>
              <p className="mt-2 text-[#3F534A]">
                {t(
                  'Elke persoon en verwantschap wordt ingedeeld op zekerheid (Zeer hoog, Hoog, Gemiddeld of Laag) op basis van originele brontypen (BS/DTB, kranten, familiearchief), onafhankelijke archiefbevestiging en biologisch-chronologische controles.',
                  'Every person and kinship link is classified into clear confidence levels (Very high, High, Medium, or Low) based on primary institutional records (civil/church registers, newspapers, family papers), independent corroboration, and biological-chronological checks.'
                )}
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
                <div className="rounded-lg bg-white/90 px-2.5 py-1.5 text-center">
                  <div className="font-semibold text-[#2E6254]">{num(validationSummary.tiers.primary_proven)}</div>
                  <div className="truncate text-[10px] text-[#6B665D]">{t('Zeer hoog', 'Very high')}</div>
                </div>
                <div className="rounded-lg bg-white/90 px-2.5 py-1.5 text-center">
                  <div className="font-semibold text-[#3B7A82]">{num(validationSummary.tiers.corroborated)}</div>
                  <div className="truncate text-[10px] text-[#6B665D]">{t('Hoog', 'High')}</div>
                </div>
                <div className="rounded-lg bg-white/90 px-2.5 py-1.5 text-center">
                  <div className="font-semibold text-[#7D5E2A]">{num(validationSummary.tiers.secondary_probable)}</div>
                  <div className="truncate text-[10px] text-[#6B665D]">{t('Gemiddeld', 'Medium')}</div>
                </div>
                <div className="rounded-lg bg-white/90 px-2.5 py-1.5 text-center">
                  <div className="font-semibold text-[#8C4E3C]">{num(validationSummary.tiers.needs_review)}</div>
                  <div className="truncate text-[10px] text-[#6B665D]">{t('Laag', 'Low')}</div>
                </div>
              </div>
            </div>
            );
          })()}

          {/* Primary Sources & Method */}
          <div className="rounded-xl border border-[#E8E5DC] bg-white p-4">
            <div className="flex items-center gap-2 font-semibold text-[#1C1A17]">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[#2E6254]" />
              {t('Bronnen en privacy', 'Sources and privacy')}
            </div>
            <p className="mt-2">
              {t('Bekijk bij elke persoon welke bronnen het verhaal ondersteunen. Deel gegevens van levende familieleden alleen met hun toestemming.',
                 'Check the sources on each person’s page. Ask living relatives for permission before sharing their details.')}
            </p>
          </div>

          {/* Published & recorded sources */}
          {collection.length > 0 && (
            <div className="rounded-xl border border-[#E8E5DC] bg-white p-4">
              <div className="flex items-center gap-2 font-semibold text-[#1C1A17]">
                <Library className="h-4 w-4 shrink-0 text-[#5B4573]" />
                {t('Boeken, films & audio-archieven', 'Books, films & audio archives')}
              </div>
              <p className="mt-2">
                {collection
                  .map((g) => `${pickLang(lang, g.title, g.titleEn)} (${g.sources.length})`)
                  .join(' · ')}
                .{' '}
                {t(
                  'De volledige lijst met links staat in de Kroniek.',
                  'The full list with links is in the Summary.'
                )}
              </p>
            </div>
          )}

          {/* Open Research Bridges */}
          {dataset.researchGaps.length > 0 && (
            <div className="rounded-xl border border-[#E8E5DC] bg-white p-4">
              <div className="flex items-center gap-2 font-semibold text-[#1C1A17]">
                <HelpCircle className="h-4 w-4 shrink-0 text-[#7A5B3E]" />
                {t('Open archiefbruggen (we gissen niet)', 'Open Archival Bridges (Zero-Guessing Policy)')}
              </div>
              <div className="mt-3 space-y-3">
                {dataset.researchGaps.map((g, i) => (
                  <div key={i} className="border-t border-[#F0EDE6] pt-2.5 first:border-0 first:pt-0">
                    <div className="font-medium text-[#1C1A17]">
                      {pickLang(lang, g.branchNl, g.branchEn, g.branch)}
                    </div>
                    <div className="mt-0.5 text-[#5C5850]">
                      {pickLang(lang, g.questionToUnlockNl, g.questionToUnlockEn, g.questionToUnlock)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-start gap-2 text-[11px] text-[#8C867B]">
            <BookOpen className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <div className="flex min-w-0 flex-wrap gap-x-3">
              <span>{pickLang(lang, site.heraldryNl, site.heraldryEn, dataset.meta.title)}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
