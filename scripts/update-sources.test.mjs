// Updates must only ever come from this repository, signed with its own keys. A merge from
// upstream that brings back the author's addresses or keys would silently replace the fork.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FEED_BRANCH, REPOSITORY, downloadUrl } from "./release-feeds.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const FEED = `https://raw.githubusercontent.com/${REPOSITORY}/${FEED_BRANCH}`;

test("releases and feeds belong to the fork", () => {
  assert.equal(REPOSITORY, "acidolact/UwUMail-Client");
  assert.ok(downloadUrl("1.0.0", "a.apk").startsWith(`https://github.com/${REPOSITORY}/releases/`));
});

test("the desktop and Android apps ask the same repository", () => {
  const conf = JSON.parse(read("apps/desktop/src-tauri/tauri.conf.json"));
  assert.deepEqual(conf.plugins.updater.endpoints, [`${FEED}/stable.json`]);
  for (const file of ["apps/desktop/src-tauri/src/updates.rs", "crates/uwumail-android/src/updates.rs"]) {
    assert.ok(read(file).includes(`const FEED: &str = "${FEED}";`), file);
  }
  assert.ok(
    read("crates/uwumail-android/src/updates.rs").includes(
      `const RELEASES: &str = "https://github.com/${REPOSITORY}/releases/download";`,
    ),
  );
});

test("the build and the release pin the same APK certificate", () => {
  const pin = (file, name) => new RegExp(`\\b${name}: ([0-9a-f]{64})\\b`).exec(read(file))?.[1];
  const build = pin(".github/workflows/android.yml", "CERTIFICATE_SHA256");
  assert.ok(build);
  assert.equal(pin(".github/workflows/release.yml", "APK_CERTIFICATE_SHA256"), build);
  assert.ok(!build.startsWith("de1cd496"), "that is the author's certificate");
});
