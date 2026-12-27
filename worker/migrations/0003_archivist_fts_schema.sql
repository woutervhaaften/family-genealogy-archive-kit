-- Full-text search index for the AI Family Archivist (Hybrid Vector + BM25 + FTS5)
DROP TABLE IF EXISTS archive_chunks_fts;
DROP TABLE IF EXISTS archive_chunks;

CREATE TABLE archive_chunks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chunk_id TEXT NOT NULL,
  doc_title TEXT NOT NULL,
  tree_scope TEXT NOT NULL,
  doc_url TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL
);

CREATE INDEX idx_archive_chunks_scope ON archive_chunks(tree_scope);

CREATE VIRTUAL TABLE archive_chunks_fts USING fts5(
  doc_title,
  content,
  content='archive_chunks',
  content_rowid='id',
  tokenize='unicode61 remove_diacritics 2'
);
