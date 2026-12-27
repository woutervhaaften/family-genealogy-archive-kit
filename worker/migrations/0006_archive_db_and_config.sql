-- D1 Database & Declarative Archive Config Schema
-- Stores all family-specific labels, branch/scope definitions, perspectives,
-- starter prompts, structured genealogy records, and fail-closed media ACLs
-- in Cloudflare D1 (`family-archive`).
--
-- Idempotent migration (safe to re-apply); does not touch migrations 0001–0005.

-- 1. Declarative site & family configuration + monotonic archive_version
CREATE TABLE IF NOT EXISTS archive_config (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 2. Dataset metadata & document/film manifests
-- Keys: meta, books, pdfDossiers, audioInterviews, branchFilmScripts,
--       personFilmScripts, filmAudioManifest, footnotes, researchGaps, validationSummary
CREATE TABLE IF NOT EXISTS archive_meta (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 3. People (branch- & scope-indexed)
CREATE TABLE IF NOT EXISTS archive_people (
  id TEXT PRIMARY KEY,
  tree_scope TEXT NOT NULL,
  branch TEXT NOT NULL,
  display_name TEXT NOT NULL,
  birth_year INTEGER,
  is_living INTEGER DEFAULT 0,
  data_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_archive_people_scope_branch
  ON archive_people (tree_scope, branch);

-- 4. Stories (branch- & year-indexed)
CREATE TABLE IF NOT EXISTS archive_stories (
  id TEXT PRIMARY KEY,
  tree_scope TEXT NOT NULL,
  branch TEXT NOT NULL,
  year INTEGER,
  category TEXT DEFAULT '',
  data_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_archive_stories_scope_year
  ON archive_stories (tree_scope, year);

-- 5. Archival artifacts & scans (branch- & year-indexed)
CREATE TABLE IF NOT EXISTS archive_artifacts (
  id TEXT PRIMARY KEY,
  tree_scope TEXT NOT NULL,
  branch TEXT NOT NULL,
  year INTEGER,
  kind TEXT DEFAULT '',
  data_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_archive_artifacts_scope_year
  ON archive_artifacts (tree_scope, year);

-- 6. Historic places (multi-scope JSON array)
CREATE TABLE IF NOT EXISTS archive_places (
  id TEXT PRIMARY KEY,
  tree_scopes_json TEXT NOT NULL,
  country TEXT DEFAULT '',
  data_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_archive_places_country
  ON archive_places (country);

-- 7. Life & historical events (scope- & year-indexed)
CREATE TABLE IF NOT EXISTS archive_events (
  id TEXT PRIMARY KEY,
  tree_scope TEXT NOT NULL,
  year INTEGER,
  event_type TEXT DEFAULT '',
  data_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_archive_events_scope_year
  ON archive_events (tree_scope, year);

-- 8. Narrative chronicle chapters (ordered, multi-scope JSON array)
CREATE TABLE IF NOT EXISTS archive_chronicle (
  id TEXT PRIMARY KEY,
  chapter_order INTEGER NOT NULL,
  tree_scopes_json TEXT NOT NULL,
  data_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_archive_chronicle_order
  ON archive_chronicle (chapter_order);

-- 9. Institutional & family sources (multi-scope JSON array; 6,700+ records)
CREATE TABLE IF NOT EXISTS archive_sources (
  id TEXT PRIMARY KEY,
  tree_scopes_json TEXT NOT NULL,
  source_type TEXT DEFAULT '',
  data_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_archive_sources_type
  ON archive_sources (source_type);

-- 10. Fail-closed static asset access control list (replaces public/data/asset-scopes.json)
CREATE TABLE IF NOT EXISTS archive_asset_scopes (
  asset_path TEXT PRIMARY KEY,
  scopes_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
