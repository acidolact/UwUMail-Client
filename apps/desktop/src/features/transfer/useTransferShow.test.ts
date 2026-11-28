import { act, cleanup, renderHook } from "@testing-library/react";
import { createElement, StrictMode, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TransferError, type Backend } from "@/backend/backend";
import type { TransferView } from "@/backend/types";
import { noteVisibility, useAppLock } from "@/state/lock";
import { useSettings } from "@/state/settings";
import { SHOW_MS, transferSettings, useTransferShow, useTransferStatus, type TransferOptions } from "./useTransferShow";

const transferShow = vi.fn<Backend["transferShow"]>();
const transferHide = vi.fn<Backend["transferHide"]>();

vi.mock("@/backend/backend", async (original) => ({
  ...(await original<typeof import("@/backend/backend")>()),
  backend: () => ({ transferShow, transferHide }),
}));

/** Whether this runs as a phone app; the app lock only counts there. */
const phone = vi.hoisted(() => ({ native: false }));

vi.mock("@/backend/mobile", async (original) => ({
  ...(await original<typeof import("@/backend/mobile")>()),
  get nativeMobile() {
    return phone.native;
  },
}));

const OPTIONS: TransferOptions = { passwords: true, signatures: true, templates: true };
const VIEW: TransferView = {
  code: "TEST-CODE-ABCD-1234",
  codes: [{ size: 1, rows: ["1"] }],
  notes: [],
  screenProtected: true,
};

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

let visibility: DocumentVisibilityState = "visible";

