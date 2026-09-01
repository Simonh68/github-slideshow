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
        ? this.database.authRow()
        : null;
    }
    if (this.sql.includes("s.article_id = ?1")) {
      return this.args[0] === slot.article_id
        ? this.database.publicRow(true, this.sql.includes("v.title_en AS title") ? "en" : "he")
        : null;
    }
    return null;
  }

  async all() {
    const language = this.sql.includes("v.title_en AS title") ? "en" : "he";
    return { results: [this.database.publicRow(false, language)] };
  }

  async run() {
    const db = this.database;
    const slot = db.slot;

    if (this.sql.startsWith("INSERT INTO article_draft")) {
      const [slotKey, source, title, subtitle, body, timestamp] = this.args;
      if (slotKey !== slot.slot_key) return { meta: { changes: 0 } };
      const language = this.sql.includes("source_he") ? "he" : "en";
      db.draft ||= {
        slot_key: slotKey,
        source_he: "",
        title_he: "",
        subtitle_he: "",
        body_he: "",
        he_saved_at: null,
        source_en: "",
        title_en: "",
        subtitle_en: "",
        body_en: "",
        en_saved_at: null,
        created_at: timestamp,
        updated_at: timestamp,
      };
      Object.assign(db.draft, {
        [`source_${language}`]: source,
        [`title_${language}`]: title,
        [`subtitle_${language}`]: subtitle,
        [`body_${language}`]: body,
        [`${language}_saved_at`]: timestamp,
        updated_at: timestamp,
      });
      return { meta: { changes: 1 } };
    }

    if (this.sql.startsWith("UPDATE article_version")) {
      const [timestamp, versionId, slotKey, draftUpdatedAt] = this.args;
      const version = db.versions.find((item) => item.version_id === versionId);
      const ready = db.draft && db.draft.slot_key === slotKey &&
        db.draft.updated_at === draftUpdatedAt &&
        db.draft.he_saved_at && db.draft.en_saved_at;
      if (!version || version.status !== "published" || !ready) {
        return { meta: { changes: 0 } };
      }
      version.status = "replaced";
      version.replaced_at = timestamp;
      return { meta: { changes: 1 } };
    }

    if (this.sql.startsWith("INSERT INTO article_version")) {
      const [versionId, articleId, versionNumber, timestamp, slotKey, draftUpdatedAt] = this.args;
      const draft = db.draft;
      const ready = draft && draft.slot_key === slotKey &&
        draft.updated_at === draftUpdatedAt && draft.he_saved_at && draft.en_saved_at;
      if (!ready || db.versions.some((item) => item.version_id === versionId)) {
        return { meta: { changes: 0 } };
      }
      db.versions.push({
        version_id: versionId,
        article_id: articleId,
        version_number: versionNumber,
        status: "published",
        title_he: draft.title_he,
        subtitle_he: draft.subtitle_he,
        body_he: draft.body_he,
        title_en: draft.title_en,
        subtitle_en: draft.subtitle_en,
        body_en: draft.body_en,
        created_at: draft.created_at,
        draft_saved_at: draft.updated_at,
        published_at: timestamp,
        replaced_at: null,
      });
      return { meta: { changes: 1 } };
    }

    if (this.sql.startsWith("UPDATE remote_article_slot")) {
      const [
        versionId,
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
        previousVersionId,
      ] = this.args;
      const newVersion = db.versions.find((item) => item.version_id === versionId);
      const allowed = slot.active === 1 && slot.slot_key === slotKey &&
        slot.author_id === authorId && slot.article_id === articleId &&
        slot.current_version_id === previousVersionId && newVersion;
      if (!allowed) return { meta: { changes: 0 } };
      Object.assign(slot, {
        current_version_id: versionId,
        title_he: titleHe,
        subtitle_he: subtitleHe,
        body_he: bodyHe,
        title_en: titleEn,
        subtitle_en: subtitleEn,
        body_en: bodyEn,
        published_at: timestamp,
        updated_at: timestamp,
        last_used_at: timestamp,
      });
      return { meta: { changes: 1 } };
    }

    if (this.sql.startsWith("DELETE FROM article_draft")) {
      const [slotKey, draftUpdatedAt] = this.args;
      if (!db.draft || db.draft.slot_key !== slotKey || db.draft.updated_at !== draftUpdatedAt) {
        return { meta: { changes: 0 } };
      }
      db.draft = null;
      return { meta: { changes: 1 } };
    }

    return { meta: { changes: 0 } };
  }
}

