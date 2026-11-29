import "@/test/dom";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransferError, type Backend } from "@/backend/backend";
import { demoImport, demoPreview } from "@/backend/demo-transfer";
import type { ScanOutcome, TransferScan } from "@/backend/scanner";
import type { TransferImport, TransferPreview } from "@/backend/types";
import { Dialog } from "@/components/ui/Dialog";
import { AppLock } from "@/features/mobile/AppLock";
import { i18n } from "@/i18n";
import en from "@/i18n/locales/en/neutral.json";
import { useAppLock } from "@/state/lock";
import { useSettings } from "@/state/settings";
import { SEE_THROUGH, TransferReceive, type ImportDone } from "./TransferReceive";
import { useReceiveStatus } from "./useTransferReceive";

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
const openCameraSettings = vi.fn<() => Promise<void>>();

vi.mock("@/backend/scanner", () => ({
  scanTransfer: (scan: TransferScan) => scanTransfer(scan),
  openCameraSettings: () => openCameraSettings(),
}));

/** The layer the hook puts on Android's back stack. */
const back = vi.hoisted(() => ({ close: () => {} }));

vi.mock("@/lib/backStack", () => ({
  useBackLayer: (_open: boolean, close: () => void) => {
    back.close = close;
  },
}));

/** The app lock only counts in a phone app. Its question stays unanswered here. */
vi.mock("@/backend/mobile", async (original) => ({
  ...(await original<typeof import("@/backend/mobile")>()),
  nativeMobile: true,
  mobile: { unlock: () => new Promise<boolean>(() => {}) },
}));

const texts = en.transfer.receive;
const CODE = "TEST-CODE-ABCD-1234";

const initialLanguage = i18n.language;
const initialTone = useSettings.getState().tone;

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
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))));
const run = (step: () => unknown) => act(async () => void step());

const button = (name: string) => screen.getByRole("button", { name });
const noButton = (name: string) => screen.queryByRole("button", { name });
const press = (name: string) => run(() => fireEvent.click(button(name)));
const input = () => screen.getByLabelText<HTMLInputElement>(texts.codeLabel);
const type = (value: string) => run(() => fireEvent.change(input(), { target: { value } }));
const seeThrough = () => document.documentElement.classList.contains(SEE_THROUGH);
const lock = (locked: boolean) => run(() => useAppLock.getState().setLocked(locked));
/** The box of the demo's new mailbox: the first one of the preview. */
const mailboxBox = () => screen.getAllByRole("checkbox")[0]!;
const progressText = (received: number, total: number) =>
  texts.progress.replace("{{received}}", String(received)).replace("{{total}}", String(total));

const renderResult = ({ preview, result, sendersBefore }: ImportDone) => (
  <p>
    result {preview.number} {result.accounts.map((account) => account.index).join()} {sendersBefore.join()}
  </p>
);

/** An opened screen, its first "forget" through. */
async function entered() {
  const opened = render(<TransferReceive renderResult={renderResult} />);
  await settle();
  return opened;
}

/** Presses "scan" and leaves the camera on until the test ends it. */
async function startScan() {
  const camera = later<ScanOutcome>();
  scanTransfer.mockReturnValueOnce(camera.promise);
  await press(texts.scan);
  return { ...camera, call: scanTransfer.mock.lastCall![0] };
}

/** A screen with the camera on. */
async function scanning() {
  const opened = await entered();
  return { ...(await startScan()), opened };
}

/** A screen with every QR code scanned. */
async function atCode() {
  const opened = await entered();
  scanTransfer.mockResolvedValueOnce("complete");
  await press(texts.scan);
  return opened;
}

