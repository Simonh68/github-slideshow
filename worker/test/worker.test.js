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
    if (this.sql.includes("FROM authors")) {
      return this.args[0] === this.database.author.token_hash
        ? { ...this.database.author }
        : null;
    }
    if (this.sql.includes("FROM articles AS a")) {
      const article = this.database.articles.find((item) => item.id === this.args[0]);
      return article ? this.database.joined(article) : null;
    }
    return null;
  }

  async all() {
    let articles = [...this.database.articles];
    if (this.sql.includes("WHERE a.language")) {
      articles = articles.filter((item) => item.language === this.args[0]);
    }
    const limit = Number(this.args.at(-1));
    return { results: articles.slice(0, limit).map((item) => this.database.joined(item)) };
  }
}

class MemoryD1 {
  constructor(author) {
    this.author = author;
    this.articles = [];
  }

  prepare(sql) {
    return new MemoryStatement(this, sql);
  }

  async batch(statements) {
    for (const statement of statements) {
      if (statement.sql.startsWith("INSERT INTO articles")) {
        const [id, authorId, columnName, language, title, subtitle, body, timestamp] = statement.args;
        this.articles.unshift({
          id,
          author_id: authorId,
          column_name: columnName,
          language,
          title,
          subtitle,
          body,
          published_at: timestamp,
          updated_at: timestamp,
        });
      }
      if (statement.sql.startsWith("UPDATE authors")) {
        this.author.last_used_at = statement.args[0];
      }
    }
    return [];
  }

  joined(article) {
    return { ...article, author: this.author.display_name };
  }
}

async function fixture() {
  const token = "pilot-token-" + "x".repeat(40);
  const author = {
    id: "author-1",
    display_name: "כותב הפיילוט",
    column_name: "דעות",
    language: "he",
    token_hash: await sha256Hex(token),
    last_used_at: null,
  };
  return {
    token,
    env: {
      DB: new MemoryD1(author),
      PUBLIC_ARTICLE_BASE: "https://example.test/article/",
    },
  };
}

test("serves a protected mobile editor shell", async () => {
  const response = await worker.fetch(new Request("https://worker.test/desk/"), {});
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.match(html, /פרסום מיידי באתר/);
  assert.doesNotMatch(html, /Google Docs|QR/);
});

test("publishes once, lists it, and returns its permanent article", async () => {
  const { token, env } = await fixture();
  const payload = {
    title: "כותרת תקינה לכתבת הפיילוט הראשונה",
    subtitle: "כותרת משנה קצרה",
    body: "פסקת פתיחה לפיילוט. ".repeat(18) + "\n\nפסקה שנייה שמסיימת את כתבת הבדיקה.",
  };
  const publishResponse = await worker.fetch(new Request("https://worker.test/api/publish", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(payload),
  }), env);
  const published = await publishResponse.json();
  assert.equal(publishResponse.status, 201);
  assert.equal(env.DB.articles.length, 1);
  assert.match(published.articleUrl, /^https:\/\/example\.test\/article\/\?id=/);

  const listResponse = await worker.fetch(new Request("https://worker.test/api/articles?lang=he&limit=12"), env);
  const list = await listResponse.json();
  assert.equal(list.articles.length, 1);
  assert.equal(list.articles[0].author, "כותב הפיילוט");

  const articleResponse = await worker.fetch(new Request(`https://worker.test/api/articles/${published.article.id}`), env);
  const article = await articleResponse.json();
  assert.equal(article.article.title, payload.title);
  assert.equal(article.article.body.length, 2);

  const repeatedResponse = await worker.fetch(new Request("https://worker.test/api/publish", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(payload),
  }), env);
  assert.equal(repeatedResponse.status, 429);
});

test("rejects an unknown personal link", async () => {
  const { env } = await fixture();
  const response = await worker.fetch(new Request("https://worker.test/api/me", {
    headers: { authorization: `Bearer ${"z".repeat(44)}` },
  }), env);
  assert.equal(response.status, 401);
});
