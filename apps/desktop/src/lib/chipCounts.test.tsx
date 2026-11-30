import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CHIP_COUNT_LABELS,
  type Account,
  type ChipCounts,
  type ChipQuery,
  type Folder,
  type MailboxView,
} from "@/backend/types";
import { CHIP_RECOUNT_DELAY, chipLabelKey, chipShows, useChipCounts } from "@/lib/chipCounts";
import type { LabelEntry } from "@/lib/labelFilter";
import { queryKeys } from "@/lib/queries";
import { useSettings } from "@/state/settings";

const INBOX: MailboxView = { kind: "unified", role: "inbox" };
const SENT: MailboxView = { kind: "unified", role: "sent" };

const answer = (query: ChipQuery, all = 5): ChipCounts => ({
  all,
  unread: 2,
  flagged: 0,
  attachments: 1,
  labels: (query.labels ?? []).map((ref) => Number(ref.keyword.slice(1))),
});

const fake = {
  listAccounts: vi.fn(async (): Promise<Account[]> => []),
  listFolders: vi.fn(async (): Promise<Folder[]> => []),
  chipCounts: vi.fn(async (query: ChipQuery) => answer(query)),
};

vi.mock("@/backend/backend", async (original) => ({
  ...(await original<typeof import("@/backend/backend")>()),
  backend: () => fake,
}));

const entry = (index: number) =>
  ({ scope: "acc", accountIds: ["acc"], label: { id: `g${index}`, keyword: `k${index}` } }) as LabelEntry;

/** More labels than one call takes. */
const MANY = Array.from({ length: CHIP_COUNT_LABELS + 2 }, (_, index) => entry(index + 1));