describe("the reception screens", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("en");
    useSettings.setState({ tone: "neutral" });
  });
  afterAll(async () => {
    useSettings.setState({ tone: initialTone });
    await i18n.changeLanguage(initialLanguage);
  });
  beforeEach(() => {
    vi.resetAllMocks();
    transferCancel.mockResolvedValue();
    transferOpen.mockResolvedValue(demoPreview());
    openCameraSettings.mockResolvedValue();
    transferImport.mockImplementation(async (_number, chosen) => demoImport(chosen));
    listIdentities.mockResolvedValue([]);
    useReceiveStatus.setState({ pending: 0 });
    useSettings.setState({ appLock: true });
    useAppLock.setState({ locked: false, prompting: false, leftAt: null });
  });
  afterEach(async () => {
    cleanup();
    await settle();
    useSettings.setState({ appLock: false });
    useAppLock.setState({ locked: false, prompting: false, leftAt: null });
  });

  it("offers scanning once the engine has forgotten, with the hint about the first scan", async () => {
    const forgotten = later<void>();
    transferCancel.mockReturnValueOnce(forgotten.promise);
    await entered();
    expect(screen.getByText(texts.intro)).toBeTruthy();
    expect(screen.getByText(texts.firstScan)).toBeTruthy();
    expect(button(texts.scan)).toHaveProperty("disabled", true);
    expect(noButton(texts.startOver)).toBeNull();
    await run(() => forgotten.resolve());
    expect(button(texts.scan)).toHaveProperty("disabled", false);
    expect(scanTransfer).not.toHaveBeenCalled();
    expect(seeThrough()).toBe(false);
  });

  it("makes the page see-through while scanning and shows how far it got", async () => {
    const { call } = await scanning();
    expect(seeThrough()).toBe(true);
    expect(screen.getByRole("status").textContent).toBe(texts.aim);
    expect(screen.getByRole("status").closest(".uwu-scan-view")).toBeTruthy();
    expect(button(texts.cancel).closest(".uwu-scan-view")).toBeTruthy();
    expect(screen.getByText(texts.firstScan)).toBeTruthy();
    await run(() => call.onProgress!({ received: 1, total: 3 }));
    expect(screen.getByRole("status").textContent).toBe(progressText(1, 3));
    expect(screen.queryByText(texts.firstScan)).toBeNull();
    expect(noButton(texts.startOver)).toBeNull();
  });

  it("cancels: the camera stops, the page is solid again and everything is forgotten", async () => {
    const { call, resolve: end } = await scanning();
    await run(() => call.onProgress!({ received: 1, total: 3 }));
    await press(texts.cancel);
    expect(call.signal.aborted).toBe(true);
    expect(seeThrough()).toBe(false);
    expect(transferCancel).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(progressText(1, 3))).toBeNull();
    expect(button(texts.scan)).toHaveProperty("disabled", true);
    await run(() => end("cancelled"));
    expect(button(texts.scan)).toHaveProperty("disabled", false);
  });

  it("is solid again after going back", async () => {
    const { call } = await scanning();
    await run(() => back.close());
    expect(call.signal.aborted).toBe(true);
    expect(seeThrough()).toBe(false);
    expect(button(texts.scan)).toBeTruthy();
  });

  it("is solid again when the screen goes away", async () => {
    const { call, opened } = await scanning();
    await run(() => opened.unmount());
    expect(call.signal.aborted).toBe(true);
    expect(seeThrough()).toBe(false);
  });

  it("is solid again and asks for the code when every QR code is there", async () => {
    const { resolve: end } = await scanning();
    await run(() => end("complete"));
    expect(seeThrough()).toBe(false);
    expect(screen.getByText(texts.complete)).toBeTruthy();
  });

  it.each(["denied", "unavailable"] as const)("is solid again and says why after '%s'", async (outcome) => {
    const { resolve: end } = await scanning();
    await run(() => end(outcome));
    expect(seeThrough()).toBe(false);
    expect(screen.getByRole("alert").textContent).toBe(texts.ended[outcome]);
    expect(button(texts.scan)).toHaveProperty("disabled", false);
    expect(noButton(texts.cameraSettings) !== null).toBe(outcome === "denied");
  });

  it("is solid again when the camera fails, without showing the error's text", async () => {
    const { reject } = await scanning();
    await run(() => reject(new Error("secret@example.org")));
    expect(seeThrough()).toBe(false);
    expect(screen.getByRole("alert").textContent).toBe(texts.ended.camera);
    expect(document.body.textContent).not.toContain("secret@example.org");
    expect(noButton(texts.cameraSettings)).toBeNull();
  });

  it("leads to the camera setting after a refusal and names the photo button", async () => {
    const { resolve: end } = await scanning();
    await run(() => end("denied"));
    expect(texts.ended.denied).toContain("taking a photo");
    openCameraSettings.mockRejectedValueOnce(new Error("no settings"));
    await press(texts.cameraSettings);
    expect(openCameraSettings).toHaveBeenCalledTimes(1);
  });

  it.each([
    [new TransferError("notTransfer"), texts.rejected.notTransfer],
    [new TransferError("unknownVersion"), texts.rejected.unknownVersion],
    [new TransferError("damaged"), texts.rejected.damaged],
    [new TransferError("otherTransfer"), texts.rejected.otherTransfer],
    [new TransferError("content"), texts.rejected.other],
    [new Error("secret@example.org"), texts.rejected.other],
  ])("says why a QR code isn't taken (%s)", async (error, text) => {
    const { call } = await scanning();
    await run(() => call.onRejected!(error));
    expect(screen.getByRole("alert").textContent).toBe(text);
    expect(screen.getByRole("alert").closest(".uwu-scan-view")).toBeTruthy();
    expect(seeThrough()).toBe(true);
    expect(noButton(texts.startOver) !== null).toBe(text === texts.rejected.otherTransfer);
    expect(document.body.textContent).not.toContain("secret@example.org");
  });

  it("starts over after a QR code of another transfer", async () => {
    const { call } = await scanning();
    await run(() => call.onRejected!(new TransferError("otherTransfer")));
    await press(texts.startOver);
    expect(call.signal.aborted).toBe(true);
    expect(seeThrough()).toBe(false);
    expect(transferCancel).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is solid at once under the app lock, keeps what was read and says so afterwards", async () => {
    const { call, resolve: end } = await scanning();
    await run(() => call.onProgress!({ received: 2, total: 3 }));
    await lock(true);
    // The stopped scan hasn't answered yet.
    expect(call.signal.aborted).toBe(true);
    expect(seeThrough()).toBe(false);
    await run(() => end("cancelled"));
    await lock(false);
    expect(seeThrough()).toBe(false);
    expect(screen.getByRole("alert").textContent).toBe(texts.ended.locked);
    expect(screen.getByText(progressText(2, 3))).toBeTruthy();
    expect(transferCancel).toHaveBeenCalledTimes(1);
    await press(texts.startOver);
    expect(transferCancel).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(progressText(2, 3))).toBeNull();
  });

  it("leaves the lock screen solid while the camera was on", async () => {
    render(
      <>
        <TransferReceive renderResult={renderResult} />
        <AppLock />
      </>,
    );
    await settle();
    await startScan();
    expect(seeThrough()).toBe(true);
    await lock(true);
    expect(seeThrough()).toBe(false);
    expect(screen.getByText(en.mobile.lock.title).parentElement!.className).toContain("bg-canvas");
  });

  it("keeps what was scanned and typed in a window under the app lock", async () => {
    render(
      <Dialog open onClose={() => {}} title="receive">
        <TransferReceive renderResult={renderResult} />
      </Dialog>,
    );
    await settle();
    scanTransfer.mockResolvedValueOnce("complete");
    await press(texts.scan);
    await type(CODE);
    await lock(true);
    expect(document.querySelector("dialog")!.hasAttribute("open")).toBe(false);
    await lock(false);
    expect(input().value).toBe(CODE);
    expect(transferCancel).toHaveBeenCalledTimes(1);
  });

  it("takes the code in a field that neither completes nor corrects it", async () => {
    await atCode();
    const field = input();
    expect(field.getAttribute("autocomplete")).toBe("off");
    expect(field.getAttribute("autocorrect")).toBe("off");
    expect(field.getAttribute("spellcheck")).toBe("false");
    expect(button(texts.open)).toHaveProperty("disabled", true);
    await type("   ");
    expect(button(texts.open)).toHaveProperty("disabled", true);
    await type(CODE);
    expect(button(texts.open)).toHaveProperty("disabled", false);
    expect(button(texts.startOver)).toBeTruthy();
  });

  it("opens the transfer once and shows its preview", async () => {
    await atCode();
    await type(CODE);
    const answer = later<TransferPreview>();
    transferOpen.mockReturnValueOnce(answer.promise);
    await press(texts.open);
    expect(transferOpen).toHaveBeenCalledWith(CODE);
    expect(button(texts.open)).toHaveProperty("disabled", true);
    await run(() => fireEvent.submit(input().closest("form")!));
    expect(transferOpen).toHaveBeenCalledTimes(1);
    await run(() => answer.resolve(demoPreview()));
    expect(button(en.transfer.preview.import)).toBeTruthy();
    expect(screen.queryByLabelText(texts.codeLabel)).toBeNull();
    await press(texts.startOver);
    expect(noButton(en.transfer.preview.import)).toBeNull();
    expect(button(texts.scan)).toBeTruthy();
    expect(transferCancel).toHaveBeenCalledTimes(2);
  });

  /** A screen showing the preview. */
  async function atPreview() {
    await atCode();
    await type(CODE);
    await press(texts.open);
  }

  it("imports the chosen mailboxes and hands the result to the caller, without a way to start over", async () => {
    listIdentities.mockResolvedValue([
      { id: "a", accountId: "a", email: "here@example.net", name: "Here", primary: true, fromServer: false },
    ]);
    await atPreview();
    const answer = later<TransferImport>();
    transferImport.mockReturnValueOnce(answer.promise);
    await press(en.transfer.preview.import);
    expect(transferImport).toHaveBeenCalledWith(demoPreview().number, [0]);
    expect(button(en.transfer.preview.import)).toHaveProperty("disabled", true);
    expect(button(texts.startOver)).toHaveProperty("disabled", true);
    expect(mailboxBox()).toHaveProperty("disabled", true);
    await run(() => answer.resolve(demoImport([0])));
    expect(screen.getByText(`result ${demoPreview().number} 0 here@example.net`)).toBeTruthy();
    // The result stands in place of the preview: nothing is left to press.
    expect(noButton(en.transfer.preview.import)).toBeNull();
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  it.each([
    ["as the preview comes", [], "dark", true],
    ["with the weakening ones too", [en.transfer.preview.applyWeaker], "dark", false],
    ["not at all", [en.transfer.preview.settingsAfter], "light", true],
  ] as const)("applies the transfer's settings %s", async (_, boxes, theme, linkConfirm) => {
    useSettings.setState({ theme: "light", linkConfirm: true });
    transferOpen.mockResolvedValue({ ...demoPreview(), settings: { theme: "dark", linkConfirm: false } });
    await atPreview();
    for (const name of boxes) await run(() => fireEvent.click(screen.getByRole("checkbox", { name })));
    await press(en.transfer.preview.import);
    expect(transferImport).toHaveBeenCalledWith(demoPreview().number, [0]);
    expect(useSettings.getState()).toMatchObject({ theme, linkConfirm });
  });

  it("keeps the preview and its choice in a window under the app lock", async () => {
    render(
      <Dialog open onClose={() => {}} title="receive">
        <TransferReceive renderResult={renderResult} />
      </Dialog>,
    );
    await settle();
    scanTransfer.mockResolvedValueOnce("complete");
    await press(texts.scan);
    await type(CODE);
    await press(texts.open);
    await run(() => fireEvent.click(mailboxBox()));
    await lock(true);
    await lock(false);
    expect(mailboxBox()).toHaveProperty("checked", false);
    expect(transferCancel).toHaveBeenCalledTimes(1);
    expect(transferImport).not.toHaveBeenCalled();
  });

  it("keeps the choice and the import button when the senders can't be read", async () => {
    await atPreview();
    await run(() => fireEvent.click(mailboxBox()));
    listIdentities.mockRejectedValueOnce(new Error("secret@example.org"));
    await press(en.transfer.preview.import);
    expect(screen.getByRole("alert").textContent).toBe(en.transfer.preview.failure.senders);
    expect(mailboxBox()).toHaveProperty("checked", false);
    expect(document.body.textContent).not.toContain("secret@example.org");
    await press(en.transfer.preview.import);
    expect(transferImport).toHaveBeenCalledWith(demoPreview().number, []);
  });

  it("starts the next transfer with a fresh choice after a failed import", async () => {
    await atPreview();
    await run(() => fireEvent.click(mailboxBox()));
    transferImport.mockRejectedValueOnce(new Error("secret@example.org"));
    await press(en.transfer.preview.import);
    expect(screen.getByRole("alert").textContent).toBe(en.transfer.preview.failure.failed);
    await press(en.transfer.preview.scanAgain);
    scanTransfer.mockResolvedValueOnce("complete");
    await press(texts.scan);
    await type(CODE);
    await press(texts.open);
    expect(mailboxBox()).toHaveProperty("checked", true);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each(["mistypedCode", "wrongCode"] as const)("lets the code be typed again after '%s'", async (kind) => {
    await atCode();
    await type(CODE);
    transferOpen.mockRejectedValueOnce(new TransferError(kind));
    await press(texts.open);
    expect(screen.getByRole("alert").textContent).toBe(texts[kind]);
    expect(input().value).toBe(CODE);
    expect(input().getAttribute("aria-invalid")).toBe("true");
    expect(button(texts.open)).toHaveProperty("disabled", false);
    expect(button(texts.startOver)).toBeTruthy();
  });

  it.each([new TransferError("damaged"), new Error("secret@example.org")])(
    "offers to start over when the transfer doesn't open (%s)",
    async (error) => {
      await atCode();
      await type(CODE);
      transferOpen.mockRejectedValueOnce(error);
      await press(texts.open);
      expect(screen.getByRole("alert").textContent).toBe(texts.openFailed);
      expect(document.body.textContent).not.toContain("secret@example.org");
      expect(input().value).toBe("");
      await press(texts.startOver);
      expect(screen.queryByLabelText(texts.codeLabel)).toBeNull();
      expect(button(texts.scan)).toBeTruthy();
      expect(transferCancel).toHaveBeenCalledTimes(2);
    },
  );
});

describe("the see-through rules in app.css", () => {
  const css = readFileSync(resolve("src/styles/app.css"), "utf8");
  const rules = css.match(/^html\.uwu-see-through[^{]*\{[^}]*\}/gm) ?? [];
  let style: HTMLStyleElement;

  beforeEach(() => {
    style = document.head.appendChild(document.createElement("style"));
    style.textContent = rules.join("\n");
    document.body.innerHTML = `
      <div id="layer"><span id="own" style="visibility: visible">mail</span></div>
      <dialog open id="window"><div class="uwu-scan-view" id="view"><button id="cancel">x</button></div></dialog>
      <div id="cover">locked</div>`;
  });
  afterEach(() => {
    style.remove();
    document.body.innerHTML = "";
    document.documentElement.classList.remove(SEE_THROUGH);
  });

  const visibility = (id: string) => getComputedStyle(document.getElementById(id)!).visibility;

  it("paint nothing but the scan view while the class is on", () => {
    document.documentElement.classList.add(SEE_THROUGH);
    expect(["layer", "own", "window", "cover"].map(visibility)).toEqual(["hidden", "hidden", "hidden", "hidden"]);
    expect(["view", "cancel"].map(visibility)).toEqual(["visible", "visible"]);
  });

  it("change nothing without the class, so the lock screen stays as it is", () => {
    expect(["layer", "own", "window", "cover", "view"].map(visibility)).not.toContain("hidden");
    expect(css.match(/uwu-see-through|uwu-scan-view/g)!.length).toBe(
      rules.join("\n").match(/uwu-see-through|uwu-scan-view/g)!.length,
    );
  });

  it("clear the backgrounds of the page and of every dialog's backdrop", () => {
    expect(rules).toHaveLength(4);
    expect(rules[0]).toMatch(/^html\.uwu-see-through,\nhtml\.uwu-see-through body \{/);
    expect(rules[0]).toContain("background: transparent !important;");
    expect(rules[3]).toMatch(/^html\.uwu-see-through dialog::backdrop \{/);
    expect(rules[3]).toContain("background: transparent !important;");
    expect(rules[3]).toContain("backdrop-filter: none !important;");
  });
});
