import crypto from "node:crypto";
import { readFile } from "node:fs/promises";

const [displayName, columnName, requestedLanguage = "he"] = process.argv.slice(2);
const language = requestedLanguage === "en" ? "en" : "he";

if (!displayName || !columnName) {
  console.error('Usage: node scripts/create-author.mjs "Author name" "Column name" [he|en]');
  process.exit(1);
}

const sqlQuote = (value) => `'${String(value).replaceAll("'", "''")}'`;
const authorId = crypto.randomUUID();
const token = crypto.randomBytes(32).toString("base64url");
const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
const createdAt = new Date().toISOString();
const sourceUrl = new URL(`../../content/article-${language}.json`, import.meta.url);
const source = JSON.parse(await readFile(sourceUrl, "utf8"));
const body = Array.isArray(source.body) ? source.body.join("\n\n") : String(source.body || "");

if (!source.id || !source.title || body.length < 200) {
  console.error(`The seed article is incomplete: ${sourceUrl.pathname}`);
  process.exit(1);
}

const editorUrl = new URL("https://simonh68.github.io/github-slideshow/desk-7f3a/");
editorUrl.hash = new URLSearchParams({ token }).toString();

const sql = `INSERT INTO remote_article_slot
  (slot_key, author_id, article_id, display_name, column_name, language,
   token_hash, active, title, subtitle, body, published_at, updated_at,
   created_at, last_used_at)
VALUES
  ('primary', ${sqlQuote(authorId)}, ${sqlQuote(source.id)},
   ${sqlQuote(displayName)}, ${sqlQuote(columnName)}, ${sqlQuote(language)},
   ${sqlQuote(tokenHash)}, 1, ${sqlQuote(source.title)},
   ${sqlQuote(source.summary || "")}, ${sqlQuote(body)},
   ${sqlQuote(source.publishedAt || createdAt)},
   ${sqlQuote(source.updatedAt || createdAt)}, ${sqlQuote(createdAt)}, NULL);`;

console.log("PERSONAL EDITOR LINK (send only to the authorized writer):");
console.log(editorUrl.toString());
console.log("\nD1 INSERT (contains only the token hash, not the secret token):");
console.log(sql);
console.log(`\nAUTHOR ID (use to revoke): ${authorId}`);
console.log(`ARTICLE ID (fixed by the server): ${source.id}`);
