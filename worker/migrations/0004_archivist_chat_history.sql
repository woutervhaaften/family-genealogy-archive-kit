-- Persistent per-user AI Family Archivist chat history (strictly scoped by user_email)
CREATE TABLE IF NOT EXISTS archivist_conversations (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  title TEXT NOT NULL,
  messages_json TEXT NOT NULL,
  message_count INTEGER NOT NULL DEFAULT 0,
  preview TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_archivist_conv_user_updated
  ON archivist_conversations (user_email, updated_at DESC);
