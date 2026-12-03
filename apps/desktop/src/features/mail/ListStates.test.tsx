import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { backend, loadBackend } from "@/backend/backend";
import type { ThreadPage } from "@/backend/types";
import { i18n } from "@/i18n";
import { queryKeys } from "@/lib/queries";
import { useToasts } from "@/state/toasts";
import { useUi } from "@/state/ui";
import { useLabelDirectory } from "../labels/useLabels";
import { MobileList } from "../mobile/MobileList";
import { ThreadList } from "./ThreadList";

const EMPTY_PAGE: ThreadPage = { threads: [] };

function wrap(child: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={client}>{child}</QueryClientProvider>);
  return { client, ...view };
}

const lists = [
  {
    name: "the list on a desktop",
    ui: () => <ThreadList variant="pro" />,
    busy: () => document.querySelector("[data-thread-list]")!,
  },
  {
    name: "the list on a phone",
    ui: () => <MobileList platform="android" onBack={() => {}} />,
    busy: () => document.querySelector("[aria-busy]")!,
  },
] as const;

describe.each(lists)("$name", ({ ui, busy }) => {
  beforeAll(async () => {
    await loadBackend();
    await i18n.changeLanguage("en");
  }, 30_000);

  beforeEach(() => {
    useToasts.setState({ toasts: [] });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    useUi.setState({ view: { kind: "unified", role: "inbox" }, filter: "all", search: "" });
  });

  it("says so when the mail can't be loaded, and loads again on “Try again”", async () => {
    const spy = vi.spyOn(backend(), "listThreads").mockRejectedValue(new Error("offline"));
    wrap(ui());
    await screen.findByText("Couldn't load your mail");
    expect(screen.queryByText("You're all caught up")).toBeNull();
    spy.mockResolvedValue(EMPTY_PAGE);
    const calls = spy.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(spy.mock.calls.length).toBeGreaterThan(calls));
    await waitFor(() => expect(screen.queryByText("Couldn't load your mail")).toBeNull());
  });

  it("keeps the rows and tells the person when a refresh fails", async () => {
    const real = backend().listThreads.bind(backend());
    const spy = vi.spyOn(backend(), "listThreads").mockImplementation(real);
    const { client } = wrap(ui());
    await waitFor(() => expect(document.querySelector("[data-thread-id]")).not.toBeNull(), { timeout: 5000 });
    spy.mockRejectedValue(new Error("offline"));
    await act(() => client.invalidateQueries({ queryKey: queryKeys.threads }));
    await waitFor(() =>
      expect(useToasts.getState().toasts.map((each) => each.message)).toContain("Couldn't check for new mail"),
    );
    expect(document.querySelector("[data-thread-id]")).not.toBeNull();
    expect(screen.queryByText("Couldn't load your mail")).toBeNull();
  });

  it("dims the old rows and takes them out of reach while another view loads", async () => {
    const real = backend().listThreads.bind(backend());
    const spy = vi.spyOn(backend(), "listThreads").mockImplementation(real);
    wrap(ui());
    await waitFor(() => expect(document.querySelector("[data-thread-id]")).not.toBeNull(), { timeout: 5000 });
    expect(busy().getAttribute("aria-busy")).toBe("false");
    spy.mockImplementation(() => new Promise(() => {}));
    act(() => useUi.setState({ filter: "unread" }));
    await waitFor(() => expect(busy().getAttribute("aria-busy")).toBe("true"));
    expect(busy().hasAttribute("inert")).toBe(true);
    expect(busy().classList.contains("opacity-50")).toBe(true);
  });
});

describe("the label directory", () => {
  beforeAll(async () => {
    await loadBackend();
  }, 30_000);

  afterEach(() => vi.restoreAllMocks());

  it("counts as loaded when the scopes can't be fetched, so a label search doesn't wait for good", async () => {
    vi.spyOn(backend(), "assistScopes").mockRejectedValue(new Error("offline"));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useLabelDirectory(), {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.entries).toEqual([]);
  });
});
