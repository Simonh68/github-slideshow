import {
  ARTICLE_LIMITS,
  bearerToken,
  publicArticle,
  sha256Hex,
  validateBilingualArticle,
  validateDraftInput,
} from "./core.js";

const JSON_HEADERS = Object.freeze({
  "content-type": "application/json; charset=utf-8",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
});

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...JSON_HEADERS, ...extraHeaders },
  });
}

function publicHeaders() {
  return {
    "access-control-allow-origin": "*",
    "cache-control": "public, max-age=0, must-revalidate",
  };
}

function articleUrl(env, id, language) {
  const base = env.PUBLIC_ARTICLE_BASE ||
    "https://simonh68.github.io/github-slideshow/article/";
  const url = new URL(base);
  url.searchParams.set("id", id);
  url.searchParams.set("lang", language);
  return url.toString();
}

function articleSource(title, subtitle, body) {
  return `${title}\n---\n${subtitle}\n---\n${body}`;
}

async function authenticate(request, env) {
  const token = bearerToken(request);
  if (token.length < 32 || token.length > 256) return null;
  const tokenHash = await sha256Hex(token);
  return env.DB.prepare(
    `SELECT s.slot_key, s.author_id, s.article_id,
            s.display_name_he, s.display_name_en,
            s.column_name_he, s.column_name_en,
            s.current_version_id, s.last_used_at,
            v.version_number,
            v.title_he, v.subtitle_he, v.body_he,
            v.title_en, v.subtitle_en, v.body_en,
            v.published_at,
            d.source_he, d.title_he AS draft_title_he,
            d.subtitle_he AS draft_subtitle_he, d.body_he AS draft_body_he,
            d.he_saved_at,
            d.source_en, d.title_en AS draft_title_en,
            d.subtitle_en AS draft_subtitle_en, d.body_en AS draft_body_en,
            d.en_saved_at, d.created_at AS draft_created_at,
            d.updated_at AS draft_updated_at
       FROM remote_article_slot s
       JOIN article_version v
         ON v.version_id = s.current_version_id AND v.status = 'published'
  LEFT JOIN article_draft d ON d.slot_key = s.slot_key
      WHERE s.slot_key = 'primary' AND s.token_hash = ?1 AND s.active = 1`
  ).bind(tokenHash).first();
}

function languageDraft(author, language) {
  const savedAt = author[`${language}_saved_at`] || null;
  return {
    source: savedAt
      ? author[`source_${language}`]
      : articleSource(
        author[`title_${language}`],
        author[`subtitle_${language}`],
        author[`body_${language}`],
      ),
    savedAt,
  };
}

async function getMe(request, env) {
  const author = await authenticate(request, env);
  if (!author) return json({ error: "הקישור אינו תקף או בוטל." }, 401);
  return json({
    authors: { he: author.display_name_he, en: author.display_name_en },
    columns: { he: author.column_name_he, en: author.column_name_en },
    article: {
      he: { title: author.title_he, subtitle: author.subtitle_he, body: author.body_he },
      en: { title: author.title_en, subtitle: author.subtitle_en, body: author.body_en },
      publishedAt: author.published_at,
    },
    draft: {
      he: languageDraft(author, "he"),
      en: languageDraft(author, "en"),
      ready: Boolean(author.he_saved_at && author.en_saved_at),
    },
    limits: ARTICLE_LIMITS,
  }, 200, { "cache-control": "no-store" });
}

