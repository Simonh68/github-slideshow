PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS authors (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  column_name TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'he' CHECK (language IN ('he', 'en')),
  token_hash TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  last_used_at TEXT
);

CREATE TABLE IF NOT EXISTS articles (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL,
  column_name TEXT NOT NULL,
  language TEXT NOT NULL CHECK (language IN ('he', 'en')),
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  published_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (author_id) REFERENCES authors(id)
);

CREATE INDEX IF NOT EXISTS articles_published_at_idx
  ON articles(published_at DESC);

CREATE INDEX IF NOT EXISTS articles_language_published_at_idx
  ON articles(language, published_at DESC);

CREATE INDEX IF NOT EXISTS articles_author_published_at_idx
  ON articles(author_id, published_at DESC);
