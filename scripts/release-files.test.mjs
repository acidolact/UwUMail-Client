// node --test "scripts/*.test.mjs"

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import { MAC_PLATFORMS, PLATFORMS, releaseFeeds, updateAsset } from "./release-feeds.mjs";
import { collectReleaseFiles, releaseArtifacts } from "./release-files.mjs";

const VERSION = "1.2.3";
/** What the signing job takes. */
const SIGNED = [
  "desktop-windows-x64",
  "desktop-windows-arm64",
  "desktop-macos-universal",
  "desktop-linux-x64",
  "desktop-linux-arm64",
];

let root;
let unpacked;
let files;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "release-files-"));
  unpacked = join(root, "unpacked");
  files = join(root, "files");
  mkdirSync(files);
  for (const artifact of SIGNED) {
    mkdirSync(join(unpacked, artifact), { recursive: true });
    for (const name of releaseArtifacts(VERSION)[artifact])
      writeFileSync(join(unpacked, artifact, name), `${artifact}/${name}`);
  }
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const collect = (artifacts = SIGNED) => collectReleaseFiles(unpacked, files, VERSION, artifacts);

test("takes each artifact's own files", () => {
  collect();
  const all = SIGNED.flatMap((artifact) => releaseArtifacts(VERSION)[artifact]);
  assert.deepEqual(readdirSync(files).sort(), all.sort());
  assert.equal(
    readFileSync(join(files, "UwUMail-windows-x64-setup.exe"), "utf8"),
    "desktop-windows-x64/UwUMail-windows-x64-setup.exe",
  );
});

