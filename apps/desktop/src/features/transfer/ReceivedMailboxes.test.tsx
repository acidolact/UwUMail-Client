import "@/test/dom";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { demoPreview } from "@/backend/demo-transfer";
import type { TransferAccountPreview } from "@/backend/types";
import { i18n } from "@/i18n";
import de from "@/i18n/locales/de/neutral.json";
import en from "@/i18n/locales/en/neutral.json";
import ru from "@/i18n/locales/ru/neutral.json";
import { useSettings } from "@/state/settings";
import { ReceivedMailboxes } from "./ReceivedMailboxes";

const texts = en.transfer.preview;

const initialLanguage = i18n.language;
const initialTone = useSettings.getState().tone;

/** The demo's first mailbox, a new one, without aliases and with `changes`. */
const mailbox = (changes: Partial<TransferAccountPreview> = {}): TransferAccountPreview => ({
  ...demoPreview().accounts[0]!,
  aliases: [],
  ...changes,
});

interface Choice {
  unchecked?: number[];
  disabled?: boolean;
}

function show(accounts: TransferAccountPreview[], { unchecked = [], disabled = false }: Choice = {}) {
  const onCheck = vi.fn<(index: number, checked: boolean) => void>();
  render(<ReceivedMailboxes accounts={accounts} unchecked={unchecked} disabled={disabled} onCheck={onCheck} />);
  return { onCheck };
}

const boxes = () => screen.queryAllByRole<HTMLInputElement>("checkbox");
const click = (element: Element) => act(() => void fireEvent.click(element));
const text = () => document.body.textContent;
/** Everything that stands inside a `<bdi>`. */
const isolated = () => [...document.querySelectorAll("bdi")].map((element) => element.textContent);
/** The rows of the servers under the heading `heading`. */
const rows = (heading: string) =>
  within(screen.getByText(heading).parentElement!)
    .getAllByRole("listitem")
    .map((row) => row.textContent);

