import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/backend/mobile", () => ({
  nativeMobile: true,
  mobile: { unlock: async () => false },
}));

const transferCancel = vi.fn<() => Promise<void>>();

vi.mock("@/backend/backend", () => ({
  backend: () => ({ transferCancel }),
}));

const { AppLock, BehindLock } = await import("./AppLock");
const { useHotkeys } = await import("@/lib/hotkeys");
const { useAppLock } = await import("@/state/lock");
const { useSettings } = await import("@/state/settings");

function Shell({ archive }: { archive: () => void }) {
  useHotkeys({ e: archive });
  return <button type="button">Rechnung von Leni</button>;
}

describe("behind the app lock", () => {
  afterEach(cleanup);
  beforeEach(() => {
    useSettings.setState({ appLock: true });
    useAppLock.setState({ locked: true, prompting: false, leftAt: null });
  });

  it("the app is inert, so neither focus nor the screen reader reach it", () => {
    render(
      <BehindLock>
        <Shell archive={() => {}} />
      </BehindLock>,
    );
    const button = screen.getByText("Rechnung von Leni");
    expect(button.closest("[inert]")).not.toBeNull();

    act(() => useAppLock.getState().setLocked(false));
    expect(button.closest("[inert]")).toBeNull();
  });

  it("shortcuts do nothing until it is unlocked", () => {
    const archive = vi.fn();
    render(<Shell archive={archive} />);
    fireEvent.keyDown(window, { key: "e" });
    expect(archive).not.toHaveBeenCalled();

    act(() => useAppLock.getState().setLocked(false));
    fireEvent.keyDown(window, { key: "e" });
    expect(archive).toHaveBeenCalledOnce();
  });

  it("the lock only counts where it is switched on", () => {
    useSettings.setState({ appLock: false });
    const archive = vi.fn();
    render(<Shell archive={archive} />);
    fireEvent.keyDown(window, { key: "e" });
    expect(archive).toHaveBeenCalledOnce();
  });
});

describe("a transfer under the app lock", () => {
  afterEach(cleanup);
  beforeEach(() => {
    transferCancel.mockReset().mockResolvedValue();
    useSettings.setState({ appLock: true });
    useAppLock.setState({ locked: false, prompting: false, leftAt: null });
  });

  const lock = (locked: boolean) => act(async () => useAppLock.getState().setLocked(locked));

  it("is forgotten each time the lock comes up", async () => {
    render(<AppLock />);
    expect(transferCancel).not.toHaveBeenCalled();
    await lock(true);
    expect(transferCancel).toHaveBeenCalledTimes(1);
    await lock(false);
    expect(transferCancel).toHaveBeenCalledTimes(1);
    await lock(true);
    expect(transferCancel).toHaveBeenCalledTimes(2);
  });

  it("is forgotten when UwUMail starts locked", async () => {
    useAppLock.setState({ locked: true });
    await act(async () => void render(<AppLock />));
    expect(transferCancel).toHaveBeenCalledTimes(1);
  });

  it("stays where the lock is switched off", async () => {
    useSettings.setState({ appLock: false });
    render(<AppLock />);
    await lock(true);
    expect(transferCancel).not.toHaveBeenCalled();
  });

  it("leaves the lock up when forgetting fails", async () => {
    transferCancel.mockRejectedValue(new Error("no engine"));
    const { container } = render(<AppLock />);
    await lock(true);
    expect(transferCancel).toHaveBeenCalledTimes(1);
    expect(container.querySelector("button")).not.toBeNull();
  });
});
