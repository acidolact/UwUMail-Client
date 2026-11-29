# Security review — acidolact fork, changes for 0.12.1-beta.3, 29 November 2026 (second pass)

This pass covers the range from v0.12.1-beta.2 to 73399a4: 75 commits and 111 files. The whole diff was read, not only the parts listed here. In the range:

- the transfer by QR code, now switched on (00ce6e7);
- deleted mail leaving the list at once (`state/leaving.ts`, `lib/queries.ts` and the places that call them);
- the selection bar and the opaque background on the phone;
- the note when the camera permission is refused;
- the first macOS release of this fork (`release.yml`, `desktop.yml`, `scripts/release-*.mjs`, `docs/install.md`, the release text);
- new dependencies (`qrcodegen`, `tauri-plugin-barcode-scanner` with what it brings on Android).

The [first pass of 29 November](security-audit-2026-11-29.md) reviewed the transfer itself, and this pass doesn't repeat it. It only checks three things in today's code: that its fixes are still in place, that nothing changed after 41ce319 breaks them, and that nothing was missed.

Done with Claude, like the passes before; not an independent firm. It leaves out step-by-step exploits.
To report something new see [SECURITY.md](../SECURITY.md).

## Counts

| Severity | Found | Fixed | Open |
|---|---|---|---|
| Critical | 0 | 0 | 0 |
| High | 0 | 0 | 0 |
| Medium | 0 | 0 | 0 |
| Low | 1 | 0 | 1 |
| Info | 3 | 0 | 3 |

Nothing blocks the release. All four findings come from shipping a desktop build again: the macOS app now carries code that so far only reached users on Android.

## Findings

| ID | Severity | Area | Location | Cause | Fix | Status |
|---|---|---|---|---|---|---|
| MAC-1 | Low | Transfer, macOS | `apps/desktop/src-tauri/src/transfer_screen.rs:99-103` (`ask_person` for `desktop`) | On a computer, showing the transfer asks only a native yes/no question. There is no Touch ID or account password, and the desktop has no app lock. Scenario: someone sits for a minute at an unlocked Mac where UwUMail runs. With an Android phone running UwUMail, they can take away every mailbox password that is chosen to travel. In the normal app none of these passwords is ever visible. On Android the same step needs the phone's unlock screen. The first pass knew the native question, but until now the fork shipped no desktop build. Confirmed in the code; not tried on a Mac. | On macOS, ask for the owner's authentication before a transfer that carries passwords: `LAContext` with `deviceOwnerAuthentication` (Touch ID or the account password). Keep the native question for a transfer without passwords. Windows would need the same through Windows Hello once it ships again. | open |
| MAC-2 | Info | Transfer, macOS | `apps/desktop/src-tauri/src/lib.rs:1601-1604`; `apps/desktop/src/features/transfer/TransferReceiveWindow.tsx:28` | Receiving is offered only in the Android app (`TRANSFER_ENABLED && nativeAndroid`). Yet `transfer_add_frame`, `transfer_open` and `transfer_import` are registered in every build, the macOS one included. Only a script in the main page can reach them there, and the CSP (`script-src 'self'`) and the sandboxed mail frame stand in the way. An import keeps all its checks (QR-1, QR-2, only new mailboxes). This is defence in depth only. Confirmed in the code. | Register the three receive commands only under `#[cfg(target_os = "android")]`, or have them refuse in Rust on other systems. `transfer_cancel` can stay, because the app lock calls it. | open |
| MAC-3 | Info | macOS signing | `scripts/build-setup.mjs:133-139` (`adHocSign`) | The app, the setup and the update program are signed ad hoc without the hardened runtime (`--options runtime`). Without it, macOS lets another program of the same user start UwUMail with injected libraries, for example through environment variables. Such code would run as UwUMail and could read UwUMail's keychain items without a question. This needs a program already running as that user, so it is outside what the app can fully defend. The hardened runtime would close this path cheaply, and it works with an ad hoc signature too. Assumption: not tried on a Mac. Whether WebKit in this app needs an entitlement under the hardened runtime is unchecked. | Add `--options runtime` to `adHocSign`. Then let the desktop workflow's smoke tests on both kinds of Mac confirm that the setup, the app and an update still start. | open |
| REL-3 | Info | Reporting | `SECURITY.md:14-15`; `.github/ISSUE_TEMPLATE/config.yml:4` | Since this release, the fork publishes its own macOS and Android builds, under its own updater key and APK certificate, with features of its own such as the transfer and the release pipeline. Yet private vulnerability reports still go to the original author's repository and account. A report about this fork's builds may never reach the person who can fix and release them. The privacy button has the same problem (FK-2, open). Confirmed in the files. | Point private reporting at this repository (enable private vulnerability reporting here), and say in `SECURITY.md` which builds the fork answers for. | open |

