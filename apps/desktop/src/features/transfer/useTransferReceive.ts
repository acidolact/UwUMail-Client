// Receiving a settings transfer on this phone: scanning its QR codes, typing the one-time code, then
// importing what the preview shows. The code opens the transfer with its passwords, and the preview
// and the import's result are other people's text, so they live only in the state of the component
// that asked for them: no store, no query cache, no log. Only checked settings are applied, and only
// as far as the person chose.

import { useCallback, useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { backend, BackendError, TransferError } from "@/backend/backend";
import { scanTransfer, type ScanOutcome, type ScanProgress } from "@/backend/scanner";
import type { TransferImport, TransferPreview } from "@/backend/types";
import { useBackLayer } from "@/lib/backStack";
import { isLocked, useLocked } from "@/state/lock";
import { applyReceivedSettings, type SettingsChoice } from "./receivedSettings";

/**
 * Why scanning ended without every code: no permission for the camera, no scanner on this device,
 * a camera that failed, or the app lock coming up.
 */
export type ScanEnd = "denied" | "unavailable" | "camera" | "locked";

/** Failures of `transferOpen` after which the code can simply be typed again. */
export const TYPE_AGAIN: readonly string[] = ["mistypedCode", "wrongCode"];

/**
 * Why there is no result of an import: `senders`, the sender addresses here couldn't be read, so
 * nothing was imported and it can be tried again; `closed`, the transfer isn't open anymore and has
 * to be scanned again; `failed`, the import broke off, maybe after adding some mailboxes. After the
 * last two the transfer can't be imported anymore.
 */
export type ImportFailure = "senders" | "closed" | "failed";

/** What an import left behind. */
export interface Imported {
  result: TransferImport;
  /** The addresses this device could send from just before the import. */
  sendersBefore: string[];
}

interface Receive {
  scanning: boolean;
  /** Every QR code is there: the one-time code can be typed. */
  complete: boolean;
  progress: ScanProgress | null;
  /** Why the last QR code wasn't taken: a `TransferError.kind`, or "failed". */
  rejected: string | null;
  ended: ScanEnd | null;
  /** The one-time code as typed. */
  code: string;
  /** Why the code didn't open the transfer: a `TransferError.kind`, or "failed". */
  openFailure: string | null;
  preview: TransferPreview | null;
  /** The round the preview was opened in: an import asked for from an earlier one does nothing. */
  openedIn: number;
  importFailure: ImportFailure | null;
  /** Set once the import answered; the preview stays beside it. */
  imported: Imported | null;
}

const NOTHING: Receive = {
  scanning: false,
  complete: false,
  progress: null,
  rejected: null,
  ended: null,
  code: "",
  openFailure: null,
  preview: null,
  openedIn: 0,
  importFailure: null,
  imported: null,
};

/**
 * Scans and engine calls still on their way. Shared by every screen, also one opened again
 * meanwhile: nothing new starts until there is none, so a late "forget" never hits a newer transfer.
 */
export const useReceiveStatus = create(() => ({ pending: 0 }));

const begin = () => useReceiveStatus.setState(({ pending }) => ({ pending: pending + 1 }));
const finish = () => useReceiveStatus.setState(({ pending }) => ({ pending: pending - 1 }));
const waiting = () => useReceiveStatus.getState().pending > 0;

/** Makes the engine forget the scanned codes and the opened transfer. */
async function forget() {
  begin();
  try {
    await backend().transferCancel();
  } catch {
    // The next screen asks again; this page can't do more about it.
  } finally {
    finish();
  }
}

/** The text of any other failure stays unread: only the kind goes on. */
const kindOf = (error: unknown) => (error instanceof TransferError ? error.kind : "failed");

/**
 * Applies a transfer's settings after its import, as far as `choice` says. A failure, such as a
 * full storage that refuses to write them, doesn't undo the import: it isn't reported and nothing
 * is logged. What the page took over before the write failed holds until it is closed.
 */
function keepSettings({ settings, accounts }: TransferPreview, choice: SettingsChoice) {
  try {
    applyReceivedSettings(settings, choice, accounts);
  } catch {
    // The result of the import counts.
  }
}

/**
 * The reception of one screen. Use it in a component that is mounted only while the transfer screens
 * are open: unmounting it is leaving them.
 */
export function useTransferReceive() {
  const [state, setState] = useState(NOTHING);
  const change = useCallback((changes: Partial<Receive>) => setState((current) => ({ ...current, ...changes })), []);
  const busy = useReceiveStatus((status) => status.pending > 0);
  const locked = useLocked();
  /** Goes up when a transfer is given up: answers asked for before that are thrown away. */
  const round = useRef(0);
  /** Stops the latest scan. */
  const scanner = useRef<AbortController | null>(null);
  /** The engine was asked to import this transfer: it can't be asked again. */
  const spent = useRef(false);

  /** Gives the transfer up: stops the camera and makes the engine forget everything. */
  const drop = useCallback(() => {
    round.current += 1;
    spent.current = false;
    scanner.current?.abort();
    void forget();
  }, []);

  useEffect(() => {
    // Whatever an earlier screen or page left behind goes first.
    void forget();
    return drop;
  }, [drop]);

  /** Cancels or starts over. */
  const reset = useCallback(() => {
    drop();
    setState(NOTHING);
  }, [drop]);

  // Going back while the camera is on gives the transfer up.
  useBackLayer(state.scanning, reset);

  // Under the app lock the screen stays mounted; the camera mustn't go on behind it. What was
  // scanned and opened the engine forgets meanwhile (AppLock): the screen still shows how far it
  // got, and the next step answers that it has to be scanned again. A hidden page alone stops nothing.
  useEffect(() => {
    if (locked) scanner.current?.abort();
  }, [locked]);

  const scan = useCallback(async () => {
    if (state.complete || waiting() || isLocked()) return;
    const mine = round.current;
    const controller = new AbortController();
    scanner.current = controller;
    begin();
    change({ scanning: true, rejected: null, ended: null });
    let outcome: ScanOutcome | "camera";
    try {
      outcome = await scanTransfer({
        addFrame: (frame) => backend().transferAddFrame(frame),
        signal: controller.signal,
        onProgress: (progress) => change({ progress, rejected: null }),
        onRejected: (error) => change({ rejected: kindOf(error) }),
      });
    } catch {
      outcome = "camera";
    }
    if (round.current !== mine) {
      // A QR code can have reached the engine after it was told to forget.
      void forget();
    } else if (outcome === "complete") {
      change({ scanning: false, complete: true, rejected: null });
    } else {
      // Without a new round only the app lock stops a scan.
      change({ scanning: false, ended: outcome === "cancelled" ? "locked" : outcome });
    }
    finish();
  }, [state.complete, change]);

  const setCode = useCallback((code: string) => change({ code }), [change]);

  const open = useCallback(async () => {
    const { complete, preview, code } = state;
    if (!complete || preview || !code.trim() || waiting()) return;
    const mine = round.current;
    begin();
    change({ openFailure: null });
    try {
      const opened = await backend().transferOpen(code);
      if (round.current === mine) change({ preview: opened, openedIn: mine, code: "" });
    } catch (error) {
      if (round.current !== mine) return;
      const kind = kindOf(error);
      change(TYPE_AGAIN.includes(kind) ? { openFailure: kind } : { openFailure: kind, code: "" });
    } finally {
      // The answer came after the transfer was given up: the engine may have opened it.
      if (round.current !== mine) void forget();
      finish();
    }
  }, [state, change]);

  /**
   * Imports the mailboxes of the preview at the positions in `chosen`, also none of them: the
   * signatures only come with the answer. Works once. The preview's settings are applied only after
   * the engine answered, as far as `settings` says; without it nothing that weakens a protection.
   */
  const importChosen = useCallback(
    async (chosen: number[], settings: SettingsChoice = "safe") => {
      const { preview, openedIn } = state;
      const mine = round.current;
      // The refs also stop a call through a reference taken before the answer or before starting over.
      if (!preview || openedIn !== mine || spent.current || waiting()) return;
      begin();
      change({ importFailure: null });
      try {
        const sendersBefore = (await backend().listIdentities()).map((identity) => identity.email);
        // Given up meanwhile: nothing gets imported.
        if (round.current !== mine) return;
        spent.current = true;
        const result = await backend().transferImport(preview.number, chosen);
        if (round.current !== mine) return;
        change({ imported: { result, sendersBefore } });
        keepSettings(preview, settings);
      } catch (error) {
        if (round.current !== mine) return;
        // A closed transfer isn't a `TransferError`; only its code is read.
        const closed = error instanceof BackendError && error.code === "not_found";
        change({ importFailure: !spent.current ? "senders" : closed ? "closed" : "failed" });
      } finally {
        if (round.current !== mine) void forget();
        finish();
      }
    },
    [state, change],
  );

  return { ...state, busy, scan, setCode, open, importChosen, reset };
}
