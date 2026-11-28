import "@/test/dom";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { demoPreview } from "@/backend/demo-transfer";
import type { TransferAccountPreview, TransferPreview } from "@/backend/types";
import { i18n } from "@/i18n";
import de from "@/i18n/locales/de/neutral.json";
import en from "@/i18n/locales/en/neutral.json";
import ru from "@/i18n/locales/ru/neutral.json";
import { DEFAULT_SETTINGS, useSettings } from "@/state/settings";
import { ReceivedPreview } from "./ReceivedPreview";
import type { ImportFailure } from "./useTransferReceive";

const texts = en.transfer.preview;
const startOver = en.transfer.receive.startOver;

const initialLanguage = i18n.language;
const initialSettings = useSettings.getState();

/** The demo's first mailbox, a new one, with `changes`. */
const mailbox = (changes: Partial<TransferAccountPreview> = {}): TransferAccountPreview => ({
  ...demoPreview().accounts[0]!,
  aliases: [],
  ...changes,
});

const transfer = (accounts: TransferAccountPreview[], settings: Record<string, unknown> = {}): TransferPreview => ({
  ...demoPreview(),
  accounts,
  settings,
});

interface Shown {
  busy?: boolean;
  importFailure?: ImportFailure | null;
}

function show(preview: TransferPreview, { busy = false, importFailure = null }: Shown = {}) {
  const onImport = vi.fn<(chosen: number[]) => void>();
  const onStartOver = vi.fn<() => void>();
  const view = render(
    <ReceivedPreview
      preview={preview}
      busy={busy}
      importFailure={importFailure}
      onImport={onImport}
      onStartOver={onStartOver}
    />,
  );
  return { ...view, onImport, onStartOver };
}

const button = (name: string) => screen.getByRole("button", { name });
const noButton = (name: string) => screen.queryByRole("button", { name });
const boxes = () => screen.queryAllByRole<HTMLInputElement>("checkbox");
const click = (element: Element) => act(() => void fireEvent.click(element));
const text = () => document.body.textContent;
/** Everything that stands inside a `<bdi>`. */
const isolated = () => [...document.querySelectorAll("bdi")].map((element) => element.textContent);

