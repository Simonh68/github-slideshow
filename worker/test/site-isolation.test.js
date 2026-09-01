import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const siteUrl = new URL("../../index.html", import.meta.url);
const articleUrl = new URL("../../article/index.html", import.meta.url);
const apiConfigUrl = new URL("../../api-config.js", import.meta.url);

test("public site is connected to the read API without embedding a writer secret", async () => {
  const config = await readFile(apiConfigUrl, "utf8");
  const site = await readFile(siteUrl, "utf8");
  const article = await readFile(articleUrl, "utf8");
  assert.match(
    config,
    /window\.NEWS_PILOT_API = "https:\/\/independent-news-pilot\.independent-news-pilot-worker\.workers\.dev"/,
  );
  assert.doesNotMatch(config, /#token=|Bearer\s|token_hash|author_id/);
  assert.match(site, /api-config\.js\?v=20260901-remote1/);
  assert.match(article, /api-config\.js\?v=20260901-remote1/);
});

test("remote article updates the lead while the static archive stays isolated", async () => {
  const html = await readFile(siteUrl, "utf8");
  const remoteLoader = html.match(
    /function loadPublishedArticle\(requestedLang\)\{([\s\S]*?)\n  \}\n  function render/,
  );
  assert.ok(remoteLoader, "remote loader was not found");
  assert.match(remoteLoader[1], /loadStaticArchive\(requestedLang\)/);
  assert.match(remoteLoader[1], /limit=1/);
  assert.doesNotMatch(remoteLoader[1], /applyArchiveItems/);
});

test("article page requests the selected language variant of the same remote id", async () => {
  const html = await readFile(articleUrl, "utf8");
  assert.match(html, /api\+"\/api\/articles\/"\+encodeURIComponent\(id\)\+"\?lang="\+lang/);
});

test("public pages show Jerusalem publication date and time on an aligned grid", async () => {
  const site = await readFile(siteUrl, "utf8");
  const article = await readFile(articleUrl, "utf8");
  assert.match(site, /id="leadPublished"/);
  assert.match(site, /timeZone:"Asia\/Jerusalem"/);
  assert.match(article, /timeZone:"Asia\/Jerusalem"/);
  assert.match(article, /hour:"2-digit",minute:"2-digit"/);
  assert.match(
    site,
    /\.lower\{display:grid;grid-template-columns:minmax\(0,2\.15fr\) minmax\(300px,\.85fr\)/,
  );
});
