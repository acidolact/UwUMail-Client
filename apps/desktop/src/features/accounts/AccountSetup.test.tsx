import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import type { Account, DiscoveredSettings, NewAccount } from "@/backend/types";
import { AccountSetup } from "./AccountSetup";

const discoverSettings = vi.fn<(email: string) => Promise<DiscoveredSettings>>();
const addAccount = vi.fn<(account: NewAccount) => Promise<Account>>();
const microsoftAdminConsentUrl = vi.fn<(email: string) => Promise<string>>();

vi.mock("@/backend/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/backend/backend")>()),
  backend: () => ({ discoverSettings, addAccount, microsoftAdminConsentUrl }),
}));

/** What discovery returns for a company domain it could not place. */
const guessed: DiscoveredSettings = {
  email: "alex@example-company.de",
  imap: { host: "imap.example-company.de", port: 993, security: "tls" },
  smtp: { host: "smtp.example-company.de", port: 465, security: "tls" },
  username: "alex@example-company.de",
  source: "guess",
};

const added: Account = {
  id: "a1",
  name: "Alex",
  email: "alex@example-company.de",
  displayName: "Alex",
  color: "pink",
  auth: "microsoft",
  status: { state: "idle" },
  protocol: "imap",
  protocols: ["imap"],
};

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AccountSetup onDone={() => {}} />
    </QueryClientProvider>,
  );
}

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

/** Walks the first step: type the address and let discovery answer. */
async function discover() {
  fireEvent.change(screen.getByLabelText("E-Mail-Adresse"), { target: { value: guessed.email } });
  click("Weiter");
  await screen.findByLabelText("Passwort");
}

describe("AccountSetup with Microsoft 365", () => {
  // jsdom reports en-US, and these assertions read the German wording.
  beforeAll(async () => {
    await i18n.changeLanguage("de");
  });

  beforeEach(() => {
    discoverSettings.mockReset().mockResolvedValue(guessed);
    addAccount.mockReset().mockResolvedValue(added);
    microsoftAdminConsentUrl
      .mockReset()
      .mockResolvedValue("https://login.microsoftonline.com/example-company.de/adminconsent?client_id=abc");
  });

  // Vitest runs without globals here, so the automatic cleanup is not registered.
  afterEach(cleanup);

  it("lets a company mailbox switch to Microsoft when discovery missed it", async () => {
    setup();
    await discover();

    click("Postfach bei Microsoft 365? Mit Microsoft anmelden");

    // The password is gone, because Exchange Online does not take one.
    expect(screen.queryByLabelText("Passwort")).toBeNull();
    click("Weiter mit Microsoft");

    await waitFor(() => expect(addAccount).toHaveBeenCalledTimes(1));
    expect(addAccount.mock.calls[0]![0]).toMatchObject({
      auth: "microsoft",
      email: guessed.email,
      imap: { host: "outlook.office365.com", port: 993, security: "tls" },
      smtp: { host: "smtp.office365.com", port: 587, security: "starttls" },
      password: undefined,
    });
  });

  it("sends a shared mailbox the address that signs in for it", async () => {
    setup();
    await discover();
    click("Postfach bei Microsoft 365? Mit Microsoft anmelden");

    click("Gemeinsames Postfach");
    fireEvent.change(await screen.findByLabelText("Anmelden als"), {
      target: { value: "alex@example-company.de" },
    });
    click("Weiter mit Microsoft");

    await waitFor(() => expect(addAccount).toHaveBeenCalledTimes(1));
    expect(addAccount.mock.calls[0]![0]).toMatchObject({
      username: guessed.email,
      signInAs: "alex@example-company.de",
    });
  });

  it("goes back to a password and shows the servers, which are wrong by then", async () => {
    setup();
    await discover();
    click("Postfach bei Microsoft 365? Mit Microsoft anmelden");
    click("Stattdessen mit Passwort anmelden");

    expect(await screen.findByLabelText("Passwort")).toBeTruthy();
    expect(screen.getByLabelText("Benutzername")).toBeTruthy();
  });

  it("explains a mailbox whose administrator switched IMAP off", async () => {
    const { BackendError } = await import("@/backend/backend");
    addAccount.mockRejectedValue(new BackendError("imap_disabled", "IMAP is switched off for this mailbox."));
    setup();
    await discover();
    click("Postfach bei Microsoft 365? Mit Microsoft anmelden");
    click("Weiter mit Microsoft");

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("IMAP abgeschaltet");
    expect(alert.textContent).toContain("Set-CASMailbox");
  });

  it("hands a refused company sign-in the link for its administrators", async () => {
    const { BackendError } = await import("@/backend/backend");
    addAccount.mockRejectedValue(new BackendError("admin_consent_required", "Needs an administrator."));
    setup();
    await discover();
    click("Postfach bei Microsoft 365? Mit Microsoft anmelden");
    click("Weiter mit Microsoft");

    expect((await screen.findByRole("alert")).textContent).toContain("Administration zugestimmt");
    expect(await screen.findByText(/adminconsent/)).toBeTruthy();
  });

  it("offers the link after any refused Microsoft sign-in, not only the named one", async () => {
    // Microsoft often shows its approval page instead of naming a reason.
    const { BackendError } = await import("@/backend/backend");
    addAccount.mockRejectedValue(new BackendError("auth_failed", "Sign-in was cancelled (access_denied)."));
    setup();
    await discover();
    click("Postfach bei Microsoft 365? Mit Microsoft anmelden");
    click("Weiter mit Microsoft");

    expect(await screen.findByText(/adminconsent/)).toBeTruthy();
  });

  it("keeps the link away from refusals an administrator cannot help with", async () => {
    const { BackendError } = await import("@/backend/backend");
    addAccount.mockRejectedValue(new BackendError("oauth_not_configured", "No client id in this build."));
    setup();
    await discover();
    click("Postfach bei Microsoft 365? Mit Microsoft anmelden");
    click("Weiter mit Microsoft");

    expect((await screen.findByRole("alert")).textContent).toContain("Zugangsdaten");
    expect(screen.queryByText(/adminconsent/)).toBeNull();
  });
});

