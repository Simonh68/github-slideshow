import crypto from "node:crypto";

const [displayName, columnName, requestedLanguage = "he"] = process.argv.slice(2);
const language = requestedLanguage === "en" ? "en" : "he";

if (!displayName || !columnName) {
  console.error('Usage: node scripts/create-author.mjs "Author name" "Column name" [he|en]');
  process.exit(1);
}

const sqlQuote = (value) => `'${String(value).replaceAll("'", "''")}'`;
const id = crypto.randomUUID();
const token = crypto.randomBytes(32).toString("base64url");
const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
const createdAt = new Date().toISOString();
const editorUrl = new URL("https://simonh68.github.io/github-slideshow/desk-7f3a/");
editorUrl.hash = new URLSearchParams({ token }).toString();

const sql = `INSERT INTO authors
  (id, display_name, column_name, language, token_hash, active, created_at)
VALUES
  (${sqlQuote(id)}, ${sqlQuote(displayName)}, ${sqlQuote(columnName)}, ${sqlQuote(language)}, ${sqlQuote(tokenHash)}, 1, ${sqlQuote(createdAt)});`;

console.log("PERSONAL EDITOR LINK (send only to the authorized writer):");
console.log(editorUrl.toString());
console.log("\nD1 INSERT (contains only the token hash, not the secret token):");
console.log(sql);
console.log(`\nAUTHOR ID (use to revoke): ${id}`);
