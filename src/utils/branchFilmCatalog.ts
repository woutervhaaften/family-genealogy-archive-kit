import type { ArchiveBranchConfig } from './archiveConfig';
import { getBranchStyle, TREE_SCOPES } from './i18n';
import type { LineageBranch } from '../types/genealogy';

export interface BranchFilmMeta {
  branch: LineageBranch;
  scopeId: string;
  titleNl: string;
  titleEn: string;
  subtitleNl: string;
  subtitleEn: string;
  eraLabel: string;
  accentHex: string;
  tintHex: string;
  corePlaceKeywords: string[];
}

export { BRANCH_PALETTE } from './i18n';

export function getBranchFilmCatalog(branches: readonly ArchiveBranchConfig[] = []): BranchFilmMeta[] {
  const ids = branches.length && branches.some((b) => b.id !== 'core')
    ? branches.filter((b) => b.id !== 'core' || b.filmMeta).map((b) => b.id as LineageBranch)
    : TREE_SCOPES;
  return ids.map((branch) => {
    const cfg = branches.find((b) => b.id === branch);
    const style = getBranchStyle(branch, branches);
    const film = cfg?.filmMeta;
    return {
      branch,
      scopeId: cfg?.treeScope || branch,
      titleNl: film?.titleNl || 'De tak ' + (cfg?.shortNl || style.labelNl),
      titleEn: film?.titleEn || 'The ' + (cfg?.shortEn || style.labelEn) + ' Lineage',
      subtitleNl: film?.subtitleNl || style.labelNl,
      subtitleEn: film?.subtitleEn || style.labelEn,
      eraLabel: film?.eraLabel || '',
      accentHex: style.accent,
      tintHex: style.tint,
      corePlaceKeywords: film?.corePlaceKeywords || [],
    };
  });
}

export const BRANCH_FILM_CATALOG = getBranchFilmCatalog();