class MemoryD1 {
  constructor(slot, version) {
    this.slot = slot;
    this.versions = [version];
    this.draft = null;
  }

  prepare(sql) {
    return new MemoryStatement(this, sql);
  }

  async batch(statements) {
    const snapshot = structuredClone({ slot: this.slot, versions: this.versions, draft: this.draft });
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      return results;
    } catch (error) {
      this.slot = snapshot.slot;
      this.versions = snapshot.versions;
      this.draft = snapshot.draft;
      throw error;
    }
  }

  currentVersion() {
    return this.versions.find((item) => item.version_id === this.slot.current_version_id);
  }

  authRow() {
    const version = this.currentVersion();
    const draft = this.draft;
    return {
      ...this.slot,
      version_number: version.version_number,
      title_he: version.title_he,
      subtitle_he: version.subtitle_he,
      body_he: version.body_he,
      title_en: version.title_en,
      subtitle_en: version.subtitle_en,
      body_en: version.body_en,
      published_at: version.published_at,
      source_he: draft?.source_he,
      draft_title_he: draft?.title_he,
      draft_subtitle_he: draft?.subtitle_he,
      draft_body_he: draft?.body_he,
      he_saved_at: draft?.he_saved_at,
      source_en: draft?.source_en,
      draft_title_en: draft?.title_en,
      draft_subtitle_en: draft?.subtitle_en,
      draft_body_en: draft?.body_en,
      en_saved_at: draft?.en_saved_at,
      draft_created_at: draft?.created_at,
      draft_updated_at: draft?.updated_at,
    };
  }

  publicRow(includeBody, language) {
    const slot = this.slot;
    const version = this.currentVersion();
    const suffix = language === "en" ? "en" : "he";
    return {
      id: slot.article_id,
      language: suffix,
      title: version[`title_${suffix}`],
      summary: version[`subtitle_${suffix}`],
      subtitle: version[`subtitle_${suffix}`],
      ...(includeBody ? { body: version[`body_${suffix}`] } : {}),
      author: slot[`display_name_${suffix}`],
      column_name: slot[`column_name_${suffix}`],
      published_at: version.published_at,
      updated_at: version.published_at,
    };
  }
}

async function fixture() {
  const token = "pilot-token-" + "x".repeat(40);
  const publishedAt = "2026-08-29T00:00:00.000Z";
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
    current_version_id: "version-1",
    title_he: "כותרת מקורית לכתבת הפיילוט",
    subtitle_he: "כותרת משנה מקורית",
    body_he: "גוף הכתבה המקורי. ".repeat(18),
    title_en: "Original headline for the fixed pilot article",
    subtitle_en: "Original English subheadline",
    body_en: "This is the original body of the fixed pilot article. ".repeat(8),
    published_at: publishedAt,
    updated_at: publishedAt,
    last_used_at: null,
  };
  const version = {
    version_id: "version-1",
    article_id: slot.article_id,
    version_number: 1,
    status: "published",
    title_he: slot.title_he,
    subtitle_he: slot.subtitle_he,
    body_he: slot.body_he,
    title_en: slot.title_en,
    subtitle_en: slot.subtitle_en,
    body_en: slot.body_en,
    created_at: publishedAt,
    draft_saved_at: publishedAt,
    published_at: publishedAt,
    replaced_at: null,
  };
  return {
    token,
    env: {
      DB: new MemoryD1(slot, version),
      PUBLIC_ARTICLE_BASE: "https://example.test/article/",
    },
  };
}

const validArticle = Object.freeze({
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

function source(article) {
  return `${article.title}\n---\n${article.subtitle}\n---\n${article.body}`;
}

function draftRequest(token, language, article, extra = {}) {
  return new Request("https://worker.test/api/draft", {
    method: "PUT",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ language, source: source(article), ...extra }),
  });
}

