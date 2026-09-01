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

ALTER TABLE remote_article_slot ADD COLUMN current_version_id TEXT;

INSERT INTO article_version
  (version_id, article_id, version_number, status,
   title_he, subtitle_he, body_he, title_en, subtitle_en, body_en,
   created_at, draft_saved_at, published_at, replaced_at)
SELECT article_id || '-baseline-v1', article_id, 1, 'published',
       title_he, subtitle_he, body_he, title_en, subtitle_en, body_en,
       updated_at, updated_at, updated_at, NULL
  FROM remote_article_slot
 WHERE slot_key = 'primary';

UPDATE remote_article_slot
   SET current_version_id = article_id || '-baseline-v1'
 WHERE slot_key = 'primary';

CREATE UNIQUE INDEX IF NOT EXISTS remote_slot_current_version
  ON remote_article_slot(current_version_id);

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
