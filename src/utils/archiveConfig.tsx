import React, { createContext, useCallback, useContext, useMemo } from 'react';
import type { Lang } from '../types/genealogy';

// ---------------------------------------------------------------------------
// Declarative Archive Config Types (loaded dynamically from `/api/archive`)
// ---------------------------------------------------------------------------

export interface ArchiveThemeConfig {
  bg: string;
  surface: string;
  ink: string;
  accent: string;
  gold?: string;
  themeColor?: string;
}

export interface ArchiveArchivistConfig {
  name: string;
  fullNameNl: string;
  fullNameEn: string;
  roleNl: string;
  roleEn: string;
  avatarUrl: string;
}

export interface ArchiveSiteMeta {
  titleNl: string;
  titleEn: string;
  shortTitleNl: string;
  shortTitleEn: string;
  subtitleNl: string;
  subtitleEn: string;
  monogram: string;
  heraldryNl?: string;
  heraldryEn?: string;
  gedcomFilename?: string;
  archivist: ArchiveArchivistConfig;
  defaultRootId: string;
  theme: ArchiveThemeConfig;
}

export interface ArchiveBranchFilmMeta {
  titleNl: string;
  titleEn: string;
  subtitleNl: string;
  subtitleEn: string;
  eraLabel: string;
  corePlaceKeywords: string[];
}

export interface ArchiveBranchConfig {
  id: string;
  labelNl: string;
  labelEn: string;
  shortNl: string;
  shortEn: string;
  color: string;
  accentHex?: string;
  tintHex?: string;
  borderHex?: string;
  treeScope: string;
  filmMeta?: ArchiveBranchFilmMeta;
}

export interface ArchiveTreeScopeConfig {
  id: string;
  labelNl: string;
  labelEn: string;
  shortLabelNl: string;
  shortLabelEn: string;
  descriptionNl: string;
  descriptionEn: string;
  color: string;
  defaultRootId: string;
  branches: string[];
  starterQuestionsNl: string[];
  starterQuestionsEn: string[];
}

export interface ArchivePerspectiveConfig {
  id: string;
  personId: string;
  mode: 'ancestors' | 'descendants';
  labelNl: string;
  labelEn: string;
  subtitleNl: string;
  subtitleEn: string;
  requiredScopes?: string[];
}

export interface ArchiveSiteConfig {
  version: string;
  site: ArchiveSiteMeta;
  branches: ArchiveBranchConfig[];
  treeScopes: ArchiveTreeScopeConfig[];
  perspectives: ArchivePerspectiveConfig[];
}

export interface ResolvedBranchMeta {
  id: string;
  label: string;
  shortLabel: string;
  color: string;
  accentHex: string;
  tintHex: string;
  treeScope: string;
  filmMeta?: ArchiveBranchFilmMeta;
}

export interface ResolvedTreeScopeMeta {
  id: string;
  label: string;
  shortLabel: string;
  description: string;
  color: string;
  defaultRootId: string;
  branches: string[];
  starterQuestions: string[];
}

export interface ArchiveStarterPrompt {
  nl: string;
  en: string;
  text: string;
}

// ---------------------------------------------------------------------------
// Generic Family-Free Fallback Defaults (ZERO hardcoded family names!)
// ---------------------------------------------------------------------------

export const DEFAULT_ARCHIVE_SITE: ArchiveSiteMeta = {
  titleNl: 'Familiearchief',
  titleEn: 'Family Archive',
  shortTitleNl: 'Stamboom',
  shortTitleEn: 'Family Tree',
  subtitleNl: '',
  subtitleEn: '',
  monogram: 'FA',
  gedcomFilename: 'family-tree.ged',
  archivist: {
    name: 'Archivaris',
    fullNameNl: 'Familie-archivaris',
    fullNameEn: 'Family Archivist',
    roleNl: 'Familie-archivaris',
    roleEn: 'Family Archivist',
    avatarUrl: '/archivist-avatar.svg',
  },
  defaultRootId: '',
  theme: {
    bg: '#F9F8F4',
    surface: '#FAF9F5',
    ink: '#1C1A17',
    accent: '#265D5A',
    gold: '#D8B36A',
    themeColor: '#1B433B',
  },
};

