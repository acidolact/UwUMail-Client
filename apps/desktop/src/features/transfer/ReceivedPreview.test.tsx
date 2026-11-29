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
import type { SettingsChoice } from "./receivedSettings";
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
  const onImport = vi.fn<(chosen: number[], settings: SettingsChoice) => void>();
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
/** The boxes of the mailboxes: those in a list. */
const boxes = () => screen.queryAllByRole<HTMLInputElement>("checkbox").filter((box) => box.closest("li"));
const settingsBox = () => screen.getByRole<HTMLInputElement>("checkbox", { name: texts.settingsAfter });
const weakerBox = () => screen.queryByRole<HTMLInputElement>("checkbox", { name: texts.applyWeaker });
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

  /**
   * Settings that lower or hide fifteen things on a device with the changes below. The sixteenth,
   * finding dates, never comes together with switching the assistant's reading on.
   */
  const WEAKENING = {
    linkConfirm: false,
    remoteImages: "always",
    trustedSenders: ["@shop.example", "news@example.org"],
    linkDomains: ["example.com", "example.net"],
    notifyCodeOnLockScreen: true,
    notifyShowContent: true,
    senderPictures: true,
    assistRefineEvents: true,
    notifyMuted: ["muted@example.org"],
    quietHours: { enabled: true, from: "22:00", to: "06:30", days: [0, 1] },
    unifiedHidden: ["hidden@example.org"],
    hiddenFolders: [{ account: "folders@example.org", folder: "Work/Invoices" }],
    showHiddenFolders: false,
    workspaces: true,
    unifiedFolders: [{ account: "unified@example.org", folder: "Junk" }],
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
    useSettings.setState({
      ...STRICT,
      trustedSenders: [],
      linkDomains: [],
      showHiddenFolders: true,
      hiddenFolders: [{ account: "own@example.org", folder: "Old" }],
      businessAccounts: ["work"],
    });
    show(transfer([], WEAKENING));
    expect(text()).toContain(strings.transfer.preview.weakened);
    const { detectEvents, ...others } = strings.transfer.preview.weakens;
    expect(text()).not.toContain(detectEvents);
    const warnings = Object.values(others);
    expect(warnings).toHaveLength(15);
    for (const warning of warnings) expect(text()).toContain(warning);
    expect(isolated()).toEqual([
      "@shop.example",
      "news@example.org",
      "example.com",
      "example.net",
      "muted@example.org",
      "22:00–06:30",
      "hidden@example.org",
      "Work/Invoices",
      "folders@example.org",
      "Junk",
      "unified@example.org",
    ]);
    // Monday first, in the language's own short names.
    const days = [5, 4].map((date) => new Date(2026, 0, date).toLocaleDateString(language, { weekday: "short" }));
    expect(text()).toContain(`22:00–06:30 · ${days.join(", ")}`);
    expect(text()).not.toContain(strings.transfer.preview.allDay);
    expect(text()).toContain(strings.transfer.preview.applyWeaker);
    expect(text()).toContain(strings.transfer.preview.weakerHint);
    await i18n.changeLanguage("en");
  });

  it.each([
    ["en", en],
    ["de", de],
    ["ru", ru],
  ] as const)("says in %s that finding dates lets the assistant read here", async (language, strings) => {
    await i18n.changeLanguage(language);
    useSettings.setState({ detectEvents: false, assistRefineEvents: true });
    show(transfer([], { detectEvents: true }));
    expect(text()).toContain(strings.transfer.preview.weakens.detectEvents);
    expect(text()).toContain(strings.transfer.preview.applyWeaker);
    await i18n.changeLanguage("en");
  });

  it("names keeping workspaces apart when the transfer adds a business mailbox", () => {
    show(transfer([mailbox({ business: true, state: "new" })], { workspaces: true }));
    expect(text()).toContain(texts.weakens.workspaces);
    cleanup();
    show(transfer([mailbox({ business: true, state: "exists" })], { workspaces: true }));
    expect(text()).not.toContain(texts.weakened);
  });

  it("says that quiet hours from a time to the same time last all day", () => {
    show(transfer([], { quietHours: { enabled: true, from: "08:00", to: "08:00", days: [1] } }));
    expect(text()).toContain(`08:00–08:00 (${texts.allDay}) · Mon`);
  });

  it("adds the ASCII form to the account of a hidden folder", () => {
    // The first letter of "аpple" is Cyrillic.
    show(transfer([], { hiddenFolders: [{ account: "news@аpple.org", folder: "Inbox" }] }));
    expect(text()).toContain(`${texts.asciiDomain} xn--pple-43d.org`);
  });

  it("applies the settings by default, but nothing that lowers or hides", async () => {
    const { onImport } = show(transfer([], { theme: "dark", linkConfirm: false }));
    expect(settingsBox().checked).toBe(true);
    expect(weakerBox()!.checked).toBe(false);
    await click(button(texts.import));
    expect(onImport).toHaveBeenLastCalledWith([], "safe");
  });

  it("passes on what the person chose about the settings", async () => {
    const { onImport } = show(transfer([], { linkConfirm: false }));
    await click(weakerBox()!);
    await click(button(texts.import));
    expect(onImport).toHaveBeenLastCalledWith([], "all");
    await click(weakerBox()!);
    await click(button(texts.import));
    expect(onImport).toHaveBeenLastCalledWith([], "safe");
    await click(weakerBox()!);
    await click(settingsBox());
    // Without the settings there is nothing to weaken.
    expect(weakerBox()).toBeNull();
    expect(text()).not.toContain(texts.weakened);
    await click(button(texts.import));
    expect(onImport).toHaveBeenLastCalledWith([], "none");
  });

  it("offers no second box when the settings lower and hide nothing", async () => {
    const { onImport } = show(transfer([], { theme: "dark" }));
    expect(weakerBox()).toBeNull();
    await click(button(texts.import));
    expect(onImport).toHaveBeenLastCalledWith([], "safe");
  });

  it("doesn't ask for everything once the list is gone", async () => {
    const { onImport } = show(transfer([], { linkConfirm: false }));
    await click(weakerBox()!);
    await act(async () => useSettings.setState({ linkConfirm: false }));
    expect(weakerBox()).toBeNull();
    await click(button(texts.import));
    expect(onImport).toHaveBeenLastCalledWith([], "safe");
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
    expect(onImport).toHaveBeenLastCalledWith([1, 3], "safe");
    await click(boxes()[0]!);
    await click(button(texts.import));
    expect(onImport).toHaveBeenLastCalledWith([3], "safe");
    await click(boxes()[1]!);
    await click(button(texts.import));
    expect(onImport).toHaveBeenLastCalledWith([], "safe");
    await click(boxes()[0]!);
    await click(button(texts.import));
    expect(onImport).toHaveBeenLastCalledWith([1], "safe");
  });

  it("can import without any new mailbox", async () => {
    const { onImport } = show(transfer([mailbox({ state: "exists" })]));
    expect(boxes()).toEqual([]);
    await click(button(texts.import));
    expect(onImport).toHaveBeenCalledWith([], "safe");
  });

  it("can start over, and nothing can be pressed while busy", async () => {
    const idle = show(demoPreview());
    await click(button(startOver));
    expect(idle.onStartOver).toHaveBeenCalledTimes(1);
    cleanup();
    show(transfer([mailbox()], { linkConfirm: false }), { busy: true });
    for (const element of [button(texts.import), button(startOver), ...boxes(), settingsBox(), weakerBox()!]) {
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
    const { onStartOver } = show(transfer([mailbox()], { linkConfirm: false }), { importFailure });
    expect(screen.getByRole("alert").textContent).toBe(texts.failure[importFailure]);
    expect(noButton(texts.import)).toBeNull();
    expect(noButton(startOver)).toBeNull();
    for (const element of [boxes()[0], settingsBox(), weakerBox()]) expect(element).toHaveProperty("disabled", true);
    await click(button(texts.scanAgain));
    expect(onStartOver).toHaveBeenCalledTimes(1);
  });
});
