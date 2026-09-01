import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const siteUrl = new URL("../../index.html", import.meta.url);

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
