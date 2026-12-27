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
  branchToTreeScope,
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

export type ArchivePayloadMode = 'full' | 'core';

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
    wireFormat?: typeof CORE_WIRE.wireFormat;
    deferred?: typeof CORE_WIRE.deferred;
    verificationSummaries?: Record<string, { summaryNl: string; summaryEn: string }>;
    personEventsDict?: Record<string, Record<string, unknown>>;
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
  mode: ArchivePayloadMode | 'sources' | 'films' | 'story' | 'artifact' = 'full',
) {
  const sortedScopes = [...normalizeTreeScopes(allowedTrees, config)].sort();
  const safeRole = role === 'admin' ? 'admin' : 'member';
  const rootKey = preferredRootId ? preferredRootId.trim() : '';
  const format = mode === 'core' ? CORE_WIRE.wireFormat : mode;
  return {
    sortedScopes,
    cacheKey: JSON.stringify([version, sortedScopes, safeRole, rootKey, format]),
    prefix: mode === 'core' || mode === 'story' || mode === 'artifact' ? format + '-' : '',
  };
}

async function computeScopedEtag(
  version: string,
  { cacheKey, prefix }: ReturnType<typeof buildScopedCacheKey>,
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
  const etag = `"${prefix}${cleanVer}-${hex}"`;
  setScopedEtagEntry(version, cacheKey, etag);
  return etag;
}

/**
 * Fast-path `If-None-Match` validator backed by `archive_version` + 32-entry ETag map.
 * Because `archive_version` is bumped monotonically on every seed, applied contribution,
 * and admin config update, the strong ETag is uniquely determined by
 * `(version, sortedScopes, role, preferredRootId, format)`. This lets `GET /api/archive` answer
 * `304 Not Modified` in < 3 ms with zero full-table D1 reads on BOTH warm and cold isolates.
 */
