import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BackendError, type Backend } from "@/backend/backend";
import type { Identity, Signature, TransferAccountPreview, TransferImported } from "@/backend/types";
import { i18n } from "@/i18n";
import en from "@/i18n/locales/en/neutral.json";
import { queryKeys } from "@/lib/queries";
import { useSettings } from "@/state/settings";
import type { SignatureStep } from "./ReceivedResult";
import { SignatureChoice } from "./SignatureChoice";
import type { ImportDone } from "./TransferReceive";

const listIdentities = vi.fn<Backend["listIdentities"]>();
const listSignatures = vi.fn<Backend["listSignatures"]>();
const saveSignature = vi.fn<Backend["saveSignature"]>();

vi.mock("@/backend/backend", async (original) => ({
  ...(await original<typeof import("@/backend/backend")>()),
  backend: () => ({ listIdentities, listSignatures, saveSignature }),
}));

const changedHere = vi.hoisted(() => vi.fn());

vi.mock("@/state/accountSync", () => ({ signaturesChangedHere: changedHere }));

const texts = en.transfer.signatureChoice;
const initialLanguage = i18n.language;
const initialSettings = useSettings.getState();

function signature(email: string, changes: Partial<Signature> = {}): Signature {
  return {
    id: "other",
    email,
    name: `Name ${email}`,
    html: `<p>Text ${email}</p>`,
    forNew: true,
    forReplies: false,
    ...changes,
  };
}

const identity = (email: string): Identity => ({
  id: email,
  accountId: "a",
  email,
  name: "Miku",
  primary: false,
  fromServer: false,
});

const preview = (aliases: string[]): TransferAccountPreview => ({
  state: "new",
  name: "Box",
  email: "new@example.org",
  displayName: "Miku",
  color: "mint",
  auth: "password",
  protocol: "imap",
  username: "new@example.org",
  imap: { host: "imap.example.org", port: 993, security: "tls" },
  smtp: { host: "smtp.example.org", port: 465, security: "tls" },
  jmapUrl: null,
  hasPassword: true,
  aliases: aliases.map((email) => ({ email, name: "A", skipped: false })),
  business: false,
});

const added: TransferImported = {
  index: 0,
  email: "new@example.org",
  state: "added",
  accountId: "id-0",
  business: false,
  skippedAliases: [],
};

/** One mailbox the import added, with an alias. */
function done(signatures: Signature[]): ImportDone {
  const accounts = [preview(["alias@example.org"])];
  return {
    preview: { number: "n1", accounts, signatures, settings: {} },
    result: { accounts: [added], signatures },
    sendersBefore: ["old@example.org"],
  };
}

const STEP: SignatureStep = {
  signedIn: [{ email: "signed@example.org", aliases: [] }],
  sendersBefore: ["old@example.org"],
};

const MIXED = [
  signature("new@example.org"),
  signature("old@example.org"),
  signature("@example.org"),
  signature("*"),
  signature("alias@example.org"),
  signature("signed@example.org"),
];

const settle = () => act(async () => void (await new Promise((resume) => setTimeout(resume, 0))));
const run = (step: () => unknown) => act(async () => void step());
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const noButton = (name: string) => screen.queryByRole("button", { name });
const press = async (name: string) => {
  await run(() => fireEvent.click(button(name)));
  await settle();
};
const boxes = () => screen.getAllByRole<HTMLInputElement>("checkbox");
const ticks = () => boxes().map((box) => box.checked);
const toggle = (index: number) => run(() => fireEvent.click(boxes()[index]!));

async function show(value: ImportDone, step: SignatureStep = STEP) {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const onClose = vi.fn();
  const element = (shown: ImportDone) => (
    <QueryClientProvider client={client}>
      <SignatureChoice done={shown} step={step} onClose={onClose} />
    </QueryClientProvider>
  );
  const view = render(element(value));
  await settle();
  return { ...view, client, invalidate, onClose, again: (shown: ImportDone) => view.rerender(element(shown)) };
}

