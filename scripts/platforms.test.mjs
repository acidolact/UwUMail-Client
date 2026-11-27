// This fork builds and releases Android only until the repository variable UWUMAIL_ALL_PLATFORMS
// is "true". A merge from upstream that adds a job or drops a condition would bring the others
// back unnoticed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const ALL = "vars.UWUMAIL_ALL_PLATFORMS == 'true'";

/** Job name → its text, for a workflow file. */
const jobs = (file) => {
  const text = readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), "utf8");
  const parts = text.slice(text.indexOf("\njobs:\n")).split(/\n  (?=[A-Za-z0-9_-]+:\n)/);
  return Object.fromEntries(parts.slice(1).map((part) => [part.slice(0, part.indexOf(":")), part]));
};
const condition = (job) => /^    if: (.*)$/m.exec(job)?.[1] ?? "";

test("desktop and iOS builds only run for all platforms", () => {
  const desktop = jobs("desktop.yml");
  for (const [name, job] of Object.entries(desktop)) {
    // A job without its own condition is skipped along with the builds it needs.
    if (/^    needs:/m.test(job)) assert.equal(condition(job), "", name);
    else assert.equal(condition(job), ALL, name);
  }
  assert.equal(condition(jobs("ios.yml").app), ALL);
});

test("a release is either of all platforms or of Android only", () => {
  const release = jobs("release.yml");
  for (const name of ["desktop", "sign", "ios", "publish", "aur"]) {
    assert.ok(condition(release[name]).endsWith(`&& ${ALL}`), name);
  }
  assert.ok(condition(release["publish-android"]).endsWith("&& vars.UWUMAIL_ALL_PLATFORMS != 'true'"));
  assert.match(release["publish-android"], /^    needs: \[check, android\]$/m);
});
