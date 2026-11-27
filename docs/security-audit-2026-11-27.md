# Security review — acidolact fork, first release, 27 November 2026

A pass over everything the fork changes since v0.12.0-beta.13, up to the commits of 0.12.1-beta.1:
the iCloud settings (`crates/uwumail-core/src/autoconfig.rs`) and the account setup that goes with
them, where updates come from and which keys they need, the build and release workflows including the
new Android-only release, the updated libraries, and the new icon and logo.

Done with Claude, like the passes before; not an independent firm. It leaves out step-by-step exploits.
To report something new see [SECURITY.md](../SECURITY.md).

## Counts

| Severity | Found | Fixed | Open |
|---|---|---|---|
| Critical | 0 | 0 | 0 |
| High | 0 | 0 | 0 |
| Medium | 0 | 0 | 0 |
| Low | 0 | 0 | 0 |
| Info | 2 | 1 | 1 |

## Findings

| ID | Severity | Area | Location | Cause | Fix | Status |
|---|---|---|---|---|---|---|
| FK-1 | Info | Dependencies | `Cargo.lock` | The update of lettre, url and cookie also moved `windows-sys` and `getrandom` edges of other crates to older versions. | Those edges are back at what upstream has; `cargo metadata --locked` accepts the file. | fixed |
| FK-2 | Info | Settings → About | `SettingsDialog.tsx` `PRIVACY_POLICY` | The privacy button opens the upstream author's page, which describes upstream's app, not this fork. | Point it at the fork's `PRIVACY.md`. | open |

## Checked and fine

- **iCloud**: `icloud.com`, `me.com` and `mac.com` (compared lower-cased and exactly) get fixed Apple
  hosts without any lookup: IMAP over TLS, SMTP with STARTTLS, which fails when the server doesn't
  offer it. An MX record under `.mail.icloud.com` only keeps a domain from being taken for
  Microsoft's; look-alike names don't count.
- **Updates**: the desktop and Android feeds and the allowed APK download address name this fork
  only. The updater key in `tauri.conf.json` is the fork's own, and so is the APK certificate pinned in
  `android.yml` and `release.yml`. HTTPS only, the APK's checksum from the feed, and Android's own
  signature check are unchanged. `scripts/update-sources.test.mjs` fails if a merge brings upstream's
  addresses back.
- **Signing**: only the push of a release tag gets the release key, in a job that builds nothing.
  Other builds use a throwaway key and fail if it is the release certificate.
- **Android-only release**: `publish-android` installs no packages, gets no secrets besides the
  workflow token, checks the artifact's digest, its file names and the APK certificate before it
  publishes, and only writes the Android feeds. The upstream jobs that need other accounts don't run
  in a fork.
- **Libraries**: `cargo audit` finds no vulnerability; 19 allowed warnings remain (unmaintained and
  yanked crates). Tests and clippy of the engine, Android, TNEF and labels crates pass.
  `pnpm-lock.yaml` is unchanged.
- **Icon, logo, fewer cats**: drawings, defaults and styles only; no new input, permission or network
  request.
- **Secrets**: no key or token in the changes.

## Not covered

The app as a whole, the access around the repository (branch and tag protection, tokens, key backups)
and the dependency warnings are later passes. The workflows were read, not linted, and the
Android-only publishing runs for the first time with this release.
