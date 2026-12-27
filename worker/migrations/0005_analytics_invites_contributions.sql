-- Activity telemetry, personal WhatsApp invite links, and family archive contributions inbox
-- Idempotent migration safe for Cloudflare D1 (`family-archive`)

CREATE TABLE IF NOT EXISTS activity_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_email TEXT NOT NULL,
  user_name TEXT DEFAULT '',
  user_role TEXT DEFAULT 'member',
  event_type TEXT NOT NULL,
  target_type TEXT DEFAULT '',
  target_id TEXT DEFAULT '',
  target_label TEXT DEFAULT '',
  metadata_json TEXT DEFAULT '{}',
  path TEXT DEFAULT '',
  country TEXT DEFAULT '',
  user_agent TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_activity_log_created
  ON activity_log (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_log_user_created
  ON activity_log (user_email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_log_type_created
  ON activity_log (event_type, created_at DESC);

CREATE TABLE IF NOT EXISTS invite_links (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  invitee_name TEXT NOT NULL,
  relation TEXT DEFAULT '',
  greeting TEXT DEFAULT '',
  role TEXT NOT NULL DEFAULT 'member',
  allowed_trees TEXT NOT NULL DEFAULT '[]',
  default_root_id TEXT DEFAULT '',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  claimed_at TEXT,
  claimed_email TEXT,
  revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_invite_links_token_hash
  ON invite_links (token_hash);
CREATE INDEX IF NOT EXISTS idx_invite_links_created
  ON invite_links (created_at DESC);

CREATE TABLE IF NOT EXISTS archive_contributions (
  id TEXT PRIMARY KEY,
  submitted_by_email TEXT NOT NULL,
  submitted_by_name TEXT DEFAULT '',
  via TEXT NOT NULL DEFAULT 'archivist',
  category TEXT NOT NULL,
  tree_scope TEXT NOT NULL,
  person_id TEXT DEFAULT '',
  person_name TEXT DEFAULT '',
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  proposed_changes_json TEXT DEFAULT '{}',
  source_context TEXT DEFAULT '',
  conversation_id TEXT DEFAULT '',
  attachment_id TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  admin_note TEXT DEFAULT '',
  reviewed_by TEXT DEFAULT '',
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_archive_contributions_status_created
  ON archive_contributions (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_archive_contributions_user_created
  ON archive_contributions (submitted_by_email, created_at DESC);

CREATE TABLE IF NOT EXISTS contribution_attachments (
  id TEXT PRIMARY KEY,
  uploaded_by_email TEXT NOT NULL,
  tree_scope TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  data_base64 TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_contribution_attachments_user
  ON contribution_attachments (uploaded_by_email, created_at DESC);
