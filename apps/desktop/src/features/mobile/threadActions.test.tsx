import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Folder, Message, MovedMessage, ThreadDetail, ThreadPage, ThreadSummary } from "@/backend/types";
import { useThreadActions } from "@/features/mobile/threadActions";
import { i18n } from "@/i18n";
import { useFolders, useThreads } from "@/lib/queries";
import { useLeaving } from "@/state/leaving";
import { useToasts } from "@/state/toasts";
import { useUi } from "@/state/ui";

const INBOX = { kind: "unified", role: "inbox" } as const;

const folder = (id: string, role: Folder["role"]): Folder => ({
  id,
  accountId: "a",
  name: id,
  path: id,
  role,
  parentId: null,
  selectable: true,
  unread: 0,
  total: 5,
});
const row = (id: string) => ({ id, accountIds: ["a"], unreadCount: 0 }) as ThreadSummary;
const mail = (threadId: string) =>
  ({ id: `mail-${threadId}`, threadId, accountId: "a", folderId: "inbox", flags: { seen: true } }) as Message;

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

let rows = ["t1", "t2", "t3"];
const page = (ids: string[]): ThreadPage => ({ threads: ids.map(row) });

const fake = {
  listAccounts: vi.fn(async () => []),
  listFolders: vi.fn(async () => [folder("inbox", "inbox"), folder("trash", "trash")]),
  listThreads: vi.fn(async () => page(rows)),
  getThread: vi.fn(async (id: string): Promise<ThreadDetail> => ({ thread: row(id), messages: [mail(id)] })),
  archive: vi.fn(async (_ids: string[]): Promise<MovedMessage[]> => []),
  markSpam: vi.fn(async (_ids: string[], _spam: boolean): Promise<MovedMessage[]> => []),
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
      swipe: useThreadActions(),
    }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  const ids = () => view.result.current.list.data?.pages.flatMap((each) => each.threads.map((t) => t.id));
  await waitFor(() => expect(ids()).toEqual(rows));
  act(() => useUi.getState().setVisibleThreadIds(rows));
  return { ids, current: () => view.result.current };
}

const errors = () => useToasts.getState().toasts.filter((each) => each.tone === "error");

describe("swipe archive and spam show at once", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("en");
  });

  beforeEach(() => {
    rows = ["t1", "t2", "t3"];
    vi.resetAllMocks();
    useLeaving.setState({ batches: [] });
    useToasts.setState({ toasts: [] });
    useUi.setState({ view: INBOX, selectedThreadId: null, visibleThreadIds: [], checkedThreadIds: [] });
  });

  afterEach(cleanup);

  it("takes the row away before the mail is looked up, and keeps it away after the move", async () => {
    const { ids, current } = await show();
    const detail = deferred<ThreadDetail>();
    const moved = deferred<MovedMessage[]>();
    fake.getThread.mockImplementationOnce(() => detail.promise);
    fake.archive.mockImplementationOnce(() => moved.promise);

    let done!: Promise<unknown>;
    act(() => {
      done = current().swipe.run("archive", [row("t1")]);
    });
    await waitFor(() => expect(ids()).toEqual(["t2", "t3"]));
    expect(fake.archive).not.toHaveBeenCalled();

    await act(async () => detail.resolve({ thread: row("t1"), messages: [mail("t1")] }));
    expect(fake.archive).toHaveBeenCalledWith(["mail-t1"]);

    rows = ["t2", "t3"];
    await act(async () => moved.resolve([{ id: "mail-t1", fromFolderId: "inbox" } as MovedMessage]));
    await expect(done).resolves.toBe(true);
    expect(useLeaving.getState().batches).toEqual([]);
    expect(ids()).toEqual(["t2", "t3"]);
    const toast = useToasts.getState().toasts.at(-1);
    expect(toast?.tone).toBe("success");
    expect(toast?.action?.label).toBe("Undo");
  });

  it("brings the row back when archiving fails", async () => {
    const { ids, current } = await show();
    const moved = deferred<MovedMessage[]>();
    fake.archive.mockImplementationOnce(() => moved.promise);

    let done!: Promise<unknown>;
    act(() => {
      done = current().swipe.run("archive", [row("t1")]);
    });
    await waitFor(() => expect(ids()).toEqual(["t2", "t3"]));

    await act(async () => moved.reject(new Error("offline")));
    await expect(done).resolves.toBe(false);
    await waitFor(() => expect(ids()).toEqual(["t1", "t2", "t3"]));
    expect(useLeaving.getState().batches).toEqual([]);
    expect(errors().map((each) => each.message)).toContain("offline");
  });

  it("takes the row away at once for spam and moves the mail", async () => {
    const { ids, current } = await show();
    const detail = deferred<ThreadDetail>();
    fake.getThread.mockImplementationOnce(() => detail.promise);

    let done!: Promise<unknown>;
    act(() => {
      done = current().swipe.run("spam", [row("t2")], false);
    });
    await waitFor(() => expect(ids()).toEqual(["t1", "t3"]));

    rows = ["t1", "t3"];
    await act(async () => detail.resolve({ thread: row("t2"), messages: [mail("t2")] }));
    await expect(done).resolves.toBe(true);
    expect(fake.markSpam).toHaveBeenCalledWith(["mail-t2"], true);
    expect(ids()).toEqual(["t1", "t3"]);
  });

  it("brings the row back when marking spam fails, and takes mail out of junk with false", async () => {
    const { ids, current } = await show();
    fake.markSpam.mockRejectedValueOnce(new Error("no server"));
    await act(async () => void (await current().swipe.run("spam", [row("t2")], true)));
    expect(fake.markSpam).toHaveBeenCalledWith(["mail-t2"], false);
    await waitFor(() => expect(ids()).toEqual(["t1", "t2", "t3"]));
    expect(errors().map((each) => each.message)).toContain("no server");
  });
});
