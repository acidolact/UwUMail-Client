// The screen "Move to another device": what comes along, then the transfer as QR codes and its
// one-time code. When any of it is on the page is decided in useTransferShow.

import { Button, ICONS, Toggle } from "@uwusuite/design";
import { useEffect, useState } from "react";
import { TransferError } from "@/backend/backend";
import type { QrImage, TransferNote, TransferView } from "@/backend/types";
import { Dialog } from "@/components/ui/Dialog";
import { useT } from "@/i18n";
import { useBackLayer } from "@/lib/backStack";
import { Row } from "../settings/Row";
import { useTransferShow } from "./useTransferShow";

/**
 * Switches moving to another device on or off. Showing is offered everywhere, receiving only in the
 * Android app (TransferReceiveWindow). Every way to either window is behind this.
 */
export const TRANSFER_ENABLED: boolean = true;

/** How long one QR code shows before the next one takes its place. */
export const CODE_MS = 1000;

/** Light squares around a QR code on every side; scanners need them. */
const QUIET = 4;

const WARNING = "rounded-2xl bg-warning-tint px-4 py-3 text-[13px] text-warning-ink";

/** One QR code, black on white in every theme, its squares not smoothed. */
function QrSquares({ image, label }: { image: QrImage; label: string }) {
  const side = image.size + 2 * QUIET;
  const dark = image.rows
    .flatMap((row, y) => [...row].map((square, x) => (square === "1" ? `M${x + QUIET} ${y + QUIET}h1v1h-1z` : "")))
    .join("");
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${side} ${side}`}
      shapeRendering="crispEdges"
      className="aspect-square w-full max-w-[min(420px,60svh)] self-center"
    >
      <rect width={side} height={side} fill="#ffffff" />
      <path d={dark} fill="#000000" />
    </svg>
  );
}

/** The QR codes one after the other, round and round. */
function Codes({ codes }: { codes: QrImage[] }) {
  const { t } = useT();
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setIndex((current) => (current + 1) % codes.length), CODE_MS);
    return () => clearInterval(timer);
  }, [codes.length]);
  const label = t("transfer.qr", { current: index + 1, total: codes.length });
  return (
    <>
      <QrSquares image={codes[index]!} label={label} />
      <p className="text-center text-[13px] font-semibold">{label}</p>
      <p className="text-center text-[13px] text-muted">{t("transfer.scanHint")}</p>
    </>
  );
}

/** What stays on this device. Names and addresses are other people's text: each in a `<bdi>`. */
function Notes({ notes }: { notes: TransferNote[] }) {
  const { t } = useT();
  if (notes.length === 0) return null;
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-sm font-semibold">{t("transfer.stays")}</h3>
      <ul className="flex flex-col gap-1.5">
        {notes.map((note, index) => (
          <li key={index} className="rounded-xl border border-hairline px-3 py-2 text-[13px]">
            <p className="break-all">
              {t(`transfer.item.${note.item}`)}: <bdi className="font-semibold">{note.name}</bdi>
            </p>
            <p className="text-muted">{t(`transfer.reason.${note.reason}`)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A transfer on screen: its QR codes or, after a press of a button, its one-time code. Never both. */
function Shown({ view, onDone }: { view: TransferView; onDone: () => void }) {
  const { t } = useT();
  // Mounted only while something shows, so the next transfer starts with the QR codes again.
  const [codeOpen, setCodeOpen] = useState(false);
  return (
    <>
      {codeOpen ? (
        <div className="flex flex-col items-center gap-2 py-8 text-center">
          <p dir="ltr" className="font-mono text-[22px] font-bold break-all">
            {view.code}
          </p>
          <p className="text-[13px] text-muted">{t("transfer.codeHint")}</p>
        </div>
      ) : (
        <Codes codes={view.codes} />
      )}
      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="primary" onClick={() => setCodeOpen(!codeOpen)}>
          {t(codeOpen ? "transfer.showCodes" : "transfer.showCode")}
        </Button>
        <Button onClick={onDone}>{t("transfer.done")}</Button>
      </div>
      <p role="note" className={WARNING}>
        {t("transfer.changePasswords")}
      </p>
      {!view.screenProtected && (
        <p role="note" className={WARNING}>
          {t("transfer.unprotected")}
        </p>
      )}
      <Notes notes={view.notes} />
    </>
  );
}

/**
 * The content of the transfer window. Mount it only while that window is open: unmounting it takes
 * down what shows.
 */
export function TransferScreen() {
  const { t } = useT();
  const { view, failure, busy, notice, show, stop } = useTransferShow();
  const [passwords, setPasswords] = useState(true);
  const [signatures, setSignatures] = useState(true);
  const [templates, setTemplates] = useState(true);
  const tooBig = failure instanceof TransferError && failure.kind === "tooBig";

  return (
    <div className="flex flex-col gap-3 px-6 pt-2 pb-5 phone:px-4">
      {view ? (
        <Shown view={view} onDone={stop} />
      ) : (
        <>
          <p className="text-[13px] text-muted">{t("transfer.intro")}</p>
          {notice && (
            <p role="status" className={WARNING}>
              {t(`transfer.${notice}`)}
            </p>
          )}
          {failure !== null && (
            <p role="alert" className="rounded-2xl bg-danger-tint px-4 py-3 text-[13px] text-danger-ink">
              {t(tooBig ? "transfer.tooBig" : "transfer.failed")}
            </p>
          )}
          <Toggle
            checked={passwords}
            onChange={setPasswords}
            label={t("transfer.passwords")}
            description={t("transfer.passwordsDesc")}
          />
          <Toggle checked={signatures} onChange={setSignatures} label={t("transfer.signatures")} />
          <Toggle checked={templates} onChange={setTemplates} label={t("transfer.templates")} />
          <Button
            variant="primary"
            className="self-start"
            disabled={busy}
            onClick={() => void show({ passwords, signatures, templates })}
          >
            {t("transfer.show")}
          </Button>
        </>
      )}
    </div>
  );
}

/** Settings → Accounts: the way to the transfer window. Nothing at all while it is switched off. */
export function TransferEntry({ enabled = TRANSFER_ENABLED }: { enabled?: boolean }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  // On a phone, going back closes this window and leaves the settings page behind it.
  useBackLayer(open, close);
  if (!enabled) return null;

  return (
    <Row label={t("transfer.title")} description={t("transfer.desc")}>
      <Button icon={ICONS.qrCode} className="self-start" onClick={() => setOpen(true)}>
        {t("transfer.open")}
      </Button>
      <Dialog open={open} onClose={close} backLayer={false} title={t("transfer.title")} width="md">
        <TransferScreen />
      </Dialog>
    </Row>
  );
}