function publishRequest(token, payload = {}) {
  return new Request("https://worker.test/api/article", {
    method: "PUT",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

async function saveBoth(token, env, article = validArticle) {
  const he = await worker.fetch(draftRequest(token, "he", article.he), env);
  const en = await worker.fetch(draftRequest(token, "en", article.en), env);
  assert.equal(he.status, 200);
  assert.equal(en.status, 200);
}

test("serves one-field bilingual editor with preview and no CMS selectors", async () => {
  const response = await worker.fetch(new Request("https://worker.test/desk/"), {});
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.equal((html.match(/<textarea\b/g) || []).length, 1);
  assert.match(html, /id="previewButton"/);
  assert.match(html, /תצוגה מקדימה/);
  assert.match(html, /api\/draft/);
  assert.match(html, /גרסת ביניים/);
  assert.match(html, /saveChains=\{he:Promise\.resolve\(\),en:Promise\.resolve\(\)\}/);
  assert.match(html, /local\[lang\]!==state\[lang\]\.source/);
  assert.match(html, /הגרסה הקודמת נשמרת בארכיון פנימי/);
  assert.doesNotMatch(html, /name="(?:article_id|author_id|column_name)"/);
  assert.doesNotMatch(html, /api\/publish|Google Docs|QR/);
  const clientScript = html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(clientScript, "editor client script was not found");
  assert.doesNotThrow(() => new Function(clientScript));
});

test("loads only the authorized writer, current version and draft state", async () => {
  const { token, env } = await fixture();
  const response = await worker.fetch(new Request("https://worker.test/api/me", {
    headers: { authorization: `Bearer ${token}` },
  }), env);
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.authors.he, "כותב הפיילוט");
  assert.equal(data.authors.en, "Pilot Writer");
  assert.equal(data.article.he.title, env.DB.slot.title_he);
  assert.match(data.draft.he.source, /^כותרת מקורית/);
  assert.equal(data.draft.he.savedAt, null);
  assert.equal(data.draft.ready, false);
  assert.equal(data.article_id, undefined);
  assert.equal(data.token_hash, undefined);
  assert.equal(data.current_version_id, undefined);
});

test("saves each parsed language draft with a timestamp", async () => {
  const { token, env } = await fixture();
  const heResponse = await worker.fetch(draftRequest(token, "he", validArticle.he), env);
  const he = await heResponse.json();
  assert.equal(heResponse.status, 200);
  assert.equal(he.language, "he");
  assert.equal(he.preview.title, validArticle.he.title);
  assert.match(he.savedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(he.ready, false);

  const enResponse = await worker.fetch(draftRequest(token, "en", validArticle.en), env);
  const en = await enResponse.json();
  assert.equal(enResponse.status, 200);
  assert.equal(en.ready, true);
  assert.equal(env.DB.draft.title_he, validArticle.he.title);
  assert.equal(env.DB.draft.title_en, validArticle.en.title);
  assert.ok(env.DB.draft.he_saved_at);
  assert.ok(env.DB.draft.en_saved_at);

  const meResponse = await worker.fetch(new Request("https://worker.test/api/me", {
    headers: { authorization: `Bearer ${token}` },
  }), env);
  const me = await meResponse.json();
  assert.equal(me.draft.ready, true);
  assert.equal(me.draft.he.savedAt, env.DB.draft.he_saved_at);
  assert.equal(me.draft.en.savedAt, env.DB.draft.en_saved_at);
});

test("rejects malformed separators and client-selected draft metadata", async () => {
  const { token, env } = await fixture();
  const malformed = await worker.fetch(new Request("https://worker.test/api/draft", {
    method: "PUT",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ language: "he", source: "כותרת תקינה\n---\nללא מפריד שני" }),
  }), env);
  assert.equal(malformed.status, 422);

  const metadata = await worker.fetch(
    draftRequest(token, "he", validArticle.he, { article_id: "another-article" }),
    env,
  );
  assert.equal(metadata.status, 422);
  assert.equal(env.DB.draft, null);
});

test("requires saved drafts in both languages before publishing", async () => {
  const { token, env } = await fixture();
  await worker.fetch(draftRequest(token, "he", validArticle.he), env);
  const response = await worker.fetch(publishRequest(token), env);
  assert.equal(response.status, 409);
  assert.equal(env.DB.versions.length, 1);
  assert.equal(env.DB.currentVersion().version_id, "version-1");
});

test("publishes one fixed article and preserves the replaced version", async () => {
  const { token, env } = await fixture();
  const originalId = env.DB.slot.article_id;
  const originalPublishedAt = env.DB.currentVersion().published_at;
  await saveBoth(token, env);
  const draftSavedAt = env.DB.draft.updated_at;

  const response = await worker.fetch(publishRequest(token), env);
  const updated = await response.json();
  assert.equal(response.status, 200);
  assert.equal(updated.article.id, originalId);
  assert.notEqual(updated.article.publishedAt, originalPublishedAt);
  assert.equal(env.DB.slot.article_id, originalId);
  assert.equal(env.DB.versions.length, 2);
  assert.equal(env.DB.versions[0].status, "replaced");
  assert.equal(env.DB.versions[0].replaced_at, updated.article.publishedAt);
  assert.equal(env.DB.currentVersion().status, "published");
  assert.equal(env.DB.currentVersion().version_number, 2);
  assert.equal(env.DB.currentVersion().draft_saved_at, draftSavedAt);
  assert.equal(env.DB.currentVersion().title_he, validArticle.he.title);
  assert.equal(env.DB.currentVersion().title_en, validArticle.en.title);
  assert.equal(env.DB.draft, null);
  assert.match(updated.articleUrls.he, /id=pilot-2026-08-29/);
  assert.match(updated.articleUrls.en, /lang=en/);

  const listResponse = await worker.fetch(
    new Request("https://worker.test/api/articles?lang=he&limit=50"),
    env,
  );
  const list = await listResponse.json();
  assert.equal(list.articles.length, 1);
  assert.equal(list.articles[0].title, validArticle.he.title);
  assert.equal(list.articles[0].publishedAt, updated.article.publishedAt);

  const articleResponse = await worker.fetch(
    new Request(`https://worker.test/api/articles/${originalId}?lang=en`),
    env,
  );
  const article = await articleResponse.json();
  assert.equal(article.article.title, validArticle.en.title);
  assert.equal(article.article.language, "en");
  assert.equal(article.article.body.length, 2);
});

test("rejects publication metadata even when content-length is unavailable", async () => {
  const { token, env } = await fixture();
  await saveBoth(token, env);
  const request = publishRequest(token, { article_id: "another-article" });
  request.headers.delete("content-length");
  const response = await worker.fetch(request, env);
  const data = await response.json();
  assert.equal(response.status, 422);
  assert.match(data.error, /שדות שאינם מורשים/);
  assert.equal(env.DB.versions.length, 1);
  assert.equal(env.DB.slot.article_id, "pilot-2026-08-29");
});

test("rate limits a second publication while retaining its drafts", async () => {
  const { token, env } = await fixture();
  await saveBoth(token, env);
  const first = await worker.fetch(publishRequest(token), env);
  assert.equal(first.status, 200);

  await saveBoth(token, env);
  const second = await worker.fetch(publishRequest(token), env);
  assert.equal(second.status, 429);
  assert.ok(env.DB.draft);
  assert.equal(env.DB.versions.length, 2);
});

test("removes the old create endpoint", async () => {
  const { token, env } = await fixture();
  const response = await worker.fetch(new Request("https://worker.test/api/publish", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(validArticle),
  }), env);
  assert.equal(response.status, 404);
  assert.equal(env.DB.versions.length, 1);
});

test("rejects an unknown link and a different article id", async () => {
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

test("revocation blocks draft writes while keeping the public version", async () => {
  const { token, env } = await fixture();
  env.DB.slot.active = 0;

  const draftResponse = await worker.fetch(draftRequest(token, "he", validArticle.he), env);
  assert.equal(draftResponse.status, 401);

  const publicResponse = await worker.fetch(
    new Request("https://worker.test/api/articles/pilot-2026-08-29"),
    env,
  );
  const publicData = await publicResponse.json();
  assert.equal(publicResponse.status, 200);
  assert.equal(publicData.article.title, "כותרת מקורית לכתבת הפיילוט");
});
