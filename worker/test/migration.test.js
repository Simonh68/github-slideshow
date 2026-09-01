import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

const legacySchema = `
  PRAGMA foreign_keys = ON;
  CREATE TABLE remote_article_slot (
    slot_key TEXT PRIMARY KEY CHECK (slot_key = 'primary'),
    author_id TEXT NOT NULL UNIQUE,
    article_id TEXT NOT NULL UNIQUE,
    display_name_he TEXT NOT NULL,
    display_name_en TEXT NOT NULL,
    column_name_he TEXT NOT NULL,
    column_name_en TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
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
`;

test("version migration preserves authorization and live bilingual content", async () => {
  const database = new DatabaseSync(":memory:");
  database.exec(legacySchema);
  const timestamp = "2026-09-01T10:22:46.479Z";
  database.prepare(`
    INSERT INTO remote_article_slot
      (slot_key, author_id, article_id, display_name_he, display_name_en,
       column_name_he, column_name_en, token_hash, active,
       title_he, subtitle_he, body_he, title_en, subtitle_en, body_en,
       published_at, updated_at, created_at, last_used_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
  `).run(
    "primary", "author-1", "pilot-2026-08-29", "אביעד שר שלום", "Aviad Shar-Shalom",
    "סגן עורך ראשי", "Deputy Editor-in-Chief", "a".repeat(64),
    "כותרת חיה", "כותרת משנה", "גוף עברי ".repeat(30),
    "Live headline", "Live subheadline", "English body ".repeat(30),
    timestamp, timestamp, timestamp,
  );

  const migration = await readFile(
    new URL("../migrations/0002_article_versions.sql", import.meta.url),
    "utf8",
  );
  database.exec(migration);

  const slot = database.prepare(
    "SELECT article_id, token_hash, active, current_version_id FROM remote_article_slot",
  ).get();
  const version = database.prepare(
    "SELECT * FROM article_version WHERE version_id = ?",
  ).get(slot.current_version_id);
  const draftCount = database.prepare("SELECT COUNT(*) AS total FROM article_draft").get();

  assert.equal(slot.article_id, "pilot-2026-08-29");
  assert.equal(slot.token_hash, "a".repeat(64));
  assert.equal(slot.active, 1);
  assert.equal(slot.current_version_id, "pilot-2026-08-29-baseline-v1");
  assert.equal(version.version_number, 1);
  assert.equal(version.status, "published");
  assert.equal(version.title_he, "כותרת חיה");
  assert.equal(version.title_en, "Live headline");
  assert.equal(version.published_at, timestamp);
  assert.equal(draftCount.total, 0);
  database.close();
});
