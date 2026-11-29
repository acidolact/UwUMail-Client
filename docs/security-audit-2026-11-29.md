# Security review — acidolact fork, moving to another device by QR code, 29 November 2026

A pass over the new transfer of mailboxes and settings by QR code ("Move to another device"): the
format and its encryption (`crates/uwumail-core/src/transfer`), the engine's side of showing and
receiving (`engine/transfer_ops.rs`, `engine/transfer_import.rs`), the app commands
(`apps/desktop/src-tauri/src/transfer_screen.rs`, `transfer_receive.rs`), the Android scanner and
screen protection (manifest, `MainActivity.kt`, `UwuBridge.kt`, `capabilities/android.json`) and the
screens (`apps/desktop/src/backend/scanner.ts`, `apps/desktop/src/features/transfer`).

The review itself covered the changes from f657a64 to the state of `main` on 28 November 2026,
before the fixes. The fixes and the status of every finding below were checked in the code of
`main` at 41ce319, the commit the transfer is switched on after. The review was done by reading the
code; the fixes come with tests, which pass.

Done with Claude, like the passes before; not an independent firm. It leaves out step-by-step exploits.
To report something new see [SECURITY.md](../SECURITY.md).

## Counts

| Severity | Found | Fixed | Open |
|---|---|---|---|
| Critical | 0 | 0 | 0 |
| High | 0 | 0 | 0 |
| Medium | 2 | 2 | 0 |
| Low | 7 | 5 | 2 |
| Info | 0 | 0 | 0 |

One of the two mediums (QR-9) was found after the review, while QR-5 was being fixed. The two open
lows are accepted: QR-7 keeps its behaviour with clearer texts, QR-8 needs an already compromised
device. Smaller limits found while fixing are listed under "Known limitations".

## Findings

