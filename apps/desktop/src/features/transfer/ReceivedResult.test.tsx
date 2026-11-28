import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BackendError, type Backend } from "@/backend/backend";
import type { ScanOutcome } from "@/backend/scanner";
import type {
  Account,
  Identity,
  TransferAccountPreview,
  TransferImport,
  TransferImported,
  TransferPreview,
} from "@/backend/types";
import { i18n } from "@/i18n";
import en from "@/i18n/locales/en/neutral.json";
import { useSettings } from "@/state/settings";
import { ReceivedResult } from "./ReceivedResult";
import { TransferReceive, type ImportDone } from "./TransferReceive";

const addAccount = vi.fn<Backend["addAccount"]>();
const addIdentity = vi.fn<Backend["addIdentity"]>();
const listIdentities = vi.fn<Backend["listIdentities"]>();
const discoverSettings = vi.fn<Backend["discoverSettings"]>();
const transferOpen = vi.fn<Backend["transferOpen"]>();
const transferImport = vi.fn<Backend["transferImport"]>();
const transferCancel = vi.fn<Backend["transferCancel"]>();

vi.mock("@/backend/backend", async (original) => ({
  ...(await original<typeof import("@/backend/backend")>()),
  backend: () => ({
    addAccount,
    addIdentity,
    listIdentities,
    discoverSettings,
    transferOpen,
    transferImport,
    transferCancel,
  }),
}));

vi.mock("@/backend/scanner", () => ({
  scanTransfer: async (): Promise<ScanOutcome> => "complete",
  openCameraSettings: async () => {},
}));

/** What the result screen puts on Android's back stack. */
const back = vi.hoisted(() => ({ open: false, close: () => {} }));

vi.mock("@/lib/backStack", () => ({
  useBackLayer: (open: boolean, close: () => void) => {
    back.open = open;
    back.close = close;
  },
}));

const texts = en.transfer.result;
const initialLanguage = i18n.language;
const initialSettings = useSettings.getState();

function mailbox(
  email: string,
  state: TransferAccountPreview["state"],
  changes: Partial<TransferAccountPreview> = {},
): TransferAccountPreview {
  return {
    state,
    name: `Box ${email}`,
    email,
    displayName: "Miku",
    color: "mint",
    auth: "password",
    protocol: "imap",
    username: `login-${email}`,
    imap: { host: "imap.foreign.example", port: 1993, security: "tls" },
    smtp: { host: "smtp.foreign.example", port: 2587, security: "starttls" },
    jmapUrl: null,
    hasPassword: false,
    aliases: [],
    business: false,
    ...changes,
  };
}

function entry(index: number, email: string, changes: Partial<TransferImported> = {}): TransferImported {
  return { index, email, state: "added", accountId: `id-${index}`, business: false, skippedAliases: [], ...changes };
}

const signature = { id: "s", email: "sign@example.org", name: "S", html: "", forNew: false, forReplies: false };

function done(
  accounts: TransferAccountPreview[],
  imported: TransferImported[] = [],
  signatures: TransferImport["signatures"] = [],
): ImportDone {
  return {
    preview: { number: "n1", accounts, signatures, settings: {} },
    result: { accounts: imported, signatures },
    sendersBefore: ["before@example.org"],
  };
}

const NEEDY = mailbox("sign@example.org", "needsSignIn", {
  business: true,
  aliases: [
    { email: "alias@example.org", name: "Alias", skipped: false },
    { email: "skipped@example.org", name: "Skipped", skipped: true },
  ],
});

