# Security review — acidolact fork, Android app and dependencies, 28 November 2026

The second part of the review for the fork's first release, after the pass over the fork's own
changes ([27 November](security-audit-2026-11-27.md)): the Android app as a whole (passwords and
tokens, TLS and sign-in, how mail is shown, attachments, Tauri commands and permissions, the Android
components) and its dependencies (`cargo audit`, `pnpm audit`, Gradle).

What was reviewed is `main` at 444bd87. Changes merged into `main` after that commit are not covered
by this review, except the fix of AND-1, which was checked in the code of `main` at 90380c0.
`Cargo.lock` and `pnpm-lock.yaml` are the same at 444bd87 and at 90380c0.

Done with Claude, like the passes before; not an independent firm. It leaves out step-by-step exploits.
To report something new see [SECURITY.md](../SECURITY.md).

## Counts

| Severity | Found | Fixed | Open |
|---|---|---|---|
| Critical | 0 | 0 | 0 |
| High | 0 | 0 | 0 |
| Medium | 0 | 0 | 0 |
| Low | 2 | 1 | 1 |
| Info | 5 | 0 | 5 |

## Findings

| ID | Severity | Area | Location | Cause | Fix | Status |
|---|---|---|---|---|---|---|
| AND-1 | Low | Mail frame | `apps/desktop/src/features/mail/MessageBody.tsx` `MAIL_FRAME_SANDBOX` | At 444bd87 the mail frame got `allow-scripts` next to `allow-same-origin` on every platform but Windows, because WebKit only calls the app's listeners on the mail document then. Android's user agent reads as Linux, so the Android app got it too, although its web view is Chromium, like WebView2 on Windows. The mail still ran nothing (the sanitizer, the frame's own `default-src 'none'`, the app's CSP), but one layer was thinner than needed. | Android gets `allow-same-origin` only (`isAndroid` from `lib/device`); the print frame uses the same value plus `allow-modals`. `MessageFrame.test.tsx` checks the sandbox for the user agents of Windows, Android, macOS, iOS and Linux. Not yet tried on a phone: whether the link question, date marks and shortcuts still work in the Android mail frame is unconfirmed. | fixed after this review (eeefc53) |
| AND-2 | Info | App lock | `Notifications.kt` `showMail`; `apps/desktop/src-tauri/src/lib.rs` comment of `set_mobile_prefs` | With the app lock on, new-mail notifications still name sender and subject (only "Show sender and subject" hides them), and "Read" and "Archive" work from the notification without unlocking UwUMail ("Archive" asks to unlock the phone, not UwUMail). This is a deliberate decision, written in the comment of `set_notification_prefs`: what a locked screen shows is left to the system. Only the comment of `set_mobile_prefs` disagrees: it says the app lock means notifications without content. The settings text doesn't promise it. | Correct the comment of `set_mobile_prefs`. Whether the app lock should also hide the content (or offer to switch off "Show sender and subject" when it is turned on) changes how the app behaves and is the owner's call. | open |
| DEP-1 | Low | Dev tools | `pnpm-lock.yaml` (dev dependencies of `apps/desktop` and `apps/setup`) | `pnpm audit` lists 22 advisories (9 high, 12 moderate, 1 low) in vite 8.3.0, @vitest/mocker 5.0.0, undici 8.10.2 (through jsdom), brace-expansion and minimatch (through eslint), source-map-js, and zod (through an eslint plugin). None of them is in the app (`pnpm audit --prod`: 0 in 31 packages), but they run on developer machines and in CI, and the CI audit job checks `--prod` only. | Update vite to 8.3.3 or later and vitest to 5.0.3 or later, the others to their patched versions (undici 8.12.2, brace-expansion 5.0.12, minimatch 11.0.1, source-map-js 1.2.2, zod 4.6.6) through their parents or pnpm overrides; optionally a second, non-failing full audit in CI. | open |
| DEP-2 | Info | Rust dependencies | `Cargo.lock` tokio 1.53.1 | RUSTSEC-2026-0386 (unsound): the safe `AsyncFd` constructors break I/O safety. Neither the project nor any locked crate outside tokio calls them (searched the downloaded sources). Fixed in 1.53.3. | `cargo update -p tokio` to 1.53.3 or later. | open |
| DEP-3 | Info | Rust dependencies | `Cargo.lock` rustix 1.1.4 | RUSTSEC-2026-0486 (unsound): the xattr functions with an empty buffer. Their only user is `xattr`, through `tar`, for the desktop updater and `uwumail-setup`; `xattr` isn't in the Android build (rustix itself is, through `gethostname`). Fixed in 1.1.6. | Update rustix to 1.1.6 or later. | open |
| DEP-4 | Info | Rust dependencies | `Cargo.lock`: chrono, chrono-tz, pin-utils, unic-* | Unmaintained crates in the Android build: chrono and chrono-tz (through async-imap, calcard and the engine), pin-utils (through async-imap), the unic-* tables (through Tauri's `urlpattern`). No known vulnerability; replacing chrono is a large change. | Watch the advisories; move when async-imap and calcard move. | accepted |
| DEP-5 | Info | Android dependencies | `apps/desktop/src-tauri/gen/android` (Gradle) | Gradle downloads the Android libraries from Google and Maven Central without dependency verification metadata or a lockfile, so their checksums aren't checked. | `gradle/verification-metadata.xml` with SHA-256 checksums (needs a run with network access) and a dependency lockfile. | open |

## Checked and fine

- **Passwords and tokens on Android**: AES-256-GCM with a key in the Android Keystore, only the
  sealed form in the app's private preferences; when the key is gone UwUMail asks again. API keys of
  assistant providers use the same store. No password or token reaches a log.
- **Backups**: `allowBackup` and `fullBackupContent` off, and the data extraction rules exclude
  every domain for cloud backup and device transfer.
- **TLS**: on Android IMAP, HTTPS and SMTP check certificates against Mozilla's root list (rustls,
  `webpki-roots`); no code turns verification off. A server without STARTTLS ends the connection.
  Unencrypted connections only when chosen by hand, labelled "None (unencrypted)". Release builds
  don't allow cleartext HTTP, aren't debuggable and are minified.
