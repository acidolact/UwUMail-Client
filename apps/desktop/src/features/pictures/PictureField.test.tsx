import "@/test/dom";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import { useSettings } from "@/state/settings";
import { PictureField } from "./PictureField";

const fake = vi.hoisted(() => ({
  android: true,
  allowCamera: vi.fn<() => Promise<boolean>>(),
  openCameraSettings: vi.fn<() => Promise<void>>(),
}));

vi.mock("@/backend/mobile", async (original) => ({
  ...(await original<typeof import("@/backend/mobile")>()),
  get nativeAndroid() {
    return fake.android;
  },
}));

vi.mock("@/backend/scanner", () => ({
  allowCamera: () => fake.allowCamera(),
  openCameraSettings: () => fake.openCameraSettings(),
}));

const DENIED = /UwUMail isn't allowed to use the camera/;
const AGAIN = /The camera is allowed now/;

/** The field on a phone, with a watch on the two file inputs. */
function field() {
  render(<PictureField src={null} hasPicture={false} onCropped={vi.fn()} onRemove={vi.fn()} />);
  const camera = document.querySelector<HTMLInputElement>('input[type="file"][capture]')!;
  const chooser = document.querySelector<HTMLInputElement>('input[type="file"]:not([capture])')!;
  return {
    chooser,
    photo: vi.spyOn(camera, "click").mockImplementation(() => undefined),
    files: vi.spyOn(chooser, "click").mockImplementation(() => undefined),
  };
}

const takePhoto = () =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Take photo" }));
  });
const settingsButton = () => screen.queryByRole("button", { name: "Open app settings" });

describe("taking a photo for a picture", () => {
  beforeAll(async () => {
    window.matchMedia = (query: string) =>
      ({
        matches: query === "(pointer: coarse)",
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList;
    await i18n.changeLanguage("en");
    useSettings.getState().update({ tone: "neutral" });
  });
  beforeEach(() => {
    vi.resetAllMocks();
    fake.android = true;
    fake.allowCamera.mockResolvedValue(true);
    fake.openCameraSettings.mockResolvedValue();
  });
  afterEach(() => {
    cleanup();
    Reflect.deleteProperty(navigator, "userActivation");
  });

  it("opens the camera within the tap outside the Android app", () => {
    fake.android = false;
    const { photo } = field();
    fireEvent.click(screen.getByRole("button", { name: "Take photo" }));
    expect(photo).toHaveBeenCalledTimes(1);
    expect(fake.allowCamera).not.toHaveBeenCalled();
  });

  it("opens the camera on Android once it is allowed", async () => {
    const { photo } = field();
    await takePhoto();
    expect(fake.allowCamera).toHaveBeenCalledTimes(1);
    expect(photo).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(settingsButton()).toBeNull();
  });

  it("says why nothing opens after a refusal and leads to the app settings", async () => {
    fake.allowCamera.mockResolvedValue(false);
    const { photo } = field();
    expect(settingsButton()).toBeNull();
    await takePhoto();
    expect(photo).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toMatch(DENIED);
    fake.openCameraSettings.mockRejectedValueOnce(new Error("no settings"));
    await act(async () => {
      fireEvent.click(settingsButton()!);
    });
    expect(fake.openCameraSettings).toHaveBeenCalledTimes(1);
  });

  it("still lets a picture be chosen after a refusal, which ends the hint", async () => {
    fake.allowCamera.mockResolvedValue(false);
    const { chooser, files } = field();
    await takePhoto();
    for (const button of screen.getAllByRole("button", { name: "Choose picture" })) fireEvent.click(button);
    expect(files).toHaveBeenCalledTimes(2);
    expect(fake.allowCamera).toHaveBeenCalledTimes(1);
    await act(async () => {
      fireEvent.change(chooser, { target: { files: [new File(["png"], "me.png", { type: "image/png" })] } });
    });
    expect(screen.queryByText(DENIED)).toBeNull();
    expect(settingsButton()).toBeNull();
  });

  it("opens the camera on the next tap after it was allowed in the settings", async () => {
    fake.allowCamera.mockResolvedValueOnce(false);
    const { photo } = field();
    await takePhoto();
    await takePhoto();
    expect(photo).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(settingsButton()).toBeNull();
  });

  it("asks for another tap when answering took too long to open the camera", async () => {
    Object.defineProperty(navigator, "userActivation", { configurable: true, value: { isActive: false } });
    const { photo } = field();
    await takePhoto();
    expect(photo).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toMatch(AGAIN);
    expect(settingsButton()).toBeNull();
  });

  it("asks only once while the question is open", async () => {
    let answer: (allowed: boolean) => void = () => undefined;
    fake.allowCamera.mockReturnValue(new Promise<boolean>((resolve) => (answer = resolve)));
    const { photo } = field();
    await takePhoto();
    await takePhoto();
    expect(fake.allowCamera).toHaveBeenCalledTimes(1);
    await act(async () => answer(true));
    expect(photo).toHaveBeenCalledTimes(1);
  });
});