describe("the mailboxes of a received transfer", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("en");
    useSettings.setState({ tone: "neutral" });
  });
  afterAll(async () => {
    useSettings.setState({ tone: initialTone });
    await i18n.changeLanguage(initialLanguage);
  });
  beforeEach(() => i18n.changeLanguage("en"));
  afterEach(cleanup);

  it("shows every mailbox with its state, password and aliases", () => {
    show([...demoPreview().accounts, mailbox({ state: "repeated", name: "Second", email: "second@example.org" })]);
    for (const state of Object.values(texts.state)) expect(screen.getByText(state)).toBeTruthy();
    expect(screen.getAllByText(texts.hasPassword)).toHaveLength(3);
    expect(screen.getAllByText(texts.noPassword)).toHaveLength(1);
    expect(isolated()).toEqual(
      expect.arrayContaining(["work@example.org", "team@example.org", "Second", "second@example.org"]),
    );
    expect(screen.getAllByText("miku@example.org")[0]!.closest("li")!.textContent).toContain(texts.skipped);
    expect(screen.getByText("team@example.org").closest("li")!.textContent).not.toContain(texts.skipped);
  });

  it.each([
    ["en", en],
    ["de", de],
    ["ru", ru],
  ] as const)("names in %s the servers the password goes to, each host in a <bdi>", async (language, strings) => {
    await i18n.changeLanguage(language);
    show([
      mailbox({
        imap: { host: "xn--pple-43d.example", port: 1993, security: "tls" },
        smtp: { host: "send.example.org", port: 1587, security: "starttls" },
        jmapUrl: "https://xn--pple-43d.example/jmap",
      }),
    ]);
    const port = (number: number) => strings.transfer.preview.port.replace("{{port}}", String(number));
    expect(rows(strings.transfer.preview.passwordTo)).toEqual([
      "JMAP https://xn--pple-43d.example/jmap",
      `IMAP xn--pple-43d.example${port(1993)} · ${strings.security.tls}`,
      `SMTP send.example.org${port(1587)} · ${strings.security.starttls}`,
    ]);
    expect(isolated()).toEqual(
      expect.arrayContaining(["https://xn--pple-43d.example/jmap", "xn--pple-43d.example", "send.example.org"]),
    );
    expect(text()).not.toContain(strings.transfer.preview.insecure);
  });

  it("names servers only for mailboxes that can be added", () => {
    const server = (host: string) => ({ host, port: 993, security: "none" as const });
    show(
      (["exists", "repeated"] as const).map((state) =>
        mailbox({ state, imap: server("in.invalid"), smtp: server("out.invalid"), jmapUrl: "https://j.invalid/" }),
      ),
    );
    expect(text()).not.toContain(".invalid");
    expect(text()).not.toContain(texts.insecure);
    expect(screen.queryByText(texts.passwordTo)).toBeNull();
  });

  it("warns of an unencrypted server also when no password came along", () => {
    show([
      mailbox({
        state: "needsSignIn",
        hasPassword: false,
        imap: { host: "imap.example.org", port: 143, security: "none" },
      }),
    ]);
    expect(rows(texts.typedTo)).toEqual([
      `IMAP imap.example.orgPort 143 · ${en.security.none}${texts.insecure}`,
      `SMTP smtp.example.orgPort 465 · ${en.security.tls}`,
    ]);
  });

  it.each([
    ["google", "Google"],
    ["microsoft", "Microsoft"],
  ] as const)("says that a %s mailbox signs in with the provider", (auth, provider) => {
    show([mailbox({ state: "needsSignIn", hasPassword: false, auth })]);
    expect(rows(texts.signInTo.replace("{{provider}}", provider))).toHaveLength(2);
    expect(screen.queryByText(texts.typedTo)).toBeNull();
  });

  it("leaves out a server a JMAP mailbox came without, warning of nothing", () => {
    show([
      mailbox({
        protocol: "jmap",
        jmapUrl: "https://jmap.example.org/",
        imap: { host: "", port: 0, security: "none" },
      }),
    ]);
    expect(rows(texts.passwordTo)).toEqual([
      "JMAP https://jmap.example.org/",
      `SMTP smtp.example.orgPort 465 · ${en.security.tls}`,
    ]);
    expect(text()).not.toContain(texts.insecure);
  });

  it("adds the ASCII form of a mailbox's and an alias's domain with other letters", () => {
    // The first letter of "аpple" is Cyrillic.
    show([
      mailbox({
        name: "Work",
        email: "me@аpple.com",
        aliases: [
          { email: "team@bücher.example", name: "", skipped: false },
          { email: "team@example.org", name: "", skipped: false },
        ],
      }),
    ]);
    const ascii = [...document.querySelectorAll("p")]
      .filter((line) => line.textContent.startsWith(texts.asciiDomain))
      .map((line) => line.querySelector("bdi")!.textContent);
    expect(ascii).toEqual(["xn--pple-43d.com", "xn--bcher-kva.example"]);
    expect(isolated()).toEqual(expect.arrayContaining(["Work", "me@аpple.com", "team@bücher.example"]));
    expect(screen.queryByText(texts.foreignDomain)).toBeNull();
  });

  /** For each mailbox, whether its entry contains `line`. */
  const entriesWith = (line: string) =>
    [...document.querySelector("section > ul")!.children].map((entry) => entry.textContent.includes(line));
  /** What stands in a `<bdi>` after `label`, line by line. */
  const labelled = (label: string) =>
    [...document.querySelectorAll("p")]
      .filter((line) => line.textContent.startsWith(label))
      .map((line) => line.querySelector("bdi")!.textContent);

  it.each([
    ["en", en],
    ["de", de],
    ["ru", ru],
  ] as const)("warns in %s of servers off the site", async (language, strings) => {
    await i18n.changeLanguage(language);
    show([
      mailbox({ otherSite: true }),
      mailbox({ state: "needsSignIn", hasPassword: false, otherSite: true }),
      mailbox({ otherSite: false }),
      mailbox({ state: "exists", otherSite: true }),
    ]);
    expect(entriesWith(strings.transfer.preview.otherSite)).toEqual([true, true, false, false]);
  });

  it("shows the sender name and a user name other than the address, each in a <bdi>", () => {
    show([
      mailbox({ displayName: "Miku Hatsune", username: "victim@bank.example" }),
      mailbox({ state: "needsSignIn", displayName: "", username: "work@example.org" }),
      mailbox({ state: "exists", displayName: "Hidden", username: "hidden@example.org" }),
    ]);
    expect(labelled(texts.displayName)).toEqual(["Miku Hatsune"]);
    expect(labelled(texts.username)).toEqual(["victim@bank.example"]);
    expect(text()).not.toContain("Hidden");
    expect(text()).not.toContain("hidden@example.org");
  });

  it("adds the ASCII form of a user name's domain with other letters, nothing to one without a domain", () => {
    // The first letter of "аpple" is Cyrillic.
    show([mailbox({ username: "me@аpple.com" }), mailbox({ username: "müller" })]);
    expect(labelled(texts.asciiDomain)).toEqual(["xn--pple-43d.com"]);
    expect(labelled(texts.username)).toEqual(["me@аpple.com", "müller"]);
    expect(screen.queryByText(texts.foreignDomain)).toBeNull();
  });

  it("warns when a domain with other letters has no ASCII form", () => {
    show([mailbox({ email: "me@bü_cher.example" })]);
    expect(screen.getByText(texts.foreignDomain)).toBeTruthy();
  });

  /** A new mailbox between two that can't be chosen, and another new one. */
  const mixed = () => [
    mailbox({ state: "exists" }),
    mailbox({ name: "One" }),
    mailbox({ state: "needsSignIn" }),
    mailbox({ name: "Two" }),
    mailbox({ state: "repeated" }),
  ];

  it("offers a box for new mailboxes only and reports their positions", async () => {
    const { onCheck } = show(mixed(), { unchecked: [3] });
    expect(boxes().map((box) => box.checked)).toEqual([true, false]);
    await click(boxes()[0]!);
    expect(onCheck).toHaveBeenLastCalledWith(1, false);
    await click(boxes()[1]!);
    expect(onCheck).toHaveBeenLastCalledWith(3, true);
  });

  it("locks the boxes while disabled", () => {
    show(mixed(), { disabled: true });
    expect(boxes().map((box) => box.disabled)).toEqual([true, true]);
  });
});
