-- R2-backed attachments keep data_base64 empty. Existing rows stay readable.
ALTER TABLE contribution_attachments ADD COLUMN r2_key TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_contribution_attachments_r2_key
  ON contribution_attachments (r2_key) WHERE r2_key <> '';
