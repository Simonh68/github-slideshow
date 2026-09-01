import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.js";
import { sha256Hex } from "../src/core.js";

class MemoryStatement {
  constructor(database, sql) {
    this.database = database;
    this.sql = sql.replace(/\s+/g, " ").trim();
    this.args = [];
  }

  bind(...args) {
    this.args = args;
    return this;
  }

  async first() {
    const slot = this.database.slot;
    if (this.sql.includes("token_hash = ?1")) {
      return this.args[0] === slot.token_hash && slot.active === 1
        ? { ...slot }
        : null;
    }
    if (this.sql.includes("article_id = ?1")) {
      return this.args[0] === slot.article_id
        ? this.database.publicRow(true, this.sql.includes("title_en AS title") ? "en" : "he")
        : null;
    }
    return null;
  }

  async all() {
    const language = this.sql.includes("title_en AS title") ? "en" : "he";
    return { results: [this.database.publicRow(false, language)] };
  }

  async run() {
    if (!this.sql.startsWith("UPDATE remote_article_slot")) {
      return { meta: { changes: 0 } };
    }
    const [
      titleHe,
      subtitleHe,
      bodyHe,
      titleEn,
      subtitleEn,
      bodyEn,
      timestamp,
      slotKey,
      authorId,
      articleId,
    ] = this.args;
    const slot = this.database.slot;
    const allowed = slot.active === 1 &&
      slot.slot_key === slotKey &&
      slot.author_id === authorId &&
      slot.article_id === articleId;
    if (!allowed) return { meta: { changes: 0 } };
    Object.assign(slot, {
      title_he: titleHe,
      subtitle_he: subtitleHe,
      body_he: bodyHe,
      title_en: titleEn,
      subtitle_en: subtitleEn,
      body_en: bodyEn,
      updated_at: timestamp,
      last_used_at: timestamp,
    });
    return { meta: { changes: 1 } };
  }
}

class MemoryD1 {
  constructor(slot) {
    this.slot = slot;
  }

  prepare(sql) {
    return new MemoryStatement(this, sql);
  }

  publicRow(includeBody, language) {
    const slot = this.slot;
    const suffix = language === "en" ? "en" : "he";
    return {
      id: slot.article_id,
      language: suffix,
      title: slot[`title_${suffix}`],
      summary: slot[`subtitle_${suffix}`],
      subtitle: slot[`subtitle_${suffix}`],
      ...(includeBody ? { body: slot[`body_${suffix}`] } : {}),
      author: slot[`display_name_${suffix}`],
      column_name: slot[`column_name_${suffix}`],
      published_at: slot.published_at,
      updated_at: slot.updated_at,
    };
  }
}

async function fixture() {
  const token = "pilot-token-" + "x".repeat(40);
  const slot = {
    slot_key: "primary",
    author_id: "author-1",
    article_id: "pilot-2026-08-29",
    display_name_he: "כותב הפיילוט",
    display_name_en: "Pilot Writer",
    column_name_he: "דעות",
    column_name_en: "Opinion",
    token_hash: await sha256Hex(token),
    active: 1,
    title_he: "כותרת מקורית לכתבת הפיילוט",
    subtitle_he: "כותרת משנה מקורית",
    body_he: "גוף הכתבה המקורי. ".repeat(18),
    title_en: "Original headline for the fixed pilot article",
    subtitle_en: "Original English subheadline",
    body_en: "This is the original body of the fixed pilot article. ".repeat(8),
    published_at: "2026-08-29T00:00:00.000Z",
    updated_at: "2026-08-29T00:00:00.000Z",
    last_used_at: null,
  };
  return {
    token,
    env: {
      DB: new MemoryD1(slot),
      PUBLIC_ARTICLE_BASE: "https://example.test/article/",
    },
  };
}

function updateRequest(token, payload) {
  return new Request("https://worker.test/api/article", {
    method: "PUT",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
  });
}

const validPayload = Object.freeze({
  he: Object.freeze({
    title: "כותרת מעודכנת לכתבת הפיילוט הקבועה",
    subtitle: "כותרת משנה מעודכנת",
    body: "פסקת פתיחה מעודכנת לפיילוט. ".repeat(18) +
      "\n\nפסקה שנייה שמסיימת את כתבת הבדיקה.",
  }),
  en: Object.freeze({
    title: "Updated headline for the fixed pilot article",
    subtitle: "Updated English subheadline",
    body: "This is the updated opening paragraph for the fixed pilot article. ".repeat(8) +
      "\n\nThis second paragraph completes the test article.",
  }),
});
test("serves a protected editor for one fixed article", async () => {
  const response = await worker.fetch(new Request("https://worker.test/desk/"), {});
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.match(html, /עדכון הכתבה באתר/);
  assert.match(html, /עברית/);
  assert.match(html, /English/);
  assert.match(html, /method:"PUT"/);
  assert.match(html, /JSON\.stringify\(values\(\)\)/);
  assert.doesNotMatch(html, /api\/publish|Google Docs|QR/);
});

