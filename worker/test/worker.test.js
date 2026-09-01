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
        ? this.database.publicRow(true)
        : null;
    }
    return null;
  }

  async all() {
    const language = this.args[0];
    if (language && language !== this.database.slot.language) {
      return { results: [] };
    }
    return { results: [this.database.publicRow(false)] };
  }

  async run() {
    if (!this.sql.startsWith("UPDATE remote_article_slot")) {
      return { meta: { changes: 0 } };
    }
    const [title, subtitle, body, timestamp, slotKey, authorId, articleId] = this.args;
    const slot = this.database.slot;
    const allowed = slot.active === 1 &&
      slot.slot_key === slotKey &&
      slot.author_id === authorId &&
      slot.article_id === articleId;
    if (!allowed) return { meta: { changes: 0 } };
    Object.assign(slot, {
      title,
      subtitle,
      body,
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

  publicRow(includeBody) {
    const slot = this.slot;
    return {
      id: slot.article_id,
      language: slot.language,
      title: slot.title,
      summary: slot.subtitle,
      subtitle: slot.subtitle,
      ...(includeBody ? { body: slot.body } : {}),
      author: slot.display_name,
      column_name: slot.column_name,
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
    display_name: "כותב הפיילוט",
    column_name: "דעות",
    language: "he",
    token_hash: await sha256Hex(token),
    active: 1,
    title: "כותרת מקורית לכתבת הפיילוט",
    subtitle: "כותרת משנה מקורית",
    body: "גוף הכתבה המקורי. ".repeat(18),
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
  title: "כותרת מעודכנת לכתבת הפיילוט הקבועה",
  subtitle: "כותרת משנה מעודכנת",
  body: "פסקת פתיחה מעודכנת לפיילוט. ".repeat(18) +
    "\n\nפסקה שנייה שמסיימת את כתבת הבדיקה.",
});
test("serves a protected editor for one fixed article", async () => {
  const response = await worker.fetch(new Request("https://worker.test/desk/"), {});
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.match(html, /עדכון הכתבה באתר/);
  assert.match(html, /method:"PUT"/);
  assert.doesNotMatch(html, /api\/publish|Google Docs|QR/);
});

test("loads only the authorized writer and their fixed article content", async () => {
  const { token, env } = await fixture();
  const response = await worker.fetch(new Request("https://worker.test/api/me", {
    headers: { authorization: `Bearer ${token}` },
  }), env);
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.author, "כותב הפיילוט");
  assert.equal(data.article.title, env.DB.slot.title);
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
  assert.equal(env.DB.slot.title, validPayload.title);
  assert.match(updated.articleUrl, /id=pilot-2026-08-29/);

  const listResponse = await worker.fetch(
    new Request("https://worker.test/api/articles?lang=he&limit=50"),
    env,
  );
  const list = await listResponse.json();
  assert.equal(list.articles.length, 1);
  assert.equal(list.articles[0].id, originalId);

  const articleResponse = await worker.fetch(
    new Request(`https://worker.test/api/articles/${originalId}`),
    env,
  );
  const article = await articleResponse.json();
  assert.equal(article.article.title, validPayload.title);
  assert.equal(article.article.body.length, 2);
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
    language: "en",
  }), env);
  const data = await response.json();
  assert.equal(response.status, 422);
  assert.match(data.error, /שדות שאינם מורשים/);
  assert.equal(env.DB.slot.article_id, original.article_id);
  assert.equal(env.DB.slot.title, original.title);
  assert.equal(env.DB.slot.language, original.language);
});

test("removes the old create endpoint", async () => {
  const { token, env } = await fixture();
  const response = await worker.fetch(new Request("https://worker.test/api/publish", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(validPayload),
  }), env);
  assert.equal(response.status, 404);
  assert.equal(env.DB.slot.title, "כותרת מקורית לכתבת הפיילוט");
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
