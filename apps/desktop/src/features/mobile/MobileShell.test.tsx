import "@/test/dom";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The shell reads the platform once, when it is loaded: each platform loads its own copy.
const device = vi.hoisted(() => ({ android: true }));

vi.mock("@/lib/device", async (original) => ({
  ...(await original<typeof import("@/lib/device")>()),
  get isAndroid() {
    return device.android;
  },
}));

async function load(android: boolean) {
  device.android = android;
  vi.resetModules();
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  const { loadBackend } = await import("@/backend/backend");
  const { queryKeys } = await import("@/lib/queries");
  const { i18n } = await import("@/i18n");
  const { useUi } = await import("@/state/ui");
  const { MobileShell } = await import("./MobileShell");
  const demo = await loadBackend();
  /** Shows the shell and says which mailboxes it has loaded so far. */
  const show = () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MobileShell />
      </QueryClientProvider>,
    );
    return () => client.getQueryData(queryKeys.accounts);
  };
  return { demo, i18n, useUi, show };
}

const tabs = () => [...document.querySelectorAll("nav.uwu-tabbar .uwu-tab")];
const labels = () => tabs().map((tab) => tab.textContent);
const tab = (label: string) => tabs().find((each) => each.textContent === label)!;
const current = () => document.querySelector('nav.uwu-tabbar [aria-current="page"]')?.textContent;

describe("writing a mail on Android", () => {
  let app: Awaited<ReturnType<typeof load>>;

  beforeAll(async () => {
    app = await load(true);
  }, 30_000);

  beforeEach(async () => {
    await app.i18n.changeLanguage("en");
    app.useUi.setState({ compose: null, section: "mail", settingsOpen: null, selectedThreadId: null });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("is in the tab bar before the settings, five tabs at most, with no floating button", async () => {
    app.show();
    await waitFor(() => expect(labels()).toEqual(["Mail", "Calendar", "Contacts", "Write", "Settings"]));
    expect(document.querySelector(".uwu-fab")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Write" })).toHaveLength(1);
  });

  it.each([
    { language: "de", expected: ["Mail", "Kalender", "Kontakte", "Schreiben", "Optionen"] },
    { language: "ru", expected: ["Почта", "Календарь", "Контакты", "Написать", "Настройки"] },
  ])("has short names in $language", async ({ language, expected }) => {
    await app.i18n.changeLanguage(language);
    app.show();
    await waitFor(() => expect(labels()).toEqual(expected));
  });

  it("opens a new mail and keeps the tab that is showing", async () => {
    app.show();
    await waitFor(() => expect(tabs()).toHaveLength(5));
    fireEvent.click(tab("Write"));
    expect(app.useUi.getState().compose?.mode).toBe("new");
    expect(current()).toBe("Mail");

    app.useUi.setState({ compose: null });
    fireEvent.click(tab("Settings"));
    fireEvent.click(tab("Write"));
    expect(app.useUi.getState().compose?.mode).toBe("new");
    expect(current()).toBe("Settings");
    expect(app.useUi.getState().section).toBe("mail");
  });

  it("isn't offered without a mailbox", async () => {
    vi.spyOn(app.demo, "listAccounts").mockResolvedValue([]);
    vi.spyOn(app.demo, "calendarsAvailable").mockResolvedValue(false);
    vi.spyOn(app.demo, "contactsAvailable").mockResolvedValue(false);
    const accounts = app.show();
    await waitFor(() => expect(accounts()).toEqual([]));
    expect(labels()).toEqual(["Mail", "Settings"]);
  });

  it("leaves the layer of the add-mailbox dialog to the dialog", async () => {
    app.show();
    await waitFor(() => expect(tabs()).toHaveLength(5));
    app.useUi.setState({ addAccountOpen: true });
    await waitFor(() => expect((window.history.state as { uwuLayer?: boolean } | null)?.uwuLayer).toBe(true));
    await act(async () => {
      window.history.replaceState(null, "");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    // The one step back went to the mail list's layer: only the dialog itself closes the dialog.
    expect(app.useUi.getState().addAccountOpen).toBe(true);
    app.useUi.setState({ addAccountOpen: false });
  });
});

describe("writing a mail on the iPhone", () => {
  let app: Awaited<ReturnType<typeof load>>;

  beforeAll(async () => {
    app = await load(false);
  }, 30_000);

  afterEach(cleanup);

  it("stays top right, and the tab bar keeps its names", async () => {
    await app.i18n.changeLanguage("de");
    app.show();
    await waitFor(() => expect(labels()).toEqual(["Mail", "Kalender", "Kontakte", "Einstellungen"]));
    const write = await screen.findByRole("button", { name: "Schreiben" });
    expect(write.closest("nav.uwu-tabbar")).toBeNull();
    fireEvent.click(write);
    expect(app.useUi.getState().compose?.mode).toBe("new");
  });
});