export const DEFAULT_ARCHIVE_CONFIG: ArchiveSiteConfig = {
  version: '0',
  site: DEFAULT_ARCHIVE_SITE,
  branches: [
    {
      id: 'core',
      labelNl: 'Kernfamilie',
      labelEn: 'Core Family',
      shortNl: 'Kernfamilie',
      shortEn: 'Core Family',
      color: '#4A463F',
      accentHex: '#4A463F',
      tintHex: '#F3F1EC',
      treeScope: 'core',
    },
  ],
  treeScopes: [],
  perspectives: [],
};

// ---------------------------------------------------------------------------
// Pure Helpers (Usable Inside and Outside React Components)
// ---------------------------------------------------------------------------

export function mergeArchiveConfig(
  incoming?: Partial<ArchiveSiteConfig> | null,
): ArchiveSiteConfig {
  if (!incoming || typeof incoming !== 'object') {
    return DEFAULT_ARCHIVE_CONFIG;
  }
  const incomingSite = incoming.site;
  const site: ArchiveSiteMeta = {
    ...DEFAULT_ARCHIVE_SITE,
    ...(incomingSite ?? {}),
    archivist: {
      ...DEFAULT_ARCHIVE_SITE.archivist,
      ...(incomingSite?.archivist ?? {}),
    },
    theme: {
      ...DEFAULT_ARCHIVE_SITE.theme,
      ...(incomingSite?.theme ?? {}),
    },
  };
  const branches =
    Array.isArray(incoming.branches) && incoming.branches.length > 0
      ? incoming.branches
      : DEFAULT_ARCHIVE_CONFIG.branches;
  const treeScopes = Array.isArray(incoming.treeScopes)
    ? incoming.treeScopes
    : DEFAULT_ARCHIVE_CONFIG.treeScopes;
  const perspectives = Array.isArray(incoming.perspectives)
    ? incoming.perspectives
    : DEFAULT_ARCHIVE_CONFIG.perspectives;

  return {
    version: typeof incoming.version === 'string' && incoming.version ? incoming.version : '0',
    site,
    branches,
    treeScopes,
    perspectives,
  };
}

export function getArchivistName(site: ArchiveSiteMeta, lang: Lang): string {
  const name = site.archivist.name?.trim();
  if (name && name !== 'Archivaris' && name !== 'Archivist') return name;
  return lang === 'nl' ? 'Archivaris' : 'Archivist';
}

export function resolveTreeScope(
  branch: string | undefined,
  allowedTrees: readonly string[],
  branches: readonly ArchiveBranchConfig[],
): string {
  const scope = branches.find((b) => b.id === branch)?.treeScope || branch;
  return scope && allowedTrees.includes(scope) ? scope : allowedTrees[0] || '';
}

export function getBranchMetaFromConfig(
  config: ArchiveSiteConfig,
  branchId: string,
  lang: Lang = 'nl',
): ResolvedBranchMeta {
  const hit = config.branches.find((b) => b.id === branchId);
  if (hit) {
    return {
      id: hit.id,
      label: lang === 'nl' ? hit.labelNl || hit.labelEn : hit.labelEn || hit.labelNl,
      shortLabel: lang === 'nl' ? hit.shortNl || hit.shortEn : hit.shortEn || hit.shortNl,
      color: hit.color || '#4A463F',
      accentHex: hit.accentHex || hit.color || '#4A463F',
      tintHex: hit.tintHex || '#EAE6DC',
      treeScope: hit.treeScope || 'core',
      filmMeta: hit.filmMeta,
    };
  }
  const fallbackLabel =
    branchId === 'core'
      ? lang === 'nl'
        ? 'Kernfamilie'
        : 'Core Family'
      : branchId || (lang === 'nl' ? 'Familietak' : 'Family Branch');
  return {
    id: branchId || 'core',
    label: fallbackLabel,
    shortLabel: fallbackLabel,
    color: '#4A463F',
    accentHex: '#4A463F',
    tintHex: '#F3F1EC',
    treeScope: 'core',
  };
}

