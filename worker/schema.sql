PRAGMA foreign_keys = ON;

-- The CHECK on slot_key plus the primary key makes a second remote slot
-- impossible. The Worker never accepts author_id or article_id from a client.
CREATE TABLE IF NOT EXISTS remote_article_slot (
  slot_key TEXT PRIMARY KEY CHECK (slot_key = 'primary'),
  author_id TEXT NOT NULL UNIQUE,
  article_id TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  column_name TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'he' CHECK (language IN ('he', 'en')),
  token_hash TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  published_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
