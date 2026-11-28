import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { releaseNotes } from "./play.mjs";
import { releaseFeeds } from "./release-feeds.mjs";
import { checkNotes, releasePage } from "./release-notes.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const cli = (...args) =>
  spawnSync(process.execPath, [fileURLToPath(new URL("./release-notes.mjs", import.meta.url)), ...args], {
    encoding: "utf8",
  });
const notes = { de: "- Neu", en: "- New" };
const russian = { ...notes, ru: "- Новое" };

test("without ru the release page is German and English, as before", () => {
  const page = "## Deutsch\n\n- Neu\n\n## English\n\n- New\n";
  assert.equal(releasePage(notes), page);
  assert.equal(releasePage({ ...notes, ru: null }), page);
  assert.equal(releasePage({ ...notes, ru: "" }), page);
});

test("with ru the release page ends with a Russian section", () => {
  assert.equal(releasePage(russian), "## Deutsch\n\n- Neu\n\n## English\n\n- New\n\n## Русский\n\n- Новое\n");
});

test("de and en are required, ru is optional but has to be text", () => {
  checkNotes(notes);
  checkNotes(russian);
  for (const bad of [null, {}, { de: "- Neu" }, { en: "- New" }, { de: 1, en: "- New" }])
    assert.throws(() => checkNotes(bad), /need de and en/, JSON.stringify(bad));
  assert.throws(() => checkNotes({ ...notes, ru: ["- Новое"] }), /ru in the release notes has to be text/);
});

test("every release notes file passes the check", () => {
  const files = readdirSync(new URL("../release-notes/", import.meta.url)).filter((name) => name.endsWith(".json"));
  assert.ok(files.length > 0);
  for (const name of files) assert.doesNotThrow(() => checkNotes(JSON.parse(read(`release-notes/${name}`))), name);
});

test("the command line prints the page of a version, or fails and prints no page", () => {
  const version = "0.12.1-beta.1";
  const done = cli(version);
  assert.equal(done.status, 0, done.stderr);
  assert.equal(done.stdout, releasePage(JSON.parse(read(`release-notes/${version}.json`))));
  for (const failed of [cli(), cli("0.0.0")]) {
    assert.equal(failed.status, 1);
    assert.equal(failed.stdout, "");
  }
});

test("the release workflow and pnpm release take the page from this script", () => {
  const calls = read(".github/workflows/release.yml").match(
    /^ {10}node scripts\/release-notes\.mjs "\$VERSION" > "\$RUNNER_TEMP\/notes\.md"$/gm,
  );
  // "Publish" and "Publish (Android only)".
  assert.equal(calls?.length, 2);
  assert.ok(read("scripts/release.mjs").includes("writeFileSync(notesPath, releasePage(notes));"));
});

test("ru reaches the update feed and a Russian store listing, only when it's there", () => {
  const apk = { name: "UwUMail-android.apk", sha256: "00" };
  const feeds = releaseFeeds({ version: "1.0.0-beta.1", notes: russian, apk });
  assert.equal(feeds["android-beta.json"].notes.ru, "- Новое");
  assert.deepEqual(releaseNotes(russian, ["ru-RU"]), [{ language: "ru-RU", text: "- Новое" }]);
  assert.deepEqual(releaseNotes(notes, ["ru-RU"]), []);
});
