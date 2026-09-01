export const ARTICLE_LIMITS = Object.freeze({
  titleMin: 8,
  titleMax: 180,
  subtitleMax: 400,
  bodyMin: 200,
  bodyMax: 20000,
});

const ARTICLE_FIELDS = new Set(["title", "subtitle", "body"]);
const BILINGUAL_FIELDS = new Set(["he", "en"]);
const DRAFT_FIELDS = new Set(["language", "source"]);

function singleLine(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function articleBody(value) {
  return String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function validateArticle(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, errors: ["הבקשה אינה תקינה."] };
  }

  const unexpectedFields = Object.keys(input)
    .filter((field) => !ARTICLE_FIELDS.has(field));
  if (unexpectedFields.length) {
    return {
      ok: false,
      errors: ["הבקשה כוללת שדות שאינם מורשים."],
    };
  }

  const value = {
    title: singleLine(input.title),
    subtitle: singleLine(input.subtitle),
    body: articleBody(input.body),
  };
  const errors = [];

  if (value.title.length < ARTICLE_LIMITS.titleMin) {
    errors.push(`הכותרת חייבת להכיל לפחות ${ARTICLE_LIMITS.titleMin} תווים.`);
  }
  if (value.title.length > ARTICLE_LIMITS.titleMax) {
    errors.push(`הכותרת יכולה להכיל עד ${ARTICLE_LIMITS.titleMax} תווים.`);
  }
  if (value.subtitle.length > ARTICLE_LIMITS.subtitleMax) {
    errors.push(`כותרת המשנה יכולה להכיל עד ${ARTICLE_LIMITS.subtitleMax} תווים.`);
  }
  if (value.body.length < ARTICLE_LIMITS.bodyMin) {
    errors.push(`גוף הכתבה חייב להכיל לפחות ${ARTICLE_LIMITS.bodyMin} תווים.`);
  }
  if (value.body.length > ARTICLE_LIMITS.bodyMax) {
    errors.push(`גוף הכתבה יכול להכיל עד ${ARTICLE_LIMITS.bodyMax} תווים.`);
  }

  return errors.length ? { ok: false, errors } : { ok: true, value };
}

export function validateBilingualArticle(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, errors: ["הבקשה אינה תקינה."] };
  }

  const unexpectedFields = Object.keys(input)
    .filter((field) => !BILINGUAL_FIELDS.has(field));
  if (unexpectedFields.length) {
    return { ok: false, errors: ["הבקשה כוללת שדות שאינם מורשים."] };
  }

  const value = {};
  const errors = [];
  for (const language of ["he", "en"]) {
    const checked = validateArticle(input[language]);
    if (!checked.ok) {
      const label = language === "he" ? "עברית" : "English";
      errors.push(...checked.errors.map((error) => `${label}: ${error}`));
    } else {
      value[language] = checked.value;
    }
  }

  return errors.length ? { ok: false, errors } : { ok: true, value };
}

export function parseArticleSource(source) {
  if (typeof source !== "string") {
    return { ok: false, errors: ["יש להדביק טקסט בשדה ההזנה."] };
  }

  const normalized = source.replace(/\r\n?/g, "\n").trim();
  const lines = normalized.split("\n");
  const separators = lines
    .map((line, index) => line.trim() === "---" ? index : -1)
    .filter((index) => index >= 0);

  if (separators.length !== 2) {
    return {
      ok: false,
      errors: ["יש להשתמש בשתי שורות מפרידות של --- בין הכותרת, כותרת המשנה וגוף הכתבה."],
    };
  }

  const [first, second] = separators;
  const checked = validateArticle({
    title: lines.slice(0, first).join("\n"),
    subtitle: lines.slice(first + 1, second).join("\n"),
    body: lines.slice(second + 1).join("\n"),
  });
  return checked.ok
    ? { ok: true, source: normalized, value: checked.value }
    : checked;
}

export function validateDraftInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, errors: ["הבקשה אינה תקינה."] };
  }
  if (Object.keys(input).some((field) => !DRAFT_FIELDS.has(field))) {
    return { ok: false, errors: ["הבקשה כוללת שדות שאינם מורשים."] };
  }
  if (input.language !== "he" && input.language !== "en") {
    return { ok: false, errors: ["השפה אינה מורשית."] };
  }
  const parsed = parseArticleSource(input.source);
  return parsed.ok
    ? { ok: true, value: { language: input.language, source: parsed.source, article: parsed.value } }
    : parsed;
}

export async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(String(value));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function bearerToken(request) {
  const header = request.headers.get("authorization") || "";
  const match = /^Bearer\s+([^\s]+)$/i.exec(header);
  return match ? match[1] : "";
}

export function publicArticle(row, includeBody = false) {
  const article = {
    id: row.id,
    language: row.language,
    title: row.title,
    summary: row.summary ?? row.subtitle ?? "",
    author: row.author,
    column: row.column_name,
    publishedAt: row.published_at,
    updatedAt: row.updated_at,
  };
  if (includeBody) {
    article.body = String(row.body || "")
      .split(/\n\s*\n/)
      .map((paragraph) => paragraph.trim())
      .filter(Boolean);
  }
  return article;
}
