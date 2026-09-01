import crypto from "node:crypto";
import { readFile } from "node:fs/promises";

const [displayNameHe, displayNameEn, columnNameHe, columnNameEn] = process.argv.slice(2);

if (!displayNameHe || !displayNameEn || !columnNameHe || !columnNameEn) {
  console.error('Usage: node scripts/create-author.mjs "Hebrew name" "English name" "Hebrew role" "English role"');
  process.exit(1);
}

const sqlQuote = (value) => `'${String(value).replaceAll("'", "''")}'`;
const authorId = crypto.randomUUID();
const versionId = crypto.randomUUID();
const token = crypto.randomBytes(32).toString("base64url");
const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
const createdAt = new Date().toISOString();
const sourceUrls = {
  he: new URL("../../content/article-he.json", import.meta.url),
  en: new URL("../../content/article-en.json", import.meta.url),
};
const sources = Object.fromEntries(await Promise.all(
  Object.entries(sourceUrls).map(async ([language, url]) => [
    language,
    JSON.parse(await readFile(url, "utf8")),
  ]),
));
const bodies = Object.fromEntries(Object.entries(sources).map(([language, source]) => [
  language,
  Array.isArray(source.body) ? source.body.join("\n\n") : String(source.body || ""),
]));

if (!sources.he.id || sources.he.id !== sources.en.id ||
    !sources.he.title || !sources.en.title ||
    bodies.he.length < 200 || bodies.en.length < 200) {
  console.error("The bilingual seed article is incomplete or the IDs do not match.");
  process.exit(1);
}

const editorUrl = new URL("https://independent-news-pilot.independent-news-pilot-worker.workers.dev/desk/");
editorUrl.hash = new URLSearchParams({ token }).toString();

const initialPublishedAt = sources.he.publishedAt || createdAt;
const initialUpdatedAt = sources.he.updatedAt || initialPublishedAt;

const sql = `INSERT INTO article_version
  (version_id, article_id, version_number, status,
   title_he, subtitle_he, body_he, title_en, subtitle_en, body_en,
   created_at, draft_saved_at, published_at, replaced_at)
VALUES
  (${sqlQuote(versionId)}, ${sqlQuote(sources.he.id)}, 1, 'published',
   ${sqlQuote(sources.he.title)}, ${sqlQuote(sources.he.summary || "")}, ${sqlQuote(bodies.he)},
   ${sqlQuote(sources.en.title)}, ${sqlQuote(sources.en.summary || "")}, ${sqlQuote(bodies.en)},
   ${sqlQuote(initialUpdatedAt)}, ${sqlQuote(initialUpdatedAt)}, ${sqlQuote(initialPublishedAt)}, NULL);

INSERT INTO remote_article_slot
  (slot_key, author_id, article_id, display_name_he, display_name_en,
   column_name_he, column_name_en,
   token_hash, active, current_version_id, title_he, subtitle_he, body_he,
   title_en, subtitle_en, body_en, published_at, updated_at, created_at, last_used_at)
VALUES
  ('primary', ${sqlQuote(authorId)}, ${sqlQuote(sources.he.id)},
   ${sqlQuote(displayNameHe)}, ${sqlQuote(displayNameEn)},
   ${sqlQuote(columnNameHe)}, ${sqlQuote(columnNameEn)},
   ${sqlQuote(tokenHash)}, 1, ${sqlQuote(versionId)}, ${sqlQuote(sources.he.title)},
   ${sqlQuote(sources.he.summary || "")}, ${sqlQuote(bodies.he)},
   ${sqlQuote(sources.en.title)}, ${sqlQuote(sources.en.summary || "")},
   ${sqlQuote(bodies.en)}, ${sqlQuote(initialPublishedAt)},
   ${sqlQuote(initialUpdatedAt)}, ${sqlQuote(createdAt)}, NULL);`;

console.log("PERSONAL EDITOR LINK (send only to the authorized writer):");
console.log(editorUrl.toString());
console.log("\nD1 INSERT (contains only the token hash, not the secret token):");
console.log(sql);
console.log(`\nAUTHOR ID (use to revoke): ${authorId}`);
console.log(`ARTICLE ID (fixed by the server): ${sources.he.id}`);
