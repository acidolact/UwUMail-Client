import "@/test/dom";
import { QueryClient, QueryClientProvider, type InfiniteData } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Folder, Message, MovedMessage, ThreadDetail, ThreadPage, ThreadSummary } from "@/backend/types";
import { useSelectionActions } from "@/features/mail/selection";
import { useThreadActions as useSwipeActions } from "@/features/mobile/threadActions";
import { i18n } from "@/i18n";
import { queryKeys, useFolders, useThreadActions, useThreads } from "@/lib/queries";
import { answerDeleteForever, useDeleteForever } from "@/state/deleteForever";
import { useLeaving } from "@/state/leaving";
import { useToasts } from "@/state/toasts";
import { useUi } from "@/state/ui";

const INBOX = { kind: "unified", role: "inbox" } as const;

const folder = (id: string, role: Folder["role"], unread: number): Folder => ({
  id,
  accountId: "a",
  name: id,
  path: id,
  role,
  parentId: null,
  selectable: true,
  unread,
  total: 5,
});
const row = (id: string) => ({ id, accountIds: ["a"], unreadCount: 1 }) as ThreadSummary;
const mail = (threadId: string, folderId: string) =>
  ({ id: `mail-${threadId}`, threadId, accountId: "a", folderId, flags: { seen: false } }) as Message;

/** A promise the test settles when it wants to, like a slow server. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

/** What the engine holds: the rows of the list, and the folder its mail lies in. */
let rows = ["t1", "t2", "t3"];
let lies = "inbox";
const page = (ids: string[]): ThreadPage => ({ threads: ids.map(row) });

const fake = {
  listAccounts: vi.fn(async () => []),
  listFolders: vi.fn(async () => [folder("inbox", "inbox", 3), folder("trash", "trash", 0)]),
  listThreads: vi.fn(async () => page(rows)),
  getThread: vi.fn(async (id: string): Promise<ThreadDetail> => ({ thread: row(id), messages: [mail(id, lies)] })),
  trash: vi.fn(async (_ids: string[]): Promise<MovedMessage[]> => []),
  deleteForever: vi.fn(async (ids: string[]) => ids.length),
};

vi.mock("@/backend/backend", async (original) => ({
  ...(await original<typeof import("@/backend/backend")>()),
  backend: () => fake,
}));

