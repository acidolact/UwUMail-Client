import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadBackend } from "@/backend/backend";
import type { DemoBackend } from "@/backend/demo";
import type { MovedMessage } from "@/backend/types";
import { MailboxNav } from "@/features/mail/MailboxNav";
import { ThreadReader } from "@/features/mail/ThreadReader";
import { startThreadDrag, THREAD_DRAG_TYPE } from "@/features/mail/threadDrag";
import { MobileReader } from "@/features/mobile/MobileReader";
import { buildCommands } from "@/features/shell/commands";
import { i18n, translate } from "@/i18n";
import { folderRefOf } from "@/lib/arrangement";
import { queryKeys, trashThreads, useThreads } from "@/lib/queries";
import { answerDeleteForever, useDeleteForever } from "@/state/deleteForever";
import { useLeaving } from "@/state/leaving";
import { useSettings } from "@/state/settings";
import { useToasts } from "@/state/toasts";
import { rememberUndo } from "@/state/undo";
import { useUi } from "@/state/ui";

const WAIT = { timeout: 5000 };
const ACCOUNT = "acc-private";
const INBOX_ID = `${ACCOUNT}:inbox`;
const TRASH_ID = `${ACCOUNT}:trash`;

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

let demo: DemoBackend;

/** The list of the view on screen, as the app's list reports it. */
function Rows() {
  const view = useUi((s) => s.view);
  const list = useThreads(view, "all", "");
  const ids = list.data?.pages.flatMap((page) => page.threads.map((thread) => thread.id)).join("|") ?? "";
  useEffect(() => {
    useUi.getState().setVisibleThreadIds(ids ? ids.split("|") : []);
  }, [ids]);
  return <output data-testid="rows">{ids}</output>;
}

const rows = () => screen.getByTestId("rows").textContent!.split("|").filter(Boolean);

function show(extra?: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Rows />
      {extra}
    </QueryClientProvider>,
  );
  return client;
}

async function loadedRows() {
  await waitFor(() => expect(rows().length).toBeGreaterThan(2), WAIT);
  await waitFor(() => expect(useUi.getState().visibleThreadIds).toEqual(rows()));
  return rows();
}

/** Opens a conversation the way the reader does: it is in the cache for the commands. */
async function open(client: QueryClient, threadId: string) {
  act(() => useUi.getState().selectThread(threadId));
  await act(() =>
    client.fetchQuery({
      queryKey: [...queryKeys.thread, threadId, useSettings.getState().conversations],
      queryFn: () => demo.getThread(threadId, useSettings.getState().conversations),
    }),
  );
}

const command = (client: QueryClient, id: string) => buildCommands(client, translate).find((each) => each.id === id)!;

/** Puts the two newest conversations of the private inbox into its trash. */
async function fillTrash() {
  const view = { kind: "folder", accountId: ACCOUNT, folderId: INBOX_ID } as const;
  const page = await demo.listThreads({ view, filter: "all", search: "", conversations: true, limit: 2 });
  const details = await Promise.all(page.threads.map((thread) => demo.getThread(thread.id, true)));
  await demo.trash(details.flatMap((detail) => detail.messages.map((message) => message.id)));
}

/** Drops these list rows on the private mailbox's trash folder. */
async function dropOnPrivateTrash(threadIds: string[]) {
  const account = (await demo.listAccounts()).find((each) => each.id === ACCOUNT)!;
  const tree = await screen.findByRole("tree", { name: account.email }, WAIT);
  const target = await within(tree).findByRole("button", { name: translate("folder.trash") }, WAIT);
  const dataTransfer = { types: [THREAD_DRAG_TYPE], setData: () => {} } as unknown as DataTransfer;
  startThreadDrag(dataTransfer, threadIds);
  act(() => void fireEvent.drop(target, { dataTransfer }));
}

/** A row of the unified inbox that lies in one mailbox only: this one, or any other. */
async function rowOf(client: QueryClient, accountId: string, own = true) {
  await loadedRows();
  const threads = client
    .getQueriesData<{ pages: { threads: { id: string; accountIds: string[] }[] }[] }>({ queryKey: queryKeys.threads })
    .flatMap(([, data]) => data?.pages.flatMap((page) => page.threads) ?? []);
  return threads.find((thread) => thread.accountIds.every((each) => (each === accountId) === own))!.id;
}

const errors = () => useToasts.getState().toasts.filter((each) => each.tone === "error");

function PhoneReader() {
  const threadId = useUi((s) => s.selectedThreadId);
  return threadId ? <MobileReader threadId={threadId} /> : null;
}