async function saveDraft(request, env) {
  const declaredSize = Number(request.headers.get("content-length") || 0);
  if (declaredSize > 65536) return json({ error: "הבקשה גדולה מדי." }, 413);
  const author = await authenticate(request, env);
  if (!author) return json({ error: "הקישור אינו תקף או בוטל." }, 401);

  let input;
  try {
    const raw = await request.text();
    if (raw.length > 65536) return json({ error: "הבקשה גדולה מדי." }, 413);
    input = JSON.parse(raw);
  } catch {
    return json({ error: "לא התקבל טקסט תקין." }, 400);
  }
  const checked = validateDraftInput(input);
  if (!checked.ok) return json({ error: checked.errors[0], errors: checked.errors }, 422);

  const timestamp = new Date().toISOString();
  const { language, source, article } = checked.value;
  const statement = language === "he"
    ? env.DB.prepare(
      `INSERT INTO article_draft
         (slot_key, source_he, title_he, subtitle_he, body_he, he_saved_at,
          created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?6)
       ON CONFLICT(slot_key) DO UPDATE SET
         source_he = excluded.source_he, title_he = excluded.title_he,
         subtitle_he = excluded.subtitle_he, body_he = excluded.body_he,
         he_saved_at = excluded.he_saved_at, updated_at = excluded.updated_at`
    )
    : env.DB.prepare(
      `INSERT INTO article_draft
         (slot_key, source_en, title_en, subtitle_en, body_en, en_saved_at,
          created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?6)
       ON CONFLICT(slot_key) DO UPDATE SET
         source_en = excluded.source_en, title_en = excluded.title_en,
         subtitle_en = excluded.subtitle_en, body_en = excluded.body_en,
         en_saved_at = excluded.en_saved_at, updated_at = excluded.updated_at`
    );
  const result = await statement.bind(
    author.slot_key, source, article.title, article.subtitle, article.body, timestamp,
  ).run();
  if (!result?.meta?.changes) return json({ error: "שמירת הביניים נכשלה." }, 500);

  const otherReady = language === "he" ? Boolean(author.en_saved_at) : Boolean(author.he_saved_at);
  return json({
    ok: true,
    language,
    savedAt: timestamp,
    ready: otherReady,
    preview: article,
  }, 200, { "cache-control": "no-store" });
}

async function publishDraft(request, env) {
  const declaredSize = Number(request.headers.get("content-length") || 0);
  if (declaredSize > 2048) return json({ error: "הבקשה גדולה מדי." }, 413);
  const author = await authenticate(request, env);
  if (!author) return json({ error: "הקישור אינו תקף או בוטל." }, 401);
  if (!author.he_saved_at || !author.en_saved_at || !author.draft_updated_at) {
    return json({ error: "יש לשמור גרסת ביניים תקינה בעברית ובאנגלית לפני הפרסום." }, 409);
  }

  let input = {};
  try {
    const raw = await request.text();
    if (raw.length > 2048) return json({ error: "הבקשה גדולה מדי." }, 413);
    if (raw.trim()) input = JSON.parse(raw);
  } catch {
    return json({ error: "הבקשה אינה תקינה." }, 400);
  }
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length) {
    return json({ error: "הבקשה כוללת שדות שאינם מורשים." }, 422);
  }

  const now = new Date();
  if (author.last_used_at) {
    const elapsed = now.getTime() - new Date(author.last_used_at).getTime();
    if (Number.isFinite(elapsed) && elapsed < 15000) {
      return json({ error: "יש להמתין כמה שניות לפני פרסום נוסף." }, 429);
    }
  }

  const checked = validateBilingualArticle({
    he: { title: author.draft_title_he, subtitle: author.draft_subtitle_he, body: author.draft_body_he },
    en: { title: author.draft_title_en, subtitle: author.draft_subtitle_en, body: author.draft_body_en },
  });
  if (!checked.ok) return json({ error: checked.errors[0], errors: checked.errors }, 422);

  const timestamp = now.toISOString();
  const versionId = crypto.randomUUID();
  const versionNumber = Number(author.version_number) + 1;
  const { he, en } = checked.value;
  const results = await env.DB.batch([
    env.DB.prepare(
      `UPDATE article_version
          SET status = 'replaced', replaced_at = ?1
        WHERE version_id = ?2 AND status = 'published'
          AND EXISTS (
            SELECT 1 FROM article_draft
             WHERE slot_key = ?3 AND updated_at = ?4
               AND he_saved_at IS NOT NULL AND en_saved_at IS NOT NULL
          )`
    ).bind(timestamp, author.current_version_id, author.slot_key, author.draft_updated_at),
    env.DB.prepare(
      `INSERT INTO article_version
         (version_id, article_id, version_number, status,
          title_he, subtitle_he, body_he, title_en, subtitle_en, body_en,
          created_at, draft_saved_at, published_at, replaced_at)
       SELECT ?1, ?2, ?3, 'published',
              title_he, subtitle_he, body_he, title_en, subtitle_en, body_en,
              created_at, updated_at, ?4, NULL
         FROM article_draft
        WHERE slot_key = ?5 AND updated_at = ?6
          AND he_saved_at IS NOT NULL AND en_saved_at IS NOT NULL`
    ).bind(versionId, author.article_id, versionNumber, timestamp, author.slot_key, author.draft_updated_at),
    env.DB.prepare(
      `UPDATE remote_article_slot
          SET current_version_id = ?1,
              title_he = ?2, subtitle_he = ?3, body_he = ?4,
              title_en = ?5, subtitle_en = ?6, body_en = ?7,
              published_at = ?8, updated_at = ?8, last_used_at = ?8
        WHERE slot_key = ?9 AND author_id = ?10 AND article_id = ?11
          AND current_version_id = ?12 AND active = 1
          AND EXISTS (SELECT 1 FROM article_version WHERE version_id = ?1)`
    ).bind(
      versionId, he.title, he.subtitle, he.body, en.title, en.subtitle, en.body,
      timestamp, author.slot_key, author.author_id, author.article_id, author.current_version_id,
    ),
    env.DB.prepare(
      `DELETE FROM article_draft WHERE slot_key = ?1 AND updated_at = ?2`
    ).bind(author.slot_key, author.draft_updated_at),
  ]);

  if (results.some((result) => result?.meta?.changes !== 1)) {
    return json({ error: "הטיוטה השתנתה במהלך הפרסום. יש לטעון מחדש ולנסות שוב." }, 409);
  }

  return json({
    ok: true,
    article: {
      id: author.article_id,
      languages: ["he", "en"],
      authors: { he: author.display_name_he, en: author.display_name_en },
      publishedAt: timestamp,
    },
    articleUrls: {
      he: articleUrl(env, author.article_id, "he"),
      en: articleUrl(env, author.article_id, "en"),
    },
  }, 200, { "cache-control": "no-store" });
}