export async function checkScopedArchiveEtag(
  db: D1Database,
  allowedTrees: string[],
  role: string,
  ifNoneMatchHeader: string | null,
  preferredRootId?: string | null,
  mode: ArchivePayloadMode = 'full',
): Promise<{ matched: boolean; etag: string | null; version: string }> {
  const version = await getArchiveVersion(db);
  if (version === '0' || !ifNoneMatchHeader) return { matched: false, etag: null, version };
  const config = await getArchiveConfig(db, version);
  const key = buildScopedCacheKey(config, version, allowedTrees, role, preferredRootId, mode);
  const expectedEtag = await computeScopedEtag(version, key);

  const matched = matchesArchiveEtag(ifNoneMatchHeader, expectedEtag);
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

async function fetchArchiveMetaMap(db: D1Database, mode: ArchivePayloadMode | 'films'): Promise<Map<string, unknown>> {
  const filmKeys = "('branchFilmScripts', 'personFilmScripts', 'filmAudioManifest')";
  const where = mode === 'full' ? '' : ` WHERE key ${mode === 'core' ? 'NOT IN' : 'IN'} ${filmKeys}`;
  const res = await db.prepare('SELECT key, value_json FROM archive_meta' + where).all<{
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

const WIRE_BILINGUAL_TRIPLES: ReadonlyArray<readonly [string, string, string]> = [
  ['bio', 'bioNl', 'bioEn'],
  ['title', 'titleNl', 'titleEn'],
  ['summary', 'summaryNl', 'summaryEn'],
  ['body', 'bodyNl', 'bodyEn'],
  ['description', 'descriptionNl', 'descriptionEn'],
  ['name', 'nameNl', 'nameEn'],
  ['occupation', 'occupationNl', 'occupationEn'],
];

function stripRedundantBilingualBase(row: Record<string, unknown>): Record<string, unknown> {
  let copy: Record<string, unknown> | null = null;
  for (let i = 0; i < WIRE_BILINGUAL_TRIPLES.length; i += 1) {
    const [base, nl, en] = WIRE_BILINGUAL_TRIPLES[i]!;
    const bv = row[base];
    if (typeof bv !== 'string' || bv.length === 0) continue;
    const ev = row[en];
    const nv = row[nl];
    // Omit `base` ONLY when rehydration (`en ?? nl`) reproduces `base` identically!
    const matchesEn = typeof ev === 'string' && ev === bv;
    const matchesNlOnly = ev === undefined && typeof nv === 'string' && nv === bv;
    if (matchesEn || matchesNlOnly) {
      if (!copy) copy = { ...row };
      delete copy[base];
    }
  }
  return copy ?? row;
}

function isEventStrictSubset(
  personEv: Record<string, unknown>,
  topEv: Record<string, unknown>,
): boolean {
  for (const [key, val] of Object.entries(personEv)) {
    if (val === undefined) continue;
    const topVal = topEv[key];
    if (Array.isArray(val)) {
      if (!Array.isArray(topVal) || val.length !== topVal.length) return false;
      for (let i = 0; i < val.length; i += 1) {
        if (val[i] !== topVal[i]) return false;
      }
    } else if (topVal !== val) {
      return false;
    }
  }
  return true;
}

const CORE_WIRE = {
  wireFormat: 'core-v2',
  deferred: { sources: true, films: true, storyBodies: true, artifactTexts: true },
} as const;

type StoryRow = FilteredArchive['stories'][number];
type ArtifactRow = FilteredArchive['artifacts'][number] & { parsedText?: string; ocrText?: string };

function plainStoryText(text: string): string {
  return text
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/^\s*(?:---+|___+|\*\*\*+)\s*$/gm, ' ')
    .replace(/^\s*(?:#{1,6}|>|[-*•]|\d+[.)])\s+/gm, '')
    .replace(/[*#_\x60]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function storyExcerpt(plain: string): string {
  if (plain.length <= 280) return plain;
  const cut = plain.lastIndexOf(' ', 279);
  return plain.slice(0, cut > 210 ? cut : 279) + '…';
}

function storyMetadata(story: StoryRow) {
  const { body, bodyNl, bodyEn, summary, summaryNl, summaryEn } = story;
  const text = bodyNl || bodyEn || body || '';
  const plain = plainStoryText(text || summaryNl || summaryEn || summary || '');
  const wordCount = plain ? plain.split(' ').length : 0;
  const differs = (value?: string, teaser?: string) =>
    Boolean(value?.trim() && value.trim() !== teaser?.trim());

  return {
    summary: summary?.trim() ? summary : summaryEn || summaryNl || storyExcerpt(plainStoryText(body || text)),
    summaryNl: summaryNl?.trim() || !bodyNl ? summaryNl : storyExcerpt(plain),
    summaryEn: summaryEn?.trim() || !bodyEn ? summaryEn : storyExcerpt(plainStoryText(bodyEn)),
    wordCount,
    readMinutes: Math.max(1, Math.round(wordCount / 200)),
    hasMultiParagraph: /\n\n|\*\*|^#{1,4}\s/m.test(text),
    hasBody: differs(body, summary || summaryEn || summaryNl) ||
      differs(bodyNl, summaryNl || summary) || differs(bodyEn, summaryEn || summary),
  };
}

// Keep the normalized containment threshold in sync with ArtifactLightbox.
function isDistinctTranscription(text?: string, summary?: string): boolean {
  if (!text?.trim()) return false;
  if (!summary?.trim()) return true;
  const normalize = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const a = normalize(text);
  const b = normalize(summary);
  if (!a || a === b) return false;
  if (b.length > 24 && (a.includes(b) || b.includes(a))) {
    return Math.max(a.length, b.length) / Math.min(a.length, b.length) >= 1.15;
  }
  return true;
}

function hasParsedText(a: ArtifactRow): boolean {
  const nl = a.summaryNl || a.summary || a.summaryEn;
  const en = a.summaryEn || a.summary || a.summaryNl;
  return isDistinctTranscription(a.parsedTextNl, nl) ||
    isDistinctTranscription(a.parsedTextEn, en) ||
    [a.parsedText, a.ocrText].some(text =>
      isDistinctTranscription(text, nl) && isDistinctTranscription(text, en));
}

/**
 * Wire compaction for `GET /api/archive?mode=core`:
 * 1. Replaces duplicated `people[].events` entries that are strict subsets of top-level `events[]`
 *    with their string IDs, and factors repeated person-only event objects (seen >= 2 times) into
 *    `personEventsDict` while preserving all unique person-only events inline.
 * 2. Strips unambiguous `base === en` (or `base === nl` when `en` absent) duplicate strings.
 * 3. Factors repeated `verificationDetails.{summaryNl,summaryEn}` tier templates into
 *    `verificationSummaries`.
 * 4. Clears deferred `sources`, `curatedFilms`, and `filmAudioManifest` (served by scoped
 *    on-demand endpoints `/api/archive/sources` and `/api/archive/films`).
 * 5. Retains teasers and reading metadata while deferring story bodies and artifact text.
 */
function compactArchiveForCoreWire(
  filtered: ScopedArchiveResult['dataset'],
): ScopedArchiveResult['dataset'] {
  const rawEvents = (filtered.events ?? []) as unknown as Record<string, unknown>[];
  const topEventsById = new Map<string, Record<string, unknown>>();
  for (let i = 0; i < rawEvents.length; i += 1) {
    const ev = rawEvents[i]!;
    if (typeof ev.id === 'string' && ev.id) topEventsById.set(ev.id, ev);
  }

  // Pass 1: count identical person-only event objects shared across >= 2 people so we factor them once
  const rawPeople = (filtered.people ?? []) as unknown as Record<string, unknown>[];
  const personOnlyCount = new Map<string, { sig: string; count: number; ev: Record<string, unknown>; conflict: boolean }>();
  for (let i = 0; i < rawPeople.length; i += 1) {
    const pevs = rawPeople[i]!.events;
    if (!Array.isArray(pevs)) continue;
    for (let j = 0; j < pevs.length; j += 1) {
      const ev = pevs[j];
      if (!ev || typeof ev !== 'object') continue;
      const evObj = ev as Record<string, unknown>;
      const id = typeof evObj.id === 'string' ? evObj.id : '';
      if (!id || topEventsById.has(id)) continue;
      const sig = JSON.stringify(evObj);
      const existing = personOnlyCount.get(id);
      if (!existing) {
        personOnlyCount.set(id, { sig, count: 1, ev: evObj, conflict: false });
      } else if (existing.sig === sig) {
        existing.count += 1;
      } else {
        existing.conflict = true;
      }
    }
  }

  const personEventsDict: Record<string, Record<string, unknown>> = Object.create(null);
  for (const [id, info] of personOnlyCount.entries()) {
    if (!info.conflict && info.count >= 2) {
      personEventsDict[id] = stripRedundantBilingualBase(info.ev);
    }
  }

  const verificationSummaries: Record<string, { summaryNl: string; summaryEn: string }> = Object.create(null);

  const compactPeople = rawPeople.map((rawPerson) => {
    const p = { ...stripRedundantBilingualBase(rawPerson) };

    // Factor repeated verificationDetails tier summaries
    const vd = p.verificationDetails as Record<string, unknown> | undefined;
    if (vd && typeof vd === 'object' && typeof vd.tier === 'string' && vd.tier) {
      const tier = vd.tier;
      const sNl = typeof vd.summaryNl === 'string' ? vd.summaryNl : '';
      const sEn = typeof vd.summaryEn === 'string' ? vd.summaryEn : '';
      if (sNl && sEn) {
        let tmpl = verificationSummaries[tier];
        if (!tmpl) {
          tmpl = { summaryNl: sNl, summaryEn: sEn };
          verificationSummaries[tier] = tmpl;
        }
        if (tmpl.summaryNl === sNl && tmpl.summaryEn === sEn) {
          const compactVd = { ...vd };
          delete compactVd.summaryNl;
          delete compactVd.summaryEn;
          p.verificationDetails = compactVd;
        }
      }
    }

    // Compact people[].events losslessly
    if (Array.isArray(p.events) && p.events.length > 0) {
      p.events = (p.events as unknown[]).map((item) => {
        if (typeof item === 'string') return item;
        if (!item || typeof item !== 'object') return item;
        const evObj = item as Record<string, unknown>;
        const id = typeof evObj.id === 'string' ? evObj.id : '';
        if (id) {
          const topEv = topEventsById.get(id);
          if (topEv && isEventStrictSubset(evObj, topEv)) {
            return id;
          }
          if (personEventsDict[id]) {
            return id;
          }
        }
        return stripRedundantBilingualBase(evObj);
      });
    }
    return p;
  });

  const compactEvents = rawEvents.map(stripRedundantBilingualBase);
  const compactArtifacts = (filtered.artifacts ?? []).map((artifact: ArtifactRow) => {
    const rest: ResourceRow = { ...artifact, hasParsedText: hasParsedText(artifact) };
    delete rest.ocrText;
    for (const key of Object.keys(rest)) {
      if (key.startsWith('parsedText')) delete rest[key];
    }
    return stripRedundantBilingualBase(rest);
  });
  const compactStories = (filtered.stories ?? []).map((story) => {
    const rest: ResourceRow = { ...story, ...storyMetadata(story) };
    for (const key of Object.keys(rest)) {
      if (key.startsWith('body')) delete rest[key];
    }
    return stripRedundantBilingualBase(rest);
  });
  const compactPlaces = ((filtered.places ?? []) as unknown as Record<string, unknown>[]).map(
    stripRedundantBilingualBase,
  );

  return {
    ...filtered,
    people: compactPeople as unknown as ScopedArchiveResult['dataset']['people'],
    events: compactEvents as unknown as ScopedArchiveResult['dataset']['events'],
    artifacts: compactArtifacts as unknown as ScopedArchiveResult['dataset']['artifacts'],
    stories: compactStories as unknown as ScopedArchiveResult['dataset']['stories'],
    places: compactPlaces as unknown as ScopedArchiveResult['dataset']['places'],
    sources: [],
    curatedFilms: {},
    filmAudioManifest: {},
    ...CORE_WIRE,
    verificationSummaries,
    personEventsDict,
  };
}

function collectSourceIds(rows: Record<string, unknown>[], ids: Set<string>): void {
  for (const row of rows) {
    if (!Array.isArray(row?.sourceIds)) continue;
    for (const id of row.sourceIds) if (typeof id === 'string' && id) ids.add(id);
  }
}

async function staticEtag(json: string, prefix = ''): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(json)));
  return `"${prefix}static-${Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')}"`;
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
  modeOrStatic: ArchivePayloadMode | (() => Promise<unknown>) = 'full',
  staticArchive?: () => Promise<unknown>,
): Promise<ScopedArchiveResult> {
  // Retain the kit's original fifth-argument static loader for existing callers.
  const mode = typeof modeOrStatic === 'function' ? 'full' : modeOrStatic;
  if (typeof modeOrStatic === 'function') staticArchive = modeOrStatic;
  const core = mode === 'core';
  const version = await getArchiveVersion(db);
  const fullConfig = await getArchiveConfig(db, version);
  const key = buildScopedCacheKey(fullConfig, version, allowedTrees, role, preferredRootId, mode);
  const { sortedScopes, cacheKey } = key;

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
    const dataset = core ? compactArchiveForCoreWire(emptyDataset) : emptyDataset;
    const json = JSON.stringify(dataset);
    const etag = await computeScopedEtag(version, key);
    return { dataset, json, etag, version };
  }

  if (version === '0' && staticArchive) {
    const scoped = scopeDataset(await staticArchive(), fullConfig, sortedScopes, preferredRootId);
    const dataset = core ? compactArchiveForCoreWire(scoped) : scoped;
    const json = JSON.stringify(dataset);
    return { dataset, json, etag: await staticEtag(json, key.prefix), version };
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
    fetchArchiveMetaMap(db, mode),
    fetchPaginatedScopedJsonRows<Record<string, unknown>>(db, 'archive_people', sqlScopes, 350),
    fetchPaginatedScopedJsonRows<Record<string, unknown>>(db, 'archive_stories', sqlScopes, 250),
    fetchPaginatedScopedJsonRows<Record<string, unknown>>(db, 'archive_artifacts', sqlScopes, 450),
    fetchPaginatedScopedJsonRows<Record<string, unknown>>(db, 'archive_events', sqlScopes, 900),
    fetchPaginatedMultiScopeJsonRows<Record<string, unknown>>(db, 'archive_places', allowedSet, isFullScope, 250),
    fetchChronicleRows<Record<string, unknown>>(db, allowedSet, isFullScope),
    core ? [] : fetchPaginatedMultiScopeJsonRows<Record<string, unknown>>(
      db, 'archive_sources', allowedSet, isFullScope, 1500,
    ),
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

  // The canonical filter intersects stubs with references on visible people and events.
  // Never query archive_sources (even COUNT) for a core request.
  const stubIds = new Set<string>();
  if (core) {
    collectSourceIds(people, stubIds);
    collectSourceIds(events, stubIds);
  }
  const assembledCandidate = {
    meta: rawMeta,
    people,
    stories,
    artifacts,
    events,
    places,
    chapters,
    sources: core ? Array.from(stubIds, (id) => ({ id })) : sources,
    footnotes,
    researchGaps,
    ...(validationSummary ? { validationSummary } : {}),
    pdfDossiers,
    books,
    audioInterviews,
    curatedFilms,
    filmAudioManifest,
  };

  const scoped = scopeDataset(assembledCandidate, fullConfig, sortedScopes, preferredRootId);
  const filtered = core ? compactArchiveForCoreWire(scoped) : scoped;
  // A full register can include unreferenced sources. Only use its seeded count at full scope.
  const total = (rawMeta.stats as { totalSources?: number } | undefined)?.totalSources;
  if (core && isFullScope && typeof total === 'number' && total > stubIds.size && filtered.meta?.stats) {
    (filtered.meta.stats as Record<string, unknown>).totalSources = total;
  }
  const json = JSON.stringify(filtered);
  const etag = await computeScopedEtag(version, key);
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

type ResourceRow = Record<string, unknown>;

type DetailKind = 'story' | 'artifact';
type StaticArchiveLoader = () => Promise<unknown>;

async function readDetailItem(
  db: D1Database, kind: DetailKind, id: string, sqlScopes: string[],
): Promise<(StoryRow & ArtifactRow) | null> {
  const table = kind === 'story' ? 'archive_stories' : 'archive_artifacts';
  const row = await db.prepare(
    `SELECT data_json FROM ${table} WHERE id = ? AND tree_scope IN (${sqlScopes.map(() => '?').join(', ')}) LIMIT 1`,
  ).bind(id, ...sqlScopes).first<{ data_json: string }>();
  const item = safeJsonParse<(StoryRow & ArtifactRow) | null>(row?.data_json, null);
  if (!item || item.id !== id) return null;
  const links = item.linkedPersonIds ?? [];
  if (!Array.isArray(links) || !links.every(pid => typeof pid === 'string' && pid)) return null;
  return item;
}

/** Give the canonical tree filter only the requested item and the links it needs to authorize. */
async function readDetailCandidates(db: D1Database, kind: DetailKind, id: string, scopes: string[]) {
  const sqlScopes = [...scopes, 'core'];
  const item = await readDetailItem(db, kind, id, sqlScopes);
  if (!item) return null;
  const story = kind === 'story' ? item : null;
  const artifact = kind === 'artifact' ? item
    : typeof item.artifactId === 'string' && item.artifactId
      ? await readDetailItem(db, 'artifact', item.artifactId, sqlScopes) : null;

  // Both the SQL scope and the JSON branch must pass, including for shared people.
  const linked = [...(story?.linkedPersonIds ?? []), ...(artifact?.linkedPersonIds ?? [])];
  const people = linked.length ? (await db.prepare(
    `SELECT id, json_extract(data_json, '$.branch') AS branch FROM archive_people
     WHERE id IN (SELECT value FROM json_each(?))
       AND tree_scope IN (${sqlScopes.map(() => '?').join(', ')})
       AND json_valid(data_json) AND json_extract(data_json, '$.id') = id`,
  ).bind(JSON.stringify(linked), ...sqlScopes).all<{ id: string; branch: string }>()).results : [];
  return { people, stories: story ? [story] : [], artifacts: artifact ? [artifact] : [] };
}

async function getScopedDetailFromDb(
  db: D1Database, allowedTrees: string[], kind: DetailKind, id: string,
  staticArchive?: StaticArchiveLoader, role = 'member',
) {
  const version = await getArchiveVersion(db);
  const config = await getArchiveConfig(db, version);
  const key = buildScopedCacheKey(config, version, allowedTrees, role, id, kind);
  if (!key.sortedScopes.length) return null;
  const useStatic = version === '0' && !!staticArchive;
  const candidates = useStatic ? await staticArchive() : await readDetailCandidates(db, kind, id, key.sortedScopes);
  if (!candidates) return null;
  const scoped = filterArchiveForTrees(candidates, key.sortedScopes, null, config) as FilteredArchive;
  const item: StoryRow & ArtifactRow | undefined = kind === 'story'
    ? scoped.stories.find(story => story.id === id)
    : scoped.artifacts.find(artifact => artifact.id === id);
  if (!item) return null;

  const detail = kind === 'story' ? {
    id, body: item.body, bodyNl: item.bodyNl, bodyEn: item.bodyEn,
    sourceCitation: item.sourceCitation, linkedPersonIds: item.linkedPersonIds,
    artifactId: item.artifactId, ...storyMetadata(item),
  } : {
    id, parsedText: item.parsedText, parsedTextNl: item.parsedTextNl,
    parsedTextEn: item.parsedTextEn, ocrText: item.ocrText, hasParsedText: hasParsedText(item),
  };
  // A validator is never proof of access. Only compute it after checking the current rows.
  const etag = useStatic ? await staticEtag(JSON.stringify(detail), key.prefix) : await computeScopedEtag(version, key);
  return { detail, etag, version };
}

export function getScopedStoryDetailFromDb(
  db: D1Database, allowedTrees: string[], storyId: string, staticArchive?: StaticArchiveLoader, role?: string,
) {
  return getScopedDetailFromDb(db, allowedTrees, 'story', storyId, staticArchive, role);
}

export function getScopedArtifactDetailFromDb(
  db: D1Database, allowedTrees: string[], artifactId: string, staticArchive?: StaticArchiveLoader, role?: string,
) {
  return getScopedDetailFromDb(db, allowedTrees, 'artifact', artifactId, staticArchive, role);
}

function personSourceIds(person: ResourceRow): Set<string> {
  const ids = new Set<string>();
  collectSourceIds([person], ids);
  if (Array.isArray(person.events)) collectSourceIds(person.events, ids);
  return ids;
}

async function getScopedArchiveSourcesFromDb(
  db: D1Database,
  scopes: Set<string>,
  full: boolean,
  person?: ResourceRow,
): Promise<ResourceRow[]> {
  if (scopes.size === 0) return [];
  if (!person) {
    return fetchPaginatedMultiScopeJsonRows(db, 'archive_sources', scopes, full, 1500);
  }

  const wanted = personSourceIds(person);
  // Some archives store timeline sources only on the canonical event.
  const participants = [...scopes, 'core'];
  const events = await db.prepare(
    `SELECT json_extract(e.data_json, '$.sourceIds') AS source_ids FROM archive_events e
     WHERE EXISTS (SELECT 1 FROM json_each(e.data_json, '$.personIds') p WHERE p.value = ?)
       AND NOT EXISTS (
         SELECT 1 FROM json_each(e.data_json, '$.personIds') p
         LEFT JOIN archive_people a ON a.id = p.value
         WHERE a.id IS NULL OR a.tree_scope NOT IN (${participants.map(() => '?').join(', ')})
       )`,
  ).bind(person.id, ...participants).all<{ source_ids: string | null }>();
  for (const event of events.results) {
    collectSourceIds([{ sourceIds: safeJsonParse(event.source_ids, []) }], wanted);
  }

  const sources: ResourceRow[] = [];
  const ids = [...wanted].sort();
  for (let i = 0; i < ids.length; i += 80) {
    const batch = ids.slice(i, i + 80);
    const rows = await db.prepare(
      `SELECT id, tree_scopes_json, data_json FROM archive_sources
       WHERE id IN (${batch.map(() => '?').join(', ')}) ORDER BY id ASC`,
    ).bind(...batch).all<{ id: string; tree_scopes_json: string; data_json: string }>();
    for (const row of rows.results) {
      if (!full && !parseScopesJson(row.tree_scopes_json).some((scope) => scopes.has(scope))) continue;
      const parsed = safeJsonParse<ResourceRow | null>(row.data_json, null);
      if (parsed && parsed.id === row.id) sources.push(parsed);
    }
  }
  return sources;
}

async function getScopedArchiveFilmsFromDb(
  db: D1Database, config: ArchiveSiteConfig, scopes: TreeScope[],
): Promise<ResourceRow> {
  if (!scopes.length) return { curatedFilms: {}, filmAudioManifest: {} };
  const sqlScopes = [...scopes, 'core'];
  const [meta, people] = await Promise.all([
    fetchArchiveMetaMap(db, 'films'),
    db.prepare(`SELECT id, json_extract(data_json, '$.branch') AS branch FROM archive_people
      WHERE tree_scope IN (${sqlScopes.map(() => '?').join(', ')}) ORDER BY id`)
      .bind(...sqlScopes).all<{ id: string; branch: string }>(),
  ]);
  // Apply the same branch, linked-person and clip-prefix checks as the full archive.
  const { curatedFilms, filmAudioManifest } = filterArchiveForTrees({
    people: people.results,
    curatedFilms: {
      ...(meta.get('branchFilmScripts') as ResourceRow),
      ...(meta.get('personFilmScripts') as ResourceRow),
    },
    filmAudioManifest: meta.get('filmAudioManifest'),
  }, scopes, null, config);
  return { curatedFilms, filmAudioManifest };
}

export function matchesArchiveEtag(header: string | null, etag: string): boolean {
  return !!header && header.split(',').some((value) => {
    const tag = value.trim().replace(/^W\//, '');
    return tag === '*' || tag === etag;
  });
}

/** A null result means the requested person is absent or forbidden, even for If-None-Match: *. */
export async function getScopedArchiveResourceFromDb(
  db: D1Database,
  resource: 'sources' | 'films',
  allowedTrees: string[],
  role: string,
  personId: string,
  ifNoneMatch: string | null,
  staticArchive: () => Promise<unknown>,
): Promise<{ json: string | null; version: string; etag: string } | null> {
  const version = await getArchiveVersion(db);
  const config = await getArchiveConfig(db, version);
  const key = buildScopedCacheKey(config, version, allowedTrees, role, personId, resource);
  const { sortedScopes, cacheKey } = key;
  const scopes = new Set(sortedScopes);
  const full = scopes.size > 0 && config.treeScopes.every((scope) => scopes.has(scope.id));

  if (version === '0') {
    const scoped = scopeDataset(await staticArchive(), config, sortedScopes);
    const person = personId ? scoped.people.find((p) => p.id === personId) : undefined;
    if (personId && !person) return null;
    const ids = person && personSourceIds(person as unknown as ResourceRow);
    if (ids) {
      for (const event of scoped.events) {
        if (event.personIds?.includes(personId)) {
          for (const id of event.sourceIds ?? []) ids.add(id);
        }
      }
    }
    const sources = ids ? scoped.sources.filter((source) => ids.has(source.id)) : scoped.sources;
    const json = JSON.stringify(resource === 'sources'
      ? { sources, count: sources.length, version }
      : { curatedFilms: scoped.curatedFilms, filmAudioManifest: scoped.filmAudioManifest, version });
    return { json, version, etag: await staticEtag(json) };
  }

  let person: ResourceRow | undefined;
  if (personId) {
    if (!scopes.size) return null;
    const row = await db.prepare('SELECT id, tree_scope, data_json FROM archive_people WHERE id = ? LIMIT 1')
      .bind(personId).first<{ id: string; tree_scope: string; data_json: string }>();
    if (!row || (row.tree_scope !== 'core' && !scopes.has(row.tree_scope))) return null;
    person = safeJsonParse<ResourceRow | undefined>(row.data_json, undefined);
    if (!person || person.id !== personId) return null;
    const branch = branchToTreeScope(typeof person.branch === 'string' ? person.branch : undefined, config);
    if (branch !== 'core' && !(branch ? scopes.has(branch) : full)) return null;
  }

  const etag = await computeScopedEtag(version, key);
  if (matchesArchiveEtag(ifNoneMatch, etag)) return { json: null, version, etag };
  const cached = scopedArchiveCache.get(cacheKey);
  if (cached?.version === version) return { json: dec.decode(cached.bytes), version, etag };

  let payload: ResourceRow;
  if (resource === 'sources') {
    const sources = await getScopedArchiveSourcesFromDb(db, scopes, full, person);
    payload = { sources, count: sources.length };
  } else {
    payload = await getScopedArchiveFilmsFromDb(db, config, sortedScopes);
  }
  const json = JSON.stringify({ ...payload, version });
  if (json.length <= MAX_SCOPED_CACHE_BYTES) {
    setScopedCacheEntry(cacheKey, { version, bytes: enc.encode(json), etag });
  }
  return { json, version, etag };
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
    // Fail-closed: return empty map on read error (caller denies all private assets)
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
    !contribution.treeScope ||
    (row.tree_scope !== contribution.treeScope && row.tree_scope !== 'core')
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

  const update = await db
    .prepare(
      `UPDATE archive_people
       SET display_name = ?, birth_year = ?, is_living = ?, data_json = ?, updated_at = ?
       WHERE id = ? AND tree_scope = ? AND data_json = ?`,
    )
    .bind(
      nextDisplayName,
      nextBirthYear,
      nextIsLiving,
      JSON.stringify(person),
      nowIso,
      personId,
      row.tree_scope,
      row.data_json,
    )
    .run();
  if (!update.success || update.meta.changes !== 1) {
    return { applied: false, detail: 'De persoon is intussen gewijzigd. Controleer de bijdrage opnieuw.' };
  }

  const nextVersion = await bumpArchiveVersion(db);

  return {
    applied: true,
    version: nextVersion,
    detail: `Bijgewerkt voor ${nextDisplayName} (${changedFields.join(', ')}) · versie ${nextVersion}`,
  };
}