## Checked and fine

- **Transfer fixes still in place.** No file in `crates/uwumail-core` or `apps/desktop/src-tauri/src` changed after 41ce319. The fixes are present in today's code:
  - QR-1: `check_account` refuses a password for a known provider on foreign servers; `otherSite` warns in the preview and at sign-in.
  - QR-2: U+FFF9 to U+FFFB are refused in Rust and in `receivedSettings.ts`.
  - QR-4: the 15-minute limit by both clocks; `AppLock.tsx` calls `transferCancel` when the app locks.
  - QR-5: the two choices in the preview.
  - QR-9: `from_transfer` in the store, the engine and `pickAccount`.

  After 41ce319 only these changed for the transfer: the switch itself (`TRANSFER_ENABLED = true`), two comments and the new `allowCamera`. Showing stays behind the confirmation outside the page and window protection. Receiving stays offered on Android only.
- **Deleting mail at once** (`lib/queries.ts:379-540`, `state/leaving.ts`):
  - **Confirmation.** Whether mail goes for good is decided on the mail looked up right before deleting, never on what the list showed. When the rows are taken away early, they come back while Nyu asks (`queries.ts:445`). Where the list may show trash (`mayShowTrash`), nothing changes before the answer. Behind this the engine deletes for good only mail that is in the trash (`Engine::delete_forever`), and `trash` only moves. So nothing goes for good unasked, even with stale mail data. Label views leave out the trash in the store.
  - **Moves, not deletions.** A drop onto the trash (`dropOnTrash`) is a move with undo. It takes only mail of that trash's mailbox; rows of other mailboxes stay.
  - **Right mail, failures.** The mail that goes is the mail of the IDs taken when the action started. Moving the selection on early changes no target. On a failure the rows, the unread count and the server results come back. "z" doesn't take back an older move while a deletion is under way (`commands.ts:196`).
  - **Phone.** A selection of another folder or search is dropped and doesn't come back. Server results leave out what has been deleted since they were asked for.
  - **Note.** In views without trash that still show trashed mail (some searches), the open conversation and the ticks move on before the question. What is deleted stays right; after a "no" only the ticks are gone.
- **Camera note** (`PictureField.tsx`, `scanner.ts` `allowCamera`): uses only the plugin permissions the capability already allowed, and does nothing outside Android. Because `CAMERA` is declared, Android asks for it for "take photo" too. That is said in `file_paths.xml` and `PRIVACY.md`.
- **Selection bar and background**: layout only (`ShellPortal`, z-order, an opaque background). The "Empty trash/junk" button in the bar opens the existing confirmation.
- **Release workflow**:
  - **Triggers.** Tags `v*` and starting by hand, as before. Started by hand, only the check runs, because every other job needs `ref_type == 'tag'`.
  - **Mac setup source.** The setup comes only from a `desktop.yml` run with `event=push` for the tag's commit, which runs only for pushes to `main`. Pull requests and runs started by hand never qualify.
  - **Permissions.** Unchanged: `contents: read` at the top. `desktop` has `actions: read`; `sign` and `android` add `contents: read`. Only `publish-android` has `contents: write`. `platforms.test.mjs` pins all this.
  - **Update-signing key.** `secrets.TAURI_SIGNING_*` appears only in the step "Sign" of the job `sign`, which builds nothing. That job installs the Tauri CLI from the lockfile with `--ignore-scripts`, without a cache other runs wrote. The key isn't passed to `desktop.yml`, so `build-setup.mjs` signs nothing in CI.
  - **Android release key.** Unchanged in `android.yml`: only a push of a tag gets it, in a job that builds nothing.
  - **Shell.** No `${{ }}` inside a `run:` block with values from outside. `MACOS_FLAG` and `ALL_PLATFORMS` come only from the repository variable, as fixed strings.
  - **Digests.** The new check of `desktop-digests.txt` (exactly five lines, digests for exactly the builds that ran, the others empty) has tests that try lines missing, doubled or foreign. `publish-android` compares the Mac artifact, the signatures and the APK with the digests from the job outputs before it unpacks anything. `release-files.mjs` takes only the expected names from each artifact and refuses links; a Windows signature in `release-signatures-macos` fails.
  - **Checks before publishing.** Before anything goes out, the APK certificate is pinned again, and `release-feeds.mjs --macos` checks both Mac signatures against the key in `tauri.conf.json`, each naming its versioned file.
  - **Feeds.** A beta writes only `beta.json` (two Mac keys) and `android-beta.json`. The `updates` branch held only `android-beta.json` so far.
  - **What outside code can publish.** Pull requests from other repositories run `ci.yml` with a read-only token and no secrets. They can't push tags or start a push run on `main`, and no workflow uses `pull_request_target` or `workflow_run`.