test("a Linux build can't bring along a Windows setup", () => {
  writeFileSync(join(unpacked, "desktop-linux-x64", "UwUMail-windows-x64-setup.exe"), "swapped");
  assert.throws(() => collect(), /desktop-linux-x64 carries files it shouldn't/);
  assert.deepEqual(readdirSync(files), [], "nothing copied");
});

test("one build can't bring along another one's files or a signature", () => {
  writeFileSync(join(unpacked, "desktop-macos-universal", "UwUMail-linux-x64.deb"), "swapped");
  assert.throws(() => collect(), /carries files it shouldn't/);
  rmSync(join(unpacked, "desktop-macos-universal", "UwUMail-linux-x64.deb"));
  writeFileSync(join(unpacked, "desktop-linux-arm64", `UwUMail-Setup-${VERSION}.exe.sig`), "forged");
  assert.throws(() => collect(), /carries files it shouldn't/);
});

test("a name that is already there stays as it is", () => {
  writeFileSync(join(files, "UwUMail-linux-x64.rpm"), "first");
  assert.throws(() => collect(), /already in the release/);
  assert.equal(readFileSync(join(files, "UwUMail-linux-x64.rpm"), "utf8"), "first");
});

test("only the named artifacts, all of their files, and plain files", () => {
  mkdirSync(join(unpacked, "release-evil"));
  assert.throws(() => collect(), /Expected the artifacts/);
  assert.throws(() => collect([...SIGNED, "release-evil"]), /Unknown artifacts: release-evil/);
  rmSync(join(unpacked, "release-evil"), { recursive: true });

  rmSync(join(unpacked, "desktop-linux-arm64", "UwUMail-linux-arm64.rpm"));
  assert.throws(() => collect(), /lacks UwUMail-linux-arm64.rpm/);
  mkdirSync(join(unpacked, "desktop-linux-arm64", "UwUMail-linux-arm64.rpm"));
  assert.throws(() => collect(), /isn't a plain file/);
});

test("the published release takes signatures, APK and IPA from their own artifacts", () => {
  const all = [...SIGNED, "release-signatures", "release-android", "release-ios"];
  for (const artifact of all.slice(SIGNED.length)) {
    mkdirSync(join(unpacked, artifact));
    for (const name of releaseArtifacts(VERSION)[artifact]) writeFileSync(join(unpacked, artifact, name), name);
  }
  assert.ok(releaseArtifacts(VERSION)["release-signatures"].includes(`UwUMail-Setup-${VERSION}.exe.sig`));
  collect(all);
  assert.ok(readdirSync(files).includes("UwUMail-android.apk"));
});

/** What a release with the Mac next to Android takes. */
const MAC_AND_ANDROID = ["desktop-macos-universal", "release-signatures-macos", "release-android"];

/** Leaves only the artifacts of such a release in the unpacked folder. */
const onlyMacAndAndroid = () => {
  for (const artifact of SIGNED.filter((name) => !MAC_AND_ANDROID.includes(name))) {
    rmSync(join(unpacked, artifact), { recursive: true });
  }
  for (const artifact of MAC_AND_ANDROID.slice(1)) {
    mkdirSync(join(unpacked, artifact));
    for (const name of releaseArtifacts(VERSION)[artifact]) writeFileSync(join(unpacked, artifact, name), name);
  }
};

test("an Android and macOS release takes the Mac's files, its two signatures and the APK", () => {
  onlyMacAndAndroid();
  collect(MAC_AND_ANDROID);
  assert.deepEqual(readdirSync(files).sort(), [
    "UwUMail-Update-1.2.3-macos-apple-silicon.sig",
    "UwUMail-Update-1.2.3-macos-intel.sig",
    "UwUMail-android.apk",
    "UwUMail-macos-universal.dmg",
    "UwUMail-update-macos-universal",
  ]);
});

test("an Android and macOS release can't bring along a Windows signature", () => {
  onlyMacAndAndroid();
  writeFileSync(join(unpacked, "release-signatures-macos", `UwUMail-Setup-${VERSION}.exe.sig`), "forged");
  assert.throws(() => collect(MAC_AND_ANDROID), /release-signatures-macos carries files it shouldn't/);
});

test("with --macos the feed script only asks for the Mac's updates", () => {
  const script = fileURLToPath(new URL("./release-feeds.mjs", import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
  assert.equal(
    run("--names", VERSION, "--macos").stdout,
    "darwin-aarch64 UwUMail-update-macos-universal UwUMail-Update-1.2.3-macos-apple-silicon\n" +
      "darwin-x86_64 UwUMail-update-macos-universal UwUMail-Update-1.2.3-macos-intel\n",
  );
  assert.equal(run("--names", VERSION).stdout.trim().split("\n").length, PLATFORMS.length);
  // The folder is empty, so each run stops at the first file it wants. The version needs release notes.
  const feeds = (...flags) => run("0.12.1-beta.1", join(root, "feeds"), "--desktop", files, ...flags);
  assert.match(feeds("--macos").stderr, /UwUMail-update-macos-universal is missing/);
  assert.match(feeds().stderr, /UwUMail-windows-x64-setup\.exe is missing/);
});

test("the feeds of an Android and macOS release name the Mac and the APK only", () => {
  const updates = Object.fromEntries(
    MAC_PLATFORMS.map((platform) => [platform, { name: updateAsset(platform), signature: "signature" }]),
  );
  const feeds = releaseFeeds({
    version: "1.2.3-beta.1",
    notes: { de: "- Neu", en: "- New" },
    updates,
    apk: { name: "UwUMail-android.apk", sha256: "00" },
  });
  assert.deepEqual(Object.keys(feeds).sort(), ["android-beta.json", "beta.json"]);
  assert.deepEqual(Object.keys(feeds["beta.json"].platforms), ["darwin-aarch64", "darwin-x86_64"]);
});

test("a link instead of a file fails", (t) => {
  const deb = join(unpacked, "desktop-linux-x64", "UwUMail-linux-x64.deb");
  rmSync(deb);
  try {
    symlinkSync(join(unpacked, "desktop-windows-x64", "UwUMail-windows-x64-setup.exe"), deb);
  } catch {
    t.skip("no symbolic links here");
    return;
  }
  assert.throws(() => collect(), /isn't a plain file/);
});
