import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const schemaUrl = new URL("../schema.sql", import.meta.url);

test("schema defines one fixed remote slot and no general CMS tables", async () => {
  const schema = await readFile(schemaUrl, "utf8");
  assert.match(schema, /CREATE TABLE IF NOT EXISTS remote_article_slot/);
  assert.match(schema, /slot_key TEXT PRIMARY KEY CHECK \(slot_key = 'primary'\)/);
  assert.match(schema, /author_id TEXT NOT NULL UNIQUE/);
  assert.match(schema, /article_id TEXT NOT NULL UNIQUE/);
  assert.match(schema, /display_name_he TEXT NOT NULL/);
  assert.match(schema, /display_name_en TEXT NOT NULL/);
  assert.match(schema, /title_he TEXT NOT NULL/);
  assert.match(schema, /title_en TEXT NOT NULL/);
  assert.doesNotMatch(schema, /language TEXT/);
  assert.doesNotMatch(schema, /CREATE TABLE IF NOT EXISTS authors/);
  assert.doesNotMatch(schema, /CREATE TABLE IF NOT EXISTS articles/);
});
