import assert from "node:assert/strict";
import test from "node:test";
import {
  parseArticleSource,
  publicArticle,
  sha256Hex,
  validateArticle,
  validateBilingualArticle,
  validateDraftInput,
} from "../src/core.js";

test("validates and normalizes an article", () => {
  const result = validateArticle({
    title: "  כותרת   תקינה לפיילוט  ",
    subtitle: "  כותרת    משנה  ",
    body: `${"תוכן ".repeat(45)}\n\n\nפסקה שנייה`,
  });
  assert.equal(result.ok, true);
  assert.equal(result.value.title, "כותרת תקינה לפיילוט");
  assert.equal(result.value.subtitle, "כותרת משנה");
  assert.ok(!result.value.body.includes("\n\n\n"));
});
test("rejects short or oversized fields", () => {
  const result = validateArticle({ title: "קצר", subtitle: "", body: "מעט" });
  assert.equal(result.ok, false);
  assert.equal(result.errors.length, 2);
});

test("rejects every field that could select or redefine the article", () => {
  for (const field of ["id", "article_id", "author_id", "language", "column_name", "active"]) {
    const result = validateArticle({
      title: "כותרת תקינה לפיילוט",
      subtitle: "כותרת משנה",
      body: "תוכן תקין. ".repeat(30),
      [field]: "forbidden",
    });
    assert.equal(result.ok, false, field);
    assert.match(result.errors[0], /שדות שאינם מורשים/, field);
  }
});

test("validates two language versions inside one fixed article payload", () => {
  const result = validateBilingualArticle({
    he: {
      title: "כותרת עברית תקינה לכתבה אחת",
      subtitle: "כותרת משנה בעברית",
      body: "תוכן עברי תקין. ".repeat(30),
    },
    en: {
      title: "A valid English headline for one article",
      subtitle: "An English subheadline",
      body: "Valid English article content. ".repeat(20),
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(result.value), ["he", "en"]);
});

test("rejects missing language content and top-level metadata", () => {
  const missing = validateBilingualArticle({
    he: {
      title: "כותרת עברית תקינה לכתבה אחת",
      subtitle: "",
      body: "תוכן עברי תקין. ".repeat(30),
    },
  });
  assert.equal(missing.ok, false);
  assert.match(missing.errors[0], /English/);

  const metadata = validateBilingualArticle({ he: {}, en: {}, article_id: "other" });
  assert.equal(metadata.ok, false);
  assert.match(metadata.errors[0], /שדות שאינם מורשים/);
});

test("splits one pasted source into the three publishing fields", () => {
  const result = parseArticleSource(
    `  כותרת   תקינה לפיילוט  \r\n---\r\nכותרת   משנה\r\n---\r\n${"תוכן תקין. ".repeat(30)}`,
  );
  assert.equal(result.ok, true);
  assert.equal(result.value.title, "כותרת תקינה לפיילוט");
  assert.equal(result.value.subtitle, "כותרת משנה");
  assert.match(result.source, /\n---\n/);
  assert.doesNotMatch(result.source, /\r/);
});

test("requires exactly two separator lines in pasted source", () => {
  for (const source of [
    "כותרת תקינה\n---\nתוכן ללא מפריד שני",
    "כותרת תקינה\n---\nמשנה\n---\nגוף\n---\nנספח",
  ]) {
    const result = parseArticleSource(source);
    assert.equal(result.ok, false);
    assert.match(result.errors[0], /שתי שורות מפרידות/);
  }
});

test("accepts only language and source in an intermediate draft", () => {
  const source = `A valid English headline\n---\nA concise subheadline\n---\n${"Valid article body content. ".repeat(20)}`;
  const accepted = validateDraftInput({ language: "en", source });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.value.article.title, "A valid English headline");

  const metadata = validateDraftInput({ language: "en", source, article_id: "another" });
  assert.equal(metadata.ok, false);
  assert.match(metadata.errors[0], /שדות שאינם מורשים/);
});

test("hashes secrets with SHA-256", async () => {
  assert.equal(
    await sha256Hex("pilot-secret"),
    "ad939580b000f8e506e332bbbc44e2a83e48506b7c702775d106d8cba635bdec",
  );
});

test("converts database rows without leaking authorization internals", () => {
  const result = publicArticle({
    id: "pilot-2026-08-29",
    language: "he",
    title: "כותרת",
    subtitle: "תקציר",
    body: "פסקה א\n\nפסקה ב",
    author: "כותב",
    column_name: "דעות",
    published_at: "2026-09-01T10:00:00.000Z",
    updated_at: "2026-09-01T10:00:00.000Z",
    token_hash: "must-not-leak",
    author_id: "must-not-leak",
    slot_key: "must-not-leak",
  }, true);
  assert.deepEqual(result.body, ["פסקה א", "פסקה ב"]);
  assert.equal(result.token_hash, undefined);
  assert.equal(result.author_id, undefined);
  assert.equal(result.slot_key, undefined);
});
