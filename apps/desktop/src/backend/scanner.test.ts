import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  allowCamera,
  openCameraSettings,
  RETRY_PAUSE_MS,
  scanTransfer,
  SECOND_CANCEL_MS,
  type ScanProgress,
} from "./scanner";

const fake = vi.hoisted(() => ({
  android: true,
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  scan: vi.fn(),
  cancel: vi.fn(),
  openAppSettings: vi.fn(),
}));

vi.mock("./mobile", () => ({
  get nativeAndroid() {
    return fake.android;
  },
}));

vi.mock("@tauri-apps/plugin-barcode-scanner", () => ({
  Format: { QRCode: "QR_CODE" },
  checkPermissions: fake.checkPermissions,
  requestPermissions: fake.requestPermissions,
  scan: fake.scan,
  cancel: fake.cancel,
  openAppSettings: fake.openAppSettings,
}));

const code = (content: string) => Promise.resolve({ content, format: "QR_CODE", bounds: null });
/** A camera that sees no code. */
const nothing = () => new Promise<never>(() => undefined);

describe("scanning a transfer", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fake.android = true;
    fake.checkPermissions.mockResolvedValue("granted");
    fake.cancel.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does nothing outside the Android app", async () => {
    fake.android = false;
    const addFrame = vi.fn();
    expect(await scanTransfer({ addFrame, signal: new AbortController().signal })).toBe("unavailable");
    await openCameraSettings();
    expect(fake.checkPermissions).not.toHaveBeenCalled();
    expect(fake.scan).not.toHaveBeenCalled();
    expect(fake.openAppSettings).not.toHaveBeenCalled();
  });

  it("lets a photo through without a question when the camera is allowed", async () => {
    expect(await allowCamera()).toBe(true);
    expect(fake.requestPermissions).not.toHaveBeenCalled();
  });

  it.each([
    ["granted", true],
    ["denied", false],
    ["prompt-with-rationale", false],
  ])("asks for the camera before a photo (%s)", async (answer, allowed) => {
    fake.checkPermissions.mockResolvedValue("prompt");
    fake.requestPermissions.mockResolvedValue(answer);
    expect(await allowCamera()).toBe(allowed);
    expect(fake.requestPermissions).toHaveBeenCalledTimes(1);
  });

  it("leaves a photo to the file chooser when the plugin can't say", async () => {
    fake.checkPermissions.mockRejectedValue("no plugin");
    expect(await allowCamera()).toBe(true);
  });

  it("asks nothing for a photo outside the Android app", async () => {
    fake.android = false;
    expect(await allowCamera()).toBe(true);
    expect(fake.checkPermissions).not.toHaveBeenCalled();
  });

  it("asks for the camera and stops when it is refused", async () => {
    fake.checkPermissions.mockResolvedValue("prompt");
    fake.requestPermissions.mockResolvedValue("denied");
    expect(await scanTransfer({ addFrame: vi.fn(), signal: new AbortController().signal })).toBe("denied");
    expect(fake.requestPermissions).toHaveBeenCalledTimes(1);
    expect(fake.scan).not.toHaveBeenCalled();
  });

  it("scans until the transfer is complete", async () => {
    fake.checkPermissions.mockResolvedValue("prompt");
    fake.requestPermissions.mockResolvedValue("granted");
    fake.scan
      .mockImplementationOnce(() => code("first"))
      .mockImplementationOnce(() => code("first"))
      .mockImplementationOnce(() => code("second"));
    const addFrame = vi
      .fn<(frame: string) => Promise<ScanProgress>>()
      .mockResolvedValueOnce({ received: 1, total: 2 })
      .mockResolvedValueOnce({ received: 1, total: 2 })
      .mockResolvedValueOnce({ received: 2, total: 2 });
    const onProgress = vi.fn();
    expect(await scanTransfer({ addFrame, onProgress, signal: new AbortController().signal })).toBe("complete");
    expect(addFrame.mock.calls).toEqual([["first"], ["first"], ["second"]]);
    expect(onProgress).toHaveBeenLastCalledWith({ received: 2, total: 2 });
    expect(fake.scan).toHaveBeenCalledTimes(3);
    expect(fake.scan).toHaveBeenCalledWith({ windowed: true, cameraDirection: "back", formats: ["QR_CODE"] });
    expect(fake.cancel).not.toHaveBeenCalled();
  });

  it("goes on after a code the engine doesn't take", async () => {
    vi.useFakeTimers();
    fake.scan.mockImplementationOnce(() => code("foreign")).mockImplementationOnce(() => code("ours"));
    const refused = { kind: "notTransfer" };
    const addFrame = vi
      .fn<(frame: string) => Promise<ScanProgress>>()
      .mockRejectedValueOnce(refused)
      .mockResolvedValueOnce({ received: 1, total: 1 });
    const onRejected = vi.fn();
    const done = scanTransfer({ addFrame, onRejected, signal: new AbortController().signal });
    await vi.waitFor(() => expect(onRejected).toHaveBeenCalledWith(refused));
    expect(fake.scan).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(RETRY_PAUSE_MS);
    expect(await done).toBe("complete");
    expect(fake.scan).toHaveBeenCalledTimes(2);
  });

  it("closes the camera when aborted, and once more shortly after", async () => {
    vi.useFakeTimers();
    fake.scan.mockImplementation(nothing);
    const controller = new AbortController();
    const done = scanTransfer({ addFrame: vi.fn(), signal: controller.signal });
    await vi.waitFor(() => expect(fake.scan).toHaveBeenCalled());
    controller.abort();
    expect(await done).toBe("cancelled");
    expect(fake.cancel).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SECOND_CANCEL_MS);
    expect(fake.cancel).toHaveBeenCalledTimes(2);
  });

  it("leaves a newer scan alone", async () => {
    vi.useFakeTimers();
    fake.scan.mockImplementation(nothing);
    const first = new AbortController();
    const stopped = scanTransfer({ addFrame: vi.fn(), signal: first.signal });
    await vi.waitFor(() => expect(fake.scan).toHaveBeenCalledTimes(1));
    first.abort();
    await stopped;
    const second = new AbortController();
    const running = scanTransfer({ addFrame: vi.fn(), signal: second.signal });
    await vi.waitFor(() => expect(fake.scan).toHaveBeenCalledTimes(2));
    await vi.advanceTimersByTimeAsync(SECOND_CANCEL_MS);
    expect(fake.cancel).toHaveBeenCalledTimes(1);
    second.abort();
    expect(await running).toBe("cancelled");
  });

  it("doesn't start when already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    expect(await scanTransfer({ addFrame: vi.fn(), signal: controller.signal })).toBe("cancelled");
    expect(fake.checkPermissions).not.toHaveBeenCalled();
    expect(fake.scan).not.toHaveBeenCalled();
  });

  it("passes a failing camera on", async () => {
    fake.scan.mockRejectedValue("no camera");
    await expect(scanTransfer({ addFrame: vi.fn(), signal: new AbortController().signal })).rejects.toBe("no camera");
  });
});
