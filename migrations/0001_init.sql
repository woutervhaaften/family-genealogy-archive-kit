-- Cloudflare D1 schema for Family Genealogy Archive Kit
-- Stores family members, admin roles, per-tree viewing scopes, OAuth avatars,
-- audit logs, and centralized archival source document index.

CREATE TABLE IF NOT EXISTS users (
  email TEXT PRIMARY KEY COLLATE NOCASE,
  name TEXT NOT NULL,
  greeting TEXT NOT NULL,
  relation TEXT DEFAULT '',
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  allowed_trees TEXT NOT NULL DEFAULT '[]',
  default_root_id TEXT DEFAULT NULL,
  avatar_url TEXT DEFAULT NULL,
  added_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_login_at TEXT DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  method TEXT NOT NULL,
  detail TEXT DEFAULT NULL,
  ip_country TEXT DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_at ON audit_logs (at DESC);

CREATE TABLE IF NOT EXISTS source_documents (
  source_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  tree_scope TEXT NOT NULL,
  original_url TEXT,
  app_path TEXT,
  onedrive_rel_path TEXT,
  mime_type TEXT,
  byte_size INTEGER DEFAULT 0,
  sha256 TEXT,
  downloaded_at TEXT,
  status TEXT NOT NULL DEFAULT 'linked'
);
