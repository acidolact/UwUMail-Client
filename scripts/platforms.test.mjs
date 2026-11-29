// Until the repository variable UWUMAIL_ALL_PLATFORMS is "true", this fork builds and releases
// Android and the Mac setup only. A merge from upstream that adds a job or drops a condition would
// bring the others back unnoticed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ALL = "vars.UWUMAIL_ALL_PLATFORMS == 'true'";
const TAG = "github.ref_type == 'tag'";

/** Job name → its text, for a workflow file. */
const jobs = (file) => {
  const text = readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), "utf8");
  const parts = text.slice(text.indexOf("\njobs:\n")).split(/\n  (?=[A-Za-z0-9_-]+:\n)/);
  return Object.fromEntries(parts.slice(1).map((part) => [part.slice(0, part.indexOf(":")), part]));
};
const condition = (job) => /^    if: (.*)$/m.exec(job)?.[1] ?? "";
/** The steps of a job, each as its text. */
const steps = (job) => job.split(/^      - /m).slice(1);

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

test("a release is either of all platforms or of Android and macOS", () => {
  const release = jobs("release.yml");
  // A job a merge from upstream adds shows up here and needs a condition decided for it.
  assert.deepEqual(Object.fromEntries(Object.entries(release).map(([name, job]) => [name, condition(job)])), {
    check: "",
    desktop: TAG,
    sign: TAG,
    ios: `${TAG} && ${ALL}`,
    android: TAG,
    publish: `${TAG} && ${ALL}`,
    "publish-android": `${TAG} && vars.UWUMAIL_ALL_PLATFORMS != 'true'`,
    aur: `${TAG} && ${ALL}`,
  });
  assert.match(release["publish-android"], /^    needs: \[check, desktop, sign, android\]$/m);
});