describe("deleting the open mail shows at once", () => {
  beforeAll(async () => {
    demo = (await loadBackend()) as DemoBackend;
    await i18n.changeLanguage("en");
  }, 30_000);

  beforeEach(() => {
    useLeaving.setState({ batches: [] });
    useToasts.setState({ toasts: [] });
    useDeleteForever.setState({ pending: null });
    useSettings.setState({ conversations: true, unifiedFolders: [], expandedAccounts: [ACCOUNT] });
    useUi.setState({
      view: { kind: "unified", role: "inbox" },
      selectedThreadId: null,
      visibleThreadIds: [],
      checkedThreadIds: [],
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("delete key: the next conversation opens before the server answers, and z waits for it", async () => {
    const client = show();
    const [first, second] = await loadedRows();
    await open(client, first!);
    const older = vi.fn();
    rememberUndo(older);
    const gate = deferred<void>();
    const real = demo.trash.bind(demo);
    const trash = vi.spyOn(demo, "trash").mockImplementationOnce(async (ids) => {
      await gate.promise;
      return real(ids);
    });
    const back = vi.spyOn(demo, "moveMessages");

    let done!: Promise<unknown>;
    act(() => {
      done = Promise.resolve(command(client, "trash").run());
    });
    await waitFor(() => expect(useUi.getState().selectedThreadId).toBe(second));
    await waitFor(() => expect(rows()).not.toContain(first));
    await waitFor(() => expect(trash).toHaveBeenCalled());

    act(() => void command(client, "undo").run());
    expect(older).not.toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();

    await act(async () => gate.resolve());
    await act(() => done);
    act(() => void command(client, "undo").run());
    await waitFor(() => expect(back).toHaveBeenCalled(), WAIT);
    expect(older).not.toHaveBeenCalled();
    await waitFor(() => expect(rows()).toContain(first), WAIT);
  });

  it("delete key in the trash: asks first, then moves on at once, and comes back on failure", async () => {
    await fillTrash();
    useUi.setState({ view: { kind: "folder", accountId: ACCOUNT, folderId: TRASH_ID } });
    const client = show();
    await waitFor(() => expect(rows().length).toBeGreaterThan(1), WAIT);
    await waitFor(() => expect(useUi.getState().visibleThreadIds).toEqual(rows()));
    const [first, second] = rows();
    await open(client, first!);
    const gone = deferred<number>();
    const forever = vi.spyOn(demo, "deleteForever").mockImplementationOnce(() => gone.promise);

    let done!: Promise<unknown>;
    act(() => {
      done = Promise.resolve(command(client, "trash").run());
    });
    await waitFor(() => expect(useDeleteForever.getState().pending).not.toBeNull());
    expect(useUi.getState().selectedThreadId).toBe(first);
    expect(rows()).toContain(first);
    await act(async () => answerDeleteForever(false));
    await act(() => done);
    expect(useUi.getState().selectedThreadId).toBe(first);
    expect(forever).not.toHaveBeenCalled();

    act(() => {
      done = Promise.resolve(command(client, "trash").run());
    });
    await waitFor(() => expect(useDeleteForever.getState().pending).not.toBeNull());
    await act(async () => answerDeleteForever(true));
    await waitFor(() => expect(rows()).not.toContain(first));
    expect(useUi.getState().selectedThreadId).toBe(second);

    await act(async () => gone.reject(new Error("The server said no.")));
    await act(() => done);
    await waitFor(() => expect(rows()).toContain(first), WAIT);
    expect(errors().map((each) => each.message)).toEqual(["The server said no."]);
  });

  it("an open mail from the trash outside the trash view: asks before anything changes", async () => {
    await fillTrash();
    const client = show();
    await loadedRows();
    const view = { kind: "folder", accountId: ACCOUNT, folderId: TRASH_ID } as const;
    const page = await demo.listThreads({ view, filter: "all", search: "", conversations: true, limit: 50 });
    const id = page.threads[0]!.id;
    await open(client, id);

    let done!: Promise<unknown>;
    act(() => {
      done = Promise.resolve(command(client, "trash").run());
    });
    await waitFor(() => expect(useDeleteForever.getState().pending).not.toBeNull());
    expect(useUi.getState().selectedThreadId).toBe(id);
    await act(async () => answerDeleteForever(false));
    await act(() => done);
    expect(useUi.getState().selectedThreadId).toBe(id);
  });

  it.each([
    ["wide screen", <ThreadReader key="wide" variant="pro" />],
    ["phone", <PhoneReader key="phone" />],
  ])("reader button (%s): closes at once and brings the row back on failure", async (_name, reader) => {
    show(reader);
    const [first] = await loadedRows();
    const moved = deferred<MovedMessage[]>();
    const trash = vi.spyOn(demo, "trash").mockImplementationOnce(() => moved.promise);
    act(() => useUi.setState({ selectedThreadId: first!, checkedThreadIds: [first!] }));

    const button = await screen.findByRole("button", { name: translate("reader.trash") }, WAIT);
    act(() => void fireEvent.click(button));
    await waitFor(() => expect(useUi.getState().selectedThreadId).toBeNull());
    await waitFor(() => expect(rows()).not.toContain(first));
    expect(useUi.getState().checkedThreadIds).toEqual([]);
    await waitFor(() => expect(trash).toHaveBeenCalled());

    await act(async () => moved.reject(new Error("The server said no.")));
    await waitFor(() => expect(rows()).toContain(first), WAIT);
    expect(errors().map((each) => each.message)).toEqual(["The server said no."]);
  });

  it("a trashed single mail in the unified inbox: nothing changes before Nyu's question", async () => {
    await fillTrash();
    const account = (await demo.listAccounts()).find((each) => each.id === ACCOUNT)!;
    const folders = await demo.listFolders();
    const trash = folders.find((folder) => folder.id === TRASH_ID)!;
    useSettings.setState({ conversations: false, unifiedFolders: [folderRefOf(trash, account, folders)] });
    const client = show();
    const trashed = await demo.listThreads({
      view: { kind: "folder", accountId: ACCOUNT, folderId: TRASH_ID },
      filter: "all",
      search: "",
      conversations: false,
      limit: 50,
    });
    await waitFor(() => expect(rows()).toContain(trashed.threads[0]!.id), WAIT);
    await waitFor(() => expect(useUi.getState().visibleThreadIds).toEqual(rows()));
    const id = trashed.threads[0]!.id;
    act(() => useUi.setState({ selectedThreadId: id, checkedThreadIds: [id] }));

    let done!: Promise<boolean>;
    act(() => {
      done = trashThreads(client, [id], async () => (await demo.getThread(id, false)).messages);
    });
    await waitFor(() => expect(useDeleteForever.getState().pending).not.toBeNull(), WAIT);
    expect(useUi.getState().selectedThreadId).toBe(id);
    expect(useUi.getState().checkedThreadIds).toEqual([id]);
    expect(rows()).toContain(id);
    await act(async () => answerDeleteForever(false));
    await expect(done).resolves.toBe(false);
    expect(useUi.getState().selectedThreadId).toBe(id);
    expect(useUi.getState().checkedThreadIds).toEqual([id]);
  });

  it("dropped on the trash: the row goes before the mail is looked up, and comes back on failure", async () => {
    const client = show(<MailboxNav />);
    const id = await rowOf(client, ACCOUNT);
    act(() => useUi.setState({ selectedThreadId: id, checkedThreadIds: [id] }));
    const lookup = deferred<void>();
    const real = demo.getThread.bind(demo);
    vi.spyOn(demo, "getThread").mockImplementationOnce(async (threadId, conversations) => {
      await lookup.promise;
      return real(threadId, conversations);
    });
    const moved = deferred<MovedMessage[]>();
    const move = vi.spyOn(demo, "moveMessages").mockImplementationOnce(() => moved.promise);

    await dropOnPrivateTrash([id]);
    await waitFor(() => expect(rows()).not.toContain(id));
    expect(useUi.getState().selectedThreadId).not.toBe(id);
    expect(useUi.getState().checkedThreadIds).toEqual([]);
    expect(move).not.toHaveBeenCalled();

    await act(async () => lookup.resolve());
    await waitFor(() => expect(move).toHaveBeenCalledWith(expect.any(Array), TRASH_ID), WAIT);
    await act(async () => moved.reject(new Error("The server said no.")));
    await waitFor(() => expect(rows()).toContain(id), WAIT);
    expect(errors().map((each) => each.message)).toEqual(["The server said no."]);
  });

  it("dropped on the trash: gone for good from the list once it worked", async () => {
    const client = show(<MailboxNav />);
    const id = await rowOf(client, ACCOUNT);
    const move = vi.spyOn(demo, "moveMessages");

    await dropOnPrivateTrash([id]);
    await waitFor(() => expect(move).toHaveBeenCalled(), WAIT);
    await waitFor(() => expect(useLeaving.getState().batches).toEqual([]), WAIT);
    expect(rows()).not.toContain(id);
  });

  it("another mailbox's row dropped on the trash stays", async () => {
    const client = show(<MailboxNav />);
    const id = await rowOf(client, ACCOUNT, false);
    const move = vi.spyOn(demo, "moveMessages");

    await dropOnPrivateTrash([id]);
    expect(rows()).toContain(id);
    await waitFor(() => expect(errors()).toHaveLength(1), WAIT);
    expect(rows()).toContain(id);
    expect(move).not.toHaveBeenCalled();
  });

  it("a row of the trash dropped on that trash stays", async () => {
    await fillTrash();
    useUi.setState({ view: { kind: "folder", accountId: ACCOUNT, folderId: TRASH_ID } });
    show(<MailboxNav />);
    await waitFor(() => expect(rows().length).toBeGreaterThan(0), WAIT);
    const id = rows()[0]!;
    const moved = deferred<MovedMessage[]>();
    const move = vi.spyOn(demo, "moveMessages").mockImplementationOnce(() => moved.promise);

    await dropOnPrivateTrash([id]);
    await waitFor(() => expect(move).toHaveBeenCalled(), WAIT);
    expect(rows()).toContain(id);
    await act(async () => moved.resolve([]));
  });
});
