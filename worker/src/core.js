export const ARTICLE_LIMITS = Object.freeze({
  titleMin: 8,
  titleMax: 180,
  subtitleMax: 400,
  bodyMin: 200,
  bodyMax: 20000,
});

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

export function makeArticleId(now = new Date(), uuid = crypto.randomUUID()) {
  const day = now.toISOString().slice(0, 10).replaceAll("-", "");
  return `${day}-${uuid.replaceAll("-", "").slice(0, 10).toLowerCase()}`;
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