export function getTreeScopeMetaFromConfig(
  config: ArchiveSiteConfig,
  scopeId: string,
  lang: Lang = 'nl',
): ResolvedTreeScopeMeta {
  const hit = config.treeScopes.find((s) => s.id === scopeId);
  if (hit) {
    return {
      id: hit.id,
      label: lang === 'nl' ? hit.labelNl || hit.labelEn : hit.labelEn || hit.labelNl,
      shortLabel:
        lang === 'nl'
          ? hit.shortLabelNl || hit.labelNl
          : hit.shortLabelEn || hit.labelEn,
      description:
        lang === 'nl'
          ? hit.descriptionNl || hit.descriptionEn
          : hit.descriptionEn || hit.descriptionNl,
      color: hit.color || '#2C3734',
      defaultRootId: hit.defaultRootId || config.site.defaultRootId || '',
      branches: Array.isArray(hit.branches) ? hit.branches : [],
      starterQuestions:
        lang === 'nl'
          ? hit.starterQuestionsNl ?? []
          : hit.starterQuestionsEn ?? [],
    };
  }
  return {
    id: scopeId,
    label: scopeId,
    shortLabel: scopeId,
    description: '',
    color: '#2C3734',
    defaultRootId: config.site.defaultRootId || '',
    branches: [],
    starterQuestions: [],
  };
}

export function getPerspectivesFromConfig(
  config: ArchiveSiteConfig,
  allowedPersonIds?: ReadonlySet<string>,
): ArchivePerspectiveConfig[] {
  if (!allowedPersonIds) return config.perspectives;
  return config.perspectives.filter((p) => allowedPersonIds.has(p.personId));
}

export function getStarterPromptsFromConfig(
  config: ArchiveSiteConfig,
  allowedTrees: string[],
  activePersonName: string | null | undefined,
  lang: Lang = 'nl',
): ArchiveStarterPrompt[] {
  const allowedSet = new Set(allowedTrees);
  const prompts: ArchiveStarterPrompt[] = [];

  const cleanPerson = (activePersonName || '').trim();
  if (cleanPerson) {
    const nl = `Vertel mij alles over ${cleanPerson}`;
    const en = `Tell me everything about ${cleanPerson}`;
    prompts.push({ nl, en, text: lang === 'nl' ? nl : en });
  }

  for (const scope of config.treeScopes) {
    if (allowedSet.size > 0 && !allowedSet.has(scope.id)) continue;
    const nlList = scope.starterQuestionsNl ?? [];
    const enList = scope.starterQuestionsEn ?? [];
    const count = Math.max(nlList.length, enList.length);
    for (let i = 0; i < count; i++) {
      const nl = (nlList[i] || enList[i] || '').trim();
      const en = (enList[i] || nlList[i] || '').trim();
      if (!nl && !en) continue;
      prompts.push({ nl, en, text: lang === 'nl' ? nl : en });
    }
  }

  if (prompts.length === 0) {
    const genericDefaults: Array<{ nl: string; en: string }> = [
      {
        nl: 'Welke verhalen en sleutelfiguren zitten er in dit familiearchief?',
        en: 'Which stories and key figures are in this family archive?',
      },
      {
        nl: 'Wat zijn de oudste bewaarde bronnen en akten in deze stamboom?',
        en: 'What are the oldest preserved records and documents in this tree?',
      },
    ];
    for (const g of genericDefaults) {
      prompts.push({ ...g, text: lang === 'nl' ? g.nl : g.en });
    }
  }

  return prompts.slice(0, 4);
}

// ---------------------------------------------------------------------------
// React Context, Provider & Hook
// ---------------------------------------------------------------------------