function publicStatement(env, language, includeBody, byId = false) {
  const suffix = language === "en" ? "en" : "he";
  const body = includeBody ? `, v.body_${suffix} AS body` : "";
  const summaryName = includeBody ? "subtitle" : "summary";
  const idFilter = byId ? " AND s.article_id = ?1" : "";
  return env.DB.prepare(
    `SELECT s.article_id AS id, '${suffix}' AS language,
            v.title_${suffix} AS title,
            v.subtitle_${suffix} AS ${summaryName}${body},
            s.display_name_${suffix} AS author,
            s.column_name_${suffix} AS column_name,
            v.published_at, v.published_at AS updated_at
       FROM remote_article_slot s
       JOIN article_version v
         ON v.version_id = s.current_version_id AND v.status = 'published'
      WHERE s.slot_key = 'primary'${idFilter}`
  );
}

async function listArticles(url, env) {
  const language = url.searchParams.get("lang") === "en" ? "en" : "he";
  const result = await publicStatement(env, language, false).all();
  return json({ articles: (result.results || []).map((row) => publicArticle(row)) }, 200, publicHeaders());
}

async function getArticle(id, url, env) {
  if (!/^[a-z0-9-]{8,80}$/.test(id)) {
    return json({ error: "הכתבה לא נמצאה." }, 404, publicHeaders());
  }
  const language = url.searchParams.get("lang") === "en" ? "en" : "he";
  const row = await publicStatement(env, language, true, true).bind(id).first();
  if (!row) return json({ error: "הכתבה לא נמצאה." }, 404, publicHeaders());
  return json({ article: publicArticle(row, true) }, 200, publicHeaders());
}

