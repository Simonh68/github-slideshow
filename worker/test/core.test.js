import assert from "node:assert/strict";
import test from "node:test";
import {
  makeArticleId,
  publicArticle,
  sha256Hex,
  validateArticle,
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

test("creates stable-format article ids", () => {
  const id = makeArticleId(new Date("2026-09-01T10:00:00.000Z"), "12345678-abcd-4321-9999-012345678900");
  assert.equal(id, "20260901-12345678ab");
});

test("hashes secrets with SHA-256", async () => {
  assert.equal(
    await sha256Hex("pilot-secret"),
    "ad939580b000f8e506e332bbbc44e2a83e48506b7c702775d106d8cba635bdec",
  );
});

test("converts database rows without leaking author internals", () => {
  const result = publicArticle({
    id: "20260901-abcdef1234",
    language: "he",
    title: "כותרת",
    subtitle: "תקציר",
    body: "פסקה א\n\nפסקה ב",
    author: "כותב",
    column_name: "דעות",
    published_at: "2026-09-01T10:00:00.000Z",
    updated_at: "2026-09-01T10:00:00.000Z",
    token_hash: "must-not-leak",
  }, true);
  assert.deepEqual(result.body, ["פסקה א", "פסקה ב"]);
  assert.equal(result.token_hash, undefined);
});
