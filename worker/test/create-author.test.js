import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

test("provisioning script creates one fixed slot and keeps the raw token out of SQL", () => {
  const result = spawnSync(
    process.execPath,
    [
      "scripts/create-author.mjs",
      "כותב יחיד",
      "Single Writer",
      "דעות",
      "Opinion",
    ],
    { cwd: new URL("..", import.meta.url), encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /INSERT INTO article_version/);
  assert.match(result.stdout, /INSERT INTO remote_article_slot/);
  assert.match(result.stdout, /ARTICLE ID \(fixed by the server\): pilot-2026-08-29/);
  assert.match(result.stdout, /title_he/);
  assert.match(result.stdout, /title_en/);
  assert.match(result.stdout, /current_version_id/);

  const link = result.stdout.match(/https:\/\/[^\s]+#token=([^\s]+)/);
  assert.ok(link, "personal editor link was not produced");
  const sqlSection = result.stdout.split("D1 INSERT")[1] || "";
  assert.doesNotMatch(sqlSection, new RegExp(link[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});
