import "@/test/dom";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// The shell reads the platform once, when it is loaded: each platform loads its own copy.
const device = vi.hoisted(() => ({ android: true }));

vi.mock("@/lib/device", async (original) => ({
  ...(await original<typeof import("@/lib/device")>()),
  get isAndroid() {
    return device.android;
  },
}));

// jsdom lays nothing out: these check where the selection bar sits in the page, not how it looks.
async function load(android: boolean) {
  device.android = android;
  vi.resetModules();
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  const { loadBackend } = await import("@/backend/backend");
  const { i18n } = await import("@/i18n");
  const { useUi } = await import("@/state/ui");
  const { useToasts } = await import("@/state/toasts");
  const { MobileShell } = await import("./MobileShell");
  const demo = await loadBackend();
  await i18n.changeLanguage("en");
  const show = () =>
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MobileShell />
      </QueryClientProvider>,
    );
  const reset = () =>
    useUi.setState({
      section: "mail",
      view: { kind: "unified", role: "inbox" },
      filter: "all",
      search: "",
      settingsOpen: null,
      selectedThreadId: null,
      compose: null,
    });
  return { demo, useUi, useToasts, show, reset };
}

const WAIT = { timeout: 5000 };
const page = () => document.querySelector(".uwu-screen")!;
const tabBar = () => document.querySelector("nav.uwu-tabbar");
const rows = () => [...page().querySelectorAll("[data-thread-id]")];
const bar = () => screen.queryByRole("group", { name: /selected$/ });
const names = (inside: HTMLElement) =>
  within(inside)
    .getAllByRole("button")
    .map((button) => button.getAttribute("aria-label"));
const ACTIONS = ["Read", "Flag", "Archive", "Delete", "Move"];

/** Holds the first mail until the list selects it. */
async function selectFirst() {
  await waitFor(() => expect(rows().length).toBeGreaterThan(1), WAIT);
  const row = rows()[0]!;
  fireEvent.pointerDown(row);
  const found = await screen.findByRole("group", { name: "1 selected" }, WAIT);
  fireEvent.pointerUp(row);
  // The long press swallows the click that follows it.
  fireEvent.click(row.querySelector("button")!);
  return found;
}

