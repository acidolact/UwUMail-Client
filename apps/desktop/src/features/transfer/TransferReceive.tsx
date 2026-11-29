// Receiving a settings transfer on this phone: scanning its QR codes, typing the one-time code, then
// confirming the import of what the preview shows. What happens when is decided in
// useTransferReceive; this file only shows it. The texts are picked by the kind of a failure, never
// taken from its message.

import { Button, Field, ICONS, TextInput } from "@uwusuite/design";
import { useLayoutEffect, type ReactNode } from "react";
import { openCameraSettings } from "@/backend/scanner";
import type { TransferPreview } from "@/backend/types";
import { useT } from "@/i18n";
import { useLocked } from "@/state/lock";
import { ALERT, ReceivedPreview, SCREEN, WARNING } from "./ReceivedPreview";
import { TYPE_AGAIN, useTransferReceive, type Imported } from "./useTransferReceive";

/** On `<html>` while the camera shows behind the page; app.css then paints only the scan view. */
export const SEE_THROUGH = "uwu-see-through";

/** The reasons a QR code isn't taken that have a text of their own. */
const REJECTED: readonly string[] = ["notTransfer", "unknownVersion", "damaged", "otherTransfer"];

/** What an import left behind, with the preview it came from. */
export type ImportDone = Imported & { preview: TransferPreview };

type Reception = ReturnType<typeof useTransferReceive>;

/** Makes the page see-through while `on`, and solid again however that ends. */
function useSeeThrough(on: boolean) {
  useLayoutEffect(() => {
    if (!on) return;
    const root = document.documentElement;
    root.classList.add(SEE_THROUGH);
    return () => root.classList.remove(SEE_THROUGH);
  }, [on]);
}

function StartOver({ onClick }: { onClick: () => void }) {
  const { t } = useT();
  return (
    <Button className="self-start" onClick={onClick}>
      {t("transfer.receive.startOver")}
    </Button>
  );
}

/** Over the camera: how far scanning got and the way out. The rest of the screen stays clear. */
function Scanning({ progress, rejected, reset }: Reception) {
  const { t } = useT();
  return (
    <div className="uwu-scan-view fixed inset-0 z-50 flex flex-col justify-end">
      <div className="flex max-h-[60%] flex-col gap-3 overflow-y-auto rounded-t-3xl bg-surface px-4 pt-4 pb-[calc(16px+env(safe-area-inset-bottom))] text-ink">
        <p role="status" className="text-center text-[13px] font-semibold">
          {progress
            ? t("transfer.receive.progress", { received: progress.received, total: progress.total })
            : t("transfer.receive.aim")}
        </p>
        {!progress && <p className="text-center text-[13px] text-muted">{t("transfer.receive.firstScan")}</p>}
        {rejected !== null && (
          <p role="alert" className={WARNING}>
            {t(`transfer.receive.rejected.${REJECTED.includes(rejected) ? rejected : "other"}`)}
          </p>
        )}
        <div className="flex flex-wrap justify-center gap-2">
          {rejected === "otherTransfer" && <StartOver onClick={reset} />}
          <Button variant="primary" onClick={reset}>
            {t("transfer.receive.cancel")}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Before scanning, also again after a scan that ended without every code. */
function Start({ progress, ended, busy, scan, reset }: Reception) {
  const { t } = useT();
  return (
    <div className={SCREEN}>
      <p className="text-[13px] text-muted">{t("transfer.receive.intro")}</p>
      <p className="text-[13px] text-muted">{t("transfer.receive.firstScan")}</p>
      {ended && (
        <p role="alert" className={ALERT}>
          {t(`transfer.receive.ended.${ended}`)}
        </p>
      )}
      {ended === "denied" && (
        <Button className="self-start" onClick={() => void openCameraSettings().catch(() => undefined)}>
          {t("transfer.receive.cameraSettings")}
        </Button>
      )}
      {progress && (
        <p className="text-[13px] font-semibold">
          {t("transfer.receive.progress", { received: progress.received, total: progress.total })}
        </p>
      )}
      <Button variant="primary" icon={ICONS.qrCode} className="self-start" disabled={busy} onClick={() => void scan()}>
        {t("transfer.receive.scan")}
      </Button>
      {progress && <StartOver onClick={reset} />}
    </div>
  );
}

/** Every QR code is there: the one-time code opens the transfer. */
function CodeEntry({ code, openFailure, busy, setCode, open, reset }: Reception) {
  const { t } = useT();
  const failure =
    openFailure === null ? null : TYPE_AGAIN.includes(openFailure) ? openFailure : ("openFailed" as const);
  return (
    <form
      className={SCREEN}
      onSubmit={(event) => {
        event.preventDefault();
        void open();
      }}
    >
      <p className="text-[13px] text-muted">{t("transfer.receive.complete")}</p>
      <Field label={t("transfer.receive.codeLabel")} error={failure && t(`transfer.receive.${failure}`)}>
        {(id) => (
          <TextInput
            id={id}
            dir="ltr"
            className="font-mono"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="characters"
            spellCheck={false}
          />
        )}
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={busy || !code.trim()}>
          {t("transfer.receive.open")}
        </Button>
        <StartOver onClick={reset} />
      </div>
    </form>
  );
}

/**
 * The content of the reception window. Mount it only while that window is open: unmounting it
 * forgets the transfer. Never take it down for the app lock: the screen stays under it, but the lock
 * has the engine forget what was scanned and opened (AppLock), so the next step asks to scan again.
 * `renderResult` shows what the import left behind.
 */
export function TransferReceive({ renderResult }: { renderResult: (done: ImportDone) => ReactNode }) {
  const reception = useTransferReceive();
  const locked = useLocked();
  const { scanning, complete, preview, imported, reset } = reception;
  // The lock's cover has to stay solid, also while a stopped scan hasn't answered yet.
  useSeeThrough(scanning && !locked);

  if (preview) {
    // No "start over" under the result: one press would throw it away.
    if (imported) return <div className={SCREEN}>{renderResult({ preview, ...imported })}</div>;
    return (
      <ReceivedPreview
        key={preview.number}
        preview={preview}
        busy={reception.busy}
        importFailure={reception.importFailure}
        // Always the function of this render: a kept one would belong to an earlier transfer.
        onImport={(chosen, settings) => void reception.importChosen(chosen, settings)}
        onStartOver={reset}
      />
    );
  }
  if (scanning) return <Scanning {...reception} />;
  if (complete) return <CodeEntry {...reception} />;
  return <Start {...reception} />;
}