// The check runs on GitHub's Linux runner; Windows has no bash to try it with.
test("the release takes the digests of exactly the builds that ran", { skip: process.platform === "win32" }, () => {
  const { desktop } = jobs("release.yml");
  assert.match(desktop, /^          ALL_PLATFORMS: \$\{\{ vars\.UWUMAIL_ALL_PLATFORMS == 'true' \}\}$/m);
  const script = /^ +file=digests\/desktop-digests\.txt\n[\s\S]*?(?=^ +cat digests)/m.exec(desktop)?.[0];
  assert.ok(script, "the digest check is there");
  const builds = ["macos_universal", "linux_x64", "linux_arm64", "windows_x64", "windows_arm64"];
  /** The lines of desktop-digests.txt as desktop.yml writes it, with a digest for each of `filled`. */
  const digests = (...filled) =>
    builds.map((build, i) => `digest_${build}=${filled.includes(build) ? String(i).repeat(64) : ""}\n`);
  const root = mkdtempSync(join(tmpdir(), "desktop-digests-"));
  mkdirSync(join(root, "digests"));
  const accepts = (all, lines) => {
    writeFileSync(join(root, "digests", "desktop-digests.txt"), lines.join(""));
    const env = { ...process.env, ALL_PLATFORMS: String(all), id: "1" };
    // As GitHub runs a step: bash that stops at the first failing command.
    return spawnSync("bash", ["-e", "-c", script], { cwd: root, env }).status === 0;
  };
  try {
    const mac = digests("macos_universal");
    assert.ok(accepts(false, mac), "only the Mac was built");
    assert.ok(accepts(true, digests(...builds)), "everything was built");
    assert.ok(!accepts(true, mac), "all platforms need all digests");
    assert.ok(!accepts(false, digests(...builds)), "builds that should have been skipped ran");
    assert.ok(!accepts(false, digests()), "no Mac digest");
    assert.ok(!accepts(false, digests("linux_x64")), "another build's digest instead of the Mac's");
    assert.ok(!accepts(false, mac.slice(0, 4)), "a line is missing");
    assert.ok(!accepts(false, [...mac, "run_id=2\n"]), "a line too many");
    assert.ok(!accepts(false, [...mac.slice(0, 4), mac[1]]), "a line twice");
    const hidden = [mac[0], mac[1], mac[1], mac[3], mac[4], "run_id=2\n"];
    assert.ok(!accepts(false, hidden), "a line twice hides a missing one next to a foreign one");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the signing job leaves Windows and Linux out unless all platforms are on", () => {
  const { sign } = jobs("release.yml");
  const downloads = steps(sign).filter((step) => step.startsWith("uses: actions/download-artifact@"));
  const conditions = downloads.map((step) => [
    /^          name: (.*)$/m.exec(step)?.[1],
    /^        if: (.*)$/m.exec(step)?.[1] ?? "",
  ]);
  assert.deepEqual(Object.fromEntries(conditions), {
    "desktop-windows-x64": ALL,
    "desktop-windows-arm64": ALL,
    "desktop-macos-universal": "",
    "desktop-linux-x64": ALL,
    "desktop-linux-arm64": ALL,
  });
  assert.match(sign, /^      MACOS_FLAG: \$\{\{ vars\.UWUMAIL_ALL_PLATFORMS != 'true' && '--macos' \|\| '' \}\}$/m);
  assert.match(sign, /release-feeds\.mjs --names "\$VERSION" \$MACOS_FLAG > /);
  assert.match(sign, /release-feeds\.mjs "\$VERSION" "\$RUNNER_TEMP\/check-feeds" --desktop files \$MACOS_FLAG$/m);
  const upload = "vars.UWUMAIL_ALL_PLATFORMS == 'true' && 'release-signatures' || 'release-signatures-macos'";
  assert.ok(sign.includes(`          name: \${{ ${upload} }}\n`));
});

test("only the signing job gets the update key, and no job may do more than before", () => {
  const release = jobs("release.yml");
  for (const [name, job] of Object.entries(release)) {
    assert.equal(job.includes("secrets.TAURI_SIGNING"), name === "sign", name);
  }
  /** The permission lines of a job, without comments. */
  const permissions = (job) =>
    /^    permissions:\n((?:      .*\n)+)/m
      .exec(job)?.[1]
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"));
  assert.deepEqual(permissions(release.desktop), ["actions: read"]);
  assert.deepEqual(permissions(release.sign), ["actions: read", "contents: read"]);
  assert.deepEqual(permissions(release.android), ["actions: read", "contents: read"]);
  assert.deepEqual(permissions(release["publish-android"]), ["actions: read", "contents: write"]);
});

test("publishing Android and macOS checks every artifact before it takes a file from it", () => {
  const job = jobs("release.yml")["publish-android"];
  /** Where `text` is in the job; it has to be there. */
  const at = (text) => {
    assert.ok(job.includes(text), text);
    return job.indexOf(text);
  };
  for (const [variable, output, folder] of [
    ["MACOS_UNIVERSAL", "needs.desktop.outputs.digest_macos_universal", "desktop/desktop-macos-universal"],
    ["SIGNATURES", "needs.sign.outputs.digest", "unpacked/release-signatures-macos"],
    ["ANDROID", "needs.android.outputs.digest", "unpacked/release-android"],
  ]) {
    at(`          ${variable}: \${{ ${output} }}\n`);
    const check = `          node scripts/artifact-digest.mjs --check "$${variable}" "$RUNNER_TEMP/${folder}"\n`;
    assert.ok(at(check) < at("tar -xf"), folder);
  }
  const order = [
    "tar -xf",
    "desktop-macos-universal release-signatures-macos release-android\n",
    'apksigner" verify --print-certs files/UwUMail-android.apk',
    "--desktop files --macos --apk files/UwUMail-android.apk\n",
    'gh release create "v$VERSION" "${files[@]/#/files/}" files/SHA256SUMS.txt',
    "git push origin HEAD:updates",
  ].map(at);
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
  );
  const published = /^          files=\(\n([\s\S]*?)^          \)$/m.exec(job)?.[1] ?? "";
  assert.deepEqual(
    published
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#")),
    ["UwUMail-macos-universal.dmg", "UwUMail-android.apk", "UwUMail-update-macos-universal"],
  );
  at("Open Anyway");
});
