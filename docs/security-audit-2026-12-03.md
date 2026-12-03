# Security review — acidolact fork, changes for 0.12.1-beta.3, 3 December 2026 (third pass)

This pass covers the range from 73399a4 (the end of the [second pass of 29 November](security-audit-2026-11-29-2.md)) to 4f2bf7f: 54 commits and 73 files. The whole diff was read, not only the parts listed here. In the range:

- the journal of labelling passes: a new table `assist_label_runs`, the engine writing every automatic and manual pass into it, two new Tauri commands (`assist_label_runs`, `assist_label_activity`), the event `labeling:changed`, the journal in Settings → Labels and the status icon on each list row (T48-2 to T48-6);
- the counts on the filter and label chips: a new Tauri command `chip_counts` and its SQL (T47);
- the accent colour: a setting synced as `appearance.accent`, carried by the QR transfer, applied in `boot.js`, the app's styles and the mail frame (T49);
- layout fixes: the search help popup, the menu dots, the filter row's height (T50 to T52);
- `PRIVACY.md`, which now describes the journal.

Done with Claude, like the passes before; not an independent firm. It leaves out step-by-step exploits.
To report something new see [SECURITY.md](../SECURITY.md).

## Counts

| Severity | Found | Fixed | Open |
|---|---|---|---|
| Critical | 0 | 0 | 0 |
| High | 0 | 0 | 0 |
| Medium | 0 | 0 | 0 |
| Low | 0 | 0 | 0 |
| Info | 0 | 0 | 0 |

Nothing new was found, and nothing blocks the release. The four findings of the second pass (MAC-1, MAC-2, MAC-3, REL-3) are untouched by this range and stay open.

## Findings

None in this range.

## Checked and fine

- **No new mail data leaves the device.** The range adds no call to a server and changes nothing in what goes out:
  - `AssistLabel/suggest` to a mailbox's own server or a foreign server, and the request to this device's provider, are built exactly as before (`foreign_suggest_arguments`, `prompts::labels`). The new code only fills a `LabelRunNote` next to them (`crates/uwumail-core/src/engine/assist_ops.rs:1987-1991`, `:2050-2052`, `:2399-2420`).
  - `auto_label` used to stop at the first mail no model could label; now it writes a pass with the reason for every such mail and moves on (`assist_ops.rs:2311-2318`). Nothing is sent for those mails.
  - The consent check, the daily limit and the switch to "no model" after an error are unchanged; they now also set `skipped` for the journal.
  - The rows of the mail list read a server's label log (`useRowLabelLog`, `useAssist.ts`). That call (`assist_label_log`) existed already and sends no mail content; it is rate-limited after a failure (`restedAfterFailure`).
- **The journal keeps what `PRIVACY.md` says, and no more** (`crates/uwumail-core/src/store/assist.rs:167-184`, `assist_ops.rs:2496-2548`):
  - Columns are ids, codes, a timestamp, provider and model names and the labels as JSON (id, label name, source, log id). A test pins the column list (`store/assist.rs`, `the_label_journal_keeps_each_pass_and_nothing_of_the_mail`).
  - Errors are stored as a code only: an assist type from a fixed list of ten or `other`, else the `ErrorCode` (`run_error`, `assist_ops.rs:2536-2542`). A server's error text never reaches the table.
  - Provider and model names from a server's answer go through `validate::clean`, one line, at most 60 and 200 characters (`run_name`, `:2545-2548`).
  - Label ids a mailbox's server answers to `AssistLabel/apply` are kept only when they are JMAP ids (RFC 8620 1.2 characters, 1 to 255 bytes) and at most `local::MAX_LABELS` (`of_server`, `is_jmap_id`, `:2508-2532`).
  - Subject and sender are read from the stored mail when the journal is shown (`message_headings`), never stored; deleted mail shows as "mail gone".
  - Size: entries older than 400 days and beyond the newest 20,000 go with every write (`forget_label_runs_before`). `account_id` has `ON DELETE CASCADE`, and a test shows that removing a mailbox removes its entries and that an entry for an unknown mailbox is refused.
  - A consent refusal writes no pass (`keep_manual_run`, `:2143-2157`).