test("loads only the authorized writer and their fixed article content", async () => {
  const { token, env } = await fixture();
  const response = await worker.fetch(new Request("https://worker.test/api/me", {
    headers: { authorization: `Bearer ${token}` },
  }), env);
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.authors.he, "כותב הפיילוט");
  assert.equal(data.authors.en, "Pilot Writer");
  assert.equal(data.article.he.title, env.DB.slot.title_he);
  assert.equal(data.article.en.title, env.DB.slot.title_en);
  assert.equal(data.article_id, undefined);
  assert.equal(data.token_hash, undefined);
});

test("updates the same article without creating another one", async () => {
  const { token, env } = await fixture();
  const originalId = env.DB.slot.article_id;
  const originalPublishedAt = env.DB.slot.published_at;

  const updateResponse = await worker.fetch(updateRequest(token, validPayload), env);
  const updated = await updateResponse.json();
  assert.equal(updateResponse.status, 200);
  assert.equal(updated.article.id, originalId);
  assert.equal(updated.article.publishedAt, originalPublishedAt);
  assert.equal(env.DB.slot.article_id, originalId);
  assert.equal(env.DB.slot.title_he, validPayload.he.title);
  assert.equal(env.DB.slot.title_en, validPayload.en.title);
  assert.match(updated.articleUrls.he, /id=pilot-2026-08-29/);
  assert.match(updated.articleUrls.he, /lang=he/);
  assert.match(updated.articleUrls.en, /lang=en/);

  const listResponse = await worker.fetch(
    new Request("https://worker.test/api/articles?lang=he&limit=50"),
    env,
  );
  const list = await listResponse.json();
  assert.equal(list.articles.length, 1);
  assert.equal(list.articles[0].id, originalId);
  assert.equal(list.articles[0].title, validPayload.he.title);

  const englishListResponse = await worker.fetch(
    new Request("https://worker.test/api/articles?lang=en&limit=50"),
    env,
  );
  const englishList = await englishListResponse.json();
  assert.equal(englishList.articles.length, 1);
  assert.equal(englishList.articles[0].id, originalId);
  assert.equal(englishList.articles[0].title, validPayload.en.title);

  const articleResponse = await worker.fetch(
    new Request(`https://worker.test/api/articles/${originalId}`),
    env,
  );
  const article = await articleResponse.json();
  assert.equal(article.article.title, validPayload.he.title);
  assert.equal(article.article.body.length, 2);

  const englishArticleResponse = await worker.fetch(
    new Request(`https://worker.test/api/articles/${originalId}?lang=en`),
    env,
  );
  const englishArticle = await englishArticleResponse.json();
  assert.equal(englishArticle.article.title, validPayload.en.title);
  assert.equal(englishArticle.article.language, "en");
});

test("rate limits repeated updates to the fixed article", async () => {
  const { token, env } = await fixture();
  const first = await worker.fetch(updateRequest(token, validPayload), env);
  const second = await worker.fetch(updateRequest(token, validPayload), env);
  assert.equal(first.status, 200);
  assert.equal(second.status, 429);
});

test("rejects client-selected metadata and preserves the fixed article", async () => {
  const { token, env } = await fixture();
  const original = { ...env.DB.slot };
  const response = await worker.fetch(updateRequest(token, {
    ...validPayload,
    article_id: "another-article",
  }), env);
  const data = await response.json();
  assert.equal(response.status, 422);
  assert.match(data.error, /שדות שאינם מורשים/);
  assert.equal(env.DB.slot.article_id, original.article_id);
  assert.equal(env.DB.slot.title_he, original.title_he);
  assert.equal(env.DB.slot.title_en, original.title_en);
});

test("removes the old create endpoint", async () => {
  const { token, env } = await fixture();
  const response = await worker.fetch(new Request("https://worker.test/api/publish", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(validPayload),
  }), env);
  assert.equal(response.status, 404);
  assert.equal(env.DB.slot.title_he, "כותרת מקורית לכתבת הפיילוט");
});

test("rejects an unknown personal link and a different article id", async () => {
  const { env } = await fixture();
  const authResponse = await worker.fetch(new Request("https://worker.test/api/me", {
    headers: { authorization: `Bearer ${"z".repeat(44)}` },
  }), env);
  assert.equal(authResponse.status, 401);

  const articleResponse = await worker.fetch(
    new Request("https://worker.test/api/articles/another-article"),
    env,
  );
  assert.equal(articleResponse.status, 404);
});

test("revocation blocks updates but keeps the last public version", async () => {
  const { token, env } = await fixture();
  env.DB.slot.active = 0;

  const updateResponse = await worker.fetch(updateRequest(token, validPayload), env);
  assert.equal(updateResponse.status, 401);

  const publicResponse = await worker.fetch(
    new Request("https://worker.test/api/articles/pilot-2026-08-29"),
    env,
  );
  const publicData = await publicResponse.json();
  assert.equal(publicResponse.status, 200);
  assert.equal(publicData.article.title, "כותרת מקורית לכתבת הפיילוט");
});