export interface ArchiveConfigContextValue {
  config: ArchiveSiteConfig;
  site: ArchiveSiteMeta;
  branches: ArchiveBranchConfig[];
  treeScopes: ArchiveTreeScopeConfig[];
  perspectives: ArchivePerspectiveConfig[];
  getBranchMeta: (branchId: string, lang?: Lang) => ResolvedBranchMeta;
  getTreeScopeMeta: (scopeId: string, lang?: Lang) => ResolvedTreeScopeMeta;
  getPerspectives: (allowedPersonIds?: ReadonlySet<string>) => ArchivePerspectiveConfig[];
  getStarterPrompts: (
    allowedTrees: string[],
    activePersonName: string | null | undefined,
    lang?: Lang,
  ) => ArchiveStarterPrompt[];
}

const defaultContextValue: ArchiveConfigContextValue = {
  config: DEFAULT_ARCHIVE_CONFIG,
  site: DEFAULT_ARCHIVE_CONFIG.site,
  branches: DEFAULT_ARCHIVE_CONFIG.branches,
  treeScopes: DEFAULT_ARCHIVE_CONFIG.treeScopes,
  perspectives: DEFAULT_ARCHIVE_CONFIG.perspectives,
  getBranchMeta: (branchId, lang = 'nl') =>
    getBranchMetaFromConfig(DEFAULT_ARCHIVE_CONFIG, branchId, lang),
  getTreeScopeMeta: (scopeId, lang = 'nl') =>
    getTreeScopeMetaFromConfig(DEFAULT_ARCHIVE_CONFIG, scopeId, lang),
  getPerspectives: (allowedPersonIds) =>
    getPerspectivesFromConfig(DEFAULT_ARCHIVE_CONFIG, allowedPersonIds),
  getStarterPrompts: (allowedTrees, activePersonName, lang = 'nl') =>
    getStarterPromptsFromConfig(DEFAULT_ARCHIVE_CONFIG, allowedTrees, activePersonName, lang),
};

export const ArchiveConfigContext = createContext<ArchiveConfigContextValue>(defaultContextValue);

export interface ArchiveConfigProviderProps {
  config?: Partial<ArchiveSiteConfig> | null;
  children: React.ReactNode;
}

export const ArchiveConfigProvider: React.FC<ArchiveConfigProviderProps> = ({
  config: incomingConfig,
  children,
}) => {
  const merged = useMemo(() => mergeArchiveConfig(incomingConfig), [incomingConfig]);

  const getBranchMeta = useCallback(
    (branchId: string, lang: Lang = 'nl') => getBranchMetaFromConfig(merged, branchId, lang),
    [merged],
  );

  const getTreeScopeMeta = useCallback(
    (scopeId: string, lang: Lang = 'nl') => getTreeScopeMetaFromConfig(merged, scopeId, lang),
    [merged],
  );

  const getPerspectives = useCallback(
    (allowedPersonIds?: ReadonlySet<string>) =>
      getPerspectivesFromConfig(merged, allowedPersonIds),
    [merged],
  );

  const getStarterPrompts = useCallback(
    (allowedTrees: string[], activePersonName: string | null | undefined, lang: Lang = 'nl') =>
      getStarterPromptsFromConfig(merged, allowedTrees, activePersonName, lang),
    [merged],
  );

  const value = useMemo<ArchiveConfigContextValue>(
    () => ({
      config: merged,
      site: merged.site,
      branches: merged.branches,
      treeScopes: merged.treeScopes,
      perspectives: merged.perspectives,
      getBranchMeta,
      getTreeScopeMeta,
      getPerspectives,
      getStarterPrompts,
    }),
    [merged, getBranchMeta, getTreeScopeMeta, getPerspectives, getStarterPrompts],
  );

  return (
    <ArchiveConfigContext.Provider value={value}>
      {children}
    </ArchiveConfigContext.Provider>
  );
};

export function useArchiveConfig(): ArchiveConfigContextValue {
  return useContext(ArchiveConfigContext);
}
