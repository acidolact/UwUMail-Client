import { act, cleanup, renderHook } from "@testing-library/react";
import { createElement, StrictMode, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BackendError, TransferError, type Backend } from "@/backend/backend";
import { demoImport, demoPreview } from "@/backend/demo-transfer";
import type { ScanOutcome, TransferScan } from "@/backend/scanner";
import type { Identity, TransferImport, TransferPreview } from "@/backend/types";
import { useAppLock } from "@/state/lock";
import { useSettings } from "@/state/settings";
import { useReceiveStatus, useTransferReceive } from "./useTransferReceive";

const transferAddFrame = vi.fn<Backend["transferAddFrame"]>();
const transferOpen = vi.fn<Backend["transferOpen"]>();
const transferCancel = vi.fn<Backend["transferCancel"]>();
const transferImport = vi.fn<Backend["transferImport"]>();
const listIdentities = vi.fn<Backend["listIdentities"]>();

vi.mock("@/backend/backend", async (original) => ({
  ...(await original<typeof import("@/backend/backend")>()),
  backend: () => ({ transferAddFrame, transferOpen, transferCancel, transferImport, listIdentities }),
}));

const scanTransfer = vi.fn<(scan: TransferScan) => Promise<ScanOutcome>>();

vi.mock("@/backend/scanner", () => ({ scanTransfer: (scan: TransferScan) => scanTransfer(scan) }));

/** The layer the hook puts on Android's back stack. */
const back = vi.hoisted(() => ({ open: false, close: () => {} }));

vi.mock("@/lib/backStack", () => ({
  useBackLayer: (open: boolean, close: () => void) => {
    back.open = open;
    back.close = close;
  },
}));

/** The app lock only counts in a phone app. */
vi.mock("@/backend/mobile", async (original) => ({
  ...(await original<typeof import("@/backend/mobile")>()),
  nativeMobile: true,
}));

const CODE = "TEST-CODE-ABCD-1234";

/** A promise the test settles when it wants to. */
function later<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

/** Lets everything that is already settled run through. */
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const run = (step: () => unknown) => act(async () => void step());

/** An opened screen, its first "forget" through. */
async function entered() {
  const opened = renderHook(() => useTransferReceive());
  await settle();
  return opened;
}
type Screen = Awaited<ReturnType<typeof entered>>;

/** Starts a scan that stays open until the test ends it. */
async function scanning(screen: Screen) {
  const camera = later<ScanOutcome>();
  scanTransfer.mockReturnValueOnce(camera.promise);
  await run(() => screen.result.current.scan());
  return { ...camera, call: scanTransfer.mock.lastCall![0] };
}

/** A screen with every QR code scanned and `code` typed. */
async function typed(code = CODE) {
  const screen = await entered();
  scanTransfer.mockResolvedValueOnce("complete");
  await run(() => screen.result.current.scan());
  await run(() => screen.result.current.setCode(code));
  return screen;
}

/** Presses "open" and leaves the answer open. */
async function opening(screen: Screen) {
  const answer = later<TransferPreview>();
  transferOpen.mockReturnValueOnce(answer.promise);
  await run(() => screen.result.current.open());
  return answer;
}

const cancels = () => transferCancel.mock.calls.length;

/** A sender this device has before the import. */
const SENDER: Identity = {
  id: "here",
  accountId: "here",
  email: "here@example.net",
  name: "Here",
  primary: true,
  fromServer: false,
};

/** A screen showing the preview. */
async function previewed() {
  const screen = await typed();
  await run(() => screen.result.current.open());
  return screen;
}

/** Presses "import" and leaves the engine's answer open. */
async function importing(screen: Screen) {
  const answer = later<TransferImport>();
  transferImport.mockReturnValueOnce(answer.promise);
  await run(() => screen.result.current.importChosen([0]));
  return answer;
}

