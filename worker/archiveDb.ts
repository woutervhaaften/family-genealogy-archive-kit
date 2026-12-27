/**
 * Cloudflare D1 Archive & Declarative Config Reader/Writer
 *
 * Replaces static `/data/archive.json` and `/data/asset-scopes.json` asset loads with
 * live D1-backed queries (`archive_config`, `archive_meta`, `archive_people`,
 * `archive_stories`, `archive_artifacts`, `archive_places`, `archive_events`,
 * `archive_chronicle`, `archive_sources`, `archive_asset_scopes`).
 *
 * SECURITY & PERFORMANCE INVARIANTS:
 *   - Branch-scoped tables are filtered directly in SQL via `WHERE tree_scope IN (...)`
 *     AND strictly double-checked through `filterArchiveForTrees(...)` (defense-in-depth).
 *   - Site config returned in `/api/archive` is strictly scoped to `allowedTrees` so
 *     out-of-scope family names, branch labels, perspectives, and starter prompts NEVER leak.
 *   - Media ACLs (`archive_asset_scopes`) are fail-closed: any missing path or empty scope
 *     set denies access.
 *   - All isolate caches are keyed by monotonic `archive_version` and bounded in size so
 *     approved contributions (`applyContributionPatchToDb` -> `bumpArchiveVersion`) go live
 *     immediately without a redeploy.
 */

import demo from '../config/archive-config.example.json';
import {
  scopeIds,
  filterArchiveForTrees,
  normalizeTreeScopes,
  type TreeScope,
} from './treeFilter';
import type { FilteredArchive } from './chatTypes';

// ---------------------------------------------------------------------------
// Declarative Site & Family Config Contracts (shared shape with frontend)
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

export interface ScopedArchiveResult {
  dataset: FilteredArchive & {
    meta?: Record<string, unknown>;
    footnotes?: unknown[];
    researchGaps?: unknown[];
    validationSummary?: Record<string, unknown>;
    books?: unknown[];
    audioInterviews?: unknown[];
    curatedFilms?: Record<string, unknown>;
    filmAudioManifest?: Record<string, unknown>;
    config: ArchiveSiteConfig;
  };
  json: string;
  etag: string;
  version: string;
}

export interface ContributionPatchInput {
  personId?: string;
  treeScope?: string;
  category: string;
  proposedChanges?: Record<string, unknown>;
  summary: string;
  title: string;
}

export interface ContributionPatchResult {
  applied: boolean;
  detail: string;
  version?: string;
}

// ---------------------------------------------------------------------------
// Generic Family-Free Fallback Config
// ---------------------------------------------------------------------------

const GENERIC_FALLBACK_SITE: ArchiveSiteMeta = {
  titleNl: 'Familiearchief',
  titleEn: 'Family Archive',
  shortTitleNl: 'Stamboom',
  shortTitleEn: 'Family Tree',
  subtitleNl: '',
  subtitleEn: '',
  monogram: 'FA',
  archivist: {
    name: 'Archivaris',
    fullNameNl: 'Familie-archivaris',
    fullNameEn: 'Family Archivist',
    roleNl: 'Familie-archivaris',
    roleEn: 'Family Archivist',
    avatarUrl: '/archivist-avatar.svg',
  },
  defaultRootId: 'demo-root',
  theme: {
    bg: '#F9F8F4',
    surface: '#FAF9F5',
    ink: '#1C1A17',
    accent: '#265D5A',
    gold: '#D8B36A',
    themeColor: '#1B433B',
  },
};

const GENERIC_FALLBACK_CONFIG: ArchiveSiteConfig = {
  version: '0',
  site: GENERIC_FALLBACK_SITE,
  branches: demo.branches,
  treeScopes: demo.tree_scopes,
  perspectives: [],
};

// ---------------------------------------------------------------------------
// Bounded In-Isolate Caches (Keyed on Monotonic `archive_version`)
// ---------------------------------------------------------------------------
// Cloudflare Workers isolates have a 128 MB RAM ceiling (plus semantic vectors
// resident in isolate RAM). Keep:
//   (a) a tiny 32-entry ETag cache (`(version, sortedScopes, role, root) -> etag`)
//       so `If-None-Match` returns `304 Not Modified` in < 3 ms with zero full-table
//       D1 reads and zero large-body RAM allocation (even on cold isolates!), and
//   (b) a strictly byte-capped body cache (<= 4 MiB total, <= 2 entries) so large
//       full-tree ~22 MiB payloads are NEVER pinned in Worker isolate RAM.

const MAX_SCOPED_CACHE_ENTRIES = 2;
const MAX_SCOPED_CACHE_BYTES = 4 * 1024 * 1024;
const MAX_ETAG_CACHE_ENTRIES = 32;
const enc = new TextEncoder();
const dec = new TextDecoder();

interface ScopedCacheEntry {
  version: string;
  bytes: Uint8Array;
  etag: string;
}

let cachedConfigVersion: string | null = null;
let cachedConfigValue: ArchiveSiteConfig | null = null;

let cachedAssetScopesVersion: string | null = null;
let cachedAssetScopesMap: Map<string, Set<string>> | null = null;

let scopedCacheVersion: string | null = null;
let scopedCacheTotalBytes = 0;
const scopedArchiveCache = new Map<string, ScopedCacheEntry>();
const scopedEtagCache = new Map<string, string>();