describe("AccountSetup with iCloud", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("de");
  });

  afterEach(cleanup);

  it("doesn't bring up Microsoft", async () => {
    discoverSettings.mockReset().mockResolvedValue({
      ...guessed,
      providerName: "Apple iCloud",
      imap: { host: "imap.mail.me.com", port: 993, security: "tls" },
      smtp: { host: "smtp.mail.me.com", port: 587, security: "starttls" },
      source: "ispdb",
    });
    setup();
    await discover();

    expect(screen.queryByRole("button", { name: /Microsoft/ })).toBeNull();
  });
});

describe("AccountSetup with a UwUMail server", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("de");
  });

  /** Found only through the MX host, a UwUMail server that makes app passwords. */
  const throughMx: DiscoveredSettings = {
    email: "lorin@example.org",
    imap: { host: "mail.example.net", port: 993, security: "tls" },
    smtp: { host: "mail.example.net", port: 465, security: "tls" },
    username: "lorin@example.org",
    source: "mailserver",
    jmap: "https://mail.example.net/.well-known/jmap",
    viaMx: "mail.example.net",
    uwumailLogin: true,
  };

  beforeEach(() => {
    discoverSettings.mockReset().mockResolvedValue(throughMx);
    addAccount.mockReset().mockResolvedValue({ ...added, email: throughMx.email, auth: "password" });
  });

  afterEach(cleanup);

  async function discoverUwumail() {
    fireEvent.change(screen.getByLabelText("E-Mail-Adresse"), { target: { value: throughMx.email } });
    click("Weiter");
    await screen.findByLabelText("Name des App-Passworts");
  }

  it("shows the server the MX record led to, and signs in with UwUMail instead of a password", async () => {
    setup();
    await discoverUwumail();

    expect(screen.getAllByText("Server: mail.example.net").length).toBeGreaterThan(0);
    expect(screen.getByText(/MX-Eintrag/)).toBeTruthy();
    expect(screen.queryByLabelText("Passwort")).toBeNull();
    expect((screen.getByLabelText("Kontoname") as HTMLInputElement).value).toBe("lorin@example.org");

    fireEvent.change(screen.getByLabelText("Kontoname"), { target: { value: "Privat" } });
    fireEvent.change(screen.getByLabelText("Name des App-Passworts"), { target: { value: "Lorins MacBook" } });
    click("Mit UwUMail anmelden");

    await waitFor(() => expect(addAccount).toHaveBeenCalledTimes(1));
    const sent = addAccount.mock.calls[0]![0];
    expect(sent.appPasswordName).toBe("Lorins MacBook");
    expect(sent.password).toBeUndefined();
    expect(sent.accountName).toBe("Privat");
    expect(sent.auth).toBe("password");
    expect(sent.jmapUrl).toBe(throughMx.jmap);
  });

  it("keeps typing an app password one click away", async () => {
    setup();
    await discoverUwumail();

    click("Stattdessen App-Passwort eingeben");
    fireEvent.change(screen.getByLabelText("Passwort"), { target: { value: "app-secret" } });
    click("Verbinden");

    await waitFor(() => expect(addAccount).toHaveBeenCalledTimes(1));
    const sent = addAccount.mock.calls[0]![0];
    expect(sent.password).toBe("app-secret");
    expect(sent.appPasswordName).toBeUndefined();
    expect(screen.getByRole("button", { name: "Doch lieber mit UwUMail anmelden" })).toBeTruthy();
  });

  it("asks an older server for a password without saying anything", async () => {
    discoverSettings.mockResolvedValue({ ...throughMx, uwumailLogin: undefined, viaMx: undefined });
    setup();
    fireEvent.change(screen.getByLabelText("E-Mail-Adresse"), { target: { value: throughMx.email } });
    click("Weiter");
    await screen.findByLabelText("Passwort");
    expect(screen.queryByLabelText("Name des App-Passworts")).toBeNull();
    expect(screen.queryByText(/MX-Eintrag/)).toBeNull();
  });
});