function show(entries: LabelEntry[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const hook = renderHook(({ view }: { view: MailboxView }) => useChipCounts(view, entries), {
    initialProps: { view: INBOX },
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  const invalidate = () => client.invalidateQueries({ queryKey: queryKeys.threads });
  const reload = () => act(invalidate);
  return { ...hook, invalidate, reload };
}

/** Longer than counting again waits. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 3 * CHIP_RECOUNT_DELAY)));

/** The views counting was asked for, in order. */
const asked = () => fake.chipCounts.mock.calls.map(([query]) => query.view);

/** Holds back the next answer until it is sent. */
function holdNext() {
  let send!: (counts: ChipCounts) => void;
  fake.chipCounts.mockImplementationOnce(() => new Promise<ChipCounts>((resolve) => (send = resolve)));
  return (counts: ChipCounts) => act(async () => send(counts));
}

describe("chip numbers", () => {
  beforeEach(() => {
    fake.chipCounts.mockReset();
    fake.chipCounts.mockImplementation(async (query) => answer(query));
    useSettings.setState({ conversations: true, workspaces: false, unifiedHidden: [], unifiedFolders: [] });
  });
  afterEach(cleanup);

  it("hides what is empty or not counted, but never the kept chips", () => {
    const waiting = { filters: undefined, labels: {}, failed: false };
    expect(chipShows(waiting, undefined, false)).toBe(false);
    expect(chipShows(waiting, undefined, true)).toBe(true);
    expect(chipShows(waiting, 0, false)).toBe(false);
    expect(chipShows(waiting, 0, true)).toBe(true);
    expect(chipShows(waiting, 3, false)).toBe(true);
    expect(chipShows({ ...waiting, failed: true }, undefined, false)).toBe(true);
  });

  it("counts the view and files the labels under their chips", async () => {
    const { result } = show([entry(0), entry(7)]);
    expect(result.current).toEqual({ filters: undefined, labels: {}, failed: false });
    await waitFor(() => expect(result.current.filters).toEqual({ all: 5, unread: 2, flagged: 0, attachments: 1 }));
    expect(result.current.labels).toEqual({ "acc:g0": 0, "acc:g7": 7 });
    expect(fake.chipCounts).toHaveBeenCalledTimes(1);
    expect(fake.chipCounts.mock.calls[0]![0]).toMatchObject({
      view: INBOX,
      conversations: true,
      labels: [
        { keyword: "k0", accountIds: ["acc"] },
        { keyword: "k7", accountIds: ["acc"] },
      ],
    });
  });

  it("waits for the mailboxes and counts what the list takes in", async () => {
    const account = (id: string, email: string) => ({ id, email, protocol: "imap" }) as Account;
    let send!: (accounts: Account[]) => void;
    fake.listAccounts.mockImplementationOnce(() => new Promise<Account[]>((resolve) => (send = resolve)));
    fake.listFolders.mockResolvedValueOnce([{ id: "extra", accountId: "b", path: "Extra" } as Folder]);
    useSettings.setState({
      conversations: false,
      unifiedHidden: ["a@x.example"],
      unifiedFolders: [{ account: "b@x.example", folder: "Extra" }],
    });
    const { result } = show();
    await settle();
    expect(fake.chipCounts).not.toHaveBeenCalled();
    await act(async () => send([account("a", "a@x.example"), account("b", "b@x.example")]));
    await waitFor(() => expect(result.current.filters).toBeDefined());
    expect(fake.chipCounts.mock.lastCall![0]).toMatchObject({
      conversations: false,
      accountIds: ["b"],
      includeFolderIds: ["extra"],
    });
  });

  it("asks in several calls for more labels than one takes", async () => {
    const { result } = show(MANY);
    await waitFor(() => expect(result.current.filters).toBeDefined());
    expect(fake.chipCounts.mock.calls.map(([query]) => query.labels?.length)).toEqual([CHIP_COUNT_LABELS, 2]);
    expect(Object.keys(result.current.labels)).toHaveLength(MANY.length);
    expect(result.current.labels[chipLabelKey(MANY.at(-1)!)]).toBe(CHIP_COUNT_LABELS + 2);
  });

  it("asks for no further labels of a view that was left", async () => {
    const send = holdNext();
    const { result, rerender } = show(MANY);
    await waitFor(() => expect(fake.chipCounts).toHaveBeenCalledTimes(1));
    rerender({ view: SENT });
    await waitFor(() => expect(result.current.filters).toBeDefined());
    await send(answer({ view: INBOX, conversations: true }));
    await settle();
    expect(asked()).toEqual([INBOX, SENT, SENT]);
  });

  it("counts again when the lists load again", async () => {
    const { result, reload } = show();
    await waitFor(() => expect(result.current.filters?.all).toBe(5));
    fake.chipCounts.mockImplementation(async (query) => answer(query, 4));
    await reload();
    await waitFor(() => expect(result.current.filters?.all).toBe(4));
  });

  it("counts once for reloads that come in a row", async () => {
    const { result, invalidate } = show();
    await waitFor(() => expect(result.current.filters?.all).toBe(5));
    fake.chipCounts.mockImplementation(async (query) => answer(query, 4));
    act(() => {
      void invalidate();
      void invalidate();
      void invalidate();
    });
    await waitFor(() => expect(result.current.filters?.all).toBe(4));
    await settle();
    expect(fake.chipCounts).toHaveBeenCalledTimes(2);
  });

  it("doesn't count again for a view that was left meanwhile", async () => {
    const { result, rerender, invalidate } = show();
    await waitFor(() => expect(result.current.filters).toBeDefined());
    act(() => void invalidate());
    rerender({ view: SENT });
    await settle();
    expect(asked()).toEqual([INBOX, SENT]);
  });

  it("keeps the numbers until the next view's are there", async () => {
    const { result, rerender } = show();
    await waitFor(() => expect(result.current.filters?.all).toBe(5));
    const send = holdNext();
    rerender({ view: SENT });
    expect(result.current.filters?.all).toBe(5);
    await send(answer({ view: SENT, conversations: true }, 9));
    await waitFor(() => expect(result.current.filters?.all).toBe(9));
  });

  it("drops the numbers when counting fails, and takes them up again", async () => {
    const { result, reload } = show([entry(1)]);
    await waitFor(() => expect(result.current.filters).toBeDefined());
    fake.chipCounts.mockRejectedValueOnce(new Error("busy"));
    await reload();
    await waitFor(() => expect(result.current).toEqual({ filters: undefined, labels: {}, failed: true }));
    await reload();
    await waitFor(() => expect(result.current.failed).toBe(false));
    expect(result.current.filters?.all).toBe(5);
  });

  it("stays failed while a view that never counted tries again", async () => {
    const { result, rerender, invalidate } = show();
    await waitFor(() => expect(result.current.filters).toBeDefined());
    fake.chipCounts.mockRejectedValueOnce(new Error("broken"));
    rerender({ view: SENT });
    await waitFor(() => expect(result.current.failed).toBe(true));
    holdNext();
    act(() => void invalidate());
    await waitFor(() => expect(fake.chipCounts).toHaveBeenCalledTimes(3));
    expect(result.current).toEqual({ filters: undefined, labels: {}, failed: true });
  });

  it("stays failed, not back to older numbers, until the next view has answered", async () => {
    const { result, rerender } = show();
    await waitFor(() => expect(result.current.filters).toBeDefined());
    fake.chipCounts.mockRejectedValueOnce(new Error("broken"));
    rerender({ view: SENT });
    await waitFor(() => expect(result.current.failed).toBe(true));
    const send = holdNext();
    rerender({ view: { kind: "unified", role: "drafts" } });
    expect(result.current).toEqual({ filters: undefined, labels: {}, failed: true });
    await send(answer({ view: INBOX, conversations: true }, 7));
    await waitFor(() => expect(result.current.filters?.all).toBe(7));
    expect(result.current.failed).toBe(false);
  });
});