| ID | Severity | Area | Location | Cause | Fix | Status |
|---|---|---|---|---|---|---|
| QR-1 | Medium | Receiving | `crates/uwumail-core/src/transfer/payload.rs` `check_account`; `apps/desktop/src/features/transfer/ReceivedMailboxes.tsx`, `ReceivedResult.tsx` | Somebody could hand a person a transfer of theirs together with its code. A mailbox with a password in it could name the address of a well-known provider, or the person's own work address, with servers of a third party. The password brought along, or the one typed when signing in, would then go to those servers. The servers were shown before the import, but only the person's eye compared them with the address. | A password mailbox at a domain of a provider the app knows (Google, Microsoft, Apple, Fastmail) is refused unless every server it names (IMAP, SMTP, JMAP) is that provider's, like a Microsoft or Google sign-in. A user name with an "@" counts as an address too. For other domains, servers on another site than the address get a visible warning in the preview and above the password field when signing in (`otherSite`). | fixed (67c045e, 0b5b4c5) |
| QR-2 | Low | Receiving | `payload.rs` `is_invisible`; `apps/desktop/src/features/transfer/receivedSettings.ts` `INVISIBLE` | U+FFF9 to U+FFFB aren't default-ignorable, so they passed in the local part of addresses, in aliases and in signature addresses, where they may show as nothing and make one address look like another. Existing mailboxes weren't affected: an import never touches a mailbox with the same address. | Both lists refuse these three characters as well; tests in Rust and TypeScript. | fixed (67c045e) |
| QR-3 | Low | Receiving | `ReceivedMailboxes.tsx` `Mailbox`, `ReceivedResult.tsx` sign-in | The sender name each mail would carry (`displayName`) and the user name weren't shown before the import nor at the sign-in step. | Both are shown in the preview and above the sign-in form (`LoginNames`), isolated as `<bdi>`; a user name with a domain also shows the domain's ASCII form. | fixed (0b5b4c5) |
| QR-4 | Low | Receiving | `crates/uwumail-core/src/engine/transfer_import.rs` | An opened transfer, passwords included, stayed in the engine's memory without a time limit until the page cancelled it or imported it. If the page broke or a call hung, the passwords stayed until the app was restarted. | The engine forgets an opened transfer 15 minutes after opening it, by the steady clock and by the wall clock, even if nobody asks. When the app lock comes up, the app has the engine forget what was scanned and what was opened (`AppLock.tsx`). An import the engine has begun is finished. | fixed (6336970) |
| QR-5 | Low | Receiving | `receivedSettings.ts` `weakenedProtections`; `useTransferReceive.ts`; `ReceivedPreview.tsx` | The settings were applied together with the import, all or nothing. Settings that weaken a protection were listed, but muted notifications, quiet hours and hidden folders weren't among them, so somebody else's transfer could silence notifications or hide folders of mailboxes already on the device. | The preview has two choices: whether to take the settings at all, and, off by default, whether to take the listed weakenings as well. The list now names muted notifications, quiet hours, hidden folders and folders hidden from the unified inbox, and the settings that would hide something or start reading mail with the assistant on this device. | fixed (891db58) |
| QR-6 | Low | Receiving | `apps/desktop/src/features/transfer/SignatureChoice.tsx`; `lib/signatures.ts` `cleanSignatureHtml` | Text in a received signature inside `<details>` or an element with `hidden` wasn't visible when choosing signatures, but was saved and could show at the recipient. Links and pictures were already defused: remote pictures are removed and the CSP blocks loading. | The choice shows, next to the preview, the whole text of each signature and the targets of its links (`signatureContents.ts`), hidden parts included; a change of text direction is named. Formatting is kept. | fixed (40e40b6) |
| QR-7 | Low | Receiving | `apps/desktop/src/features/transfer/receivedSignatures.ts`; texts `transfer.signatureChoice.changes.*` | A chosen signature for a new address can become the default signature for new mail and replies, also on other devices through settings sync. The text for an address signature didn't name the signature for all domains. An alias of an older JMAP mailbox the server hadn't sent yet counts as new. | The texts say what a saved signature replaces and that it can become the default. The behaviour stays: only signatures the person ticks are saved. | texts fixed (40e40b6); behaviour accepted |
| QR-8 | Low | Format | `crates/uwumail-core/src/transfer/envelope.rs`; the page (code field, `TransferView.code`) | Copies of the plain text with passwords can stay in freed memory, and JavaScript strings can't be wiped. This matters only on a device that is already compromised, which the format doesn't claim to cover. | None. Optionally the engine could write into a buffer that is zeroed when dropped. | accepted |
| QR-9 | Medium | Settings sync | `apps/desktop/src/state/accountSync.ts` `pickAccount`; `crates/uwumail-core/src/engine.rs`, `store.rs` | Found after the review. When a device had no settings sync account of its own, a UwUMail server mailbox that came by transfer became the sync account after a restart, and the settings on that server were applied, weakenings included, whatever the person chose in the preview. | Mailboxes that came by transfer are marked (`from_transfer`) and never become the sync account by themselves; the person picks it in Settings, which explains why it waits (the explanation may show only after a restart). A mailbox that came with its password but wasn't saved isn't marked when it is added by hand later, and neither is any mailbox added by hand after a restart: that is an ordinary manual add. An account picked before stays. | fixed (41ce319) |

## Known limitations

- **Providers outside the table.** The refusal of QR-1 covers Google, Microsoft, Apple and
  Fastmail. Other providers and own domains get the warning only, and a look-alike domain whose
  servers are on that same look-alike domain gets no warning. The address and the servers are shown
  before anything is saved.
- **Unusual user names.** A user name with two "@", or with a full-width "@", is checked only by the
  domain after the last "@" (or not at all). To get neither a refusal nor a warning, such a transfer
  needs the address and the servers on the sender's own domain; the user name is shown in full.
- **Templates.** Received mail templates aren't checked for hidden content the way signatures are
  (QR-6). They are shown in the editor before they are sent, but not when they are received.