function invalidateIsolateCaches(): void {
  cachedConfigVersion = null;
  cachedConfigValue = null;
  cachedAssetScopesVersion = null;
  cachedAssetScopesMap = null;
  scopedCacheVersion = null;
  scopedCacheTotalBytes = 0;
  scopedArchiveCache.clear();
  scopedEtagCache.clear();
}

function setScopedEtagEntry(version: string, key: string, etag: string): void {
  if (scopedCacheVersion !== version) {
    scopedArchiveCache.clear();
    scopedEtagCache.clear();
    scopedCacheTotalBytes = 0;
    scopedCacheVersion = version;
  }
  if (scopedEtagCache.has(key)) scopedEtagCache.delete(key);
  while (scopedEtagCache.size >= MAX_ETAG_CACHE_ENTRIES) {
    const oldest = scopedEtagCache.keys().next().value;
    if (oldest === undefined) break;
    scopedEtagCache.delete(oldest);
  }
  scopedEtagCache.set(key, etag);
}

function setScopedCacheEntry(key: string, entry: ScopedCacheEntry): void {
  setScopedEtagEntry(entry.version, key, entry.etag);

  const existing = scopedArchiveCache.get(key);
  if (existing) {
    scopedCacheTotalBytes -= existing.bytes.byteLength;
    scopedArchiveCache.delete(key);
  }

  // Skip caching a single entry larger than the total isolate body budget
  // (its ETag still stays in `scopedEtagCache` for fast 304 checks!)
  if (entry.bytes.byteLength > MAX_SCOPED_CACHE_BYTES) {
    return;
  }

  while (
    scopedArchiveCache.size >= MAX_SCOPED_CACHE_ENTRIES ||
    (scopedArchiveCache.size > 0 && scopedCacheTotalBytes + entry.bytes.byteLength > MAX_SCOPED_CACHE_BYTES)
  ) {
    const oldestKey = scopedArchiveCache.keys().next().value;
    if (oldestKey === undefined) break;
    const evicted = scopedArchiveCache.get(oldestKey);
    if (evicted) scopedCacheTotalBytes -= evicted.bytes.byteLength;
    scopedArchiveCache.delete(oldestKey);
  }

  scopedArchiveCache.set(key, entry);
  scopedCacheTotalBytes += entry.bytes.byteLength;
}

function buildScopedCacheKey(
  config: ArchiveSiteConfig,
  version: string,
  allowedTrees: string[],
  role: string,
  preferredRootId?: string | null,
): { sortedScopes: TreeScope[]; cacheKey: string } {
  const sortedScopes = [...normalizeTreeScopes(allowedTrees, config)].sort();
  const safeRole = role === 'admin' ? 'admin' : 'member';
  const rootKey = preferredRootId ? preferredRootId.trim() : '';
  return {
    sortedScopes,
    cacheKey: JSON.stringify([version, sortedScopes, safeRole, rootKey]),
  };
}

async function computeScopedEtag(
  version: string,
  cacheKey: string,
): Promise<string> {
  if (scopedCacheVersion === version) {
    const cached = scopedEtagCache.get(cacheKey);
    if (cached) return cached;
  }
  const bytes = enc.encode(cacheKey);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  let hex = '';
  for (let i = 0; i < 12; i++) {
    hex += digest[i]!.toString(16).padStart(2, '0');
  }
  const cleanVer = version.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 32) || '0';
  const etag = `"${cleanVer}-${hex}"`;
  setScopedEtagEntry(version, cacheKey, etag);
  return etag;
}

/**
 * Fast-path `If-None-Match` validator backed by `archive_version` + 32-entry ETag map.
 * Because `archive_version` is bumped monotonically on every seed, applied contribution,
 * and admin config update, the strong ETag is uniquely determined by
 * `(version, sortedScopes, role, preferredRootId)`. This lets `GET /api/archive` answer
 * `304 Not Modified` in < 3 ms with zero full-table D1 reads on BOTH warm and cold isolates.
 */