describe("AccountSetup while connecting", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("de");
  });

  /** Completes the pending addAccount call, set by each test. */
  let finish: (account: Account) => void = () => {};

  beforeEach(() => {
    discoverSettings.mockReset().mockResolvedValue(guessed);
    addAccount.mockReset().mockImplementation(
      () =>
        new Promise<Account>((resolve) => {
          finish = resolve;
        }),
    );
  });

  afterEach(cleanup);

  const isDisabled = (name: string) => (screen.getByRole("button", { name }) as HTMLButtonElement).disabled;
  const isRadioDisabled = (name: string) => (screen.getByRole("radio", { name }) as HTMLButtonElement).disabled;

  it("locks the address and the Microsoft switch while a password is being checked", async () => {
    setup();
    await discover();
    expect(isDisabled("Andere Adresse verwenden")).toBe(false);
    expect(isDisabled("Postfach bei Microsoft 365? Mit Microsoft anmelden")).toBe(false);

    fireEvent.change(screen.getByLabelText("Passwort"), { target: { value: "secret" } });
    click("Verbinden");
    await waitFor(() => expect(addAccount).toHaveBeenCalledTimes(1));

    expect(isDisabled("Andere Adresse verwenden")).toBe(true);
    expect(isDisabled("Postfach bei Microsoft 365? Mit Microsoft anmelden")).toBe(true);

    finish(added);
    await waitFor(() => expect(isDisabled("Andere Adresse verwenden")).toBe(false));
  });

  it("locks the switch back to a password while the Microsoft sign-in waits", async () => {
    setup();
    await discover();
    click("Postfach bei Microsoft 365? Mit Microsoft anmelden");
    click("Weiter mit Microsoft");
    await waitFor(() => expect(addAccount).toHaveBeenCalledTimes(1));

    expect(isDisabled("Andere Adresse verwenden")).toBe(true);
    expect(isDisabled("Stattdessen mit Passwort anmelden")).toBe(true);

    finish(added);
    await waitFor(() => expect(isDisabled("Stattdessen mit Passwort anmelden")).toBe(false));
  });

  it("locks the sign-in choice and the protocol while the UwUMail sign-in waits", async () => {
    discoverSettings.mockResolvedValue({
      ...guessed,
      jmap: "https://mail.example-company.de/.well-known/jmap",
      uwumailLogin: true,
    });
    setup();
    fireEvent.change(screen.getByLabelText("E-Mail-Adresse"), { target: { value: guessed.email } });
    click("Weiter");
    await screen.findByLabelText("Name des App-Passworts");
    expect(isDisabled("Stattdessen App-Passwort eingeben")).toBe(false);
    expect(isRadioDisabled("IMAP & SMTP")).toBe(false);

    fireEvent.change(screen.getByLabelText("Name des App-Passworts"), { target: { value: "Test" } });
    click("Mit UwUMail anmelden");
    await waitFor(() => expect(addAccount).toHaveBeenCalledTimes(1));

    expect(isDisabled("Andere Adresse verwenden")).toBe(true);
    expect(isDisabled("Stattdessen App-Passwort eingeben")).toBe(true);
    expect(isRadioDisabled("IMAP & SMTP")).toBe(true);
    expect(isRadioDisabled("JMAP (empfohlen)")).toBe(true);

    finish(added);
    await waitFor(() => expect(isDisabled("Stattdessen App-Passwort eingeben")).toBe(false));
  });
});