describe("receiving a transfer", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    transferCancel.mockResolvedValue();
    transferAddFrame.mockResolvedValue({ received: 1, total: 2 });
    transferOpen.mockResolvedValue(demoPreview());
    useReceiveStatus.setState({ pending: 0 });
    transferImport.mockImplementation(async (_number, chosen) => demoImport(chosen));
    listIdentities.mockResolvedValue([SENDER]);
    // The demo transfer brings the dark theme.
    useSettings.setState({ appLock: false, theme: "light" });
    useAppLock.setState({ locked: false, prompting: false, leftAt: null });
    back.open = false;
  });
  afterEach(async () => {
    cleanup();
    await settle();
    vi.restoreAllMocks();
  });

  it("makes the engine forget on entering and starts nothing until that is through", async () => {
    const forgotten = later<void>();
    transferCancel.mockReturnValueOnce(forgotten.promise);
    const screen = await entered();
    expect(cancels()).toBe(1);
    expect(screen.result.current.busy).toBe(true);
    await run(() => screen.result.current.scan());
    expect(scanTransfer).not.toHaveBeenCalled();
    await run(() => forgotten.resolve());
    expect(screen.result.current.busy).toBe(false);
    await scanning(screen);
    expect(scanTransfer).toHaveBeenCalledTimes(1);
  });

  it("goes on when the engine can't be told to forget", async () => {
    transferCancel.mockRejectedValueOnce(new BackendError("internal", "no"));
    const screen = await entered();
    expect(screen.result.current.busy).toBe(false);
  });

  it("hands the QR codes to the engine, shows how far it got and asks for the code at the end", async () => {
    const screen = await entered();
    const camera = await scanning(screen);
    expect(screen.result.current.scanning).toBe(true);
    expect(await camera.call.addFrame("frame one")).toEqual({ received: 1, total: 2 });
    expect(transferAddFrame).toHaveBeenLastCalledWith("frame one");
    await run(() => camera.call.onProgress!({ received: 1, total: 2 }));
    expect(screen.result.current.progress).toEqual({ received: 1, total: 2 });
    await run(() => camera.resolve("complete"));
    expect(screen.result.current).toMatchObject({ scanning: false, complete: true, ended: null, busy: false });
    // Nothing is left to scan.
    await run(() => screen.result.current.scan());
    expect(scanTransfer).toHaveBeenCalledTimes(1);
    expect(cancels()).toBe(1);
  });

  it("never scans twice at once, also not from a screen opened again", async () => {
    const screen = await entered();
    const camera = later<ScanOutcome>();
    scanTransfer.mockReturnValueOnce(camera.promise);
    await run(() => {
      void screen.result.current.scan();
      void screen.result.current.scan();
    });
    await run(() => screen.result.current.scan());
    expect(scanTransfer).toHaveBeenCalledTimes(1);
    screen.unmount();
    const again = await entered();
    await run(() => again.result.current.scan());
    expect(scanTransfer).toHaveBeenCalledTimes(1);
    expect(again.result.current.busy).toBe(true);
    await run(() => camera.resolve("cancelled"));
    expect(again.result.current.busy).toBe(false);
    await scanning(again);
    expect(scanTransfer).toHaveBeenCalledTimes(2);
  });

  it("says why a QR code wasn't taken, by its kind only, until the next one is", async () => {
    const screen = await entered();
    const camera = await scanning(screen);
    await run(() => camera.call.onRejected!(new TransferError("otherTransfer")));
    expect(screen.result.current).toMatchObject({ scanning: true, rejected: "otherTransfer" });
    await run(() => camera.call.onRejected!(new BackendError("internal", "someone@example.org")));
    expect(screen.result.current.rejected).toBe("failed");
    expect(JSON.stringify(screen.result.current)).not.toContain("example.org");
    await run(() => camera.call.onProgress!({ received: 1, total: 2 }));
    expect(screen.result.current.rejected).toBeNull();
  });

  it.each(["denied", "unavailable"] as const)("says when scanning ends as %s, until the next try", async (outcome) => {
    const screen = await entered();
    const camera = await scanning(screen);
    await run(() => camera.resolve(outcome));
    expect(screen.result.current).toMatchObject({ scanning: false, complete: false, ended: outcome, busy: false });
    await scanning(screen);
    expect(screen.result.current).toMatchObject({ scanning: true, ended: null });
  });

  it("says when the camera fails", async () => {
    const screen = await entered();
    const camera = await scanning(screen);
    await run(() => camera.reject(new Error("no camera")));
    expect(screen.result.current).toMatchObject({ scanning: false, ended: "camera", busy: false });
  });

  it.each(["going back", "cancelling"])("stops and forgets everything on %s", async (way) => {
    const screen = await entered();
    expect(back.open).toBe(false);
    const camera = await scanning(screen);
    expect(back.open).toBe(true);
    await run(() => camera.call.onProgress!({ received: 1, total: 2 }));
    await run(() => (way === "going back" ? back.close() : screen.result.current.reset()));
    expect(camera.call.signal.aborted).toBe(true);
    expect(cancels()).toBe(2);
    expect(screen.result.current).toMatchObject({ scanning: false, progress: null, ended: null });
    expect(back.open).toBe(false);
    // A code that was on its way may have arrived since: forgotten once more.
    await run(() => camera.resolve("cancelled"));
    expect(cancels()).toBe(3);
    expect(screen.result.current).toMatchObject({ scanning: false, ended: null, busy: false });
  });

  it("stops and forgets everything on leaving, and once more after the scan has ended", async () => {
    const screen = await entered();
    const camera = await scanning(screen);
    screen.unmount();
    await settle();
    expect(camera.call.signal.aborted).toBe(true);
    expect(cancels()).toBe(2);
    await run(() => camera.resolve("cancelled"));
    expect(cancels()).toBe(3);
    expect(useReceiveStatus.getState().pending).toBe(0);
  });

  it("forgets on leaving after the preview too", async () => {
    const screen = await typed();
    await run(() => screen.result.current.open());
    expect(cancels()).toBe(1);
    screen.unmount();
    await settle();
    expect(cancels()).toBe(2);
  });

  it("stops the camera when the app lock comes up and keeps what is scanned", async () => {
    useSettings.setState({ appLock: true });
    const screen = await entered();
    const camera = await scanning(screen);
    await run(() => camera.call.onProgress!({ received: 1, total: 2 }));
    await run(() => useAppLock.setState({ locked: true }));
    expect(camera.call.signal.aborted).toBe(true);
    await run(() => camera.resolve("cancelled"));
    expect(screen.result.current).toMatchObject({
      scanning: false,
      ended: "locked",
      progress: { received: 1, total: 2 },
    });
    expect(cancels()).toBe(1);
    // No camera behind the lock.
    await run(() => screen.result.current.scan());
    expect(scanTransfer).toHaveBeenCalledTimes(1);
    await run(() => useAppLock.setState({ locked: false }));
    const next = await scanning(screen);
    expect(next.call.signal.aborted).toBe(false);
  });

  it("goes on while the page is only hidden", async () => {
    const screen = await entered();
    const camera = await scanning(screen);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await run(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(camera.call.signal.aborted).toBe(false);
    expect(screen.result.current.scanning).toBe(true);
    expect(cancels()).toBe(1);
  });

  it("opens only once every code is scanned and something is typed", async () => {
    const early = await entered();
    await run(() => early.result.current.setCode(CODE));
    await run(() => early.result.current.open());
    early.unmount();
    const screen = await typed("   ");
    await run(() => screen.result.current.open());
    expect(transferOpen).not.toHaveBeenCalled();
  });

  it("shows the preview and drops the typed code, storing neither", async () => {
    const screen = await typed();
    await run(() => screen.result.current.open());
    expect(transferOpen).toHaveBeenLastCalledWith(CODE);
    expect(screen.result.current).toMatchObject({ preview: demoPreview(), code: "", openFailure: null, busy: false });
    const stored = JSON.stringify({ ...localStorage, ...sessionStorage });
    expect(stored).not.toContain(CODE);
    expect(stored).not.toContain("work@example.org");
    // Opened already: a code typed now asks nothing.
    await run(() => screen.result.current.setCode(CODE));
    await run(() => screen.result.current.open());
    expect(transferOpen).toHaveBeenCalledTimes(1);
  });

  it("asks only once while the answer is on its way", async () => {
    const screen = await typed();
    transferOpen.mockReturnValue(new Promise(() => {}));
    await run(() => {
      void screen.result.current.open();
      void screen.result.current.open();
    });
    await run(() => screen.result.current.open());
    expect(transferOpen).toHaveBeenCalledTimes(1);
    expect(screen.result.current.busy).toBe(true);
  });

  it.each(["mistypedCode", "wrongCode"])("keeps the codes and the typed code after %s", async (kind) => {
    const screen = await typed();
    transferOpen.mockRejectedValueOnce(new TransferError(kind));
    await run(() => screen.result.current.open());
    expect(screen.result.current).toMatchObject({ openFailure: kind, code: CODE, complete: true, preview: null });
    expect(cancels()).toBe(1);
    await run(() => screen.result.current.open());
    expect(screen.result.current).toMatchObject({ openFailure: null, preview: demoPreview() });
  });

  it.each([
    ["a transfer error", new TransferError("damaged"), "damaged"],
    ["another failure", new BackendError("internal", "someone@example.org"), "failed"],
  ])("drops the typed code after %s and keeps its kind only", async (_, error, kind) => {
    const screen = await typed();
    transferOpen.mockRejectedValueOnce(error);
    await run(() => screen.result.current.open());
    expect(screen.result.current).toMatchObject({ openFailure: kind, code: "", preview: null, busy: false });
    expect(JSON.stringify(screen.result.current)).not.toContain("example.org");
    await run(() => screen.result.current.reset());
    expect(screen.result.current).toMatchObject({ openFailure: null, complete: false, progress: null });
    expect(cancels()).toBe(2);
  });

  it.each(["answer", "failure"])("throws away an %s that comes after leaving, and forgets again", async (late) => {
    const screen = await typed();
    const answer = await opening(screen);
    screen.unmount();
    await settle();
    expect(cancels()).toBe(2);
    const again = await entered();
    expect(cancels()).toBe(3);
    // The new screen waits, so that last "forget" can't hit what it scans.
    await run(() => again.result.current.scan());
    expect(scanTransfer).toHaveBeenCalledTimes(1);
    await run(() => (late === "answer" ? answer.resolve(demoPreview()) : answer.reject(new TransferError("damaged"))));
    expect(cancels()).toBe(4);
    expect(again.result.current).toMatchObject({ preview: null, openFailure: null, busy: false });
  });

  it.each(["answer", "failure"])("throws away an %s that comes after starting over", async (late) => {
    const screen = await typed();
    const answer = await opening(screen);
    await run(() => screen.result.current.reset());
    expect(screen.result.current).toMatchObject({ code: "", complete: false });
    await run(() => (late === "answer" ? answer.resolve(demoPreview()) : answer.reject(new TransferError("damaged"))));
    expect(screen.result.current).toMatchObject({ preview: null, openFailure: null, complete: false, busy: false });
    expect(cancels()).toBe(3);
  });

  it("notes the senders, imports the chosen mailboxes and only then applies the settings", async () => {
    const screen = await previewed();
    const answer = await importing(screen);
    expect(transferImport.mock.calls).toEqual([["demo-transfer", [0]]]);
    expect(listIdentities.mock.invocationCallOrder[0]).toBeLessThan(transferImport.mock.invocationCallOrder[0]!);
    expect(screen.result.current).toMatchObject({ busy: true, imported: null });
    expect(useSettings.getState().theme).toBe("light");
    await run(() => answer.resolve(demoImport([0])));
    expect(useSettings.getState().theme).toBe("dark");
    expect(screen.result.current).toMatchObject({
      busy: false,
      importFailure: null,
      imported: { result: demoImport([0]), sendersBefore: ["here@example.net"] },
      preview: demoPreview(),
    });
    expect(cancels()).toBe(1);
  });

  it("calls the import also with no mailbox chosen, for the signatures", async () => {
    const screen = await previewed();
    await run(() => screen.result.current.importChosen([]));
    expect(transferImport.mock.calls).toEqual([["demo-transfer", []]]);
    expect(screen.result.current.imported?.result).toEqual({ accounts: [], signatures: demoPreview().signatures });
    expect(useSettings.getState().theme).toBe("dark");
  });

  it.each([
    [undefined, "dark", true],
    ["safe", "dark", true],
    ["all", "dark", false],
    ["none", "light", true],
  ] as const)("applies the settings as far as chosen: %s", async (choice, theme, linkConfirm) => {
    useSettings.setState({ linkConfirm: true });
    transferOpen.mockResolvedValue({ ...demoPreview(), settings: { theme: "dark", linkConfirm: false } });
    const screen = await previewed();
    await run(() => screen.result.current.importChosen([0], choice));
    expect(useSettings.getState()).toMatchObject({ theme, linkConfirm });
    expect(screen.result.current.imported).not.toBeNull();
  });

  it.each([
    [true, false],
    [false, true],
  ])("judges workspaces by the transfer's mailboxes: business %s, applied %s", async (business, applied) => {
    useSettings.setState({ workspaces: false, businessAccounts: [], activeWorkspace: "private" });
    const accounts = [{ ...demoPreview().accounts[0]!, state: "new" as const, business }];
    transferOpen.mockResolvedValue({ ...demoPreview(), accounts, settings: { workspaces: true } });
    const screen = await previewed();
    await run(() => screen.result.current.importChosen([0]));
    expect(screen.result.current.imported).not.toBeNull();
    expect(useSettings.getState().workspaces).toBe(applied);
  });

  it("imports once: nothing more while waiting or afterwards", async () => {
    const screen = await previewed();
    const senders = later<Identity[]>();
    listIdentities.mockReturnValueOnce(senders.promise);
    const answer = later<TransferImport>();
    transferImport.mockReturnValueOnce(answer.promise);
    // Twice before the screen could render again.
    await run(() => {
      void screen.result.current.importChosen([0]);
      void screen.result.current.importChosen([0]);
    });
    await run(() => screen.result.current.importChosen([0]));
    expect(listIdentities).toHaveBeenCalledTimes(1);
    await run(() => senders.resolve([]));
    await run(() => screen.result.current.importChosen([0]));
    expect(transferImport).toHaveBeenCalledTimes(1);
    await run(() => answer.resolve(demoImport([0])));
    await run(() => screen.result.current.importChosen([0]));
    expect(listIdentities).toHaveBeenCalledTimes(1);
    expect(transferImport).toHaveBeenCalledTimes(1);
    await run(() => screen.result.current.reset());
    expect(screen.result.current).toMatchObject({ preview: null, imported: null, importFailure: null });
  });

  it("doesn't import again through a reference taken before the answer", async () => {
    const screen = await previewed();
    const stale = screen.result.current.importChosen;
    await run(() => screen.result.current.importChosen([0]));
    await run(() => stale([0]));
    expect(listIdentities).toHaveBeenCalledTimes(1);
    expect(transferImport).toHaveBeenCalledTimes(1);
    expect(screen.result.current).toMatchObject({ importFailure: null, busy: false });
    expect(screen.result.current.imported).not.toBeNull();
  });

  it("imports the next transfer after starting over", async () => {
    const screen = await previewed();
    await run(() => screen.result.current.importChosen([0]));
    await run(() => screen.result.current.reset());
    scanTransfer.mockResolvedValueOnce("complete");
    await run(() => screen.result.current.scan());
    await run(() => screen.result.current.setCode(CODE));
    await run(() => screen.result.current.open());
    await run(() => screen.result.current.importChosen([0]));
    expect(transferImport).toHaveBeenCalledTimes(2);
    expect(screen.result.current.imported).not.toBeNull();
  });

  it("does nothing through a reference to import taken before starting over", async () => {
    const screen = await previewed();
    const stale = screen.result.current.importChosen;
    await run(() => screen.result.current.reset());
    await run(() => stale([0]));
    expect(listIdentities).not.toHaveBeenCalled();
    expect(screen.result.current.importFailure).toBeNull();
    // Nor does it touch the next transfer, which imports as usual.
    scanTransfer.mockResolvedValueOnce("complete");
    await run(() => screen.result.current.scan());
    await run(() => screen.result.current.setCode(CODE));
    await run(() => screen.result.current.open());
    await run(() => stale([0]));
    expect(transferImport).not.toHaveBeenCalled();
    await run(() => screen.result.current.importChosen([0]));
    expect(transferImport).toHaveBeenCalledTimes(1);
    expect(screen.result.current.imported).not.toBeNull();
  });

  it("keeps the result when the storage refuses to write the settings", async () => {
    const logs = (["log", "info", "warn", "error", "debug", "trace"] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => undefined),
    );
    const screen = await previewed();
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    await run(() => screen.result.current.importChosen([0]));
    expect(full).toHaveBeenCalled();
    expect(screen.result.current).toMatchObject({
      busy: false,
      importFailure: null,
      imported: { result: demoImport([0]), sendersBefore: ["here@example.net"] },
    });
    // The page has the settings, they just aren't written.
    expect(useSettings.getState().theme).toBe("dark");
    await run(() => screen.result.current.importChosen([0]));
    expect(transferImport).toHaveBeenCalledTimes(1);
    for (const log of logs) expect(log).not.toHaveBeenCalled();
    full.mockRestore();
  });

  it("imports nothing without a preview", async () => {
    const screen = await typed();
    await run(() => screen.result.current.importChosen([0]));
    expect(listIdentities).not.toHaveBeenCalled();
    expect(transferImport).not.toHaveBeenCalled();
  });

  it("imports nothing when the senders can't be read, and can try again", async () => {
    const screen = await previewed();
    listIdentities.mockRejectedValueOnce(new BackendError("not_found", "someone@example.org"));
    await run(() => screen.result.current.importChosen([0]));
    expect(screen.result.current).toMatchObject({ importFailure: "senders", imported: null, busy: false });
    expect(transferImport).not.toHaveBeenCalled();
    expect(useSettings.getState().theme).toBe("light");
    const answer = await importing(screen);
    expect(screen.result.current.importFailure).toBeNull();
    await run(() => answer.resolve(demoImport([0])));
    expect(screen.result.current.imported).not.toBeNull();
  });

  it.each([
    ["a transfer that is closed", new BackendError("not_found", "someone@example.org"), "closed"],
    ["another failure", new BackendError("internal", "someone@example.org"), "failed"],
    ["a failure without a code", new Error("not_found"), "failed"],
  ])("applies nothing and doesn't import again after %s", async (_, error, failure) => {
    const screen = await previewed();
    transferImport.mockRejectedValueOnce(error);
    await run(() => screen.result.current.importChosen([0]));
    expect(screen.result.current).toMatchObject({ importFailure: failure, imported: null, busy: false });
    expect(JSON.stringify(screen.result.current)).not.toContain("someone@");
    expect(useSettings.getState().theme).toBe("light");
    await run(() => screen.result.current.importChosen([0]));
    expect(transferImport).toHaveBeenCalledTimes(1);
    await run(() => screen.result.current.reset());
    expect(screen.result.current).toMatchObject({ importFailure: null, preview: null, complete: false });
  });

  it.each(["leaving", "starting over"])("imports nothing after %s while the senders are read", async (way) => {
    const screen = await previewed();
    const senders = later<Identity[]>();
    listIdentities.mockReturnValueOnce(senders.promise);
    await run(() => screen.result.current.importChosen([0]));
    await run(() => (way === "leaving" ? screen.unmount() : screen.result.current.reset()));
    expect(cancels()).toBe(2);
    await run(() => senders.resolve([SENDER]));
    expect(transferImport).not.toHaveBeenCalled();
    expect(cancels()).toBe(3);
    expect(useReceiveStatus.getState()).toEqual({ pending: 0 });
  });

  it.each(["answer", "failure"])("throws away an import's %s that comes after leaving", async (late) => {
    const screen = await previewed();
    const answer = await importing(screen);
    screen.unmount();
    await settle();
    const again = await entered();
    expect(cancels()).toBe(3);
    expect(again.result.current.busy).toBe(true);
    await run(() => (late === "answer" ? answer.resolve(demoImport([0])) : answer.reject(new Error("late"))));
    expect(cancels()).toBe(4);
    expect(useSettings.getState().theme).toBe("light");
    expect(again.result.current).toMatchObject({ imported: null, importFailure: null, busy: false });
  });

  it.each(["answer", "failure"])("throws away an import's %s that comes after starting over", async (late) => {
    const screen = await previewed();
    const answer = await importing(screen);
    await run(() => screen.result.current.reset());
    await run(() => (late === "answer" ? answer.resolve(demoImport([0])) : answer.reject(new Error("late"))));
    expect(cancels()).toBe(3);
    expect(useSettings.getState().theme).toBe("light");
    expect(screen.result.current).toMatchObject({ preview: null, imported: null, importFailure: null, busy: false });
  });

  it("writes no QR code, one-time code or preview to the log, the storage or the shared status", async () => {
    localStorage.clear();
    sessionStorage.clear();
    const logs = (["log", "info", "warn", "error", "debug", "trace"] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => undefined),
    );
    const stored = vi.spyOn(Storage.prototype, "setItem");
    /** Every QR code scanned and the code typed, on a screen that is open already. */
    const typeAgain = async (screen: Screen) => {
      scanTransfer.mockResolvedValueOnce("complete");
      await run(() => screen.result.current.scan());
      await run(() => screen.result.current.setCode(CODE));
    };
    // What fails on the way counts too: forgetting, the camera, a QR code, opening.
    transferCancel.mockRejectedValueOnce(new BackendError("internal", "someone@example.org"));
    const screen = await entered();
    const broken = await scanning(screen);
    await run(() => broken.reject(new Error("someone@example.org")));
    const camera = await scanning(screen);
    await run(() => camera.call.addFrame("frame one"));
    await run(() => camera.call.onRejected!(new TransferError("damaged")));
    await run(() => camera.resolve("complete"));
    await run(() => screen.result.current.setCode(CODE));
    transferOpen.mockRejectedValueOnce(new TransferError("wrongCode"));
    await run(() => screen.result.current.open());
    transferOpen.mockRejectedValueOnce(new BackendError("internal", "someone@example.org"));
    await run(() => screen.result.current.open());
    await run(() => screen.result.current.setCode(CODE));
    await run(() => screen.result.current.open());
    expect(screen.result.current.preview).toEqual(demoPreview());
    // And what comes too late.
    await run(() => screen.result.current.reset());
    await typeAgain(screen);
    const answer = await opening(screen);
    await run(() => screen.result.current.reset());
    await run(() => answer.resolve(demoPreview()));
    await typeAgain(screen);
    const failure = await opening(screen);
    await run(() => screen.result.current.reset());
    await run(() => failure.reject(new TransferError("damaged")));
    expect(transferOpen).toHaveBeenCalledTimes(5);
    // Importing: every way it fails or comes too late.
    const preview = async () => {
      await typeAgain(screen);
      await run(() => screen.result.current.open());
    };
    await preview();
    listIdentities.mockRejectedValueOnce(new BackendError("internal", "someone@example.org"));
    await run(() => screen.result.current.importChosen([0]));
    transferImport.mockRejectedValueOnce(new BackendError("not_found", "someone@example.org"));
    await run(() => screen.result.current.importChosen([0]));
    await run(() => screen.result.current.reset());
    await preview();
    transferImport.mockRejectedValueOnce(new BackendError("internal", "someone@example.org"));
    await run(() => screen.result.current.importChosen([0]));
    await run(() => screen.result.current.reset());
    for (const late of ["answer", "failure"]) {
      await preview();
      const pending = await importing(screen);
      await run(() => screen.result.current.reset());
      await run(() =>
        late === "answer" ? pending.resolve(demoImport([0])) : pending.reject(new Error("someone@example.org")),
      );
    }
    expect(stored).not.toHaveBeenCalled();
    expect(localStorage.length + sessionStorage.length).toBe(0);
    // A successful import stores the applied settings and nothing else of the transfer.
    await preview();
    await run(() => screen.result.current.importChosen([0]));
    expect(screen.result.current.imported).not.toBeNull();
    expect(stored).toHaveBeenCalled();
    for (const [key, value] of stored.mock.calls) {
      expect(key).toBe("uwumail.settings");
      for (const secret of [CODE, "demo-transfer", "example.org", "here@example.net"]) {
        expect(value).not.toContain(secret);
      }
    }
    expect(Object.keys(localStorage)).toEqual(["uwumail.settings"]);
    expect(sessionStorage.length).toBe(0);
    expect(useReceiveStatus.getState()).toEqual({ pending: 0 });
    for (const log of logs) expect(log).not.toHaveBeenCalled();
  });

  it("works in strict mode, which mounts it twice", async () => {
    const strict = ({ children }: { children: ReactNode }) => createElement(StrictMode, null, children);
    const screen = renderHook(() => useTransferReceive(), { wrapper: strict });
    await settle();
    scanTransfer.mockResolvedValueOnce("complete");
    await run(() => screen.result.current.scan());
    expect(screen.result.current).toMatchObject({ complete: true, busy: false });
  });
});
