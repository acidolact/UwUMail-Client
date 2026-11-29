// Until the repository variable UWUMAIL_ALL_PLATFORMS is "true", this fork builds Android and the
// Mac setup only, and releases Android only. A merge from upstream that adds a job or drops a
// condition would bring the others back unnoticed.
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

test("the desktop workflow builds the Mac only, unless all platforms are on", () => {
  const desktop = jobs("desktop.yml");
  // A job a merge from upstream adds shows up here and needs a condition decided for it.
  assert.deepEqual(Object.fromEntries(Object.entries(desktop).map(([name, job]) => [name, condition(job)])), {
    build: "",
    "linux-smoke": ALL,
    "macos-intel-smoke": "",
    windows: ALL,
    digests: "${{ !failure() && !cancelled() }}",
  });
  const matrix =
    /^        id: \$\{\{ fromJSON\(vars\.UWUMAIL_ALL_PLATFORMS == 'true' && '(.*)' \|\| '(.*)'\) \}\}$/m.exec(
      desktop.build,
    );
  assert.ok(matrix, "the build matrix depends on the variable");
  assert.deepEqual(JSON.parse(matrix[1]), ["macos-universal", "linux-x64", "linux-arm64"]);
  assert.deepEqual(JSON.parse(matrix[2]), ["macos-universal"]);
  assert.doesNotMatch(desktop.build, /^        include:/m, "an include entry would bring a build back");
});

test("iOS builds only run for all platforms", () => {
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
