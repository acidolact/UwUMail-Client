import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { App } from "@/app/App";
import { backend, loadBackend, type Backend } from "@/backend/backend";
import type { ScanOutcome } from "@/backend/scanner";
import type { Account } from "@/backend/types";
import { i18n } from "@/i18n";
import en from "@/i18n/locales/en/neutral.json";
import { useAppLock } from "@/state/lock";
import { useSettings } from "@/state/settings";
import { useUi } from "@/state/ui";
import { useReceiveWindow } from "./TransferReceiveWindow";

/** The flag and the platform, switched per test. */
const here = vi.hoisted(() => ({ enabled: true, android: true }));

vi.mock("./TransferScreen", async (original) => ({
  ...(await original<typeof import("./TransferScreen")>()),
  get TRANSFER_ENABLED() {
    return here.enabled;
  },
}));

vi.mock("@/backend/mobile", async (original) => ({
  ...(await original<typeof import("@/backend/mobile")>()),
  get nativeAndroid() {
    return here.android;
  },
}));

vi.mock("@/backend/scanner", () => ({
  scanTransfer: async (): Promise<ScanOutcome> => "complete",
  openCameraSettings: async () => {},
}));

vi.mock("@/state/accountSync", async (original) => ({
  ...(await original<typeof import("@/state/accountSync")>()),
  signaturesChangedHere: () => {},
}));

const texts = en.transfer;
const initialLanguage = i18n.language;
const initialSettings = useSettings.getState();

const SIGNATURE = {
  id: "s",
  email: "new@example.org",
  name: "Mine",
  html: "<p>Hi</p>",
  forNew: false,
  forReplies: false,
};

const MAILBOX: Account = {
  id: "a",
  name: "Miku",
  email: "miku@example.org",
  displayName: "Miku",
  color: "pink",
  auth: "password",
  status: { state: "idle" },
  protocol: "imap",
  protocols: ["imap"],
};

let listAccounts: MockInstance<Backend["listAccounts"]>;
let transferCancel: MockInstance<Backend["transferCancel"]>;
let saveSignature: MockInstance<Backend["saveSignature"]>;

const settle = () => act(async () => void (await new Promise((resume) => setTimeout(resume, 0))));
const run = (step: () => unknown) => act(async () => void step());
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const noButton = (name: string) => screen.queryByRole("button", { name });
const press = async (name: string) => {
  await run(() => fireEvent.click(button(name)));
  await settle();
};
/** The reception window's own heading: there exactly while the window is open. */
const windowTitle = () => screen.queryByRole("heading", { level: 2, name: texts.receive.title });
const cross = () => windowTitle()!.parentElement!.querySelector("button")!;
const noMailboxText = () => screen.queryByText(texts.receive.noMailbox);
const goBack = async () => {
  await run(() => {
    window.history.replaceState(null, "");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await settle();
};
/** Leaves the window without finishing. */
const leaveBy = async (way: string) => {
  if (way === "back") return goBack();
  await run(() => fireEvent.click(cross()));
  await settle();
};

async function show() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <App />
    </QueryClientProvider>,
  );
  await settle();
}

/** The first start, walked to the step that asks for a mailbox. */
async function toAccountStep() {
  useSettings.setState({ onboarded: false });
  await show();
  await press(en.onboarding.start);
  // A phone has no layout to pick.
  if (screen.queryByText(en.onboarding.layoutTitle)) await press(en.onboarding.next);
  await press(en.onboarding.next);
  expect(screen.getByText(en.onboarding.accountTitle)).toBeTruthy();
}

async function toSettings() {
  await show();
  await run(() => useUi.getState().openSettings("accounts"));
  await settle();
}

async function toResult() {
  await press(texts.receive.begin);
  await press(texts.receive.scan);
  await run(() => fireEvent.change(screen.getByLabelText(texts.receive.codeLabel), { target: { value: "CODE" } }));
  await press(texts.receive.open);
  await press(texts.preview.import);
}

