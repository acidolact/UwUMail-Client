// Showing a settings transfer on this device: when its QR codes and its one-time code are on this
// page, and when they are gone again. Together they give the mailbox passwords, so the answer lives
// only in the state of the component that asked for it: no store, no query cache, no log.

import { useCallback, useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { backend } from "@/backend/backend";
import type { TransferChoice, TransferView } from "@/backend/types";
import { whilePrompting } from "@/state/lock";
import { useSettings } from "@/state/settings";

/** How long a transfer shows before it is gone. */
export const SHOW_MS = 5 * 60_000;

export interface TransferOptions extends TransferChoice {
  /** Off when everything together is too much for QR codes. */
  templates: boolean;
}

/** Why there is nothing to see although someone asked to; the screen says so. */
export type TransferNotice = "interrupted" | "expired";

interface Status {
  /** A transfer is being asked for or taken down; no other one starts meanwhile. */
  busy: boolean;
  notice: TransferNotice | null;
}

/** Shared by every screen, also one opened again while an earlier call is on its way. */
export const useTransferStatus = create<Status>(() => ({ busy: false, notice: null }));

/** The app's settings as it keeps them; the engine picks the ones that travel. */
export function transferSettings(templates: boolean): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(useSettings.getState()).filter(
      ([key, value]) => typeof value !== "function" && (templates || key !== "templates"),
    ),
  );
}

/** Lets the window back into screenshots. No new transfer starts until that is through. */
async function hideTransfer() {
  useTransferStatus.setState({ busy: true });
  try {
    await backend().transferHide();
  } catch {
    // The window stays out of screenshots then; this page can't do more about it.
  } finally {
    useTransferStatus.setState({ busy: false });
  }
}

/**
 * The transfer of one screen. Use it in a component that is mounted only while that screen is open:
 * unmounting it is closing the screen.
 */
export function useTransferShow() {
  const [view, setView] = useState<TransferView | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const busy = useTransferStatus((status) => status.busy);
  const notice = useTransferStatus((status) => status.notice);
  const open = useRef(false);
  /** When what shows now arrived; null while nothing shows. */
  const shownAt = useRef<number | null>(null);

  /** Takes down what shows. Does nothing while an answer is still on its way. */
  const end = useCallback((why: TransferNotice | null) => {
    if (shownAt.current === null) return;
    shownAt.current = null;
    setView(null);
    useTransferStatus.setState({ notice: why });
    void hideTransfer();
  }, []);

  useEffect(() => {
    open.current = true;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") end("interrupted");
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      open.current = false;
      end(null);
      // What this screen said isn't said again on the next one.
      useTransferStatus.setState({ notice: null });
    };
  }, [end]);

  useEffect(() => {
    if (!view) return;
    // By the clock, not by counting: timers slow down in the background.
    const timer = setInterval(() => {
      if (shownAt.current !== null && Date.now() - shownAt.current >= SHOW_MS) end("expired");
    }, 1000);
    return () => clearInterval(timer);
  }, [view, end]);

  const show = useCallback(async ({ passwords, signatures, templates }: TransferOptions) => {
    if (shownAt.current !== null || useTransferStatus.getState().busy) return;
    useTransferStatus.setState({ busy: true, notice: null });
    setFailure(null);
    let answer: TransferView | null;
    try {
      // The phone's unlock screen hides UwUMail; the app lock mustn't take that for leaving.
      answer = await whilePrompting(
        () => backend().transferShow({ passwords, signatures }, transferSettings(templates)),
        (given) => given !== null,
      );
    } catch (error) {
      useTransferStatus.setState({ busy: false });
      if (open.current) setFailure(error);
      return;
    }
    if (answer && (!open.current || document.visibilityState !== "visible")) {
      // Nobody is looking: thrown away, and the window is let go again.
      useTransferStatus.setState({ notice: "interrupted" });
      await hideTransfer();
      return;
    }
    if (answer) {
      shownAt.current = Date.now();
      setView(answer);
    }
    useTransferStatus.setState({ busy: false });
  }, []);

  /** Takes down what shows, because the person is done with it. */
  const stop = useCallback(() => end(null), [end]);

  return { view, failure, busy, notice, show, stop };
}