- **Sign-in**: OAuth with PKCE (S256) and a random `state`; the app link `app.uwumail://oauth` is
  handed only to a waiting sign-in with the same `state`, intent extras are ignored.
- **Showing mail**: DOMPurify drops scripts, frames, forms, `meta`, `link` and `base`; the frame's
  own policy `default-src 'none'` comes first in its document; the app's CSP allows scripts only
  from the app, no objects and no form targets. Remote pictures wait for a question by default.
- **Attachments**: app packages from mail never go to the installer, checked in Rust and in Kotlin,
  by name and by type; the type another app sees follows the file name; files that can run
  programs are confirmed in a native dialog started from Rust; file names are cleaned. The file
  provider shares only the folders for opening, for updates and for camera photos, and the opening
  folder is emptied each time. Text in pictures is read on the phone (ML Kit), from a scaled-down
  copy that is deleted right after. The TNEF crate is the unchanged copy reviewed in earlier passes.
- **Tauri**: the page may only listen to events; on phones also biometrics and haptics. No file
  system, shell or HTTP plugin; the asset scope is the attachment and picture folders. Links open
  through `open_link`, checked in Rust. The Android bridge takes fixed method names; the installer
  call only takes the downloaded update and exists only in the self-updating build.
- **Android components** (the app's own manifest; the merged one is in "Not covered"): exported are
  only the main activity (launcher, `mailto:`, share, sign-in return) and the push renewal job behind
  `BIND_JOB_SERVICE`; the app's own services, receivers and the file provider are not. The push
  service takes events only from the UnifiedPush connector library, whose own component has to take
  them from the distributor app. Pending intents are immutable; opening a message from outside needs a token only
  UwUMail's notifications carry. Shared files are taken only from other apps' content providers,
  within a size budget. `mailto:` fills addresses, subject and text, never attachments. Push messages
  count only when the connector decrypted them.
- **Notifications on the lock screen**: private visibility with a neutral public version; sign-in
  codes stay hidden on a locked phone unless allowed, copying asks to unlock, and the clipboard
  entry is marked sensitive.
- **App lock**: fingerprint, face or PIN; no Recents preview (Android 13 and later); open questions
  are dismissed when UwUMail goes to the background. It covers the screen; local data in the app's
  private storage isn't encrypted by it (accepted in earlier passes).
- **Rust dependencies**: `cargo audit` 0.23.0 with the advisory database of 27 November 2026 over 696
  crates finds no vulnerability. Of the 19 allowed warnings, the ones in the Android build are
  DEP-2 to DEP-4; the rest only build for the Linux desktop or at build time: glib 0.18.5
  (unsound), proc-macro-error, zbus_names, zvariant and zvariant_derive (unmaintained) and the
  yanked async-executor 1.14.0.
- **JavaScript dependencies of the app**: `pnpm audit --prod` finds nothing. The shared UI package
  `@uwusuite/design` comes from a release tarball pinned by its integrity in the lockfile.
- **Gradle**: the wrapper's checksum is pinned and CI validates the wrapper; dependencies have fixed
  versions and come only from Google and Maven Central.

## Not covered

- **Changes after 444bd87**: what was merged into `main` after that commit wasn't reviewed; only the
  fix of AND-1 was checked, in the code, not on a phone.
- **Merged Android manifest**: the components the libraries (UnifiedPush connector, ML Kit and what
  they bring) add to the app weren't read, because the app wasn't built for this review.
- **Android libraries (Gradle)** against advisories: that needs downloads this pass didn't make.
  Versions in use: Android Gradle plugin 8.11.0, Kotlin plugin 1.9.25, AndroidX webkit 1.14.0,
  appcompat 1.7.1, activity 1.10.1, core 1.16.0, splashscreen 1.0.1, lifecycle-process 2.10.0,
  Material 1.12.0, UnifiedPush connector 3.0.10 (held back for the Kotlin plugin), Tink 1.17.0,
  ML Kit text recognition 19.0.1.
- `@uwusuite/design` isn't in npm's advisory data.
- Nothing was tried on a phone; the code Tauri generates for Android (activity and web view setup)
  wasn't read; the TNEF parser wasn't read again line by line; desktop and iPhone are outside this
  pass.