describe("the signatures of a received transfer", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("en");
    useSettings.setState({ tone: "neutral" });
  });
  afterAll(async () => {
    useSettings.setState(initialSettings, true);
    await i18n.changeLanguage(initialLanguage);
  });
  beforeEach(() => {
    vi.resetAllMocks();
    listIdentities.mockResolvedValue([]);
    listSignatures.mockResolvedValue([]);
    saveSignature.mockImplementation(async (value) => ({ ...value, id: "saved" }));
  });
  afterEach(cleanup);

  it("shows every signature with its address and ticks only those of new addresses", async () => {
    const { container, client } = await show(done(MIXED));
    expect(ticks()).toEqual([true, false, false, false, true, true]);
    expect([...container.querySelectorAll("label bdi")].map((each) => each.textContent)).toEqual(
      MIXED.flatMap(({ name, email }) => [name, email]),
    );
    expect(screen.getByText(texts.intro)).toBeTruthy();
    expect(saveSignature).not.toHaveBeenCalled();
    // The transfer's data stays out of the query cache.
    expect(client.getQueryCache().getAll()).toEqual([]);
  });

  it("says beside each unticked one what it changes, also once it is ticked", async () => {
    await show(done(MIXED));
    const said = () =>
      screen.getAllByRole("listitem").map((item) => {
        const found = Object.entries(texts.changes).find(([, text]) => item.textContent?.includes(text));
        return found ? found[0] : null;
      });
    expect(said()).toEqual([null, "address", "domain", "allDomains", null, null]);
    await toggle(1);
    expect(said()).toEqual([null, "address", "domain", "allDomains", null, null]);
  });

  it("writes out a domain with special characters", async () => {
    await show(done([signature("someone@bücher.example")]));
    expect(screen.getByText("xn--bcher-kva.example")).toBeTruthy();
  });

  it("shows the HTML cleaned and follows no link in it", async () => {
    const html =
      '<p style="color:red">Hi <a href="https://example.com/x">link</a></p><script>x()</script>' +
      '<img src="https://example.com/pixel.png"><img src="cid:logo"><img src="data:image/png;base64,AAAA" onerror="x()">';
    const { container } = await show(done([signature("new@example.org", { html })]));
    expect(container.querySelector("script, [style], [onerror]")).toBeNull();
    expect([...container.querySelectorAll("img")].map((image) => image.getAttribute("src"))).toEqual([
      "data:image/png;base64,AAAA",
    ]);
    // `false`: the default was prevented.
    expect(fireEvent.click(screen.getByText("link"))).toBe(false);
  });

  it("shows links without a target and saves them with it", async () => {
    const html =
      '<p><a href="https://example.com/x">web</a> <a href="mailto:a@example.org">mail</a></p>' +
      '<map name="m"><area href="https://example.com/area" alt="area"></map>';
    const { container } = await show(done([signature("new@example.org", { html })]));
    expect(screen.getByText("web").closest("a")).toBeTruthy();
    expect(container.querySelector("[href]")).toBeNull();
    await press(texts.save);
    const saved = saveSignature.mock.calls[0]![0].html;
    expect(saved).toContain('href="https://example.com/x"');
    expect(saved).toContain('href="mailto:a@example.org"');
  });

  it("spells out below a signature all that gets saved, and saves it with its looks", async () => {
    const html =
      '<details><summary>Miku</summary><p>folded</p></details><p hidden="">unseen</p>' +
      '<p><font color="#ffffff" size="1">pale</font> <a href="https://example.com/x">web</a></p>' +
      '<img src="data:image/png;base64,AAAA" alt="described" width="0">';
    const { container } = await show(done([signature("new@example.org", { html })]));
    const below = (title: string) =>
      [...screen.getByText(title).parentElement!.querySelectorAll("bdi")].map((each) => each.textContent);
    expect(below(texts.text)).toEqual(["Miku", "folded", "unseen", "pale web", "alt: described"]);
    expect(below(texts.links)).toEqual(["https://example.com/x"]);
    expect(container.querySelector("[href]")).toBeNull();
    await press(texts.save);
    expect(saveSignature.mock.calls[0]![0].html).toBe(html);
  });

  it("names no links where there are none", async () => {
    await show(done([signature("new@example.org")]));
    expect(screen.getByText(texts.text)).toBeTruthy();
    expect(screen.queryByText(texts.links)).toBeNull();
  });

  it("saves only the ticked ones, by the button, and tells sync and the settings", async () => {
    const { invalidate, onClose } = await show(done(MIXED));
    await toggle(0);
    await toggle(1);
    expect(saveSignature).not.toHaveBeenCalled();
    await press(texts.save);
    expect(saveSignature.mock.calls.map(([value]) => [value.id, value.email])).toEqual([
      ["", "old@example.org"],
      ["", "alias@example.org"],
      ["", "signed@example.org"],
    ]);
    expect(changedHere).toHaveBeenCalledTimes(1);
    expect(invalidate.mock.calls).toEqual([[{ queryKey: queryKeys.signatures }]]);
    expect(screen.getByRole("status").textContent).toBe(texts.saved.replace("{{saved}}", "3"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
    expect(noButton(texts.save)).toBeNull();
    expect(noButton(texts.skip)).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    await press(en.transfer.done);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("leaves without saving anything", async () => {
    const { onClose } = await show(done(MIXED));
    await press(texts.skip);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(saveSignature).not.toHaveBeenCalled();
    expect(changedHere).not.toHaveBeenCalled();
  });

  it("has nothing to save while nothing is ticked", async () => {
    await show(done([signature("old@example.org")]));
    expect(button(texts.save).disabled).toBe(true);
    await toggle(0);
    expect(button(texts.save).disabled).toBe(false);
    await toggle(0);
    expect(button(texts.save).disabled).toBe(true);
  });

  it("names those that weren't saved and keeps the others", async () => {
    saveSignature.mockImplementation(async (value) => {
      if (value.email === "new@example.org") throw new BackendError("not_found", "secret detail");
      return { ...value, id: "saved" };
    });
    const { container } = await show(done([signature("new@example.org"), signature("alias@example.org")]));
    await press(texts.save);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain(texts.failed);
    expect([...alert.querySelectorAll("bdi")].map((each) => each.textContent)).toEqual([
      "Name new@example.org",
      "new@example.org",
    ]);
    expect(container.textContent).not.toContain("secret detail");
    expect(screen.getByRole("status").textContent).toBe(texts.saved.replace("{{saved}}", "1"));
    expect(changedHere).toHaveBeenCalledTimes(1);
  });

  it("reports no change when none was saved", async () => {
    saveSignature.mockRejectedValue(new BackendError("not_found", "no"));
    const { invalidate, onClose } = await show(done([signature("new@example.org")]));
    await press(texts.save);
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    expect(changedHere).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
    await press(en.transfer.done);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("saves once and can't be left or changed meanwhile", async () => {
    let finish!: () => void;
    saveSignature.mockImplementation(
      (value) =>
        new Promise((resolve) => {
          finish = () => resolve({ ...value, id: "saved" });
        }),
    );
    await show(done([signature("new@example.org")]));
    const save = button(texts.save);
    await run(() => {
      fireEvent.click(save);
      fireEvent.click(save);
    });
    await settle();
    expect(save.disabled).toBe(true);
    expect(button(texts.skip).disabled).toBe(true);
    expect(boxes()[0]!.disabled).toBe(true);
    await run(() => finish());
    await settle();
    expect(saveSignature).toHaveBeenCalledTimes(1);
    expect(button(en.transfer.done).disabled).toBe(false);
  });

  it("writes an address like the sender here after the sign-ins", async () => {
    listIdentities.mockResolvedValue([identity("New@Example.org")]);
    await show(done([signature("new@example.org")]));
    expect(screen.getByText("New@Example.org")).toBeTruthy();
    expect(ticks()).toEqual([true]);
    await press(texts.save);
    expect(saveSignature.mock.calls[0]![0].email).toBe("New@Example.org");
  });

  it("still shows them when the senders can't be read, and names what it then can't save", async () => {
    listIdentities.mockRejectedValue(new BackendError("internal", "no"));
    await show(done([signature("new@example.org")]));
    expect(ticks()).toEqual([true]);
    await press(texts.save);
    expect(saveSignature).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("new@example.org");
  });

  it("scrolls to its top when it appears and when the outcome does", async () => {
    const scrolled: unknown[] = [];
    // jsdom has no scrolling.
    Element.prototype.scrollIntoView = function (this: Element, options) {
      scrolled.push([this.textContent, options]);
    };
    try {
      await show(done(MIXED));
      const top = [texts.title, { block: "start" }];
      expect(scrolled).toEqual([top]);
      await toggle(1);
      expect(scrolled).toEqual([top]);
      await press(texts.save);
      expect(scrolled).toEqual([top, top]);
    } finally {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    }
  });

  it("keeps the ticks when the reception renders again", async () => {
    const value = done(MIXED);
    const { again } = await show(value);
    await toggle(0);
    await toggle(2);
    // As TransferReceive does it: a new object around the same preview and result.
    await run(() => again({ ...value }));
    await settle();
    expect(ticks()).toEqual([false, false, true, false, true, true]);
    expect(listIdentities).toHaveBeenCalledTimes(1);
  });
});
