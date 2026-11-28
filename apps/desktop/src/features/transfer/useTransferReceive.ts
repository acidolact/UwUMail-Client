// Receiving a settings transfer on this phone up to its preview: scanning its QR codes, then typing
// the one-time code. The code opens the transfer with its passwords and the preview is other people's
// text, so both live only in the state of the component that asked for them: no store, no query
// cache, no log.

import { useCallback, useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { backend, TransferError } from "@/backend/backend";
import { scanTransfer, type ScanOutcome, type ScanProgress } from "@/backend/scanner";
import type { TransferPreview } from "@/backend/types";
import { useBackLayer } from "@/lib/backStack";
import { isLocked, useLocked } from "@/state/lock";

/**
 * Why scanning ended without every code: no permission for the camera, no scanner on this device,
 * a camera that failed, or the app lock coming up.
 */
export type ScanEnd = "denied" | "unavailable" | "camera" | "locked";

/** Failures of `transferOpen` after which the code can simply be typed again. */
export const TYPE_AGAIN: readonly string[] = ["mistypedCode", "wrongCode"];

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

  /** Gives the transfer up: stops the camera and makes the engine forget everything. */
  const drop = useCallback(() => {
    round.current += 1;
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

  // Under the app lock the screen stays mounted; the camera mustn't go on behind it. What is
  // scanned already stays. A hidden page alone stops nothing.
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
      if (round.current === mine) change({ preview: opened, code: "" });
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

  return { ...state, busy, scan, setCode, open, reset };
}
