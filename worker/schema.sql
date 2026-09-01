PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS article_version (
  version_id TEXT PRIMARY KEY,
  article_id TEXT NOT NULL,
  version_number INTEGER NOT NULL CHECK (version_number > 0),
  status TEXT NOT NULL CHECK (status IN ('published', 'replaced')),
  title_he TEXT NOT NULL,
  subtitle_he TEXT NOT NULL DEFAULT '',
  body_he TEXT NOT NULL,
  title_en TEXT NOT NULL,
  subtitle_en TEXT NOT NULL DEFAULT '',
  body_en TEXT NOT NULL,
  created_at TEXT NOT NULL,
  draft_saved_at TEXT NOT NULL,
  published_at TEXT NOT NULL,
  replaced_at TEXT,
  UNIQUE (article_id, version_number)
);

CREATE UNIQUE INDEX IF NOT EXISTS one_published_version_per_article
  ON article_version(article_id) WHERE status = 'published';
CREATE INDEX IF NOT EXISTS article_version_history
  ON article_version(article_id, version_number DESC);

-- The CHECK on slot_key plus the primary key makes a second remote slot
-- impossible. The Worker never accepts author_id or article_id from a client.
CREATE TABLE IF NOT EXISTS remote_article_slot (
  slot_key TEXT PRIMARY KEY CHECK (slot_key = 'primary'),
  author_id TEXT NOT NULL UNIQUE,
  article_id TEXT NOT NULL UNIQUE,
  display_name_he TEXT NOT NULL,
  display_name_en TEXT NOT NULL,
  column_name_he TEXT NOT NULL,
  column_name_en TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  current_version_id TEXT NOT NULL UNIQUE REFERENCES article_version(version_id),
  -- Mirrored current content keeps rollback to the pre-version Worker safe.
  title_he TEXT NOT NULL,
  subtitle_he TEXT NOT NULL DEFAULT '',
  body_he TEXT NOT NULL,
  title_en TEXT NOT NULL,
  subtitle_en TEXT NOT NULL DEFAULT '',
  body_en TEXT NOT NULL,
  published_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);

CREATE TABLE IF NOT EXISTS article_draft (
  slot_key TEXT PRIMARY KEY CHECK (slot_key = 'primary')
    REFERENCES remote_article_slot(slot_key) ON DELETE CASCADE,
  source_he TEXT NOT NULL DEFAULT '',
  title_he TEXT NOT NULL DEFAULT '',
  subtitle_he TEXT NOT NULL DEFAULT '',
  body_he TEXT NOT NULL DEFAULT '',
  he_saved_at TEXT,
  source_en TEXT NOT NULL DEFAULT '',
  title_en TEXT NOT NULL DEFAULT '',
  subtitle_en TEXT NOT NULL DEFAULT '',
  body_en TEXT NOT NULL DEFAULT '',
  en_saved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