function turn(state: DocumentVisibilityState) {
  visibility = state;
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

const screen = () => renderHook(() => useTransferShow());
type Screen = ReturnType<typeof screen>;

/** Presses "show" and leaves the answer open. */
function ask(opened: Screen, options = OPTIONS) {
  let done!: Promise<void>;
  act(() => {
    done = opened.result.current.show(options);
  });
  return done;
}

/** A screen that shows `VIEW`. */
async function showing() {
  transferShow.mockResolvedValue(VIEW);
  const opened = screen();
  await act(() => opened.result.current.show(OPTIONS));
  expect(opened.result.current.view).toEqual(VIEW);
  return opened;
}

describe("showing a transfer", () => {
  beforeEach(() => {
    visibility = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
    transferShow.mockReset();
    transferHide.mockReset().mockResolvedValue();
    useTransferStatus.setState({ busy: false, notice: null });
    useAppLock.setState({ locked: false, prompting: false, leftAt: null });
  });

  afterEach(() => {
    cleanup();
    phone.native = false;
    useSettings.setState({ appLock: false });
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("sends the settings without the actions, and the templates only when chosen", async () => {
    useSettings.setState({ templates: { a: { name: "Hi", subject: "", html: "<p>Hi</p>" } } });
    transferShow.mockResolvedValue(null);
    const opened = screen();
    await act(() => opened.result.current.show({ passwords: false, signatures: true, templates: false }));
    expect(transferShow).toHaveBeenCalledWith({ passwords: false, signatures: true }, transferSettings(false));
    const sent = transferShow.mock.calls[0]![1];
    expect(sent).not.toHaveProperty("templates");
    expect(sent).not.toHaveProperty("update");
    expect(sent).toHaveProperty("theme");
    expect(Object.values(sent).filter((value) => typeof value === "function")).toEqual([]);
    expect(transferSettings(true)).toHaveProperty("templates.a.name", "Hi");
  });

  it("keeps the answer in the state of the screen only", async () => {
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => undefined),
    );
    const opened = await showing();
    expect(opened.result.current.busy).toBe(false);
    for (const state of [useTransferStatus.getState(), useSettings.getState(), useAppLock.getState()]) {
      expect(JSON.stringify(state)).not.toContain(VIEW.code);
    }
    expect(JSON.stringify({ ...localStorage })).not.toContain(VIEW.code);
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(VIEW.code);
    for (const log of logs) expect(log).not.toHaveBeenCalled();
  });

  it("works in strict mode, which mounts everything twice", async () => {
    transferShow.mockResolvedValue(VIEW);
    const opened = renderHook(() => useTransferShow(), {
      wrapper: ({ children }: { children: ReactNode }) => createElement(StrictMode, null, children),
    });
    await act(() => opened.result.current.show(OPTIONS));
    expect(opened.result.current.view).toEqual(VIEW);
    expect(transferHide).not.toHaveBeenCalled();
  });

  it("shows nothing when the person didn't confirm", async () => {
    transferShow.mockResolvedValue(null);
    const opened = screen();
    await act(() => opened.result.current.show(OPTIONS));
    expect(opened.result.current).toMatchObject({ view: null, failure: null, busy: false, notice: null });
    expect(transferHide).not.toHaveBeenCalled();
  });

  it("hands on a failure and clears it on the next try", async () => {
    transferShow.mockRejectedValueOnce(new TransferError("tooBig")).mockResolvedValue(null);
    const opened = screen();
    await act(() => opened.result.current.show(OPTIONS));
    expect(opened.result.current.failure).toMatchObject({ kind: "tooBig" });
    expect(opened.result.current.busy).toBe(false);
    expect(transferHide).not.toHaveBeenCalled();
    await act(() => opened.result.current.show(OPTIONS));
    expect(opened.result.current.failure).toBeNull();
  });

  it("goes on waiting while the page is hidden and shows the answer once it is visible", async () => {
    const answer = later<TransferView | null>();
    transferShow.mockReturnValue(answer.promise);
    const opened = screen();
    const done = ask(opened);
    turn("hidden");
    expect(transferHide).not.toHaveBeenCalled();
    expect(opened.result.current.busy).toBe(true);
    turn("visible");
    await act(async () => {
      answer.resolve(VIEW);
      await done;
    });
    expect(opened.result.current.view).toEqual(VIEW);
    expect(transferHide).not.toHaveBeenCalled();
  });

  it("throws an answer into a hidden page away, and waits until the window is let go", async () => {
    const answer = later<TransferView | null>();
    const hidden = later<void>();
    transferShow.mockReturnValue(answer.promise);
    transferHide.mockReturnValue(hidden.promise);
    const opened = screen();
    const done = ask(opened);
    turn("hidden");
    await act(async () => answer.resolve(VIEW));
    expect(transferHide).toHaveBeenCalledTimes(1);
    expect(opened.result.current).toMatchObject({ view: null, busy: true, notice: "interrupted" });
    turn("visible");
    await act(() => opened.result.current.show(OPTIONS));
    expect(transferShow).toHaveBeenCalledTimes(1);
    await act(async () => {
      hidden.resolve();
      await done;
    });
    expect(opened.result.current).toMatchObject({ view: null, busy: false, notice: "interrupted" });
  });

  it("asks only once at a time, also from a screen opened again, and drops what came for the closed one", async () => {
    const answer = later<TransferView | null>();
    const hidden = later<void>();
    transferShow.mockReturnValue(answer.promise);
    transferHide.mockReturnValue(hidden.promise);
    const first = screen();
    const done = ask(first);
    await act(() => first.result.current.show(OPTIONS));
    first.unmount();
    expect(transferHide).not.toHaveBeenCalled();
    const second = screen();
    expect(second.result.current.busy).toBe(true);
    await act(() => second.result.current.show(OPTIONS));
    expect(transferShow).toHaveBeenCalledTimes(1);
    await act(async () => answer.resolve(VIEW));
    expect(transferHide).toHaveBeenCalledTimes(1);
    expect(second.result.current).toMatchObject({ view: null, busy: true, notice: "interrupted" });
    await act(async () => {
      hidden.resolve();
      await done;
    });
    expect(second.result.current.busy).toBe(false);
  });

  it("says nothing about a failure that comes after the screen was closed", async () => {
    const answer = later<TransferView | null>();
    transferShow.mockReturnValue(answer.promise);
    const first = screen();
    const done = ask(first);
    first.unmount();
    await act(async () => {
      answer.reject(new TransferError("tooBig"));
      await done;
    });
    expect(useTransferStatus.getState()).toEqual({ busy: false, notice: null });
    expect(transferHide).not.toHaveBeenCalled();
  });

  it("takes the transfer down when the page is hidden, and waits until the window is let go", async () => {
    const opened = await showing();
    const hidden = later<void>();
    transferHide.mockReturnValue(hidden.promise);
    turn("hidden");
    expect(transferHide).toHaveBeenCalledTimes(1);
    expect(opened.result.current).toMatchObject({ view: null, busy: true, notice: "interrupted" });
    turn("visible");
    await act(() => opened.result.current.show(OPTIONS));
    expect(transferShow).toHaveBeenCalledTimes(1);
    await act(async () => hidden.resolve());
    expect(opened.result.current.busy).toBe(false);
  });

  it("takes the transfer down after five minutes by the clock", async () => {
    vi.useFakeTimers();
    const opened = await showing();
    act(() => {
      vi.advanceTimersByTime(SHOW_MS - 1000);
    });
    expect(opened.result.current.view).toEqual(VIEW);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(opened.result.current).toMatchObject({ view: null, busy: false, notice: "expired" });
    expect(transferHide).toHaveBeenCalledTimes(1);
  });

  it("doesn't count on its timer having run all along", async () => {
    vi.useFakeTimers();
    const opened = await showing();
    // The clock moves on while the timer hardly ran, as in the background.
    vi.setSystemTime(Date.now() + SHOW_MS);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(opened.result.current.view).toBeNull();
    expect(transferHide).toHaveBeenCalledTimes(1);
  });

  it("takes the transfer down when the screen is closed", async () => {
    const opened = await showing();
    await act(async () => opened.unmount());
    expect(transferHide).toHaveBeenCalledTimes(1);
    expect(useTransferStatus.getState()).toEqual({ busy: false, notice: null });
  });

  it("takes the transfer down when the person is done", async () => {
    const opened = await showing();
    await act(async () => opened.result.current.stop());
    expect(opened.result.current).toMatchObject({ view: null, busy: false, notice: null });
    expect(transferHide).toHaveBeenCalledTimes(1);
  });

  it("lets the next one start even when letting the window go failed", async () => {
    const opened = await showing();
    transferHide.mockRejectedValue(new Error("no"));
    await act(async () => opened.result.current.stop());
    expect(opened.result.current.busy).toBe(false);
  });

  it("doesn't ask again while a transfer shows", async () => {
    const opened = await showing();
    await act(() => opened.result.current.show(OPTIONS));
    expect(transferShow).toHaveBeenCalledTimes(1);
    expect(opened.result.current.view).toEqual(VIEW);
  });

  it.each([
    { given: "no", answer: null, locked: true },
    { given: "a transfer", answer: VIEW, locked: false },
  ])("after a question left open for long, answered with $given: locked is $locked", async ({ answer, locked }) => {
    phone.native = true;
    useSettings.setState({ appLock: true, appLockAfter: 0 });
    const asked = later<TransferView | null>();
    transferShow.mockReturnValue(asked.promise);
    const done = ask(screen());
    useAppLock.setState({ leftAt: Date.now() - 2 * 60_000 });
    await act(async () => {
      asked.resolve(answer);
      await done;
    });
    expect(useAppLock.getState().locked).toBe(locked);
  });

  it("writes nothing of a dropped answer to storage or the log", async () => {
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => undefined),
    );
    const stored = vi.spyOn(Storage.prototype, "setItem");
    transferShow.mockResolvedValue(VIEW);
    visibility = "hidden";
    const opened = screen();
    await act(() => opened.result.current.show(OPTIONS));
    expect(opened.result.current).toMatchObject({ view: null, notice: "interrupted" });
    expect(JSON.stringify(stored.mock.calls)).not.toContain(VIEW.code);
    expect(JSON.stringify(useTransferStatus.getState())).not.toContain(VIEW.code);
    for (const log of logs) expect(log).not.toHaveBeenCalled();
  });

  it("doesn't count the phone's unlock screen as leaving the app", async () => {
    const answer = later<TransferView | null>();
    transferShow.mockReturnValue(answer.promise);
    const opened = screen();
    const done = ask(opened);
    expect(useAppLock.getState().prompting).toBe(true);
    noteVisibility(false, 0);
    expect(noteVisibility(true, 0)).toBe(false);
    await act(async () => {
      answer.resolve(VIEW);
      await done;
    });
    expect(useAppLock.getState()).toMatchObject({ prompting: false, leftAt: null, locked: false });
  });
});
