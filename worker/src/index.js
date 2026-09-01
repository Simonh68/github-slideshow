import {
  ARTICLE_LIMITS,
  bearerToken,
  publicArticle,
  sha256Hex,
  validateArticle,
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

async function authenticate(request, env) {
  const token = bearerToken(request);
  if (token.length < 32 || token.length > 256) return null;
  const tokenHash = await sha256Hex(token);
  return env.DB.prepare(
    `SELECT slot_key, author_id, article_id, display_name, column_name,
            language, title, subtitle, body, published_at, updated_at,
            last_used_at
       FROM remote_article_slot
      WHERE slot_key = 'primary' AND token_hash = ?1 AND active = 1`
  ).bind(tokenHash).first();
}

async function getMe(request, env) {
  const author = await authenticate(request, env);
  if (!author) return json({ error: "הקישור אינו תקף או בוטל." }, 401);
  return json({
    author: author.display_name,
    column: author.column_name,
    language: author.language,
    article: {
      title: author.title,
      subtitle: author.subtitle,
      body: author.body,
    },
    limits: ARTICLE_LIMITS,
  }, 200, { "cache-control": "no-store" });
}

async function updateArticle(request, env) {
  const declaredSize = Number(request.headers.get("content-length") || 0);
  if (declaredSize > 65536) return json({ error: "הבקשה גדולה מדי." }, 413);

  const author = await authenticate(request, env);
  if (!author) return json({ error: "הקישור אינו תקף או בוטל." }, 401);

  const now = new Date();
  if (author.last_used_at) {
    const elapsed = now.getTime() - new Date(author.last_used_at).getTime();
    if (Number.isFinite(elapsed) && elapsed < 15000) {
      return json({ error: "יש להמתין כמה שניות לפני פרסום נוסף." }, 429);
    }
  }

  let input;
  try {
    input = await request.json();
  } catch {
    return json({ error: "לא התקבל טקסט תקין." }, 400);
  }

  const checked = validateArticle(input);
  if (!checked.ok) return json({ error: checked.errors[0], errors: checked.errors }, 422);

  const timestamp = now.toISOString();
  const { title, subtitle, body } = checked.value;

  const result = await env.DB.prepare(
    `UPDATE remote_article_slot
        SET title = ?1, subtitle = ?2, body = ?3,
            updated_at = ?4, last_used_at = ?4
      WHERE slot_key = ?5 AND author_id = ?6 AND article_id = ?7
        AND active = 1`
  ).bind(
    title,
    subtitle,
    body,
    timestamp,
    author.slot_key,
    author.author_id,
    author.article_id,
  ).run();

  if (!result?.meta?.changes) {
    return json({ error: "הקישור אינו תקף או בוטל." }, 401);
  }

  return json({
    ok: true,
    article: {
      id: author.article_id,
      language: author.language,
      title,
      summary: subtitle,
      author: author.display_name,
      column: author.column_name,
      publishedAt: author.published_at,
      updatedAt: timestamp,
    },
    articleUrl: articleUrl(env, author.article_id, author.language),
  }, 200, { "cache-control": "no-store" });
}

async function listArticles(url, env) {
  const language = url.searchParams.get("lang");
  let statement;

  if (language === "he" || language === "en") {
    statement = env.DB.prepare(
      `SELECT article_id AS id, language, title, subtitle AS summary,
              display_name AS author, column_name, published_at, updated_at
         FROM remote_article_slot
        WHERE slot_key = 'primary' AND language = ?1
        LIMIT 1`
    ).bind(language);
  } else {
    statement = env.DB.prepare(
      `SELECT article_id AS id, language, title, subtitle AS summary,
              display_name AS author, column_name, published_at, updated_at
         FROM remote_article_slot
        WHERE slot_key = 'primary'
        LIMIT 1`
    );
  }

  const result = await statement.all();
  return json({ articles: (result.results || []).map((row) => publicArticle(row)) }, 200, publicHeaders());
}

async function getArticle(id, env) {
  if (!/^[a-z0-9-]{8,80}$/.test(id)) {
    return json({ error: "הכתבה לא נמצאה." }, 404, publicHeaders());
  }
  const row = await env.DB.prepare(
    `SELECT article_id AS id, language, title, subtitle, body,
            display_name AS author, column_name, published_at, updated_at
       FROM remote_article_slot
      WHERE slot_key = 'primary' AND article_id = ?1`
  ).bind(id).first();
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
  <title>עדכון כתבה · המהדורה העצמאית</title>
  <style>
    :root{--ink:#111214;--paper:#f4f1e9;--card:#fff;--red:#9d1b25;--muted:#67645d;--rule:#c9c4b9;--green:#255d46}
    *{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font-family:Arial,Helvetica,sans-serif}.shell{width:min(760px,100%);margin:auto;padding:20px 16px 70px}.top{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 0 20px;border-bottom:4px double var(--ink)}.brand{font-family:Georgia,serif;font-size:21px;font-weight:700}.tag{color:var(--red);font-size:10px;font-weight:800;letter-spacing:.08em}.identity{margin:24px 0 16px;padding:15px 17px;background:#e7e2d7;border-inline-start:4px solid var(--ink)}.identity b,.identity span{display:block}.identity span{margin-top:5px;color:var(--muted);font-size:12px}.card{background:var(--card);border:1px solid var(--ink);padding:22px;box-shadow:6px 6px 0 var(--ink)}label{display:block;margin:0 0 7px;font-size:12px;font-weight:800}.field{margin-bottom:21px}input,textarea{display:block;width:100%;border:1px solid var(--ink);border-radius:0;background:#fff;color:var(--ink);font:17px/1.5 Arial;padding:12px}textarea{min-height:290px;resize:vertical}input:focus,textarea:focus,button:focus,a:focus{outline:3px solid rgba(157,27,37,.24);outline-offset:2px}.count{display:block;margin-top:5px;color:var(--muted);font-size:10px;text-align:left;direction:ltr}.actions{display:grid;grid-template-columns:1fr 2fr;gap:10px}.actions button{min-height:52px;border:1px solid var(--ink);background:#fff;color:var(--ink);font-weight:800;cursor:pointer}.actions .publish{border-color:var(--red);background:var(--red);color:#fff}.actions button:disabled{opacity:.45;cursor:not-allowed}.status{min-height:23px;margin:15px 0 0;font-size:13px;font-weight:700}.status.error{color:var(--red)}.status.ok{color:var(--green)}.result{display:none;margin-top:18px;padding:17px;border:1px solid var(--green);background:#eef5f0}.result a{display:inline-block;margin-top:9px;color:var(--green);font-weight:800}.preview{display:none;margin-top:22px;padding-top:22px;border-top:1px solid var(--rule)}.preview h2{margin:0;font:700 34px/1.08 Georgia,serif}.preview .subtitle{font:19px/1.5 Georgia,serif;color:#4b4842}.preview .body{white-space:pre-wrap;font:18px/1.75 Georgia,serif}.missing{margin-top:40px;padding:24px;border:1px solid var(--red);background:#fff}.fine{margin-top:22px;color:var(--muted);font-size:11px;line-height:1.6}@media(max-width:520px){.card{padding:18px;box-shadow:4px 4px 0 var(--ink)}.actions{grid-template-columns:1fr}textarea{min-height:250px}}
  </style>
</head>
<body>
  <main class="shell">
    <header class="top"><span class="brand">המהדורה העצמאית</span><span class="tag">עדכון כתבה קבועה</span></header>
    <section id="missing" class="missing" hidden><b>הקישור חסר או אינו תקין.</b><p>יש לפתוח את הקישור האישי המלא שנשלח אליך.</p></section>
    <div id="workspace" hidden>
      <section class="identity"><b id="author">בודק הרשאה…</b><span id="column"></span></section>
      <form class="card" id="articleForm" novalidate>
        <div class="field"><label for="title">כותרת</label><input id="title" maxlength="180" autocomplete="off" required><small class="count"><span id="titleCount">0</span>/180</small></div>
        <div class="field"><label for="subtitle">כותרת משנה (לא חובה)</label><textarea id="subtitle" rows="3" maxlength="400"></textarea><small class="count"><span id="subtitleCount">0</span>/400</small></div>
        <div class="field"><label for="body">גוף הכתבה</label><textarea id="body" maxlength="20000" required placeholder="יש להפריד בין פסקאות בשורה ריקה."></textarea><small class="count"><span id="bodyCount">0</span>/20,000</small></div>
        <div class="actions"><button id="previewButton" type="button">תצוגה מקדימה</button><button class="publish" id="publishButton" type="submit" disabled>עדכון הכתבה באתר</button></div>
        <p class="status" id="status" role="status" aria-live="polite"></p>
        <section class="result" id="result"><b>הכתבה עודכנה.</b><br><a id="articleLink" target="_blank" rel="noopener noreferrer">פתיחת הכתבה באתר</a></section>
        <section class="preview" id="preview"><h2 id="previewTitle"></h2><p class="subtitle" id="previewSubtitle"></p><div class="body" id="previewBody"></div></section>
      </form>
      <p class="fine">הקישור האישי מאפשר לעדכן כתבה ייעודית אחת בלבד. אין להעביר אותו לאחרים. בעל האתר יכול לבטל אותו בכל עת.</p>
    </div>
  </main>
  <script nonce="${nonce}">
  (function(){
    var raw=location.hash.slice(1),params=new URLSearchParams(raw),token=params.get("token")||(!raw.includes("=")?raw:"");
    var missing=document.getElementById("missing"),workspace=document.getElementById("workspace"),form=document.getElementById("articleForm"),status=document.getElementById("status"),publishButton=document.getElementById("publishButton");
    var fields={title:document.getElementById("title"),subtitle:document.getElementById("subtitle"),body:document.getElementById("body")};
    function message(text,type){status.textContent=text||"";status.className="status "+(type||"")}
    function counts(){document.getElementById("titleCount").textContent=fields.title.value.length;document.getElementById("subtitleCount").textContent=fields.subtitle.value.length;document.getElementById("bodyCount").textContent=fields.body.value.length}
    function saveDraft(){try{localStorage.setItem("independent-news-draft",JSON.stringify({title:fields.title.value,subtitle:fields.subtitle.value,body:fields.body.value}))}catch(e){}}
    function loadDraft(){var found=false;try{var draft=JSON.parse(localStorage.getItem("independent-news-draft")||"{}");["title","subtitle","body"].forEach(function(k){if(typeof draft[k]==="string"){fields[k].value=draft[k];found=true}})}catch(e){}counts();return found}
    async function api(path,options){options=options||{};options.headers=Object.assign({},options.headers||{},{authorization:"Bearer "+token});var response=await fetch(path,options),data=await response.json().catch(function(){return {}});if(!response.ok)throw new Error(data.error||"הפעולה נכשלה.");return data}
    if(token.length<32){missing.hidden=false;return}
    workspace.hidden=false;var hasDraft=loadDraft();
    api("/api/me").then(function(data){document.getElementById("author").textContent=data.author;document.getElementById("column").textContent="מדור ושפה קבועים: "+data.column+" · "+data.language;if(!hasDraft&&data.article){["title","subtitle","body"].forEach(function(k){if(typeof data.article[k]==="string")fields[k].value=data.article[k]});counts()}publishButton.disabled=false}).catch(function(error){message(error.message,"error");form.querySelectorAll("input,textarea,button").forEach(function(el){el.disabled=true})});
    Object.keys(fields).forEach(function(k){fields[k].addEventListener("input",function(){counts();saveDraft()})});
    document.getElementById("previewButton").addEventListener("click",function(){var preview=document.getElementById("preview");document.getElementById("previewTitle").textContent=fields.title.value||"ללא כותרת";document.getElementById("previewSubtitle").textContent=fields.subtitle.value;document.getElementById("previewBody").textContent=fields.body.value;preview.style.display=preview.style.display==="block"?"none":"block"});
    form.addEventListener("submit",async function(event){event.preventDefault();message("");document.getElementById("result").style.display="none";if(!confirm("לעדכן עכשיו את הכתבה הייעודית באתר הציבורי?"))return;publishButton.disabled=true;publishButton.textContent="מעדכן…";try{var data=await api("/api/article",{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({title:fields.title.value,subtitle:fields.subtitle.value,body:fields.body.value})});message("העדכון הושלם.","ok");var link=document.getElementById("articleLink");link.href=data.articleUrl;document.getElementById("result").style.display="block";localStorage.removeItem("independent-news-draft")}catch(error){message(error.message,"error")}finally{publishButton.disabled=false;publishButton.textContent="עדכון הכתבה באתר"}});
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

    if (request.method === "GET" && path === "/") {
      return Response.redirect(new URL("/desk/", url), 302);
    }
    if (request.method === "GET" && path === "/desk") return editorResponse();
    if (request.method === "GET" && path === "/api/health") {
      return json({ ok: true, service: "independent-news-pilot" }, 200, publicHeaders());
    }
    if (request.method === "GET" && path === "/api/me") return getMe(request, env);
    if (request.method === "PUT" && path === "/api/article") return updateArticle(request, env);
    if (request.method === "GET" && path === "/api/articles") return listArticles(url, env);
    const articleMatch = /^\/api\/articles\/([a-z0-9-]+)$/.exec(path);
    if (request.method === "GET" && articleMatch) return getArticle(articleMatch[1], env);
    return json({ error: "לא נמצא." }, 404);
  },
};