function account(email: string): Account {
  return {
    id: `new-${email}`,
    name: email,
    email,
    displayName: "Miku",
    color: "pink",
    auth: "password",
    status: { state: "idle" },
    protocol: "imap",
    protocols: ["imap"],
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

/** A promise the test settles when it wants to. */
function later<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

const settle = () => act(async () => void (await new Promise((resume) => setTimeout(resume, 0))));
const run = (step: () => unknown) => act(async () => void step());
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const noButton = (name: string) => screen.queryByRole("button", { name });
const press = async (name: string) => {
  await run(() => fireEvent.click(button(name)));
  await settle();
};
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const fill = (label: string, value: string) => run(() => fireEvent.change(field(label), { target: { value } }));
const business = () => useSettings.getState().businessAccounts;

function show(value: ImportDone, onSignatures = vi.fn(), onClose = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <ReceivedResult done={value} onClose={onClose} onSignatures={onSignatures} />
    </QueryClientProvider>,
  );
  return { ...view, onSignatures, onClose };
}

/** Opens the sign-in of the only mailbox that needs one, types a password and sends it. */
async function signIn() {
  await press(texts.signIn);
  await fill(en.account.password, "secret");
  await press(en.account.connect);
}

describe("the result of a received transfer", () => {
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
    useSettings.setState({ tone: "neutral", workspaces: false, activeWorkspace: "private", businessAccounts: [] });
    listIdentities.mockResolvedValue([]);
    addIdentity.mockImplementation(async (_account, email) => identity(email));
    addAccount.mockImplementation(async (input) => account(input.email));
    transferCancel.mockResolvedValue();
  });
  afterEach(cleanup);

  it("names what became of each mailbox and the aliases left out, and marks the business ones", async () => {
    const accounts = ["a", "b", "c", "d"].map((name) => mailbox(`${name}@example.org`, "new"));
    const { container } = show(
      done(accounts, [
        entry(0, "a@example.org", { business: true, skippedAliases: ["left@example.org"] }),
        entry(1, "b@example.org", { state: "failed", accountId: null, business: true }),
        entry(2, "c@example.org", { state: "exists", accountId: null }),
        entry(3, "d@example.org", { state: "repeated", accountId: null }),
      ]),
    );
    await settle();
    const rows = screen.getAllByRole("listitem").map((row) => row.textContent);
    for (const [name, state] of [
      ["a", texts.state.added],
      ["b", texts.state.failed],
      ["c", texts.state.exists],
      ["d", texts.state.repeated],
    ] as const) {
      expect(rows.some((row) => row?.includes(`Box ${name}@example.org`) && row.includes(state))).toBe(true);
    }
    expect(screen.getByText(texts.aliasesNotAdded)).toBeTruthy();
    for (const foreign of ["Box a@example.org", "a@example.org", "left@example.org"]) {
      expect([...container.querySelectorAll("bdi")].some((each) => each.textContent === foreign)).toBe(true);
    }
    expect(business()).toEqual(["id-0"]);
    expect(noButton(texts.signIn)).toBeNull();
    expect(screen.queryByText(texts.none)).toBeNull();
    expect(addAccount).not.toHaveBeenCalled();
  });

  it("says so when there is nothing to list", () => {
    show(done([mailbox("a@example.org", "new")]));
    expect(screen.getByText(texts.none)).toBeTruthy();
    expect(screen.queryByText(texts.onlyHere)).toBeNull();
  });

  it("offers a sign-in for each mailbox that needs one and starts none by itself", async () => {
    show(done([NEEDY, mailbox("two@example.org", "needsSignIn"), mailbox("here@example.org", "exists")]));
    await settle();
    expect(screen.getAllByRole("button", { name: texts.signIn })).toHaveLength(2);
    expect(screen.getByText("Box two@example.org")).toBeTruthy();
    expect(screen.queryByText("Box here@example.org")).toBeNull();
    expect(screen.getByText(texts.onlyHere)).toBeTruthy();
    expect(addAccount).not.toHaveBeenCalled();
    expect(addIdentity).not.toHaveBeenCalled();
    expect(business()).toEqual([]);
  });

  it("offers the sign-in when only the import says one is needed", () => {
    show(
      done([mailbox("a@example.org", "new")], [entry(0, "a@example.org", { state: "needsSignIn", accountId: null })]),
    );
    expect(button(texts.signIn)).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it("shows the servers on the sign-in step, keeps the address and looks nothing up", async () => {
    const jmapUrl = "https://jmap.foreign.example/session";
    show(done([{ ...NEEDY, jmapUrl, email: "miku@bücher.example" }]));
    await press(texts.signIn);
    expect(screen.getByText(texts.checkServers)).toBeTruthy();
    expect(screen.getByText(en.transfer.preview.typedTo)).toBeTruthy();
    for (const server of ["imap.foreign.example", "smtp.foreign.example", jmapUrl, "xn--bcher-kva.example"]) {
      expect(screen.getByText(server).tagName).toBe("BDI");
    }
    expect(screen.getByText("miku@bücher.example").tagName).toBe("BDI");
    expect(field(en.account.password).value).toBe("");
    expect(document.activeElement).not.toBe(field(en.account.password));
    expect(noButton(en.account.changeAddress)).toBeNull();
    expect(noButton(texts.signIn)).toBeNull();
    expect(noButton(en.transfer.done)).toBeNull();
    expect(discoverSettings).not.toHaveBeenCalled();
    expect(addAccount).not.toHaveBeenCalled();
  });

  it("shows a server as it was changed on the sign-in step", async () => {
    show(done([NEEDY]));
    await press(texts.signIn);
    await press(en.account.editServers);
    await run(() => fireEvent.change(screen.getAllByLabelText(en.account.host)[0]!, { target: { value: "own.test" } }));
    expect(screen.getByText("own.test").tagName).toBe("BDI");
    expect(screen.queryByText("imap.foreign.example")).toBeNull();
  });

  it("says on the sign-in step where else a password can go", async () => {
    show(done([NEEDY]));
    await press(texts.signIn);
    expect(screen.getByText(en.transfer.preview.otherAddresses)).toBeTruthy();
  });

  it("warns above the password field of servers off the site of the address", async () => {
    show(done([{ ...NEEDY, otherSite: true }]));
    await press(texts.signIn);
    const warning = screen.getByText(en.transfer.preview.otherSite);
    expect(warning.compareDocumentPosition(field(en.account.password)) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  it.each([
    ["password", false],
    ["google", true],
  ] as const)("doesn't warn so for a %s sign-in (servers off the site: %s)", async (auth, otherSite) => {
    show(done([{ ...NEEDY, auth, otherSite }]));
    await press(texts.signIn);
    expect(screen.getByText(texts.checkServers)).toBeTruthy();
    expect(screen.queryByText(en.transfer.preview.otherSite)).toBeNull();
  });

  it("names the sender name and the user name on the sign-in step, each in a <bdi>", async () => {
    show(done([{ ...NEEDY, displayName: "Miku Hatsune" }]));
    await press(texts.signIn);
    const labelled = (label: string) =>
      [...document.querySelectorAll("p")]
        .filter((line) => line.textContent.startsWith(label))
        .map((line) => line.querySelector("bdi")!.textContent);
    expect(labelled(en.transfer.preview.displayName)).toEqual(["Miku Hatsune"]);
    expect(labelled(en.transfer.preview.username)).toEqual([NEEDY.username]);
  });

  it.each(["google", "microsoft"] as const)("leaves that out for a sign-in with %s", async (auth) => {
    show(done([{ ...NEEDY, auth }]));
    await press(texts.signIn);
    expect(screen.getByText(texts.checkServers)).toBeTruthy();
    expect(screen.queryByText(en.transfer.preview.otherAddresses)).toBeNull();
  });

  it("says it once a password is chosen instead of Microsoft", async () => {
    show(done([{ ...NEEDY, auth: "microsoft" }]));
    await press(texts.signIn);
    expect(screen.queryByText(en.transfer.preview.otherAddresses)).toBeNull();
    await press(en.account.usePasswordInstead);
    expect(screen.getByText(en.transfer.preview.otherAddresses)).toBeTruthy();
  });

  it("brings the servers into view once, when a sign-in opens", async () => {
    const connecting = later<Account>();
    addAccount.mockReturnValue(connecting.promise);
    // jsdom has no scrolling of its own.
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const open = async (index: number) => {
      await run(() => fireEvent.click(screen.getAllByRole("button", { name: texts.signIn })[index]!));
      await settle();
    };
    try {
      show(done([NEEDY, mailbox("two@example.org", "needsSignIn")]));
      await settle();
      expect(scroll).not.toHaveBeenCalled();
      await open(0);
      expect(scroll.mock.calls).toEqual([[{ block: "start" }]]);
      const target = scroll.mock.contexts[0] as Element;
      expect(target.contains(screen.getByText("imap.foreign.example"))).toBe(true);
      expect(target.contains(field(en.account.password))).toBe(false);
      await fill(en.account.password, "secret");
      await press(en.account.connect);
      await press(texts.back);
      await open(1);
      expect(scroll).toHaveBeenCalledTimes(2);
      // Neither an edited server nor the first sign-in finishing meanwhile moves the window again.
      await press(en.account.editServers);
      await run(() =>
        fireEvent.change(screen.getAllByLabelText(en.account.host)[0]!, { target: { value: "own.test" } }),
      );
      await run(() => connecting.resolve(account(NEEDY.email)));
      await settle();
      expect(addIdentity).toHaveBeenCalledTimes(1);
      expect(scroll).toHaveBeenCalledTimes(2);
    } finally {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    }
  });

  it("goes back from the sign-in step, by its button and by Android's back", async () => {
    show(done([NEEDY]));
    expect(back.open).toBe(false);
    await press(texts.signIn);
    expect(back.open).toBe(true);
    await press(texts.back);
    expect(button(texts.signIn)).toBeTruthy();
    await press(texts.signIn);
    await run(() => back.close());
    expect(button(texts.signIn)).toBeTruthy();
    expect(addAccount).not.toHaveBeenCalled();
  });

  it("signs in with the transfer's settings, then adds the aliases and hands them on", async () => {
    const { onSignatures } = show(done([NEEDY], [], [signature]));
    await signIn();
    expect(addAccount).toHaveBeenCalledTimes(1);
    expect(addAccount.mock.calls[0]![0]).toEqual({
      displayName: "Miku",
      email: NEEDY.email,
      auth: "password",
      password: "secret",
      imap: NEEDY.imap,
      smtp: NEEDY.smtp,
      username: NEEDY.username,
      color: NEEDY.color,
      protocol: "imap",
      jmapUrl: undefined,
      signInAs: undefined,
      accountName: NEEDY.name,
      appPasswordName: undefined,
    });
    expect(addIdentity.mock.calls).toEqual([[`new-${NEEDY.email}`, "alias@example.org", "Alias"]]);
    expect(business()).toEqual([`new-${NEEDY.email}`]);
    expect(screen.getByText(texts.signedIn)).toBeTruthy();
    expect(screen.getByText("skipped@example.org")).toBeTruthy();
    expect(screen.queryByText("alias@example.org")).toBeNull();
    expect(noButton(texts.signIn)).toBeNull();
    expect(screen.queryByText(texts.onlyHere)).toBeNull();
    await press(texts.toSignatures);
    expect(onSignatures.mock.calls).toEqual([
      [
        {
          signedIn: [{ email: NEEDY.email, aliases: ["alias@example.org"] }],
          sendersBefore: ["before@example.org"],
        },
      ],
    ]);
  });

  it("signs in to a provider with the transfer's servers", async () => {
    const google = mailbox("g@example.com", "needsSignIn", { auth: "google" });
    show(done([google]));
    await press(texts.signIn);
    expect(screen.getByText(en.transfer.preview.signInTo.replace("{{provider}}", "Google"))).toBeTruthy();
    expect(screen.getByText("imap.foreign.example")).toBeTruthy();
    await press(en.account.oauthGoogle);
    expect(addAccount.mock.calls[0]![0]).toMatchObject({ auth: "google", password: undefined, imap: google.imap });
  });

  it.each([
    [true, "business"],
    [false, "private"],
  ])("starts the workspace choice with the mailbox's own (business: %s)", async (isBusiness, workspace) => {
    useSettings.setState({ workspaces: true, activeWorkspace: isBusiness ? "private" : "business" });
    show(done([{ ...NEEDY, business: isBusiness }]));
    await signIn();
    expect(business()).toEqual(workspace === "business" ? [`new-${NEEDY.email}`] : []);
  });

  it("keeps a workspace picked on the sign-in step", async () => {
    useSettings.setState({ workspaces: true });
    show(done([NEEDY]));
    await press(texts.signIn);
    await run(() => fireEvent.click(screen.getByRole("radio", { name: en.workspace.private })));
    await fill(en.account.password, "secret");
    await press(en.account.connect);
    expect(addAccount).toHaveBeenCalledTimes(1);
    expect(business()).toEqual([]);
  });

  it("stays on the sign-in step after a refusal and adds nothing", async () => {
    addAccount.mockRejectedValue(new BackendError("auth_failed", "no"));
    show(done([NEEDY]));
    await signIn();
    expect(screen.getByText(en.account.errorAuth)).toBeTruthy();
    expect(button(texts.back)).toBeTruthy();
    expect(addIdentity).not.toHaveBeenCalled();
    expect(business()).toEqual([]);
  });

  it("can't be left while the aliases are being added", async () => {
    const adding = later<Identity>();
    addIdentity.mockReturnValue(adding.promise);
    const { onSignatures, onClose } = show(done([NEEDY], [], [signature]));
    await signIn();
    expect(screen.getByText(texts.settingUp)).toBeTruthy();
    expect(button(texts.toSignatures).disabled).toBe(true);
    expect(button(en.transfer.done).disabled).toBe(true);
    await run(() => adding.resolve(identity("alias@example.org")));
    await settle();
    expect(button(texts.toSignatures).disabled).toBe(false);
    await press(en.transfer.done);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSignatures).not.toHaveBeenCalled();
  });

  it("finishes a sign-in whose form was left meanwhile", async () => {
    const connecting = later<Account>();
    addAccount.mockReturnValue(connecting.promise);
    show(done([NEEDY]));
    await signIn();
    await press(texts.back);
    await run(() => connecting.resolve(account(NEEDY.email)));
    await settle();
    expect(addIdentity).toHaveBeenCalledTimes(1);
    expect(screen.getByText(texts.signedIn)).toBeTruthy();
  });

  it("goes on to the signatures without the mailboxes nobody signed in to", async () => {
    const { onSignatures } = show(done([NEEDY], [], [signature]));
    await press(texts.toSignatures);
    expect(onSignatures.mock.calls[0]![0].signedIn).toEqual([]);
  });

  it("has no way to signatures when there are none, and a way out", async () => {
    const { onClose, onSignatures } = show(done([NEEDY]));
    expect(noButton(texts.toSignatures)).toBeNull();
    await press(en.transfer.done);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSignatures).not.toHaveBeenCalled();
  });

  it("takes the place of the preview inside the reception, padded once", async () => {
    transferOpen.mockResolvedValue({
      number: "n1",
      accounts: [NEEDY],
      signatures: [],
      settings: {},
    } as TransferPreview);
    transferImport.mockResolvedValue({ accounts: [], signatures: [signature] });
    const onClose = vi.fn();
    const client = new QueryClient();
    const { container } = render(
      <QueryClientProvider client={client}>
        <TransferReceive renderResult={(value) => <ReceivedResult done={value} onClose={onClose} />} />
      </QueryClientProvider>,
    );
    await settle();
    await press(en.transfer.receive.scan);
    await fill(en.transfer.receive.codeLabel, "CODE");
    await press(en.transfer.receive.open);
    await press(en.transfer.preview.import);
    expect(button(texts.signIn)).toBeTruthy();
    expect(noButton(en.transfer.preview.import)).toBeNull();
    // Without a way to signatures there is no button for it, also with signatures there.
    expect(noButton(texts.toSignatures)).toBeNull();
    expect(container.querySelectorAll(".px-6")).toHaveLength(1);
    await press(en.transfer.done);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