- **macOS updates belong to the fork**:
  - **Updater key.** The key in `tauri.conf.json` (ID `1A51D73EBA35A5EC`) has been the fork's since f36fdb8; the author's was `2A9A13BC6B166B74`.
  - **Update addresses.** The feed and the download addresses point at `acidolact/UwUMail-Client`: `tauri.conf.json` `endpoints`, `updates.rs` `FEED`, `release-feeds.mjs` `REPOSITORY`, the Android updater. `update-sources.test.mjs` checks this.
  - **Author's links left.** The remaining links to the author's repository are documentation, `Cargo.toml` metadata, the issue template, `SECURITY.md` (REL-3) and the privacy button (FK-2). None of them is an update channel. The author's design libraries (`@uwusuite/design`, `uwu-macos`) are pinned by integrity and by commit.
- **What users are told**:
  - `docs/install.md` and the release text say that the setup has no Apple developer ID, is signed ad hoc and not notarized, and that macOS blocks it once ("Open Anyway").
  - They say that updates are checked against the built-in key and come only from this fork, that `SHA256SUMS.txt` lists every file, and that an installed copy of the original project should be removed first.
- **New dependencies**:
  - `qrcodegen 1.8.0` is pinned, without dependencies of its own.
  - `tauri-plugin-barcode-scanner` is pinned to 2.4.6 in `Cargo.toml`, in `package.json` and in the lockfiles (checksum and integrity). It is Android only (`android.rs`) and allows five commands; vibration stays closed.
  - Its Gradle side brings CameraX 1.5.1, appcompat, material and `play-services-mlkit-barcode-scanning` 18.1.0. ML Kit is the unbundled variant, so Play services downloads the model (`DEPENDENCIES` = `ocr,barcode`).
  - `CAMERA` is declared, and `camera.any` is made optional. `PRIVACY.md` describes ML Kit's diagnostics.
  - In `Cargo.lock` only these two crates are new; `aws-lc-rs`, `flate2`, `data-encoding` and `zeroize` were there already.
- **CI on 73399a4**: `ci.yml` runs `cargo audit`, which fails only on known vulnerabilities ("unmaintained" and "unsound" only show in the log), and `pnpm audit --prod`. Both passed. Gradle libraries aren't audited.
- **Tests run here**:
  - vitest, 23 files and 410 tests: deleting at once, the open mail, server search, phone selection and list, `PictureField`, `scanner`, `features/transfer`, `AppLock`, `accountSync`.
  - `node --test` for `platforms`, `release-files` and `update-sources`: 21 tests.
  - `cargo test -p uwumail-core transfer`: 63 tests.

  All pass.
- **Secrets**: no key, token or personal data in the changes.

## Known limitations

- **Signed what was built.** The signing job signs whatever the Mac build of `main` produced. The digests stop artifacts being swapped between jobs. A build script that tampers with the build itself is still signed, because builds aren't reproducible.
- **First install on a Mac.** The DMG isn't notarized, and `SHA256SUMS.txt` sits on the same release page. So the checksum guards against broken downloads, not against a forged release page.
- **Next to the original app.** The fork's macOS app has the same identifier and install place as the original. An original UwUMail still installed keeps updating from its author, with the author's key, as `docs/install.md` says.
- **Earlier dependency points matter for macOS again.** DEP-2 (tokio 1.53.1) and DEP-3 (rustix 1.1.4, its xattr functions through `tar` for the desktop updater) are still in `Cargo.lock`. DEP-3 was rated with "not in the Android build"; the macOS build ships again now. DEP-5 (no Gradle verification) now also covers the scanner's libraries.

## Not covered

- **On a Mac or a phone**: nothing was tried. That includes window protection on macOS: whether macOS 15 and later still keep a window with content protection out of every kind of screen capture is assumed, not checked. Also untried: the first start and "Open Anyway", an update through the updater, the camera permission and the scanner.
- **Dependencies against advisories**: `cargo audit`, `pnpm audit` and checks of the Gradle libraries weren't run here, because they need a current advisory database (network). The CI run on 73399a4 covers Rust and the app's npm packages, as described above.
- **Library code**: the code of the barcode scanner plugin, CameraX and ML Kit, and what ML Kit sends.
- **Workflows**: read, not linted or run. No release was tried.
- **Earlier open points**, unchanged in this range: AND-2, FK-2, DEP-1 to DEP-5, REL-1, REL-2; QR-7 and QR-8 accepted.