export async function checkScopedArchiveEtag(
  db: D1Database,
  allowedTrees: string[],
  role: string,
  ifNoneMatchHeader: string | null,
  preferredRootId?: string | null,
): Promise<{ matched: boolean; etag: string | null; version: string }> {
  const version = await getArchiveVersion(db);
  if (version === '0' || !ifNoneMatchHeader) return { matched: false, etag: null, version };
  const config = await getArchiveConfig(db, version);
  const { cacheKey } = buildScopedCacheKey(config, version, allowedTrees, role, preferredRootId);
  const expectedEtag = await computeScopedEtag(version, cacheKey);

  const candidates = ifNoneMatchHeader
    .split(',')
    .map((part) => part.trim().replace(/^W\//, ''));
  const matched = candidates.includes(expectedEtag) || candidates.includes('*');
  return { matched, etag: expectedEtag, version };
}

// ---------------------------------------------------------------------------
// Low-Level Helpers
// ---------------------------------------------------------------------------

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function randomHex(byteLen = 4): string {
  const buf = new Uint8Array(byteLen);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

function parseScopesJson(raw: string): string[] {
  const parsed = safeJsonParse<unknown>(raw, []);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((x): x is string => typeof x === 'string' && x.length > 0);
}

async function fetchPaginatedScopedJsonRows<T>(
  db: D1Database,
  table: 'archive_people' | 'archive_stories' | 'archive_artifacts' | 'archive_events',
  queryScopes: string[],
  pageSize: number,
): Promise<T[]> {
  if (queryScopes.length === 0) return [];
  const placeholders = queryScopes.map(() => '?').join(', ');
  const sql = `SELECT id, data_json FROM ${table} WHERE tree_scope IN (${placeholders}) AND id > ? ORDER BY id ASC LIMIT ?`;
  const out: T[] = [];
  let cursor = '';

  while (true) {
    const res = await db
      .prepare(sql)
      .bind(...queryScopes, cursor, pageSize)
      .all<{ id: string; data_json: string }>();
    const rows = res.results ?? [];
    for (const row of rows) {
      const parsed = safeJsonParse<T | null>(row.data_json, null);
      if (parsed !== null) out.push(parsed);
      cursor = row.id;
    }
    if (rows.length < pageSize) break;
  }
  return out;
}

async function fetchPaginatedMultiScopeJsonRows<T>(
  db: D1Database,
  table: 'archive_places' | 'archive_sources',
  allowedSet: ReadonlySet<string>,
  isFullScope: boolean,
  pageSize: number,
): Promise<T[]> {
  const sql = `SELECT id, tree_scopes_json, data_json FROM ${table} WHERE id > ? ORDER BY id ASC LIMIT ?`;
  const out: T[] = [];
  let cursor = '';

  while (true) {
    const res = await db
      .prepare(sql)
      .bind(cursor, pageSize)
      .all<{ id: string; tree_scopes_json: string; data_json: string }>();
    const rows = res.results ?? [];
    for (const row of rows) {
      cursor = row.id;
      if (!isFullScope) {
        const scopes = parseScopesJson(row.tree_scopes_json);
        if (scopes.length === 0 || !scopes.some((sc) => allowedSet.has(sc))) {
          continue;
        }
      }
      const parsed = safeJsonParse<T | null>(row.data_json, null);
      if (parsed !== null) out.push(parsed);
    }
    if (rows.length < pageSize) break;
  }
  return out;
}

async function fetchChronicleRows<T>(
  db: D1Database,
  allowedSet: ReadonlySet<string>,
  isFullScope: boolean,
): Promise<T[]> {
  const res = await db
    .prepare(
      'SELECT id, chapter_order, tree_scopes_json, data_json FROM archive_chronicle ORDER BY chapter_order ASC, id ASC',
    )
    .all<{ id: string; chapter_order: number; tree_scopes_json: string; data_json: string }>();
  const out: T[] = [];
  for (const row of res.results ?? []) {
    if (!isFullScope) {
      const scopes = parseScopesJson(row.tree_scopes_json);
      if (scopes.length === 0 || !scopes.some((sc) => allowedSet.has(sc))) {
        continue;
      }
    }
    const parsed = safeJsonParse<T | null>(row.data_json, null);
    if (parsed !== null) out.push(parsed);
  }
  return out;
}

async function fetchArchiveMetaMap(db: D1Database): Promise<Map<string, unknown>> {
  const res = await db.prepare('SELECT key, value_json FROM archive_meta').all<{
    key: string;
    value_json: string;
  }>();
  const map = new Map<string, unknown>();
  for (const row of res.results ?? []) {
    map.set(row.key, safeJsonParse<unknown>(row.value_json, null));
  }
  return map;
}

function scopeArchiveConfig(
  fullConfig: ArchiveSiteConfig,
  allowedTrees: TreeScope[],
  allowedPeopleIds: ReadonlySet<string>,
  scopedDefaultRootId: string,
): ArchiveSiteConfig {
  const allowedSet = new Set<string>(allowedTrees);
  const isFullScope = allowedSet.size > 0 && fullConfig.treeScopes.every((s) => allowedSet.has(s.id));

  const scopedTreeScopes = fullConfig.treeScopes.filter((s) => allowedSet.has(s.id));
  const scopedBranches = fullConfig.branches.filter(
    (b) => b.treeScope === 'core' || allowedSet.has(b.treeScope),
  );
  const scopedPerspectives = fullConfig.perspectives.filter((pr) => {
    if (!allowedPeopleIds.has(pr.personId)) return false;
    if (Array.isArray(pr.requiredScopes) && pr.requiredScopes.length > 0) {
      return pr.requiredScopes.every((sc) => allowedSet.has(sc));
    }
    return true;
  });

  const nlLabels = scopedTreeScopes.map((s) => s.shortLabelNl || s.labelNl).filter(Boolean);
  const enLabels = scopedTreeScopes.map((s) => s.shortLabelEn || s.labelEn).filter(Boolean);

  const scopedSite: ArchiveSiteMeta = {
    ...fullConfig.site,
    titleNl: isFullScope
      ? fullConfig.site.titleNl
      : nlLabels.length > 0
        ? `${fullConfig.site.shortTitleNl || 'Stamboom'} ${nlLabels.join(' · ')}`
        : fullConfig.site.shortTitleNl || 'Stamboom',
    titleEn: isFullScope
      ? fullConfig.site.titleEn
      : enLabels.length > 0
        ? `${fullConfig.site.shortTitleEn || 'Family Tree'} ${enLabels.join(' · ')}`
        : fullConfig.site.shortTitleEn || 'Family Tree',
    defaultRootId: scopedDefaultRootId,
    ...(!isFullScope ? {
      subtitleNl: '', subtitleEn: '', heraldryNl: '', heraldryEn: '', gedcomFilename: 'archive.ged',
    } : {}),
  };

  return {
    version: fullConfig.version,
    site: scopedSite,
    branches: scopedBranches,
    treeScopes: scopedTreeScopes,
    perspectives: scopedPerspectives,
  };
}

// ---------------------------------------------------------------------------
// Public Exported API
// ---------------------------------------------------------------------------

export class ArchiveStorageError extends Error {}

/**
 * Reads the monotonic `archive_version` string from `archive_config`.
 * Returns `'0'` if the table or version key is not yet initialized.
 */
export async function getArchiveVersion(db: D1Database): Promise<string> {
  try {
    const row = await db
      .prepare(`SELECT value_json FROM archive_config WHERE key = 'archive_version' LIMIT 1`)
      .first<{ value_json: string }>();
    if (!row?.value_json) return '0';
    const parsed = safeJsonParse<unknown>(row.value_json, row.value_json);
    if (typeof parsed === 'string' && parsed.trim()) return parsed.trim();
    if (parsed && typeof parsed === 'object' && typeof (parsed as { version?: unknown }).version === 'string') {
      return ((parsed as { version: string }).version).trim() || '0';
    }
    return String(parsed);
  } catch (error) {
    if (/no such table: (?:main\.)?archive_config/i.test(String(error))) return '0';
    throw new ArchiveStorageError('Cannot read archive version', { cause: error });
  }
}

function resolveBranches(
  branches: ArchiveBranchConfig[],
  treeScopes: ArchiveTreeScopeConfig[],
): ArchiveBranchConfig[] {
  const ids = new Set(treeScopes.map((scope) => scope.id));
  if (!ids.size || ids.size !== treeScopes.length ||
      [...ids].some((id) => !id || typeof id !== 'string' || id === 'core' || id === 'all')) {
    throw new Error('Invalid or duplicate archive scope ID');
  }
  const resolvedBranches = new Map(branches.map((b) => [b.id, b]));
  for (const scope of treeScopes) {
    for (const id of scope.branches ?? []) {
      const current = resolvedBranches.get(id);
      if (current?.treeScope && current.treeScope !== scope.id) {
        throw new Error('Conflicting archive branch scopes');
      }
      resolvedBranches.set(id, {
        id, labelNl: id, labelEn: id, shortNl: id, shortEn: id, color: scope.color,
        ...current, treeScope: scope.id,
      });
    }
  }
  return [...resolvedBranches.values()];
}

/**
 * Loads the full declarative `ArchiveSiteConfig` from D1 `archive_config`,
 * cached in-memory per isolate keyed on `archive_version`.
 */
export async function getArchiveConfig(db: D1Database, knownVersion?: string): Promise<ArchiveSiteConfig> {
  const version = knownVersion ?? (await getArchiveVersion(db));
  if (cachedConfigValue && cachedConfigVersion === version) {
    return cachedConfigValue;
  }

  let rows: Array<{ key: string; value_json: string }> = [];
  try {
    const res = await db
      .prepare(
        `SELECT key, value_json FROM archive_config
         WHERE key IN ('site', 'branches', 'tree_scopes', 'perspectives', 'archive_version')`,
      )
      .all<{ key: string; value_json: string }>();
    rows = res.results ?? [];
  } catch (error) {
    if (version !== '0') throw new ArchiveStorageError('Cannot read archive config', { cause: error });
    return { ...GENERIC_FALLBACK_CONFIG, version };
  }

  if (rows.length === 0) {
    return { ...GENERIC_FALLBACK_CONFIG, version };
  }

  const byKey = new Map<string, string>();
  for (const r of rows) byKey.set(r.key, r.value_json);

  const rawSite = safeJsonParse<Partial<ArchiveSiteMeta>>(byKey.get('site'), {});
  const site: ArchiveSiteMeta = {
    ...GENERIC_FALLBACK_SITE,
    ...rawSite,
    archivist: {
      ...GENERIC_FALLBACK_SITE.archivist,
      ...(rawSite.archivist ?? {}),
    },
    theme: {
      ...GENERIC_FALLBACK_SITE.theme,
      ...(rawSite.theme ?? {}),
    },
  };

  const rawScopes = safeJsonParse<unknown>(byKey.get('tree_scopes'), []);
  const treeScopes = Array.isArray(rawScopes) && rawScopes.length
    ? rawScopes as ArchiveTreeScopeConfig[]
    : GENERIC_FALLBACK_CONFIG.treeScopes;
  const rawBranches = safeJsonParse<unknown>(byKey.get('branches'), []);
  const branches = Array.isArray(rawBranches) && rawBranches.length
    ? rawBranches as ArchiveBranchConfig[]
    : treeScopes === GENERIC_FALLBACK_CONFIG.treeScopes ? GENERIC_FALLBACK_CONFIG.branches : [];
  const rawPerspectives = safeJsonParse<unknown>(byKey.get('perspectives'), []);
  const perspectives: ArchivePerspectiveConfig[] = Array.isArray(rawPerspectives)
    ? (rawPerspectives as ArchivePerspectiveConfig[])
    : [];

  const resolved: ArchiveSiteConfig = {
    version,
    site,
    branches: resolveBranches(branches, treeScopes),
    treeScopes,
    perspectives,
  };

  cachedConfigVersion = version;
  cachedConfigValue = resolved;
  return resolved;
}

/**
 * Queries the D1 archive tables directly for a signed-in viewer's `allowedTrees`,
 * runs strict `filterArchiveForTrees` double-check for defense-in-depth, attaches
 * a strictly scoped `config`, caches the serialized JSON per isolate keyed on
 * `${version}:${sortedTrees}:${role}`, and computes a strong `ETag`.
 */
export async function getScopedArchiveFromDb(
  db: D1Database,
  allowedTrees: string[],
  role: string,
  preferredRootId?: string | null,
  staticArchive?: () => Promise<unknown>,
): Promise<ScopedArchiveResult> {
  const version = await getArchiveVersion(db);
  const fullConfig = await getArchiveConfig(db, version);
  const { sortedScopes, cacheKey } = buildScopedCacheKey(fullConfig, version, allowedTrees, role, preferredRootId);

  const cached = scopedArchiveCache.get(cacheKey);
  if (cached && cached.version === version) {
    // Refresh LRU order
    scopedArchiveCache.delete(cacheKey);
    scopedArchiveCache.set(cacheKey, cached);
    const json = dec.decode(cached.bytes);
    return {
      dataset: JSON.parse(json) as ScopedArchiveResult['dataset'],
      json,
      etag: cached.etag,
      version,
    };
  }

  const allowedSet = new Set<string>(sortedScopes);
  const isFullScope = sortedScopes.length > 0 && sortedScopes.length === fullConfig.treeScopes.length;

  // Fail-closed: viewer with zero allowed trees receives an empty dataset + generic config
  if (sortedScopes.length === 0) {
    const emptyDataset: ScopedArchiveResult['dataset'] = {
      meta: {
        title: GENERIC_FALLBACK_SITE.shortTitleNl,
        defaultRootId: '',
        rootPresets: [],
        allowedTrees: [],
        stats: {
          totalPeople: 0,
          confirmedPeople: 0,
          maxGenerations: 0,
          earliestYear: 0,
          latestYear: 0,
          totalArtifacts: 0,
          totalPlaces: 0,
          totalSources: 0,
        },
      },
      people: [],
      stories: [],
      events: [],
      places: [],
      artifacts: [],
      sources: [],
      chapters: [],
      pdfDossiers: [],
      footnotes: [],
      researchGaps: [],
      curatedFilms: {},
      filmAudioManifest: {},
      config: { ...GENERIC_FALLBACK_CONFIG, version, branches: [], treeScopes: [] },
    };
    const json = JSON.stringify(emptyDataset);
    const etag = await computeScopedEtag(version, cacheKey);
    return { dataset: emptyDataset, json, etag, version };
  }

  if (version === '0' && staticArchive) {
    const dataset = scopeDataset(await staticArchive(), fullConfig, sortedScopes, preferredRootId);
    const json = JSON.stringify(dataset);
    // Static data has no monotonic version. Never reuse D1 cache entries for it.
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(json)));
    const etag = `"static-${Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')}"`;
    return { dataset, json, etag, version };
  }

  // Always include 'core' in SQL candidate fetch so shared bridge records are fetched,
  // then strictly pruned by `filterArchiveForTrees` below (defense-in-depth).
  const sqlScopes = [...sortedScopes, 'core'];

  const [
    metaMap,
    people,
    stories,
    artifacts,
    events,
    places,
    chapters,
    sources,
  ] = await Promise.all([
    fetchArchiveMetaMap(db),
    fetchPaginatedScopedJsonRows<Record<string, unknown>>(db, 'archive_people', sqlScopes, 350),
    fetchPaginatedScopedJsonRows<Record<string, unknown>>(db, 'archive_stories', sqlScopes, 250),
    fetchPaginatedScopedJsonRows<Record<string, unknown>>(db, 'archive_artifacts', sqlScopes, 450),
    fetchPaginatedScopedJsonRows<Record<string, unknown>>(db, 'archive_events', sqlScopes, 900),
    fetchPaginatedMultiScopeJsonRows<Record<string, unknown>>(db, 'archive_places', allowedSet, isFullScope, 250),
    fetchChronicleRows<Record<string, unknown>>(db, allowedSet, isFullScope),
    fetchPaginatedMultiScopeJsonRows<Record<string, unknown>>(db, 'archive_sources', allowedSet, isFullScope, 1500),
  ]);

  const rawMeta = (metaMap.get('meta') as Record<string, unknown> | null) ?? {};
  const branchFilmScripts = (metaMap.get('branchFilmScripts') as Record<string, unknown> | null) ?? {};
  const personFilmScripts = (metaMap.get('personFilmScripts') as Record<string, unknown> | null) ?? {};
  const curatedFilms: Record<string, unknown> = {
    ...branchFilmScripts,
    ...personFilmScripts,
  };
  const filmAudioManifest = (metaMap.get('filmAudioManifest') as Record<string, unknown> | null) ?? {};
  const pdfDossiers = Array.isArray(metaMap.get('pdfDossiers'))
    ? (metaMap.get('pdfDossiers') as unknown[])
    : [];
  const footnotes = Array.isArray(metaMap.get('footnotes'))
    ? (metaMap.get('footnotes') as unknown[])
    : [];
  const researchGaps = Array.isArray(metaMap.get('researchGaps'))
    ? (metaMap.get('researchGaps') as unknown[])
    : [];
  const validationSummary =
    (metaMap.get('validationSummary') as Record<string, unknown> | null) ?? undefined;
  const books = Array.isArray(metaMap.get('books')) ? (metaMap.get('books') as unknown[]) : [];
  const audioInterviews = Array.isArray(metaMap.get('audioInterviews'))
    ? (metaMap.get('audioInterviews') as unknown[])
    : [];

  const assembledCandidate = {
    meta: rawMeta,
    people,
    stories,
    artifacts,
    events,
    places,
    chapters,
    sources,
    footnotes,
    researchGaps,
    ...(validationSummary ? { validationSummary } : {}),
    pdfDossiers,
    books,
    audioInterviews,
    curatedFilms,
    filmAudioManifest,
  };

  const filtered = scopeDataset(assembledCandidate, fullConfig, sortedScopes, preferredRootId);
  const json = JSON.stringify(filtered);
  const etag = await computeScopedEtag(version, cacheKey);
  // A large string already exceeds the byte limit before UTF-8 encoding.
  if (json.length <= MAX_SCOPED_CACHE_BYTES) {
    setScopedCacheEntry(cacheKey, { version, bytes: enc.encode(json), etag });
  }

  return {
    dataset: filtered,
    json,
    etag,
    version,
  };
}

function scopeDataset(
  assembledCandidate: unknown,
  fullConfig: ArchiveSiteConfig,
  sortedScopes: TreeScope[],
  preferredRootId?: string | null,
): ScopedArchiveResult['dataset'] {
  // Defense-in-depth: apply canonical server-side tree filter over SQL-fetched candidates
  const filtered = filterArchiveForTrees(
    assembledCandidate,
    sortedScopes,
    preferredRootId,
    fullConfig,
  ) as ScopedArchiveResult['dataset'];

  const allowedPeopleIds = new Set<string>(
    (filtered.people ?? []).map((p) => String(p.id || '')).filter(Boolean),
  );
  const scopedDefaultRootId =
    typeof filtered.meta?.defaultRootId === 'string' && filtered.meta.defaultRootId
      ? filtered.meta.defaultRootId
      : '';

  // Attach strictly scoped declarative config onto the filtered archive payload
  const scopedConfig = scopeArchiveConfig(
    fullConfig,
    sortedScopes,
    allowedPeopleIds,
    scopedDefaultRootId,
  );

  // Ensure rootPresets reflect the scoped config perspectives when available
  if (filtered.meta && fullConfig.perspectives.length > 0) {
    filtered.meta.rootPresets = scopedConfig.perspectives.map((pr) => ({
      id: pr.id,
      label: pr.labelEn,
      labelNl: pr.labelNl,
      labelEn: pr.labelEn,
      subtitle: pr.subtitleEn,
      subtitleNl: pr.subtitleNl,
      subtitleEn: pr.subtitleEn,
      personId: pr.personId,
      mode: pr.mode,
    }));
  }

  filtered.config = scopedConfig;

  return filtered;
}

/**
 * Loads fail-closed asset ACLs from D1 `archive_asset_scopes`, cached per isolate
 * keyed on `archive_version`. Missing paths MUST be treated as forbidden (fail-closed).
 */
export async function getAssetScopesFromDb(
  db: D1Database,
  knownVersion?: string,
  staticScopes?: () => Promise<Record<string, unknown>>,
): Promise<Map<string, Set<string>>> {
  const version = knownVersion ?? (await getArchiveVersion(db));
  if (cachedAssetScopesMap && cachedAssetScopesVersion === version) {
    return cachedAssetScopesMap;
  }

  const map = new Map<string, Set<string>>();
  const validScopeSet = new Set(scopeIds(await getArchiveConfig(db, version)));
  if (version === '0' && staticScopes) {
    try {
      const manifest = await staticScopes();
      for (const [path, values] of Object.entries(manifest)) {
        if (!Array.isArray(values)) continue;
        const valid = values.filter((id): id is string => typeof id === 'string' && validScopeSet.has(id));
        if (valid.length) map.set(path, new Set(valid));
      }
      return map;
    } catch {
      return new Map();
    }
  }
  const pageSize = 2500;
  let cursor = '';

  try {
    while (true) {
      const res = await db
        .prepare(
          'SELECT asset_path, scopes_json FROM archive_asset_scopes WHERE asset_path > ? ORDER BY asset_path ASC LIMIT ?',
        )
        .bind(cursor, pageSize)
        .all<{ asset_path: string; scopes_json: string }>();
      const rows = res.results ?? [];
      for (const row of rows) {
        cursor = row.asset_path;
        const parsed = parseScopesJson(row.scopes_json).filter((sc) => validScopeSet.has(sc));
        if (parsed.length > 0) {
          map.set(row.asset_path, new Set(parsed));
        }
      }
      if (rows.length < pageSize) break;
    }
  } catch {
    // Fail-closed: return empty map on read error (caller denies non-admin private assets)
    return new Map<string, Set<string>>();
  }

  // Only cache non-empty maps so an unseeded DB doesn't poison the isolate indefinitely
  if (map.size > 0) {
    cachedAssetScopesVersion = version;
    cachedAssetScopesMap = map;
  }
  return map;
}

/**
 * Helper for fail-closed static asset access check against a `getAssetScopesFromDb` Map.
 */
export function isAssetPathAllowed(
  scopeMap: ReadonlyMap<string, ReadonlySet<string>>,
  pathname: string,
  allowedTrees: string[],
): boolean {
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  const required = scopeMap.get(decodedPath) ?? scopeMap.get(pathname);
  if (!required || required.size === 0) return false;
  for (const tree of allowedTrees) {
    if (required.has(tree)) return true;
  }
  return false;
}

/**
 * Generates and persists a new monotonic `archive_version` in `archive_config`,
 * immediately invalidating all in-isolate caches.
 */
export async function bumpArchiveVersion(db: D1Database): Promise<string> {
  const nextVersion = `v${Date.now().toString(36)}-${randomHex(4)}`;
  const nowIso = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO archive_config (key, value_json, updated_at)
       VALUES ('archive_version', ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value_json = excluded.value_json,
         updated_at = excluded.updated_at`,
    )
    .bind(JSON.stringify(nextVersion), nowIso)
    .run();

  invalidateIsolateCaches();
  return nextVersion;
}

export interface UpdateArchiveConfigInput {
  site?: Partial<ArchiveSiteMeta>;
  branches?: ArchiveBranchConfig[];
  tree_scopes?: ArchiveTreeScopeConfig[];
  treeScopes?: ArchiveTreeScopeConfig[];
  perspectives?: ArchivePerspectiveConfig[];
}

/**
 * Updates one or more declarative `archive_config` keys (`site`, `branches`,
 * `tree_scopes`, `perspectives`) in D1 and immediately bumps `archive_version`
 * so all Worker isolate caches & browser ETags invalidate without redeploying.
 */
export async function updateArchiveConfigInDb(
  db: D1Database,
  updates: UpdateArchiveConfigInput,
): Promise<{ updatedKeys: string[]; version: string; config: ArchiveSiteConfig }> {
  const nowIso = new Date().toISOString();
  const nextTreeScopes = updates.tree_scopes ?? updates.treeScopes;
  const current = await getArchiveConfig(db);
  const pendingWrites: Array<[string, unknown]> = [];

  if (updates.site !== undefined) {
    if (!updates.site || typeof updates.site !== 'object' || Array.isArray(updates.site)) {
      throw new Error('`site` must be a JSON object.');
    }
    const mergedSite: ArchiveSiteMeta = {
      ...current.site,
      ...updates.site,
      archivist: {
        ...current.site.archivist,
        ...(updates.site.archivist ?? {}),
      },
      theme: {
        ...current.site.theme,
        ...(updates.site.theme ?? {}),
      },
    };
    pendingWrites.push(['site', mergedSite]);
  }

  if (updates.branches !== undefined || nextTreeScopes !== undefined) {
    if (updates.branches !== undefined && !Array.isArray(updates.branches)) {
      throw new Error('`branches` must be an array.');
    }
    if (nextTreeScopes !== undefined && !Array.isArray(nextTreeScopes)) {
      throw new Error('`tree_scopes` must be an array.');
    }
    resolveBranches(updates.branches ?? current.branches, nextTreeScopes ?? current.treeScopes);
    if (updates.branches !== undefined) pendingWrites.push(['branches', updates.branches]);
    if (nextTreeScopes !== undefined) pendingWrites.push(['tree_scopes', nextTreeScopes]);
  }

  if (updates.perspectives !== undefined) {
    if (!Array.isArray(updates.perspectives)) {
      throw new Error('`perspectives` must be an array.');
    }
    pendingWrites.push(['perspectives', updates.perspectives]);
  }

  if (pendingWrites.length === 0) {
    throw new Error('Geen geldige configuratiesleutels meegegeven (site, branches, tree_scopes, perspectives).');
  }

  const rand = crypto.getRandomValues(new Uint8Array(4));
  const suffix = Array.from(rand, (b) => b.toString(16).padStart(2, '0')).join('');
  const version = `v${Date.now()}-${suffix}`;
  const updatedKeys = pendingWrites.map(([k]) => k);

  const upsertSql = `INSERT INTO archive_config (key, value_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value_json = excluded.value_json,
         updated_at = excluded.updated_at`;
  const stmts = [
    ...pendingWrites.map(([key, value]) =>
      db.prepare(upsertSql).bind(key, JSON.stringify(value), nowIso),
    ),
    db.prepare(upsertSql).bind('archive_version', JSON.stringify(version), nowIso),
  ];

  await db.batch(stmts);
  invalidateIsolateCaches();
  const config = await getArchiveConfig(db, version);
  return { updatedKeys, version, config };
}

// Allowlisted biographical scalar fields that an approved contribution may patch directly
const SAFE_STRING_FIELDS = new Set([
  'displayName',
  'firstName',
  'lastName',
  'maidenName',
  'nickname',
  'birthDate',
  'birthPlace',
  'deathDate',
  'deathPlace',
  'occupation',
  'occupationNl',
  'occupationEn',
  'bio',
  'bioNl',
  'bioEn',
  'notes',
]);

const SAFE_NUMBER_FIELDS = new Set(['birthYear', 'deathYear']);
const SAFE_BOOLEAN_FIELDS = new Set(['isLiving']);

/**
 * Applies an approved family contribution (correction, death-status update, or archival note)
 * directly to a person row in `archive_people` and bumps `archive_version` so the update
 * goes live immediately across `/api/archive` without requiring a redeploy.
 */
export async function applyContributionPatchToDb(
  db: D1Database,
  contribution: ContributionPatchInput,
): Promise<ContributionPatchResult> {
  const personId = String(contribution.personId || '').trim();
  if (!personId) {
    return {
      applied: false,
      detail: 'Geen personId gekoppeld aan bijdrage; handmatige archiefverwerking vereist.',
    };
  }

  const row = await db
    .prepare(
      'SELECT id, tree_scope, branch, display_name, birth_year, is_living, data_json FROM archive_people WHERE id = ? LIMIT 1',
    )
    .bind(personId)
    .first<{
      id: string;
      tree_scope: string;
      branch: string;
      display_name: string;
      birth_year: number | null;
      is_living: number;
      data_json: string;
    }>();

  if (!row) {
    return {
      applied: false,
      detail: `Persoon '${personId}' niet gevonden in archive_people.`,
    };
  }

  if (
    contribution.treeScope &&
    row.tree_scope !== contribution.treeScope &&
    row.tree_scope !== 'core'
  ) {
    return {
      applied: false,
      detail: `Persoon '${personId}' behoort niet tot tak '${contribution.treeScope}'.`,
    };
  }

  const person = safeJsonParse<Record<string, unknown> | null>(row.data_json, null);
  if (!person || typeof person !== 'object') {
    return {
      applied: false,
      detail: `Kon data_json van '${personId}' niet parsen.`,
    };
  }

  const changedFields: string[] = [];
  const proposed =
    contribution.proposedChanges && typeof contribution.proposedChanges === 'object'
      ? contribution.proposedChanges
      : {};

  for (const [key, rawVal] of Object.entries(proposed)) {
    if (rawVal === undefined || rawVal === null) continue;

    if (SAFE_STRING_FIELDS.has(key) && typeof rawVal === 'string') {
      const cleaned = rawVal.trim().slice(0, 8000);
      if (cleaned && person[key] !== cleaned) {
        person[key] = cleaned;
        changedFields.push(key);
      }
      continue;
    }

    if (SAFE_NUMBER_FIELDS.has(key)) {
      const num = typeof rawVal === 'number' ? rawVal : Number(rawVal);
      if (Number.isInteger(num) && num >= 1000 && num <= 2150 && person[key] !== num) {
        person[key] = num;
        changedFields.push(key);
      }
      continue;
    }

    if (SAFE_BOOLEAN_FIELDS.has(key) && typeof rawVal === 'boolean') {
      if (person[key] !== rawVal) {
        person[key] = rawVal;
        changedFields.push(key);
      }
      continue;
    }

    // Special convenience key: `appendBioNote` / `bioNote` appends cleanly to `notes`
    if ((key === 'appendBioNote' || key === 'bioNote') && typeof rawVal === 'string') {
      const noteText = rawVal.trim().slice(0, 2000);
      if (noteText) {
        const existingNotes = typeof person.notes === 'string' ? person.notes.trim() : '';
        const dateTag = new Date().toISOString().slice(0, 10);
        const line = `[Familiebijdrage ${dateTag}] ${noteText}`;
        if (!existingNotes.includes(noteText)) {
          person.notes = existingNotes ? `${existingNotes}\n\n${line}` : line;
          changedFields.push('notes');
        }
      }
    }
  }

  // Consistency rule: recording a deathDate or deathYear implies isLiving = false unless explicitly set
  if (
    (changedFields.includes('deathYear') || changedFields.includes('deathDate')) &&
    !changedFields.includes('isLiving') &&
    person.isLiving !== false
  ) {
    person.isLiving = false;
    changedFields.push('isLiving');
  }

  // Fallback for approved freeform notes/corrections without structured proposedChanges keys
  if (changedFields.length === 0) {
    const title = String(contribution.title || '').trim().slice(0, 180);
    const summary = String(contribution.summary || '').trim().slice(0, 2000);
    if (!summary && !title) {
      return {
        applied: false,
        detail: 'Geen toepasbare wijzigingen of toelichting gevonden in bijdrage.',
      };
    }
    const existingNotes = typeof person.notes === 'string' ? person.notes.trim() : '';
    const dateTag = new Date().toISOString().slice(0, 10);
    const entry = `[Familiebijdrage ${dateTag} · ${contribution.category}] ${title ? `${title}: ` : ''}${summary}`.trim();
    if (!existingNotes.includes(summary || title)) {
      person.notes = existingNotes ? `${existingNotes}\n\n${entry}` : entry;
      changedFields.push('notes');
    } else {
      return {
        applied: false,
        detail: 'Deze bijdrage was al eerder vastgelegd in de aantekeningen van deze persoon.',
      };
    }
  }

  const nextDisplayName =
    typeof person.displayName === 'string' && person.displayName.trim()
      ? person.displayName.trim()
      : row.display_name;
  const nextBirthYear =
    typeof person.birthYear === 'number' && Number.isInteger(person.birthYear)
      ? person.birthYear
      : row.birth_year;
  const nextIsLiving = person.isLiving === true ? 1 : 0;
  const nowIso = new Date().toISOString();

  await db
    .prepare(
      `UPDATE archive_people
       SET display_name = ?, birth_year = ?, is_living = ?, data_json = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(
      nextDisplayName,
      nextBirthYear,
      nextIsLiving,
      JSON.stringify(person),
      nowIso,
      personId,
    )
    .run();

  const nextVersion = await bumpArchiveVersion(db);

  return {
    applied: true,
    version: nextVersion,
    detail: `Bijgewerkt voor ${nextDisplayName} (${changedFields.join(', ')}) · versie ${nextVersion}`,
  };
}