describe("the ways into receiving a transfer", () => {
  beforeAll(async () => {
    await loadBackend();
    await i18n.changeLanguage("en");
  });
  afterAll(async () => {
    useSettings.setState(initialSettings, true);
    await i18n.changeLanguage(initialLanguage);
  });
  beforeEach(() => {
    here.enabled = true;
    here.android = true;
    useSettings.setState({ ...initialSettings, language: "en", tone: "neutral", onboarded: true }, true);
    useReceiveWindow.setState({ open: false, noMailbox: false });
    useAppLock.setState({ locked: false });
    useUi.getState().closeSettings();
    // The demo answers some calls only after a while; these have to answer at once.
    vi.spyOn(backend(), "listIdentities").mockResolvedValue([]);
    vi.spyOn(backend(), "listSignatures").mockResolvedValue([]);
    listAccounts = vi.spyOn(backend(), "listAccounts").mockResolvedValue([MAILBOX]);
    vi.spyOn(backend(), "transferOpen").mockResolvedValue({
      number: "n1",
      accounts: [],
      signatures: [SIGNATURE],
      settings: {},
    });
    vi.spyOn(backend(), "transferImport").mockResolvedValue({ accounts: [], signatures: [SIGNATURE] });
    transferCancel = vi.spyOn(backend(), "transferCancel").mockResolvedValue();
    saveSignature = vi.spyOn(backend(), "saveSignature");
  });
  afterEach(async () => {
    cleanup();
    // A step back the closed layers asked for arrives late: not in the next test.
    await new Promise((resume) => setTimeout(resume, 50));
    vi.restoreAllMocks();
  });

  it.each([
    ["the flag is off", false, true],
    ["this isn't the Android app", true, false],
  ])("offers nothing while %s", async (_, enabled, android) => {
    here.enabled = enabled;
    here.android = android;
    await toSettings();
    expect(screen.getByRole("navigation", { name: en.settings.title })).toBeTruthy();
    expect(noButton(texts.receive.begin)).toBeNull();
    // Nor does the window show up if something asked for it.
    await run(() => useReceiveWindow.setState({ open: true }));
    expect(windowTitle()).toBeNull();
    cleanup();
    await toAccountStep();
    expect(noButton(texts.receive.begin)).toBeNull();
  });

  it("opens from the accounts settings, and the reception runs only while the window is open", async () => {
    await toSettings();
    expect(noButton(texts.receive.scan)).toBeNull();
    expect(transferCancel).not.toHaveBeenCalled();
    await press(texts.receive.begin);
    expect(windowTitle()).toBeTruthy();
    expect(button(texts.receive.scan)).toBeTruthy();
    transferCancel.mockClear();
    await run(() => fireEvent.click(cross()));
    await settle();
    expect(windowTitle()).toBeNull();
    expect(noButton(texts.receive.scan)).toBeNull();
    expect(transferCancel).toHaveBeenCalled();
  });

  it("closes by going back and leaves the settings open", async () => {
    await toSettings();
    await toResult();
    transferCancel.mockClear();
    await goBack();
    expect(windowTitle()).toBeNull();
    expect(transferCancel).toHaveBeenCalled();
    expect(useUi.getState().settingsOpen).toBe("accounts");
  });

  it("closes at the end of a reception and stays in the settings", async () => {
    await toSettings();
    await toResult();
    // Only the first start asks for a mailbox: nothing is said here even without one.
    listAccounts.mockResolvedValue([]);
    await press(texts.done);
    expect(windowTitle()).toBeNull();
    expect(useUi.getState().settingsOpen).toBe("accounts");
    expect(useReceiveWindow.getState().noMailbox).toBe(false);
    expect(noMailboxText()).toBeNull();
  });

  it("stays when the settings under it are taken down", async () => {
    await toSettings();
    await toResult();
    await run(() => useUi.getState().closeSettings());
    await settle();
    expect(windowTitle()).toBeTruthy();
    expect(screen.getByText(texts.result.finished)).toBeTruthy();
  });

  it("stays, with what it received, under the app lock", async () => {
    await toSettings();
    await toResult();
    transferCancel.mockClear();
    const dialog = screen.getByText(texts.result.finished).closest("dialog")!;
    expect(dialog.open).toBe(true);
    await run(() => useAppLock.setState({ locked: true }));
    await settle();
    // An open modal dialog would sit above the lock.
    expect(dialog.open).toBe(false);
    expect(transferCancel).not.toHaveBeenCalled();
    await run(() => useAppLock.setState({ locked: false }));
    await settle();
    expect(dialog.open).toBe(true);
    expect(screen.getByText(texts.result.finished).closest("dialog")).toBe(dialog);
    expect(transferCancel).not.toHaveBeenCalled();
  });

  it.each(["cross", "back"])("can be left by %s while signatures are being saved", async (way) => {
    saveSignature.mockImplementation(() => new Promise<never>(() => {}));
    await toAccountStep();
    await toResult();
    await press(texts.result.toSignatures);
    await run(() => fireEvent.click(screen.getByRole("checkbox")));
    await press(texts.signatureChoice.save);
    expect(saveSignature).toHaveBeenCalledTimes(1);
    expect(button(texts.signatureChoice.skip).disabled).toBe(true);
    await leaveBy(way);
    expect(windowTitle()).toBeNull();
    // Leaving isn't finishing.
    expect(useSettings.getState().onboarded).toBe(false);
  });

  it("ends the first start when the reception ends and there is a mailbox", async () => {
    await toAccountStep();
    await toResult();
    expect(useSettings.getState().onboarded).toBe(false);
    const invalidate = vi.spyOn(QueryClient.prototype, "invalidateQueries");
    await press(texts.done);
    expect(invalidate).toHaveBeenCalledWith();
    expect(useSettings.getState().onboarded).toBe(true);
    expect(screen.queryByText(en.onboarding.accountTitle)).toBeNull();
    expect(windowTitle()).toBeNull();
  });

  it("keeps asking for a mailbox when the reception ends without one", async () => {
    listAccounts.mockResolvedValue([]);
    await toAccountStep();
    await toResult();
    expect(noMailboxText()).toBeNull();
    await press(texts.done);
    expect(windowTitle()).toBeNull();
    expect(useSettings.getState().onboarded).toBe(false);
    expect(screen.getByText(en.onboarding.accountTitle)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe(texts.receive.noMailbox);
    expect(button(en.onboarding.skipDemo)).toBeTruthy();
    // Opening the window again takes the message away.
    await press(texts.receive.begin);
    expect(windowTitle()).toBeTruthy();
    expect(noMailboxText()).toBeNull();
    await leaveBy("cross");
    expect(noMailboxText()).toBeNull();
  });

  it("says nothing about a missing mailbox in the settings", async () => {
    listAccounts.mockResolvedValue([]);
    await toAccountStep();
    await toResult();
    await press(texts.done);
    expect(noMailboxText()).toBeTruthy();
    // The first start was skipped.
    await run(() => useSettings.setState({ onboarded: true }));
    await run(() => useUi.getState().openSettings("accounts"));
    await settle();
    expect(button(texts.receive.begin)).toBeTruthy();
    expect(noMailboxText()).toBeNull();
  });

  it("keeps the first start when the mailboxes can't be read", async () => {
    listAccounts.mockRejectedValue(new Error("unreadable"));
    await toAccountStep();
    await toResult();
    await press(texts.done);
    expect(useSettings.getState().onboarded).toBe(false);
    expect(screen.getByText(en.onboarding.accountTitle)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe(texts.receive.noMailbox);
  });

  it.each(["cross", "back"])("doesn't end the first start when left by %s after the import", async (way) => {
    await toAccountStep();
    await toResult();
    const invalidate = vi.spyOn(QueryClient.prototype, "invalidateQueries");
    await leaveBy(way);
    expect(windowTitle()).toBeNull();
    // The lists are read afresh all the same: the import may have added mailboxes.
    expect(invalidate).toHaveBeenCalledWith();
    expect(useSettings.getState().onboarded).toBe(false);
    expect(screen.getByText(en.onboarding.accountTitle)).toBeTruthy();
  });
});
