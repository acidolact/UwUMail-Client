import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { backend, loadBackend, type Backend } from "@/backend/backend";
import type { AssistLabel, AssistScope, ChipCounts, ChipQuery, ListFilter } from "@/backend/types";
import { i18n } from "@/i18n";
import { queryKeys } from "@/lib/queries";
import { useUi } from "@/state/ui";
import { ThreadList } from "./ThreadList";

const label = (id: string, name: string, keyword: string) =>
  ({ id, name, keyword, description: "", color: null }) as AssistLabel;

/** What the engine says: how many rows each chip stands for. */
let numbers: Record<ListFilter, number>;
let labelNumbers: Record<string, number>;
let count: MockInstance<Backend["chipCounts"]>;

const answer = (query: ChipQuery): ChipCounts => ({
  ...numbers,
  labels: (query.labels ?? []).map((ref) => labelNumbers[ref.keyword] ?? 0),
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
/** The chips as they read: the name, then the number. */
const chips = () =>
  within(row())
    .getAllByRole("button")
    .map((button) => button.textContent);
const separators = () => [...row().children].filter((child) => child.tagName === "SPAN").length;
const shows = (expected: string[]) => waitFor(() => expect(chips()).toEqual(expected), { timeout: 5000 });
/** The labels are loaded and their numbers asked for. */
const labelsAsked = () =>
  waitFor(() => expect(count.mock.calls.some(([query]) => query.labels?.length === 2)).toBe(true), { timeout: 5000 });
const click = (name: RegExp) => fireEvent.click(within(row()).getByRole("button", { name }));

describe("the chips above the mail list", () => {
  beforeAll(async () => {
    await loadBackend();
    await i18n.changeLanguage("en");
  }, 30_000);

  beforeEach(async () => {
    numbers = { all: 5, unread: 2, flagged: 0, attachments: 1 };
    labelNumbers = { invoices: 3, travel: 0 };
    const accountIds = (await backend().listAccounts()).map((account) => account.id);
    vi.spyOn(backend(), "assistScopes").mockResolvedValue([{ id: "device", accountIds } as AssistScope]);
    vi.spyOn(backend(), "assistLabels").mockResolvedValue([
      label("l1", "Invoices", "invoices"),
      label("l2", "Travel", "travel"),
    ]);
    count = vi.spyOn(backend(), "chipCounts").mockImplementation(async (query) => answer(query));
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    useUi.setState({ view: { kind: "unified", role: "inbox" }, filter: "all", labelFilter: null });
  });

  it("shows the numbers and hides the empty chips", async () => {
    show();
    await shows(["All5", "Unread2", "Attachments1", "Invoices3"]);
    expect(separators()).toBe(1);
  });

  it("starts with “All” alone and adds the others when their numbers are there", async () => {
    const release = hold();
    show();
    await labelsAsked();
    expect(chips()).toEqual(["All"]);
    expect(separators()).toBe(0);
    await release();
    await shows(["All5", "Unread2", "Attachments1", "Invoices3"]);
  });

  it("shows the picked chips from the start", async () => {
    useUi.setState({ filter: "flagged", labelFilter: { scope: "device", labelId: "l2" } });
    hold();
    show();
    await labelsAsked();
    expect(chips()).toEqual(["All", "Flagged", "Travel"]);
    expect(separators()).toBe(1);
  });

  it("keeps a picked chip that is empty, until another one is picked", async () => {
    useUi.setState({ filter: "flagged", labelFilter: { scope: "device", labelId: "l2" } });
    show();
    await shows(["All5", "Unread2", "Flagged", "Attachments1", "Invoices3", "Travel"]);
    click(/^All/);
    click(/^Travel/);
    await shows(["All5", "Unread2", "Attachments1", "Invoices3"]);
  });

  it("draws no divider while no label chip shows", async () => {
    labelNumbers = {};
    show();
    await labelsAsked();
    await shows(["All5", "Unread2", "Attachments1"]);
    expect(separators()).toBe(0);
  });

  it("follows the numbers whenever the lists load again", async () => {
    const reload = show();
    await shows(["All5", "Unread2", "Attachments1", "Invoices3"]);
    numbers = { all: 4, unread: 0, flagged: 1, attachments: 1200 };
    labelNumbers = { travel: 2 };
    await reload();
    await shows(["All4", "Flagged1", "Attachments999+", "Travel2"]);
  });

  it("keeps the row as it is until another folder is counted", async () => {
    show();
    await shows(["All5", "Unread2", "Attachments1", "Invoices3"]);
    const release = hold();
    numbers = { all: 7, unread: 0, flagged: 3, attachments: 0 };
    labelNumbers = {};
    act(() => useUi.getState().setView({ kind: "unified", role: "sent" }));
    expect(chips()).toEqual(["All5", "Unread2", "Attachments1", "Invoices3"]);
    await release();
    await shows(["All7", "Flagged3"]);
    expect(separators()).toBe(0);
  });

  it("shows every chip without a number when counting fails", async () => {
    count.mockRejectedValue(new Error("no counts"));
    show();
    await shows(["All", "Unread", "Flagged", "Attachments", "Invoices", "Travel"]);
    expect(separators()).toBe(1);
  });

  it("asks for the list before the numbers", async () => {
    const list = vi.spyOn(backend(), "listThreads");
    show();
    await waitFor(() => expect(count).toHaveBeenCalled(), { timeout: 5000 });
    expect(list.mock.invocationCallOrder[0]).toBeLessThan(count.mock.invocationCallOrder[0]!);
  });
});
