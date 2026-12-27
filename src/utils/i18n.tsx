import type { ArchiveBranchConfig } from './archiveConfig';
import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { Lang, LineageBranch } from '../types/genealogy';

const STORAGE_KEY = 'stamboom_lang';

interface LanguageContextValue {
  lang: Lang;
  setLang: (next: Lang) => void;
  toggleLang: () => void;
  t: (nl: string, en: string) => string;
}

const LanguageContext = createContext<LanguageContextValue>({
  lang: 'nl',
  setLang: () => {},
  toggleLang: () => {},
  t: (nl) => nl,
});

export function pickLang(
  lang: Lang,
  nl?: string | null,
  en?: string | null,
  fallback?: string | null,
): string {
  if (lang === 'nl') return (nl && nl.trim()) || (fallback && fallback.trim()) || (en && en.trim()) || '';
  return (en && en.trim()) || (fallback && fallback.trim()) || (nl && nl.trim()) || '';
}

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<Lang>(() => {
    try {
      const urlParam = new URLSearchParams(window.location.search).get('lang');
      if (urlParam === 'en' || urlParam === 'nl') return urlParam;
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === 'en' || saved === 'nl') return saved;
    } catch {
      // ignore storage errors
    }
    return 'nl';
  });

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const toggleLang = useCallback(() => {
    setLang(lang === 'nl' ? 'en' : 'nl');
  }, [lang, setLang]);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const t = useCallback((nl: string, en: string) => (lang === 'nl' ? nl : en), [lang]);

  return (
    <LanguageContext.Provider value={{ lang, setLang, toggleLang, t }}>
      {children}
    </LanguageContext.Provider>
  );
};

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}

export const ARTIFACT_CATEGORY_NL: Record<string, string> = {
  All: 'Alles',
  'Genealogy & Heraldry': 'Genealogie & heraldiek',
  'Civil & Baptismal Record': 'Burgerlijke stand & doopakten',
  'WWII Resistance & Survival': 'WOII-verzet & overleving',
  'Wartime Correspondence': 'Oorlogscorrespondentie',
  'Memoir & Biography': 'Memoires & biografie',
  'Provenance & Art': 'Herkomst & kunst',
  'Family Milestone': 'Familiemijlpaal',
  Portrait: 'Portret',
};

/** Never returns an empty label: records without a usable category read as a generic archival record. */
export function translateArtifactCategory(cat: string | null | undefined, lang: Lang): string {
  const key = (cat ?? '').trim();
  if (!key || /^(none|null|undefined)$/i.test(key)) return lang === 'nl' ? 'Archiefstuk' : 'Archival record';
  if (lang === 'en') return key;
  return ARTIFACT_CATEGORY_NL[key] || key;
}

export type TreeScopeId = Exclude<LineageBranch, 'core'>;
export const TREE_SCOPES: TreeScopeId[] = ['van-der-meer', 'de-vries', 'bakker', 'jansen'];

function branchStyle(labelNl: string, labelEn: string, accent: string, tint: string, border: string) {
  return { labelNl, labelEn, accent, tint, border };
}

export const BRANCH_PALETTE: Record<LineageBranch, ReturnType<typeof branchStyle>> = {
  'van-der-meer': branchStyle('Van der Meer', 'Van der Meer', '#1B433B', '#EEF4F1', '#BDD0C8'),
  'de-vries': branchStyle('De Vries', 'De Vries', '#2E4C6D', '#EEF2F7', '#C2CEDE'),
  bakker: branchStyle('Bakker', 'Bakker', '#7B4F2A', '#F6F0E9', '#DFCDBB'),
  jansen: branchStyle('Jansen', 'Jansen', '#6B3438', '#F6ECEC', '#DFC4C6'),
  core: branchStyle('Kernfamilie', 'Core Family', '#4A463F', '#F3F1EC', '#DAD4C8'),
};

function branchLabels(branch: LineageBranch) {
  const { labelNl: nl, labelEn: en } = BRANCH_PALETTE[branch];
  return { nl, en };
}

export const BRANCH_LABELS: Record<LineageBranch, { nl: string; en: string }> = {
  'van-der-meer': branchLabels('van-der-meer'),
  'de-vries': branchLabels('de-vries'),
  bakker: branchLabels('bakker'),
  jansen: branchLabels('jansen'),
  core: branchLabels('core'),
};

/** Resolve an archive override without modifying the shared demo defaults. */
export function getBranchStyle(branch: LineageBranch, branches: readonly ArchiveBranchConfig[] = []) {
  const fallback = BRANCH_PALETTE[branch] || BRANCH_PALETTE.core;
  const meta = branches.find((b) => b.id === branch);
  if (!meta) return fallback;
  return {
    labelNl: meta.labelNl || meta.shortNl || fallback.labelNl,
    labelEn: meta.labelEn || meta.shortEn || fallback.labelEn,
    accent: meta.accentHex || meta.color || fallback.accent,
    tint: meta.tintHex || fallback.tint,
    border: meta.borderHex || fallback.border,
  };
}

export const EVENT_TYPE_NL: Record<string, string> = {
  Birth: 'Geboorte',
  Baptism: 'Doop',
  Marriage: 'Huwelijk',
  Residence: 'Woonplaats',
  Occupation: 'Beroep',
  Military: 'Militair',
  Resistance: 'Verzet',
  Migration: 'Migratie',
  Education: 'Opleiding',
  Honour: 'Onderscheiding',
  Document: 'Akte',
  Death: 'Overlijden',
  Burial: 'Begrafenis',
  Other: 'Overig',
};

export function translateEventType(type: string, lang: Lang): string {
  if (lang === 'en') return type;
  return EVENT_TYPE_NL[type] || type;
}