- **SQL of the new store functions.** Every value is a bound parameter: `insert_label_run`, `failed_label_runs`, `labelled_label_runs`, `forget_label_runs_before`, `label_journal`, `message_headings`, `chip_counts`. The only formatted numbers are `limit` in `label_runs` (a `u32` clamped to 1..500) and the column list, which comes from fixed strings. `chip_counts` reuses `list_view_clause`, `label_clause` and `placeholders`, as `list_threads` does; labels are capped at 200 and extra folders at `MAX_INCLUDED_FOLDERS` (`store.rs:1633-1669`).
- **New Tauri commands** (`apps/desktop/src-tauri/src/lib.rs:449-453`, `:779-795`, `:1572-1592`): all three only read the store or memory and take no path, URL or scope. `assist_label_runs` clamps `limit` to 1..500 and refuses a `before` that isn't three integers (`journal_place`). As before, app commands are reachable only from the main page; the capabilities are unchanged, and the mail frame has no IPC.
- **Undo from the journal** goes through the existing `assist_undo_labels` with the device scope and a log id only the store's own label log provides (`run_json` names a `logId` only while that entry exists). The page offers it only while the mail is stored.
- **Text from servers and models in the interface** (`LabelJournal.tsx`, `LabelStatus.tsx`, `LabelingOverview.tsx`, `LabelsSettings.tsx`): subject, sender, provider, model, label names and a server's reasons are rendered as React text or as `title`/`aria-label` attributes. No `dangerouslySetInnerHTML`, no link, no `href` built from them. i18next runs with `escapeValue: false`, which is safe here because every result goes into a text node. Translation keys built from `trigger`, `outcome`, `skipped` and `source` take values the engine wrote; an unknown one only shows the key. Error codes map through a fixed table to `labels.journal.error.*`, anything else to `other`.
- **Accent colour**:
  - Every way in checks the value against the five names: `boot.js` (`apps/desktop/public/boot.js:14-15`), the stored settings (`state/settings.ts`, `isAccent`), the settings sync (`settingsSync.ts`, `oneOf(...ACCENTS)`) and the QR transfer (`receivedSettings.ts`, `synced(KEYED_CHOICES.accent)`; `TRANSFERABLE_SETTINGS` in `transfer/payload.rs:31`). A value from a server or a transfer can't reach a style or the frame unchecked.
  - The mail frame's CSS takes colours from the fixed table `FRAME_COLORS` (`lib/accent.ts`), looked up by the checked name (`MessageBody.tsx:237`, `frameDates.ts`). The frame's CSP, sandbox and DOMPurify pass are unchanged.
  - A received neutral accent doesn't replace a colour picked here, and the merge doesn't push a default neutral to the server. Retrying the newer key after a refusal changes only when it is sent.
- **Selection bar**: the chips under the bar are `invisible` (`visibility: hidden`), so they can't be clicked or focused while mail is ticked; the bar's actions are the same as before.
- **Earlier fixes still in place.** No file of the transfer, the mail frame's protections, the sanitizer, OAuth, IMAP/SMTP/JMAP, the keystore, `crates/uwumail-tnef`, `crates/uwumail-ocr` or the capabilities changed in this range. `transfer_screen.rs` and the transfer commands in `lib.rs` are unchanged, so MAC-1 and MAC-2 stand as described; `scripts/build-setup.mjs` (MAC-3) and `SECURITY.md` (REL-3) are unchanged.
- **Secrets**: no key, token or personal data in the changes. The test data uses example domains.

## Known limitations

- **The journal outlives the mail.** A pass keeps the app's message id up to 400 days after the mail is deleted. It holds no content, and `PRIVACY.md` says so; deleting the mailbox removes it.
- **Provider and model names come from the server.** For a server's pass the journal shows what that server said it used, cut short. The app can't check it.

## Not covered

- **Tests**: neither `cargo test` nor vitest ran here. There is no Rust toolchain in this environment, and vitest failed to start jsdom. The review rests on reading the code and its tests; the CI run on 4f2bf7f should be checked before the tag.
- **Dependencies**: `Cargo.lock` and the lockfiles changed only by the version bump of the release commit; no audit was run.
- **On a device**: nothing was tried on a computer or a phone.
- **Earlier open points**, unchanged in this range: MAC-1, MAC-2, MAC-3, REL-3, AND-2, FK-2, DEP-1 to DEP-5, REL-1, REL-2; QR-7 and QR-8 accepted.
