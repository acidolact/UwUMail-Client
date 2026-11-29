# Release notes

One file per version, named after it: `0.2.0.json`, `0.2.0-beta.1.json`. The release workflow refuses to run
without it. The text appears under "What's new" in UwUMail's update hint and on the GitHub release page.

```json
{
  "de": "- Kurze, verständliche Punkte\n- Was Leute merken, nicht wie es gebaut ist",
  "en": "- Short, plain points\n- What people notice, not how it's built",
  "ru": "- Короткие понятные пункты\n- То, что заметно людям, а не как это устроено"
}
```

`de` and `en` are required, `ru` is optional. With `ru`, UwUMail in Russian shows it in the update hint, the
GitHub release page gets a section "Русский" after the German and English ones, and Google Play uses it for a
Russian store listing. Without it, UwUMail in Russian shows the English text, the release page has German and
English only, and a Russian store listing gets no "What's new".

`node scripts/release-notes.mjs <version>` prints the text for the release page.

## Releasing a version

1. Set the version in `Cargo.toml` (workspace), `apps/desktop/src-tauri/tauri.conf.json`,
   `apps/setup/src-tauri/tauri.conf.json` and the `package.json` files.
2. Add `release-notes/<version>.json`.
3. Push the release commit to `main` and wait until the "Desktop setups" workflow of that commit has
   succeeded: the release takes the universal Mac setup it built and tried. A newer push to `main` would
   cancel it. If a job failed because of GitHub (no macOS runner, for example), re-run the failed jobs
   before tagging.
4. Tag `v<version>` and push the tag. The release workflow does the rest: it takes that Mac setup and the APK
   of the tag's Android run, signs what the Mac's updater downloads, publishes them with `SHA256SUMS.txt`, and
   updates the feeds. All or nothing: if the Mac build or its signature fails, the APK isn't published either.
   Signing needs the repository secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`,
   the private half of the updater key in `tauri.conf.json`. The files, all without the version in their name:
   - `UwUMail-macos-universal.dmg`
   - `UwUMail-android.apk`
   - for the in-app updater only: `UwUMail-update-macos-universal`

   Which file is for whom is in [docs/install.md](../docs/install.md). Installed apps check that an update's
   signature names the versioned file they expect (`UwUMail-Update-<version>-macos-intel`, ...), so the workflow
   signs a copy under that name and publishes the same bytes under the stable one (`scripts/release-feeds.mjs`).

5. The store builds (`mas.yml`, `play.yml`, TestFlight in `ios.yml`,
   [docs/app-store.md](../docs/app-store.md), [docs/play-store.md](../docs/play-store.md)) only run in the
   original repository, not in this fork.

### All platforms

With the repository variable `UWUMAIL_ALL_PLATFORMS` set to `true`, also wait for the iOS workflow of the
commit before tagging. The release then publishes, next to the two files above:

- `UwUMail-windows-x64-setup.exe`, `UwUMail-windows-arm64-setup.exe`
- `UwUMail-linux-x64.deb`, `UwUMail-linux-arm64.deb`, `UwUMail-linux-x64.rpm`, `UwUMail-linux-arm64.rpm`
- `UwUMail-linux-x64-portable.tar.gz`, `UwUMail-linux-arm64-portable.tar.gz`
- `UwUMail-ios.ipa`
- for the in-app updater only: `UwUMail-update-linux-x64.AppImage`

It also updates the AUR package `uwumail-bin` (once the `AUR_SSH_PRIVATE_KEY` secret exists; until then the
job only leaves a notice).

## Without GitHub's workflow

If GitHub can't run the workflow, the Windows setup can be published from a PC: with the tag checked out,
run `pnpm release`. That publishes Windows x64 only, neither the APK nor the Mac setup, so it is no way out
for a release of Android and macOS. It needs the update signing key, either as `TAURI_SIGNING_PRIVATE_KEY` +
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` or as a folder with `uwumail-update.key` and `PASSWORT.txt` in
`UWUMAIL_UPDATE_KEY_DIR`. It waits until the release and the update feed are online and checks them.

Versions with a suffix (`-beta.1`) go to the Beta channel only; plain versions go to everyone.
