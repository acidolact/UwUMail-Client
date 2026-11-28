// The preview of a received transfer, where the person confirms its import: the mailboxes with their
// servers, the protections its settings would lower here, and why an import gave no result. What the
// transfer brought is the other device's text: inside a `<bdi>`, never in a log or an error.

import { Button } from "@uwusuite/design";
import { useState } from "react";
import type { TransferPreview } from "@/backend/types";
import { useT } from "@/i18n";
import { useSettings } from "@/state/settings";
import { AsciiDomain, ReceivedMailboxes } from "./ReceivedMailboxes";
import { weakenedProtections } from "./receivedSettings";
import type { ImportFailure } from "./useTransferReceive";

export const WARNING = "rounded-2xl bg-warning-tint px-4 py-3 text-[13px] text-warning-ink";
export const ALERT = "rounded-2xl bg-danger-tint px-4 py-3 text-[13px] text-danger-ink";
export const SCREEN = "flex flex-col gap-3 px-6 pt-2 pb-5 phone:px-4";

/** What the transfer's settings do here: when they apply and which protections they would lower. */
function SettingsNotice({ received }: { received: unknown }) {
  const { t } = useT();
  // All settings, so the list follows every change on this device.
  const settings = useSettings();
  const weakened = weakenedProtections(received, settings);
  return (
    <section className="flex flex-col gap-1.5">
      <p className="text-[13px] text-muted">{t("transfer.preview.settingsAfter")}</p>
      {weakened.length > 0 && (
        <div className={WARNING}>
          <p className="font-semibold">{t("transfer.preview.weakened")}</p>
          <ul className="list-disc pl-4">
            {weakened.map(({ setting, entries }) => (
              <li key={setting}>
                {t(`transfer.preview.weakens.${setting}`)}
                <ul>
                  {entries.map((entry) => (
                    <li key={entry} className="break-all">
                      <bdi className="font-semibold">{entry}</bdi>
                      <AsciiDomain address={entry} />
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

interface Props {
  preview: TransferPreview;
  busy: boolean;
  importFailure: ImportFailure | null;
  /** Gets the positions of the chosen mailboxes, maybe none. */
  onImport: (chosen: number[]) => void;
  onStartOver: () => void;
}

/** Mount it with the transfer's number as its key: the choice belongs to one transfer. */
export function ReceivedPreview({ preview, busy, importFailure, onImport, onStartOver }: Props) {
  const { t } = useT();
  const [unchecked, setUnchecked] = useState<number[]>([]);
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
      <SettingsNotice received={preview.settings} />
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
            <Button variant="primary" disabled={busy} onClick={() => onImport(chosen)}>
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