describe("selecting mails on an Android phone", () => {
  let app: Awaited<ReturnType<typeof load>>;

  beforeAll(async () => {
    app = await load(true);
  }, 30_000);

  afterEach(() => {
    cleanup();
    app.reset();
  });

  it("leaves the top of the screen as it was", async () => {
    app.show();
    await waitFor(() => expect(rows().length).toBeGreaterThan(1), WAIT);
    const searchBar = page().querySelector(".uwu-searchbar");
    const filterRow = screen.getByRole("toolbar").parentElement!;
    const classes = page().className;
    expect(searchBar).not.toBeNull();

    await selectFirst();
    expect(page().querySelector(".uwu-searchbar")).toBe(searchBar);
    expect(page().querySelector(".uwu-navbar")).toBeNull();
    expect(page().hasAttribute("data-search")).toBe(true);
    expect(page().className).toBe(classes);
    expect(filterRow.firstElementChild).toBe(screen.getByRole("toolbar"));
  });

  it("puts the count and every action at the foot of the shell, where the tabs were", async () => {
    app.show();
    await waitFor(() => expect(tabBar()).not.toBeNull());
    const found = await selectFirst();
    expect(page().contains(found)).toBe(false);
    expect(found.parentElement).toBe(document.querySelector(".uwu-mshell"));
    expect([...found.classList]).toEqual(expect.arrayContaining(["absolute", "inset-x-0", "bottom-0", "z-20"]));
    expect(within(found).getByText("1 selected")).toBeTruthy();
    expect(names(found)).toEqual(["Clear selection", ...ACTIONS]);
    expect(screen.getAllByRole("button", { name: "Clear selection" })).toHaveLength(1);
    await waitFor(() => expect(tabBar()).toBeNull());

    fireEvent.click(rows()[1]!.querySelector("button")!);
    await waitFor(() => expect(screen.getByRole("group", { name: "2 selected" })).toBeTruthy());

    fireEvent.click(within(found).getByRole("button", { name: "Clear selection" }));
    expect(bar()).toBeNull();
    await waitFor(() => expect(tabBar()).not.toBeNull());
  });

  it("ends the selection once an action runs", async () => {
    app.show();
    const found = await selectFirst();
    fireEvent.click(within(found).getByRole("button", { name: "Flag" }));
    await waitFor(() => expect(bar()).toBeNull(), WAIT);
    await waitFor(() => expect(tabBar()).not.toBeNull());
  });

  it("keeps the selection when the action fails", async () => {
    app.show();
    const found = await selectFirst();
    const spy = vi.spyOn(app.demo, "getThread").mockRejectedValue(new Error("Not reachable."));
    fireEvent.click(within(found).getByRole("button", { name: "Flag" }));
    await waitFor(() => expect(spy).toHaveBeenCalled(), WAIT);
    await waitFor(() =>
      expect(app.useToasts.getState().toasts.map((each) => each.message)).toContain("Not reachable."),
    );
    expect(bar()).not.toBeNull();
    spy.mockRestore();
  });

  it("ends the selection with the back button and stays in the list", async () => {
    app.show();
    await selectFirst();
    await waitFor(() => expect(window.history.state).toEqual({ uwuLayer: true }));
    window.history.back();
    await waitFor(() => expect(bar()).toBeNull(), WAIT);
    await waitFor(() => expect(tabBar()).not.toBeNull());
    expect(screen.getByRole("toolbar")).toBeTruthy();
  });

  it("doesn't bring a selection back when an earlier search returns", async () => {
    app.show();
    await selectFirst();
    const input = page().querySelector(".uwu-searchbar input")!;
    fireEvent.change(input, { target: { value: "no mail says this" } });
    await waitFor(() => expect(bar()).toBeNull(), WAIT);
    fireEvent.change(input, { target: { value: "" } });
    await waitFor(() => expect(app.useUi.getState().search).toBe(""), WAIT);
    await waitFor(() => expect(rows().length).toBeGreaterThan(1), WAIT);
    expect(bar()).toBeNull();
    expect(tabBar()).not.toBeNull();
  });

  it("brings the trash folder's own buttons along", async () => {
    const trash = (await app.demo.listFolders("acc-private")).find((folder) => folder.role === "trash")!;
    const inbox = (await app.demo.listFolders("acc-private")).find((folder) => folder.role === "inbox")!;
    const page1 = await app.demo.listThreads({
      view: { kind: "folder", accountId: "acc-private", folderId: inbox.id },
      filter: "all",
      search: "",
      conversations: true,
      limit: 2,
    });
    const messages = await Promise.all(page1.threads.map((thread) => app.demo.getThread(thread.id, true)));
    await app.demo.trash(messages.flatMap((detail) => detail.messages.map((message) => message.id)));
    app.useUi.setState({ view: { kind: "folder", accountId: "acc-private", folderId: trash.id } });
    app.show();
    const found = await selectFirst();
    await waitFor(
      () =>
        expect(names(found)).toEqual([
          "Clear selection",
          "Empty trash",
          "Restore from backups",
          "Read",
          "Flag",
          "Archive",
          "Delete forever",
          "Move",
        ]),
      WAIT,
    );
  });
});

describe("selecting mails on the iPhone", () => {
  let app: Awaited<ReturnType<typeof load>>;

  beforeAll(async () => {
    app = await load(false);
  }, 30_000);

  afterEach(() => {
    cleanup();
    app.reset();
  });

  it("keeps the app bar and puts the actions at the foot", async () => {
    app.show();
    await waitFor(() => expect(rows().length).toBeGreaterThan(1), WAIT);
    const navBar = page().querySelector(".uwu-navbar");
    expect(navBar).not.toBeNull();

    const found = await selectFirst();
    expect(page().querySelector(".uwu-navbar")).toBe(navBar);
    expect(page().contains(found)).toBe(false);
    expect(names(found)).toEqual(["Clear selection", ...ACTIONS]);
    await waitFor(() => expect(tabBar()).toBeNull());
  });
});
