# Installing UwUMail

This fork publishes UwUMail for **Android** and **macOS**. Every release on its
[releases page](https://github.com/acidolact/UwUMail-Client/releases) carries a
download for both. The names stay the same from release to release. Betas
(versions like `0.12.1-beta.3`) are marked as pre-releases, so take the newest
entry on that page: GitHub's `releases/latest` links skip pre-releases.

| System | File | Where UwUMail goes |
| --- | --- | --- |
| macOS (Intel & Apple chip) | `UwUMail-macos-universal.dmg` | `~/Applications/UwUMail.app` |
| Android | `UwUMail-android.apk` | an ordinary app |

The Mac setup is universal: the same file for Apple chips and Intel Macs. It is
a little setup app with Nyu: one click, no administrator password, and it keeps
UwUMail up to date afterwards. Releases up to 0.12.1-beta.2 only have the APK.

On Android, open the downloaded APK. Android asks you to allow installing apps
from the browser or file manager you opened it with.

Windows, Linux and iPhone builds are not published here.

Each release also lists the SHA-256 checksum of every file in
`SHA256SUMS.txt`. To check a download on a Mac, compare it with what
`shasum -a 256 <file>` prints.

The `UwUMail-update-macos-universal` file next to them is what UwUMail
downloads for its updates on a Mac; you don't need it.

## macOS: the first start

UwUMail has no Apple developer ID (that costs 99 $ a year). Both apps, the setup
and UwUMail, are signed "ad hoc", which Apple chips need to run them at all, but
not notarized. So macOS blocks the setup the first time:

1. Open the `.dmg` and double-click **UwUMail Setup**. macOS says it can't
   check the app for malicious software. Click **Done** (or **OK**).
2. Open **System Settings → Privacy & Security**, scroll down, and click
   **Open Anyway** next to "UwUMail Setup was blocked". Confirm with your
   password or Touch ID.
3. The setup opens. From here on it installs UwUMail into `~/Applications`.

Only the setup should need this. The setup unpacks UwUMail itself, so the
installed app doesn't carry the "downloaded from the internet" mark, and
neither do the updates UwUMail downloads on its own. (GitHub's Macs check that;
it hasn't been tried on a real Mac yet.)

A UwUMail from the original project (MinifyX) on the same Mac looks for that
project's updates, not for this fork's. Uninstall it first (below), then run
the setup from here.

## Options on a Mac

"Options" in the setup shows what else it can do. Everything is off unless you
switch it on, and the next update remembers your choice.

- **Start with the computer.** UwUMail starts quietly in the menu bar.
- **Default mail app.** `mailto:` links open UwUMail. macOS may ask you to
  confirm, or quietly keep the old app. If Mail still opens, pick UwUMail in
  Mail › Settings › General › Default email reader.

When autostart is on, macOS shows a note that UwUMail added a background item
(it's a LaunchAgent in `~/Library/LaunchAgents/app.uwumail.autostart.plist`).
You can switch it off in System Settings → General → Login Items.

## Updates

UwUMail looks for a new version shortly after it starts and every six hours
after that, in the Stable or Beta channel (Settings → Updates), and only in
this fork's releases. It downloads the update quietly and then offers it.

- **macOS:** UwUMail checks the update's signature against the key built into
  it. "Restart now" installs it right away; otherwise it happens at the next
  start. Only a UwUMail the setup installed updates itself; a copy started from
  somewhere else (a folder you dragged it to, a build of your own) leaves
  updating to you.
- **Android:** UwUMail checks the downloaded APK against the checksum in the
  update feed, and you confirm the installation. Android refuses an APK that
  isn't signed with the same key as the installed app.

The setup never replaces a newer UwUMail with an older one, even if an older
setup carries a valid signature. UwUMail on a Mac only takes an update whose
signature names that version's file, so a feed can't pass off an older update
as a newer one either.

## Uninstalling

- **macOS:** open the setup again (the `.dmg` you downloaded, or the one from
  any newer release), click **Options**, then **Uninstall UwUMail**.
- **Android:** uninstall it like any other app.

The Mac setup asks whether to keep your mail and settings. If you don't keep
them, it also deletes the saved passwords from the macOS login keychain.

Dragging UwUMail.app to the trash works too, but leaves the autostart entry and
your data behind.

## For scripts

The Mac setup also works without a window:

```bash
UwUMail-Setup --silent [--autostart] [--default-mail-app]   # install or reinstall
UwUMail-Setup --silent --update                             # update, never to an older version
UwUMail-Setup --silent --uninstall [--delete-data]          # remove
```

The program is `UwUMail Setup.app/Contents/MacOS/uwumail-setup`. The
[desktop workflow](../.github/workflows/desktop.yml) uses exactly this to test
the setup on GitHub's Macs
([scripts/desktop-smoke.sh](../scripts/desktop-smoke.sh)).
