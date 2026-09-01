import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const schemaUrl = new URL("../schema.sql", import.meta.url);

test("schema defines one fixed remote slot and no general CMS tables", async () => {
  const schema = await readFile(schemaUrl, "utf8");
  assert.match(schema, /CREATE TABLE IF NOT EXISTS article_version/);
  assert.match(schema, /UNIQUE \(article_id, version_number\)/);
  assert.match(schema, /status TEXT NOT NULL CHECK \(status IN \('published', 'replaced'\)\)/);
  assert.match(schema, /replaced_at TEXT/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS article_draft/);
  assert.match(schema, /he_saved_at TEXT/);
  assert.match(schema, /en_saved_at TEXT/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS remote_article_slot/);
  assert.match(schema, /slot_key TEXT PRIMARY KEY CHECK \(slot_key = 'primary'\)/);
  assert.match(schema, /author_id TEXT NOT NULL UNIQUE/);
  assert.match(schema, /article_id TEXT NOT NULL UNIQUE/);
  assert.match(schema, /current_version_id TEXT NOT NULL UNIQUE REFERENCES article_version\(version_id\)/);
  assert.match(schema, /display_name_he TEXT NOT NULL/);
  assert.match(schema, /display_name_en TEXT NOT NULL/);
  assert.match(schema, /title_he TEXT NOT NULL/);
  assert.match(schema, /title_en TEXT NOT NULL/);
  assert.doesNotMatch(schema, /language TEXT/);
  assert.doesNotMatch(schema, /CREATE TABLE IF NOT EXISTS authors/);
  assert.doesNotMatch(schema, /CREATE TABLE IF NOT EXISTS articles/);
});

test("migration preserves the live slot as baseline version one", async () => {
  const migration = await readFile(new URL("../migrations/0002_article_versions.sql", import.meta.url), "utf8");
  assert.match(migration, /ALTER TABLE remote_article_slot ADD COLUMN current_version_id TEXT/);
  assert.match(migration, /article_id \|\| '-baseline-v1'/);
  assert.match(migration, /FROM remote_article_slot/);
  assert.match(migration, /UPDATE remote_article_slot\s+SET current_version_id/);
  assert.doesNotMatch(migration, /DROP TABLE|DELETE FROM remote_article_slot/i);
});