- **Signatures.** The list of QR-6 shows text, not pictures; a hidden or zero-sized picture may stay
  unnoticed. Placeholders such as `{email}` are filled in when the signature goes into a mail.
- **Settings and sync.** Settings taken from a transfer that settings sync carries, the weakenings
  too when they are ticked, also go to the person's other devices if sync is on, while the preview
  speaks of this device.
- **Scanned but not opened codes** have no time limit of their own: they are encrypted and useless
  without the one-time code, and the app lock, cancelling or a new transfer clears them. A code
  that arrives just as the lock comes up can stay, encrypted, until the next cancel or transfer.
- **Where a password may also go.** After an import the password of a mailbox also goes over HTTPS
  to the CalDAV and CardDAV addresses on the sites of its servers. For a mailbox on a UwUMail server
  it also goes to its JMAP address for sender pictures and for images in mail, that is the remote
  images in that mailbox's mail and their sizes. An IMAP mailbox signs in for these pictures at the
  JMAP address kept with it or, without one, at `/.well-known/jmap` on its IMAP server, and the
  password stays on the site of that address. All this is as for a mailbox added by hand. The
  preview says so.
- **Showing the codes.** Linux, iPhone and iPad can't keep a window out of screenshots; the screen
  says so. On a phone without a screen lock the confirmation is a native question, not an unlock.
  While the codes are being prepared (a few seconds) the app lock doesn't interrupt; codes that
  arrive while the page is hidden are dropped.
- **Scanner diagnostics.** The QR scanner uses Google's ML Kit, which sends usage diagnostics to
  Google, as described in [PRIVACY.md](../PRIVACY.md).

## Checked and fine

- **Format**: AES-256-GCM with a key from PBKDF2-SHA256 with 600,000 rounds over a one-time code with
  75 random bits, a salt per transfer, and the version in the associated data. The code isn't in the
  QR codes; it is typed by hand and has a check character. Decompressing and parsing start only
  after the tag is verified. Limits on the unpacked size, the sealed size, the characters per QR code
  (checked before parsing) and the number of codes. A wrong code doesn't discard what was scanned.
- **What travels**: passwords only when chosen, and never for a mailbox with a server without
  encryption; such a mailbox isn't taken on receiving either. Microsoft and Google sign-ins and the
  assistant's API keys never travel.
- **Showing**: first a confirmation outside the page (the phone's unlock screen, or a native
  question), then the window is protected (`FLAG_SECURE` on Android, content protection on Windows
  and macOS), then the codes are made; a failure lifts the protection again. The one-time code and
  the QR codes are never on screen together. Everything is cleared after 5 minutes, when the page is
  hidden and when the window closes.
- **Receiving**: everything scanned is untrusted and checked in Rust. Only new mailboxes are added;
  a mailbox with an address already on the device isn't touched, checked again right before writing.
  Aliases go only to new mailboxes, signatures only when ticked, settings only from a fixed list with
  every value checked. Receiving is offered only in the Android app, which has the scanner.
- **Where passwords and codes stay**: on disk only in the system's key store, and only after the
  import. The added code writes nothing to logs, the debug output of the transfer types reveals
  nothing, and parser error texts are dropped. Android backups are off.
- **Commands and permissions**: the six new commands check everything the page sends in Rust.
  The scanner permissions are limited to scanning, cancelling, the camera permission and opening the
  app's settings; vibration stays closed. The camera is declared optional.

## Not covered

- Nothing was tried on a phone or between two devices: `FLAG_SECURE` in Recents and screen
  recordings, the unlock screen, the camera permission, the see-through scan view, turning the phone.
- Window protection on Windows and macOS in practice.
- The code of the libraries (the barcode scanner plugin, ML Kit, CameraX, `qrcodegen`, `aws-lc-rs`)
  and what exactly ML Kit sends.
- The app shell (`apps/desktop/src-tauri`) was read, not built for this review.