describe("the preview of a received transfer", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("en");
  });
  afterAll(async () => {
    useSettings.setState(initialSettings, true);
    await i18n.changeLanguage(initialLanguage);
  });
  beforeEach(() => {
    useSettings.setState({ ...DEFAULT_SETTINGS, tone: "neutral" });
  });
  afterEach(cleanup);

  it("shows the mailboxes and says what the transfer leaves out", () => {
    show(demoPreview());
    expect(screen.getByText(texts.check)).toBeTruthy();
    expect(isolated()).toEqual(expect.arrayContaining(["work@example.org", "team@example.org"]));
    expect(text()).toContain(texts.notIncluded);
    expect(text()).toContain(en.transfer.changePasswords);
    expect(text()).toContain(texts.settingsAfter);
  });

  it.each([
    ["en", en],
    ["de", de],
    ["ru", ru],
  ] as const)("says in %s that a password may go to more addresses on these domains", async (language, strings) => {
    await i18n.changeLanguage(language);
    for (const state of ["new", "needsSignIn"] as const) {
      show(transfer([mailbox({ state })]));
      expect(screen.getByText(strings.transfer.preview.otherAddresses)).toBeTruthy();
      cleanup();
    }
    await i18n.changeLanguage("en");
  });

  it("says nothing about more addresses when no password of the transfer would be used", () => {
    show(
      transfer([
        mailbox({ state: "exists" }),
        mailbox({ state: "repeated" }),
        mailbox({ auth: "google" }),
        mailbox({ state: "needsSignIn", auth: "microsoft" }),
      ]),
    );
    expect(screen.queryByText(texts.otherAddresses)).toBeNull();
  });

  it("adds the ASCII form to a list entry whose domain has other letters", () => {
    // The first letter of each "аpple" is Cyrillic.
    useSettings.setState({ trustedSenders: [], linkDomains: [] });
    show(transfer([], { trustedSenders: ["@аpple.org", "news@аpple.net", "@example.org"] }));
    const ascii = [...document.querySelectorAll("p")]
      .filter((line) => line.textContent.startsWith(texts.asciiDomain))
      .map((line) => line.querySelector("bdi")!.textContent);
    expect(ascii).toEqual(["xn--pple-43d.org", "xn--pple-43d.net"]);
    expect(isolated()).toEqual(expect.arrayContaining(["@аpple.org", "news@аpple.net", "@example.org"]));
  });

  /** Settings that lower all eight protections of a device with the defaults changed below. */
  const WEAKENING = {
    linkConfirm: false,
    remoteImages: "always",
    trustedSenders: ["@shop.example", "news@example.org"],
    linkDomains: ["example.com", "example.net"],
    notifyCodeOnLockScreen: true,
    notifyShowContent: true,
    senderPictures: true,
    assistRefineEvents: true,
  };
  const STRICT = {
    linkConfirm: true,
    remoteImages: "ask",
    trustedSenders: [],
    linkDomains: [],
    notifyCodeOnLockScreen: false,
    notifyShowContent: false,
    senderPictures: false,
    assistRefineEvents: false,
  } as const;

  it.each([
    ["en", en],
    ["de", de],
    ["ru", ru],
  ] as const)("names in %s every protection the settings would lower, with each entry", async (language, strings) => {
    await i18n.changeLanguage(language);
    useSettings.setState({ ...STRICT, trustedSenders: [], linkDomains: [] });
    show(transfer([], WEAKENING));
    expect(text()).toContain(strings.transfer.preview.weakened);
    const warnings = Object.values(strings.transfer.preview.weakens);
    expect(warnings).toHaveLength(8);
    for (const warning of warnings) expect(text()).toContain(warning);
    expect(isolated()).toEqual(["@shop.example", "news@example.org", "example.com", "example.net"]);
    await i18n.changeLanguage("en");
  });

  it("follows the settings of this device", async () => {
    useSettings.setState({ ...STRICT, trustedSenders: [], linkDomains: [] });
    show(transfer([], { linkConfirm: false }));
    expect(text()).toContain(texts.weakens.linkConfirm);
    await act(async () => useSettings.setState({ linkConfirm: false }));
    expect(text()).not.toContain(texts.weakened);
    expect(text()).toContain(texts.settingsAfter);
  });

  it("offers a checked box for new mailboxes only and imports the checked ones", async () => {
    const { onImport } = show(
      transfer([
        mailbox({ state: "exists" }),
        mailbox({ name: "One" }),
        mailbox({ state: "needsSignIn" }),
        mailbox({ name: "Two" }),
        mailbox({ state: "repeated" }),
      ]),
    );
    expect(boxes().map((box) => box.checked)).toEqual([true, true]);
    await click(button(texts.import));
    expect(onImport).toHaveBeenLastCalledWith([1, 3]);
    await click(boxes()[0]!);
    await click(button(texts.import));
    expect(onImport).toHaveBeenLastCalledWith([3]);
    await click(boxes()[1]!);
    await click(button(texts.import));
    expect(onImport).toHaveBeenLastCalledWith([]);
    await click(boxes()[0]!);
    await click(button(texts.import));
    expect(onImport).toHaveBeenLastCalledWith([1]);
  });

  it("can import without any new mailbox", async () => {
    const { onImport } = show(transfer([mailbox({ state: "exists" })]));
    expect(boxes()).toEqual([]);
    await click(button(texts.import));
    expect(onImport).toHaveBeenCalledWith([]);
  });

  it("can start over, and nothing can be pressed while busy", async () => {
    const idle = show(demoPreview());
    await click(button(startOver));
    expect(idle.onStartOver).toHaveBeenCalledTimes(1);
    cleanup();
    show(demoPreview(), { busy: true });
    for (const element of [button(texts.import), button(startOver), ...boxes()]) {
      expect(element).toHaveProperty("disabled", true);
    }
  });

  it.each(["closed", "failed"] as const)("can't scan again while busy after '%s'", async (importFailure) => {
    const { onStartOver } = show(demoPreview(), { busy: true, importFailure });
    expect(button(texts.scanAgain)).toHaveProperty("disabled", true);
    await click(button(texts.scanAgain));
    expect(onStartOver).not.toHaveBeenCalled();
  });

  it("says that the senders couldn't be read and keeps the import button", () => {
    show(demoPreview(), { importFailure: "senders" });
    expect(screen.getByRole("alert").textContent).toBe(texts.failure.senders);
    expect(button(texts.import)).toHaveProperty("disabled", false);
    expect(noButton(texts.scanAgain)).toBeNull();
  });

  it.each(["closed", "failed"] as const)("offers only to scan again after '%s'", async (importFailure) => {
    const { onStartOver } = show(demoPreview(), { importFailure });
    expect(screen.getByRole("alert").textContent).toBe(texts.failure[importFailure]);
    expect(noButton(texts.import)).toBeNull();
    expect(noButton(startOver)).toBeNull();
    expect(boxes()[0]).toHaveProperty("disabled", true);
    await click(button(texts.scanAgain));
    expect(onStartOver).toHaveBeenCalledTimes(1);
  });
});