function editorHtml(nonce) {
  return `<!doctype html>
<html lang="he" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <meta name="robots" content="noindex,nofollow,noarchive">
  <meta name="referrer" content="no-referrer">
  <title>ממשק כתיבה · המהדורה העצמאית</title>
  <style>
    :root{--ink:#111214;--paper:#f4f1e9;--card:#fff;--red:#9d1b25;--muted:#67645d;--rule:#c9c4b9;--green:#255d46;--soft:#e7e2d7}
    *{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font-family:Arial,Helvetica,sans-serif}.shell{width:min(900px,100%);margin:auto;padding:20px 16px 70px}.top{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 0 20px;border-bottom:4px double var(--ink)}.brand{font-family:Georgia,serif;font-size:21px;font-weight:700}.tag{color:var(--red);font-size:10px;font-weight:800;letter-spacing:.08em}.identity{margin:24px 0 16px;padding:15px 17px;background:var(--soft);border-inline-start:4px solid var(--ink)}.identity b,.identity span{display:block}.identity span{margin-top:5px;color:var(--muted);font-size:12px;line-height:1.6}.card{background:var(--card);border:1px solid var(--ink);padding:22px;box-shadow:6px 6px 0 var(--ink)}.tabs{display:flex;direction:ltr;border-bottom:1px solid var(--rule);margin-bottom:20px}.tabs button{flex:1;min-height:46px;border:0;border-bottom:4px solid transparent;background:transparent;color:var(--muted);font-weight:800;cursor:pointer}.tabs button[aria-selected="true"]{border-color:var(--red);color:var(--ink)}label{display:block;margin:0 0 8px;font-weight:800}.help{margin:0 0 12px;color:var(--muted);font-size:12px;line-height:1.55}.template{display:block;margin:0 0 14px;padding:10px 12px;background:var(--soft);white-space:pre-wrap;font:12px/1.5 monospace;direction:ltr;text-align:left}textarea{display:block;width:100%;min-height:360px;resize:vertical;border:1px solid var(--ink);background:#fff;color:var(--ink);font:17px/1.55 Arial;padding:14px}textarea:focus,button:focus,a:focus{outline:3px solid rgba(157,27,37,.24);outline-offset:2px}.field-meta{display:flex;justify-content:space-between;gap:12px;margin-top:7px;color:var(--muted);font-size:11px}.saved.ok{color:var(--green)}.actions{display:grid;grid-template-columns:1fr 2fr;gap:10px;margin-top:22px}.actions button{min-height:52px;border:1px solid var(--ink);background:#fff;color:var(--ink);font-weight:800;cursor:pointer}.actions .publish{border-color:var(--red);background:var(--red);color:#fff}.actions button:disabled{opacity:.45;cursor:not-allowed}.status{min-height:24px;margin:15px 0 0;font-size:13px;font-weight:700}.status.error{color:var(--red)}.status.ok{color:var(--green)}.preview{display:none;margin-top:24px;padding-top:24px;border-top:1px solid var(--rule)}.preview.visible{display:block}.preview-label{margin:0 0 16px;color:var(--red);font-size:11px;font-weight:800;letter-spacing:.08em}.preview h2{margin:0;font:700 38px/1.08 Georgia,serif}.preview .subtitle{font:20px/1.5 Georgia,serif;color:#4b4842}.preview .body{white-space:pre-wrap;font:18px/1.75 Georgia,serif}.result{display:none;margin-top:18px;padding:17px;border:1px solid var(--green);background:#eef5f0}.result a{display:inline-block;margin:9px 16px 0 0;color:var(--green);font-weight:800}.missing{margin-top:40px;padding:24px;border:1px solid var(--red);background:#fff}.fine{margin-top:22px;color:var(--muted);font-size:11px;line-height:1.6}@media(max-width:520px){.card{padding:16px;box-shadow:4px 4px 0 var(--ink)}.actions{grid-template-columns:1fr}textarea{min-height:320px}.preview h2{font-size:31px}}
  </style>
</head>
<body>
  <main class="shell">
    <header class="top"><span class="brand">המהדורה העצמאית</span><span class="tag">שדה אחד · תצוגה מקדימה · היסטוריה</span></header>
    <section id="missing" class="missing" hidden><b>הקישור חסר או אינו תקין.</b><p>יש לפתוח את הקישור האישי המלא שנשלח אליך.</p></section>
    <div id="workspace" hidden>
      <section class="identity"><b id="author">בודק הרשאה…</b><span id="role"></span><span id="published"></span></section>
      <form class="card" id="articleForm" novalidate>
        <div class="tabs" role="tablist" aria-label="שפת הכתבה"><button id="tab-he" type="button" role="tab" aria-selected="true">עברית</button><button id="tab-en" type="button" role="tab" aria-selected="false">English</button></div>
        <label for="source" id="sourceLabel">הדבקת הכתבה בעברית</label>
        <p class="help" id="help">יש להפריד בין הכותרת, כותרת המשנה והגוף באמצעות שתי שורות המכילות שלושה מקפים.</p>
        <code class="template" id="template">כותרת\n---\nכותרת משנה\n---\nגוף הכתבה</code>
        <textarea id="source" maxlength="43000" spellcheck="true" required></textarea>
        <div class="field-meta"><span class="saved" id="saved">טרם נשמרה גרסת ביניים</span><span dir="ltr"><span id="count">0</span>/43,000</span></div>
        <div class="actions"><button id="previewButton" type="button">תצוגה מקדימה</button><button class="publish" id="publishButton" type="submit" disabled>פרסום שתי השפות</button></div>
        <p class="status" id="status" role="status" aria-live="polite"></p>
        <section class="preview" id="preview" aria-live="polite"><p class="preview-label" id="previewLabel">תצוגה מקדימה · עברית</p><article id="previewArticle" lang="he" dir="rtl"><h2></h2><p class="subtitle"></p><div class="body"></div></article></section>
        <section class="result" id="result"><b id="resultText">הכתבה פורסמה והגרסה הקודמת נשמרה.</b><br><a id="articleLinkHe" target="_blank" rel="noopener noreferrer">פתיחת העברית</a><a id="articleLinkEn" target="_blank" rel="noopener noreferrer">Open English</a></section>
      </form>
      <p class="fine">הקישור האישי מאפשר לעדכן כתבה ייעודית אחת בלבד. גרסת ביניים נשמרת בשרת עם חותמת זמן; בפרסום, הגרסה הקודמת נשמרת בארכיון פנימי. אין להעביר את הקישור לאחרים.</p>
    </div>
  </main>
  <script nonce="${nonce}">
  (function(){
    var raw=location.hash.slice(1),params=new URLSearchParams(raw),token=params.get("token")||(!raw.includes("=")?raw:"");
    var missing=document.getElementById("missing"),workspace=document.getElementById("workspace"),form=document.getElementById("articleForm"),source=document.getElementById("source"),status=document.getElementById("status"),publishButton=document.getElementById("publishButton"),preview=document.getElementById("preview"),activeLanguage="he",saveTimers={he:0,en:0},saveSequences={he:0,en:0},saveChains={he:Promise.resolve(),en:Promise.resolve()},draftReady=false;
    var state={he:{source:"",savedAt:null,parsed:null},en:{source:"",savedAt:null,parsed:null}};
    var copy={he:{label:"הדבקת הכתבה בעברית",help:"יש להפריד בין הכותרת, כותרת המשנה והגוף באמצעות שתי שורות המכילות שלושה מקפים.",template:"כותרת\\n---\\nכותרת משנה\\n---\\nגוף הכתבה",unsaved:"טרם נשמרה גרסת ביניים",preview:"תצוגה מקדימה · עברית"},en:{label:"Paste the article in English",help:"Separate the headline, subheadline and body with two lines containing three hyphens.",template:"Headline\\n---\\nSubheadline\\n---\\nArticle body",unsaved:"Intermediate draft not yet saved",preview:"Preview · English"}};
    function message(text,type){status.textContent=text||"";status.className="status "+(type||"")}
    function formatTime(value,lang){if(!value)return "";return new Intl.DateTimeFormat(lang==="en"?"en-GB":"he-IL",{timeZone:"Asia/Jerusalem",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit"}).format(new Date(value))}
    function parse(text,language){var normalized=String(text||"").replace(/\\r\\n?/g,"\\n").trim(),lines=normalized.split("\\n"),cuts=[];lines.forEach(function(line,index){if(line.trim()==="---")cuts.push(index)});if(cuts.length!==2)return {ok:false,error:language==="he"?"נדרשות בדיוק שתי שורות של ---":"Exactly two --- separator lines are required."};var title=lines.slice(0,cuts[0]).join(" ").replace(/\\s+/g," ").trim(),subtitle=lines.slice(cuts[0]+1,cuts[1]).join(" ").replace(/\\s+/g," ").trim(),body=lines.slice(cuts[1]+1).map(function(line){return line.replace(/\\s+$/g,"")}).join("\\n").replace(/\\n{3,}/g,"\\n\\n").trim();if(title.length<8||title.length>180)return {ok:false,error:language==="he"?"אורך הכותרת אינו תקין.":"The headline length is invalid."};if(subtitle.length>400)return {ok:false,error:language==="he"?"כותרת המשנה ארוכה מדי.":"The subheadline is too long."};if(body.length<200||body.length>20000)return {ok:false,error:language==="he"?"גוף הכתבה חייב להכיל 200–20,000 תווים.":"The article body must contain 200–20,000 characters."};return {ok:true,value:{title:title,subtitle:subtitle,body:body}}}
    function persist(){try{localStorage.setItem("independent-news-source-draft",JSON.stringify({he:state.he.source,en:state.en.source}))}catch(e){}}
    function restoreLocal(){try{var local=JSON.parse(localStorage.getItem("independent-news-source-draft")||"{}");["he","en"].forEach(function(lang){if(typeof local[lang]==="string"&&local[lang]&&local[lang]!==state[lang].source){state[lang].source=local[lang];state[lang].savedAt=null}});var old=JSON.parse(localStorage.getItem("independent-news-bilingual-draft")||"{}");["he","en"].forEach(function(lang){if(!state[lang].source&&old[lang]&&old[lang].title&&old[lang].body)state[lang].source=old[lang].title+"\\n---\\n"+(old[lang].subtitle||"")+"\\n---\\n"+old[lang].body})}catch(e){}}
    function api(path,options){options=options||{};options.headers=Object.assign({},options.headers||{},{authorization:"Bearer "+token});return fetch(path,options).then(function(response){return response.json().catch(function(){return {}}).then(function(data){if(!response.ok)throw new Error(data.error||"הפעולה נכשלה.");return data})})}
    function updateSaved(){var c=copy[activeLanguage],saved=document.getElementById("saved"),when=state[activeLanguage].savedAt;saved.textContent=when?(activeLanguage==="he"?"גרסת ביניים נשמרה: ":"Intermediate draft saved: ")+formatTime(when,activeLanguage):c.unsaved;saved.className="saved"+(when?" ok":"")}
    function renderPreview(parsed){var article=document.getElementById("previewArticle");document.getElementById("previewLabel").textContent=copy[activeLanguage].preview;article.lang=activeLanguage;article.dir=activeLanguage==="en"?"ltr":"rtl";article.querySelector("h2").textContent=parsed.title;article.querySelector(".subtitle").textContent=parsed.subtitle;article.querySelector(".body").textContent=parsed.body;preview.classList.add("visible")}
    function renderLanguage(){var c=copy[activeLanguage];source.value=state[activeLanguage].source;source.lang=activeLanguage;source.dir=activeLanguage==="en"?"ltr":"rtl";document.getElementById("sourceLabel").textContent=c.label;document.getElementById("help").textContent=c.help;document.getElementById("template").textContent=c.template;document.getElementById("count").textContent=source.value.length;document.getElementById("tab-he").setAttribute("aria-selected",String(activeLanguage==="he"));document.getElementById("tab-en").setAttribute("aria-selected",String(activeLanguage==="en"));updateSaved();var parsed=parse(source.value,activeLanguage);state[activeLanguage].parsed=parsed.ok?parsed.value:null;if(preview.classList.contains("visible")&&parsed.ok)renderPreview(parsed.value)}
    function scheduleSave(){var language=activeLanguage;clearTimeout(saveTimers[language]);var parsed=parse(source.value,language);state[language].parsed=parsed.ok?parsed.value:null;if(!parsed.ok){message(parsed.error,"error");return}message(language==="he"?"מכין שמירת ביניים…":"Preparing intermediate save…","");var sequence=++saveSequences[language];saveTimers[language]=setTimeout(function(){saveChains[language]=saveChains[language].catch(function(){}).then(function(){if(sequence!==saveSequences[language])return;return api("/api/draft",{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({language:language,source:state[language].source})}).then(function(data){if(sequence!==saveSequences[language])return;state[language].savedAt=data.savedAt;state[language].parsed=data.preview;draftReady=Boolean(state.he.savedAt&&state.en.savedAt);publishButton.disabled=!draftReady;if(activeLanguage===language){updateSaved();message(language==="he"?"גרסת הביניים נשמרה בשרת.":"Intermediate draft saved on the server.","ok")}}).catch(function(error){if(sequence!==saveSequences[language])return;state[language].savedAt=null;draftReady=false;publishButton.disabled=true;if(activeLanguage===language){updateSaved();message(error.message,"error")}})})},900)}
    source.addEventListener("input",function(){state[activeLanguage].source=source.value;state[activeLanguage].savedAt=null;draftReady=false;publishButton.disabled=true;document.getElementById("count").textContent=source.value.length;persist();scheduleSave()});
    document.getElementById("tab-he").addEventListener("click",function(){state[activeLanguage].source=source.value;activeLanguage="he";renderLanguage()});
    document.getElementById("tab-en").addEventListener("click",function(){state[activeLanguage].source=source.value;activeLanguage="en";renderLanguage()});
    document.getElementById("previewButton").addEventListener("click",function(){var parsed=parse(source.value,activeLanguage);if(!parsed.ok){message(parsed.error,"error");preview.classList.remove("visible");return}renderPreview(parsed.value);message(activeLanguage==="he"?"התצוגה המקדימה מוכנה.":"Preview is ready.","ok")});
    form.addEventListener("submit",function(event){event.preventDefault();message("");document.getElementById("result").style.display="none";if(!draftReady){message("יש להמתין לשמירת שתי גרסאות הביניים.","error");return}if(!confirm("לפרסם כעת את שתי השפות ולשמור את הגרסה הקודמת בארכיון?"))return;publishButton.disabled=true;publishButton.textContent="מפרסם…";api("/api/article",{method:"PUT",headers:{"content-type":"application/json"},body:"{}"}).then(function(data){message("הפרסום הושלם. הגרסה הקודמת נשמרה בארכיון.","ok");document.getElementById("resultText").textContent="פורסם: "+formatTime(data.article.publishedAt,"he")+" · הגרסה הקודמת נשמרה.";document.getElementById("articleLinkHe").href=data.articleUrls.he;document.getElementById("articleLinkEn").href=data.articleUrls.en;document.getElementById("result").style.display="block";["he","en"].forEach(function(lang){state[lang].savedAt=null});draftReady=false;localStorage.removeItem("independent-news-source-draft");localStorage.removeItem("independent-news-bilingual-draft")}).catch(function(error){message(error.message,"error")}).finally(function(){publishButton.disabled=true;publishButton.textContent="פרסום שתי השפות";updateSaved()})});
    if(token.length<32){missing.hidden=false;return}workspace.hidden=false;
    api("/api/me").then(function(data){document.getElementById("author").textContent=data.authors.he+" · "+data.columns.he;document.getElementById("role").textContent=data.authors.en+" · "+data.columns.en;document.getElementById("published").textContent="הגרסה הציבורית פורסמה: "+formatTime(data.article.publishedAt,"he");["he","en"].forEach(function(lang){state[lang].source=data.draft[lang].source;state[lang].savedAt=data.draft[lang].savedAt});draftReady=data.draft.ready;restoreLocal();if(!state.he.savedAt||!state.en.savedAt)draftReady=false;publishButton.disabled=!draftReady;renderLanguage()}).catch(function(error){message(error.message,"error");form.querySelectorAll("textarea,button").forEach(function(el){el.disabled=true})});
  })();
  </script>
</body>
</html>`;
}

function editorResponse() {
  const nonce = crypto.randomUUID().replaceAll("-", "");
  return new Response(editorHtml(nonce), {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'none'; font-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`,
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET,OPTIONS",
          "access-control-allow-headers": "content-type",
          "access-control-max-age": "86400",
        },
      });
    }
    if (request.method === "GET" && path === "/") return Response.redirect(new URL("/desk/", url), 302);
    if (request.method === "GET" && path === "/desk") return editorResponse();
    if (request.method === "GET" && path === "/api/health") return json({ ok: true, service: "independent-news-pilot" }, 200, publicHeaders());
    if (request.method === "GET" && path === "/api/me") return getMe(request, env);
    if (request.method === "PUT" && path === "/api/draft") return saveDraft(request, env);
    if (request.method === "PUT" && path === "/api/article") return publishDraft(request, env);
    if (request.method === "GET" && path === "/api/articles") return listArticles(url, env);
    const articleMatch = /^\/api\/articles\/([a-z0-9-]+)$/.exec(path);
    if (request.method === "GET" && articleMatch) return getArticle(articleMatch[1], url, env);
    return json({ error: "לא נמצא." }, 404);
  },
};