async function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = renderHook(
    () => ({
      list: useThreads(useUi.getState().view, "all", ""),
      folders: useFolders(),
      card: useThreadActions(),
      swipe: useSwipeActions(),
      selection: useSelectionActions(),
    }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  const ids = () => view.result.current.list.data?.pages.flatMap((each) => each.threads.map((t) => t.id));
  const unread = () => view.result.current.folders.data?.[0]?.unread;
  await waitFor(() => expect(ids()).toEqual(rows));
  await waitFor(() => expect(unread()).toBe(3));
  act(() => useUi.getState().setVisibleThreadIds(rows));
  return { client, ids, unread, current: () => view.result.current, rerender: () => view.rerender() };
}

const errors = () => useToasts.getState().toasts.filter((each) => each.tone === "error");

describe("deleting shows at once", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("en");
  });

  beforeEach(() => {
    rows = ["t1", "t2", "t3"];
    lies = "inbox";
    // Back to the answers above, whatever a test before left behind.
    vi.resetAllMocks();
    useLeaving.setState({ batches: [] });
    useToasts.setState({ toasts: [] });
    useDeleteForever.setState({ pending: null });
    useUi.setState({ view: INBOX, selectedThreadId: null, visibleThreadIds: [], checkedThreadIds: [] });
  });

  afterEach(cleanup);

  it("takes the row and its unread count away before the mail is even looked up", async () => {
    const { ids, unread, current } = await show();
    const detail = deferred<ThreadDetail>();
    const moved = deferred<MovedMessage[]>();
    fake.getThread.mockImplementationOnce(() => detail.promise);
    fake.trash.mockImplementationOnce(() => moved.promise);

    let done!: Promise<boolean>;
    act(() => {
      done = current().card.trash(row("t1"));
    });
    await waitFor(() => expect(ids()).toEqual(["t2", "t3"]));
    expect(fake.trash).not.toHaveBeenCalled();

    await act(async () => detail.resolve({ thread: row("t1"), messages: [mail("t1", "inbox")] }));
    await waitFor(() => expect(unread()).toBe(2));
    expect(fake.trash).toHaveBeenCalledWith(["mail-t1"]);

    rows = ["t2", "t3"];
    await act(async () => moved.resolve([]));
    await expect(done).resolves.toBe(true);
    expect(useLeaving.getState().batches).toEqual([]);
    expect(ids()).toEqual(["t2", "t3"]);
  });

  it("keeps the row away through refreshes and old answers, also after it worked", async () => {
    const { client, ids, current } = await show();
    const moved = deferred<MovedMessage[]>();
    fake.trash.mockImplementationOnce(() => moved.promise);
    let done!: Promise<boolean>;
    act(() => {
      done = current().card.trash(row("t1"));
    });
    await waitFor(() => expect(fake.trash).toHaveBeenCalled());

    // A background refresh while the server still has the mail.
    await act(() => client.invalidateQueries({ queryKey: queryKeys.threads }));
    expect(ids()).toEqual(["t2", "t3"]);

    // Another one that is still on its way when the deletion is done, and answers afterwards.
    const old = deferred<ThreadPage>();
    const later = deferred<ThreadPage>();
    fake.listThreads.mockImplementationOnce(() => old.promise).mockImplementation(() => later.promise);
    act(() => void client.invalidateQueries({ queryKey: queryKeys.threads }));
    await act(async () => moved.resolve([]));
    await waitFor(() => expect(useLeaving.getState().batches).toEqual([]));
    await act(async () => old.resolve(page(["t1", "t2", "t3"])));
    expect(ids()).toEqual(["t2", "t3"]);
    const cached = client.getQueriesData<InfiniteData<ThreadPage>>({ queryKey: queryKeys.threads });
    expect(cached[0]?.[1]?.pages[0]?.threads.map((each) => each.id)).toEqual(["t2", "t3"]);

    await act(async () => later.resolve(page(["t2", "t3"])));
    await expect(done).resolves.toBe(true);
  });

  it("drops a list that was first asked for while the server still had the mail", async () => {
    const { ids, current, rerender } = await show();
    const moved = deferred<MovedMessage[]>();
    fake.trash.mockImplementationOnce(() => moved.promise);
    let done!: Promise<boolean>;
    act(() => {
      done = current().card.trash(row("t1"));
    });
    await waitFor(() => expect(fake.trash).toHaveBeenCalled());

    // Another list opens now, and its first answer comes only after the deletion is done.
    const old = deferred<ThreadPage>();
    fake.listThreads.mockImplementationOnce(() => old.promise);
    act(() => useUi.setState({ view: { kind: "unified", role: "unread" } }));
    rerender();
    await waitFor(() => expect(fake.listThreads).toHaveBeenCalledTimes(2));
    rows = ["t2", "t3"];
    await act(async () => moved.resolve([]));
    await expect(done).resolves.toBe(true);
    await act(async () => old.resolve(page(["t1", "t2", "t3"])));
    expect(ids()).toEqual(["t2", "t3"]);
  });

  it("brings the row and the count back and says why when the server refuses", async () => {
    const { ids, unread, current } = await show();
    const moved = deferred<MovedMessage[]>();
    fake.trash.mockImplementationOnce(() => moved.promise);
    let done!: Promise<boolean>;
    act(() => {
      done = current().card.trash(row("t2"));
    });
    await waitFor(() => expect(unread()).toBe(2));
    expect(ids()).toEqual(["t1", "t3"]);

    await act(async () => moved.reject(new Error("The server said no.")));
    await expect(done).resolves.toBe(false);
    await waitFor(() => expect(ids()).toEqual(["t1", "t2", "t3"]));
    await waitFor(() => expect(unread()).toBe(3));
    expect(errors().map((each) => each.message)).toEqual(["The server said no."]);
  });

  it("brings the row back when the mail can't be looked up", async () => {
    const { ids, current } = await show();
    fake.getThread.mockImplementationOnce(async () => {
      throw new Error("Not reachable.");
    });
    await act(() => current().selection.trash(["t1"]));
    expect(fake.trash).not.toHaveBeenCalled();
    expect(ids()).toEqual(["t1", "t2", "t3"]);
    expect(errors().map((each) => each.message)).toEqual(["Not reachable."]);
  });

  it.each(["swipe", "selection"] as const)("takes several rows away at once (%s)", async (way) => {
    const { ids, current } = await show();
    const moved = deferred<MovedMessage[]>();
    fake.trash.mockImplementationOnce(() => moved.promise);
    act(() => useUi.setState({ selectedThreadId: "t1", checkedThreadIds: ["t1", "t2"] }));
    let done!: Promise<unknown>;
    act(() => {
      done =
        way === "swipe"
          ? current().swipe.run("trash", [row("t1"), row("t2")])
          : current().selection.trash(["t2", "t1"]);
    });
    await waitFor(() => expect(ids()).toEqual(["t3"]));
    // The open conversation hands over to the next one that stays, and the ticks go.
    expect(useUi.getState().selectedThreadId).toBe("t3");
    expect(useUi.getState().checkedThreadIds).toEqual([]);

    rows = ["t3"];
    await act(async () => moved.resolve([]));
    await expect(done).resolves.toBe(true);
    expect(ids()).toEqual(["t3"]);
  });

  it("closes the open conversation when it was the last one", async () => {
    const { current } = await show();
    act(() => useUi.setState({ selectedThreadId: "t3" }));
    await act(() => current().selection.trash(["t3"]));
    expect(useUi.getState().selectedThreadId).toBeNull();
  });

  it("asks first in the trash: the row waits for the answer, then goes at once", async () => {
    lies = "trash";
    useUi.setState({ view: { kind: "folder", accountId: "a", folderId: "trash" } });
    const { ids, current } = await show();

    let done!: Promise<boolean>;
    act(() => {
      done = current().card.trash(row("t1"));
    });
    await waitFor(() => expect(useDeleteForever.getState().pending).not.toBeNull());
    expect(ids()).toEqual(["t1", "t2", "t3"]);
    await act(async () => answerDeleteForever(false));
    await expect(done).resolves.toBe(false);
    expect(ids()).toEqual(["t1", "t2", "t3"]);
    expect(fake.deleteForever).not.toHaveBeenCalled();

    const gone = deferred<number>();
    fake.deleteForever.mockImplementationOnce(() => gone.promise);
    act(() => {
      done = current().card.trash(row("t1"));
    });
    await waitFor(() => expect(useDeleteForever.getState().pending).not.toBeNull());
    await act(async () => answerDeleteForever(true));
    await waitFor(() => expect(ids()).toEqual(["t2", "t3"]));
    rows = ["t2", "t3"];
    await act(async () => gone.resolve(1));
    await expect(done).resolves.toBe(true);
    expect(ids()).toEqual(["t2", "t3"]);
  });
});
