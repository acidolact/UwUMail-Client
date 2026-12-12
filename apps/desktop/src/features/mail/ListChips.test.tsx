import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { backend, loadBackend, type Backend } from "@/backend/backend";
import type { ChipCounts, ChipQuery, ListFilter } from "@/backend/types";
import { i18n } from "@/i18n";
import { queryKeys } from "@/lib/queries";
import { useUi } from "@/state/ui";
import { ThreadList } from "./ThreadList";

/** What the engine says: how many rows each filter stands for. */
let numbers: Record<ListFilter, number>;
let count: MockInstance<Backend["chipCounts"]>;

const answer = (query: ChipQuery): ChipCounts => ({
  ...numbers,
  labels: (query.labels ?? []).map(() => 0),
});

/** Holds back every answer asked from now on until it is let through. */
function hold() {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => (open = resolve));
  count.mockImplementation(async (query) => {
    await gate;
    return answer(query);
  });
  return () => act(async () => open());
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ThreadList variant="pro" />
    </QueryClientProvider>,
  );
  return () => act(() => client.invalidateQueries({ queryKey: queryKeys.threads }));
}

const row = () => screen.getByRole("toolbar", { name: "Search mail" });
const buttons = () => within(row()).getAllByRole("button");
/** The capsules as they read: each one's name. */
const chips = () => buttons().map((button) => button.getAttribute("aria-label"));
const shows = (expected: string[]) => waitFor(() => expect(chips()).toEqual(expected), { timeout: 5000 });
/** The numbers are asked for. */
const asked = () => waitFor(() => expect(count).toHaveBeenCalled(), { timeout: 5000 });
const click = (name: RegExp) => fireEvent.click(within(row()).getByRole("button", { name }));

describe("the filter capsules above the mail list", () => {
  beforeAll(async () => {
    await loadBackend();
    await i18n.changeLanguage("en");
  }, 30_000);

  beforeEach(() => {
    numbers = { all: 5, unread: 2, flagged: 0, attachments: 1 };
    count = vi.spyOn(backend(), "chipCounts").mockImplementation(async (query) => answer(query));
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    useUi.setState({ view: { kind: "unified", role: "inbox" }, filter: "all" });
  });

  it("hides the filters with no mail", async () => {
    show();
    await shows(["All", "Unread", "Attachments"]);
  });

  it("starts with “All” alone and adds the others when their numbers are there", async () => {
    const release = hold();
    show();
    await asked();
    expect(chips()).toEqual(["All"]);
    await release();
    await shows(["All", "Unread", "Attachments"]);
  });

  it("shows the picked filter from the start", async () => {
    useUi.setState({ filter: "flagged" });
    hold();
    show();
    await asked();
    expect(chips()).toEqual(["All", "Flagged"]);
  });

  it("keeps a picked filter that is empty, until another one is picked", async () => {
    useUi.setState({ filter: "flagged" });
    show();
    await shows(["All", "Unread", "Flagged", "Attachments"]);
    click(/^All/);
    await shows(["All", "Unread", "Attachments"]);
  });

  it("names only the filter that is on; the others are icons", async () => {
    show();
    await shows(["All", "Unread", "Attachments"]);
    expect(buttons().map((button) => button.textContent)).toEqual(["All", "", ""]);
    expect(buttons().map((button) => button.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);
    click(/^Unread/);
    await waitFor(() => expect(buttons().map((button) => button.textContent)).toEqual(["", "Unread", ""]));
    expect(useUi.getState().filter).toBe("unread");
  });

  it("never scrolls sideways and shows no label chips", async () => {
    show();
    await shows(["All", "Unread", "Attachments"]);
    expect(row().className).not.toContain("overflow-x");
    expect(count.mock.calls.every(([query]) => (query.labels ?? []).length === 0)).toBe(true);
  });

  it("follows the numbers whenever the lists load again", async () => {
    const reload = show();
    await shows(["All", "Unread", "Attachments"]);
    numbers = { all: 4, unread: 0, flagged: 1, attachments: 1200 };
    await reload();
    await shows(["All", "Flagged", "Attachments"]);
  });

  it("keeps the row as it is until another folder is counted", async () => {
    show();
    await shows(["All", "Unread", "Attachments"]);
    const release = hold();
    numbers = { all: 7, unread: 0, flagged: 3, attachments: 0 };
    act(() => useUi.getState().setView({ kind: "unified", role: "sent" }));
    expect(chips()).toEqual(["All", "Unread", "Attachments"]);
    await release();
    await shows(["All", "Flagged"]);
  });

  it("shows every filter when counting fails", async () => {
    count.mockRejectedValue(new Error("no counts"));
    show();
    await shows(["All", "Unread", "Flagged", "Attachments"]);
  });

  it("asks for the list before the numbers", async () => {
    const list = vi.spyOn(backend(), "listThreads");
    show();
    await waitFor(() => expect(count).toHaveBeenCalled(), { timeout: 5000 });
    expect(list.mock.invocationCallOrder[0]).toBeLessThan(count.mock.invocationCallOrder[0]!);
  });
});
