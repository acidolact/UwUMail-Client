// The preview of a received transfer, where the person confirms its import: the mailboxes with their
// servers, whether to apply its settings, also those that would lower a protection or hide something
// here, and why an import gave no result. What the transfer brought is the other device's text:
// inside a `<bdi>`, never in a log or an error.

import { Button } from "@uwusuite/design";
import { useState } from "react";
import type { TransferPreview } from "@/backend/types";
import { useT } from "@/i18n";
import { useSettings, type QuietHours } from "@/state/settings";
import { AsciiDomain, ReceivedMailboxes } from "./ReceivedMailboxes";
import { weakenedProtections, type SettingsChoice, type Weakening } from "./receivedSettings";
import type { ImportFailure } from "./useTransferReceive";

export const WARNING = "rounded-2xl bg-warning-tint px-4 py-3 text-[13px] text-warning-ink";
export const ALERT = "rounded-2xl bg-danger-tint px-4 py-3 text-[13px] text-danger-ink";
export const SCREEN = "flex flex-col gap-3 px-6 pt-2 pb-5 phone:px-4";

/** Monday first; 0 is Sunday. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];

/** The times and days of the quiet hours a transfer brings. */
function QuietTimes({ hours: { from, to, days } }: { hours: QuietHours }) {
  const { t, i18n } = useT();
  const dayName = (day: number) =>
    // 4 January 2026 was a Sunday.
    new Date(2026, 0, 4 + day).toLocaleDateString(i18n.language, { weekday: "short" });
  return (
    <li>
      <bdi className="font-semibold">
        {from}–{to}
      </bdi>
      {from === to && ` (${t("transfer.preview.allDay")})`}
      {" · "}
      {WEEK.filter((day) => days.includes(day))
        .map(dayName)
        .join(", ")}
    </li>
  );
}

/** One thing the settings would lower or hide, with everything it concerns. */
function Weakens({ weakening: { setting, entries, folders = [], quietHours } }: { weakening: Weakening }) {
  const { t } = useT();
  return (
    <li>
      {t(`transfer.preview.weakens.${setting}`)}
      <ul>
        {entries.map((entry) => (
          <li key={entry} className="break-all">
            <bdi className="font-semibold">{entry}</bdi>
            <AsciiDomain address={entry} />
          </li>
        ))}
        {folders.map(({ account, folder }) => (
          <li key={`${account}\n${folder}`} className="break-all">
            <bdi className="font-semibold">{folder}</bdi> · <bdi>{account}</bdi>
            <AsciiDomain address={account} />
          </li>
        ))}
        {quietHours && <QuietTimes hours={quietHours} />}
      </ul>
    </li>
  );
}

/** A box of the preview with its text. */
function Choice({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-3">
      <input
        type="checkbox"
        className="mt-0.5 size-4 shrink-0 accent-pink"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="font-semibold">{label}</span>
    </label>
  );
}

interface SettingsProps {
  weakened: Weakening[];
  apply: boolean;
  weaker: boolean;
  disabled: boolean;
  onApply: (apply: boolean) => void;
  onWeaker: (weaker: boolean) => void;
}

/**
 * Whether the transfer's settings are applied, and whether also what they would lower or hide here,
 * which is named in full and stays unchecked until the person checks it.
 */
function SettingsChoices({ weakened, apply, weaker, disabled, onApply, onWeaker }: SettingsProps) {
  const { t } = useT();
  return (
    <section className="flex flex-col gap-2 text-[13px]">
      <Choice label={t("transfer.preview.settingsAfter")} checked={apply} disabled={disabled} onChange={onApply} />
      {apply && weakened.length > 0 && (
        <div className={`${WARNING} flex flex-col gap-2`}>
          <p className="font-semibold">{t("transfer.preview.weakened")}</p>
          <ul className="list-disc pl-4">
            {weakened.map((weakening) => (
              <Weakens key={weakening.setting} weakening={weakening} />
            ))}
          </ul>
          <Choice label={t("transfer.preview.applyWeaker")} checked={weaker} disabled={disabled} onChange={onWeaker} />
          <p>{t("transfer.preview.weakerHint")}</p>
        </div>
      )}
    </section>
  );
}

interface Props {
  preview: TransferPreview;
  busy: boolean;
  importFailure: ImportFailure | null;
  /** Gets the positions of the chosen mailboxes, maybe none, and what to do with the settings. */
  onImport: (chosen: number[], settings: SettingsChoice) => void;
  onStartOver: () => void;
}

/** Mount it with the transfer's number as its key: the choice belongs to one transfer. */
export function ReceivedPreview({ preview, busy, importFailure, onImport, onStartOver }: Props) {
  const { t } = useT();
  const [unchecked, setUnchecked] = useState<number[]>([]);
  // The settings come along unless the person says no; what lowers or hides only if they say yes.
  const [applySettings, setApplySettings] = useState(true);
  const [applyWeaker, setApplyWeaker] = useState(false);
  // All settings, so the list follows every change on this device.
  const settings = useSettings();
  const weakened = weakenedProtections(preview.settings, settings, preview.accounts);
  // "all" only while there is a list the person could read.
  const settingsChoice: SettingsChoice = !applySettings ? "none" : applyWeaker && weakened.length > 0 ? "all" : "safe";
  // After these the transfer can't be imported anymore.
  const over = importFailure === "closed" || importFailure === "failed";
  const chosen = preview.accounts.flatMap(({ state }, index) =>
    state === "new" && !unchecked.includes(index) ? [index] : [],
  );
  // A password may go further than the servers listed, on their domains: in the calendar and address
  // book search, and for pictures when the mailbox is on a UwUMail server (`password_hosts` and
  // `picture_server_for` in uwumail-core).
  const passwordUsed = preview.accounts.some(
    ({ auth, state }) => auth === "password" && (state === "new" || state === "needsSignIn"),
  );
  return (
    <div className={SCREEN}>
      <ReceivedMailboxes
        accounts={preview.accounts}
        unchecked={unchecked}
        disabled={busy || over}
        onCheck={(index, checked) =>
          setUnchecked((current) => (checked ? current.filter((each) => each !== index) : [...current, index]))
        }
      />
      {passwordUsed && <p className="text-[13px] text-muted">{t("transfer.preview.otherAddresses")}</p>}
      <SettingsChoices
        weakened={weakened}
        apply={applySettings}
        weaker={applyWeaker}
        disabled={busy || over}
        onApply={setApplySettings}
        onWeaker={setApplyWeaker}
      />
      <p className="text-[13px] text-muted">{t("transfer.preview.notIncluded")}</p>
      <p className="text-[13px] text-muted">{t("transfer.changePasswords")}</p>
      {importFailure !== null && (
        <p role="alert" className={ALERT}>
          {t(`transfer.preview.failure.${importFailure}`)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {over ? (
          <Button variant="primary" disabled={busy} onClick={onStartOver}>
            {t("transfer.preview.scanAgain")}
          </Button>
        ) : (
          <>
            <Button variant="primary" disabled={busy} onClick={() => onImport(chosen, settingsChoice)}>
              {t("transfer.preview.import")}
            </Button>
            <Button disabled={busy} onClick={onStartOver}>
              {t("transfer.receive.startOver")}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
