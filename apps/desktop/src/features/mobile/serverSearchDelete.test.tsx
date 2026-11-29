import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadBackend } from "@/backend/backend";
import type { MailboxView, MovedMessage, ThreadPage, ThreadQuery, ThreadSummary } from "@/backend/types";
import { i18n } from "@/i18n";
import { trashThreads } from "@/lib/queries";
import { answerDeleteForever, useDeleteForever } from "@/state/deleteForever";
import { useLeaving } from "@/state/leaving";
import { useToasts } from "@/state/toasts";
import { runLastUndo } from "@/state/undo";
import { useUi } from "@/state/ui";
import { MobileList } from "./MobileList";

const server = vi.hoisted(() => ({ search: vi.fn<(query: ThreadQuery) => Promise<ThreadPage | null>>() }));

vi.mock("@/backend/mobile", async (original) => ({
  ...(await original<typeof import("@/backend/mobile")>()),
  searchServer: server.search,
}));

// Only the app offers the server search; the mail still comes from the browser demo.
vi.mock("@/backend/backend", async (original) => ({
  ...(await original<typeof import("@/backend/backend")>()),
  isTauri: () => true,
}));

const INBOX: MailboxView = { kind: "unified", role: "inbox" };
const NOWHERE = "no mail says this";
const WAIT = { timeout: 5000 };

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

let demo: Awaited<ReturnType<typeof loadBackend>>;
/** Two conversations the local search doesn't find, as the server answers them. */
let found: ThreadSummary[];
let first: string;
let second: string;

const newest = async (view: MailboxView, limit: number) =>
  (await demo.listThreads({ view, filter: "all", search: "", conversations: true, limit })).threads;
const messagesOf = async (id: string) => (await demo.getThread(id, true)).messages;

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MobileList platform="android" onBack={() => {}} />
    </QueryClientProvider>,
  );
  return client;
}

const rows = () => [...document.querySelectorAll("[data-thread-id]")].map((row) => row.getAttribute("data-thread-id"));
const askServer = async () =>
  fireEvent.click(await screen.findByRole("button", { name: "Also search older mail on the server" }, WAIT));
/** One of the card's own quick actions. */
const press = (id: string, name: string) => {
  const card = document.querySelector<HTMLElement>(`[data-thread-id="${id}"]`)!;
  fireEvent.click(within(card).getByRole("button", { name }));
};

describe("deleting on a phone with results from the server search", () => {
  beforeAll(async () => {
    demo = await loadBackend();
    await i18n.changeLanguage("en");
  }, 30_000);

  beforeEach(async () => {
    found = await newest(INBOX, 2);
    [first, second] = [found[0]!.id, found[1]!.id];
    server.search.mockReset().mockImplementation(async () => ({ threads: found }));
    useLeaving.setState({ batches: [], gone: [] });
    useToasts.setState({ toasts: [] });
    useDeleteForever.setState({ pending: null });
    useUi.setState({
      view: INBOX,
      filter: "all",
      search: NOWHERE,
      selectedThreadId: null,
      visibleThreadIds: [],
      checkedThreadIds: [],
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("takes the result away at once and keeps it away", async () => {
    const moved = deferred<MovedMessage[]>();
    const trash = vi.spyOn(demo, "trash").mockImplementation(() => moved.promise);
    show();
    await askServer();
    await waitFor(() => expect(rows()).toEqual([first, second]), WAIT);

    press(first, "Delete");
    expect(rows()).toEqual([second]);
    expect(trash).not.toHaveBeenCalled();

    await waitFor(() => expect(trash).toHaveBeenCalled(), WAIT);
    await act(async () => moved.resolve([]));
    await waitFor(() => expect(useLeaving.getState().batches).toEqual([]), WAIT);
    expect(rows()).toEqual([second]);
  });

  it("brings the result back when the server refuses", async () => {
    vi.spyOn(demo, "trash").mockRejectedValue(new Error("The server said no."));
    show();
    await askServer();
    await waitFor(() => expect(rows()).toEqual([first, second]), WAIT);

    press(first, "Delete");
    expect(rows()).toEqual([second]);
    await waitFor(() => expect(rows()).toEqual([first, second]), WAIT);
    expect(useToasts.getState().toasts.map((each) => each.message)).toContain("The server said no.");
    expect(useLeaving.getState().gone).toEqual([]);
  });

  it("brings the result back after undo", async () => {
    vi.spyOn(demo, "trash").mockResolvedValue([{ id: "mail", fromFolderId: "folder" }]);
    const back = vi.spyOn(demo, "moveMessages").mockResolvedValue([]);
    show();
    await askServer();
    await waitFor(() => expect(rows()).toEqual([first, second]), WAIT);

    press(first, "Delete");
    await waitFor(() => expect(useLeaving.getState().gone).toEqual([[first]]), WAIT);
    await waitFor(() => expect(useLeaving.getState().batches).toEqual([]), WAIT);
    expect(rows()).toEqual([second]);

    act(() => void runLastUndo());
    await waitFor(() => expect(rows()).toEqual([first, second]), WAIT);
    expect(back).toHaveBeenCalledWith(["mail"], "folder");
  });

  it("leaves a deletion out of an answer that was still on its way, but trusts a later search", async () => {
    const answer = deferred<ThreadPage>();
    server.search.mockImplementationOnce(() => answer.promise);
    vi.spyOn(demo, "trash").mockResolvedValue([]);
    const client = show();
    await askServer();

    await act(() => trashThreads(client, [first], () => messagesOf(first)));
    await act(async () => answer.resolve({ threads: found }));
    await waitFor(() => expect(rows()).toEqual([second]), WAIT);

    act(() => useUi.setState({ search: `${NOWHERE} either` }));
    await askServer();
    await waitFor(() => expect(rows()).toEqual([first, second]), WAIT);
  });

  it("takes a result deleted for good away once it is confirmed", async () => {
    // Two conversations of one mailbox go into its trash first.
    const folders = await demo.listFolders("acc-private");
    const [inbox, trash] = (["inbox", "trash"] as const).map((role) => folders.find((folder) => folder.role === role)!);
    const two = await newest({ kind: "folder", accountId: "acc-private", folderId: inbox!.id }, 2);
    const messages = await Promise.all(two.map((thread) => messagesOf(thread.id)));
    await demo.trash(messages.flat().map((message) => message.id));
    const view: MailboxView = { kind: "folder", accountId: "acc-private", folderId: trash!.id };
    found = await newest(view, 2);
    const ids = found.map((thread) => thread.id);
    expect(ids).toHaveLength(2);
    const gone = deferred<number>();
    vi.spyOn(demo, "deleteForever").mockImplementation(() => gone.promise);
    useUi.setState({ view });
    show();
    await askServer();
    await waitFor(() => expect(rows()).toEqual(ids), WAIT);

    press(ids[0]!, "Delete forever");
    await waitFor(() => expect(useDeleteForever.getState().pending).not.toBeNull(), WAIT);
    expect(rows()).toEqual(ids);
    act(() => answerDeleteForever(true));
    await waitFor(() => expect(rows()).toEqual([ids[1]]), WAIT);
    await act(async () => gone.resolve(1));
    await waitFor(() => expect(useLeaving.getState().batches).toEqual([]), WAIT);
    expect(rows()).toEqual([ids[1]]);
  });

  it("still loads the next page when every loaded row is being deleted", async () => {
    let watched: Element | undefined;
    let comeNear = () => {};
    class Observer {
      seen: IntersectionObserverCallback;
      constructor(seen: IntersectionObserverCallback) {
        this.seen = seen;
      }
      observe(node: Element) {
        watched = node;
        comeNear = () =>
          this.seen([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
      }
      disconnect() {}
    }
    vi.stubGlobal("IntersectionObserver", Observer);

    const three = await newest(INBOX, 3);
    const third = three[2]!.id;
    const [a, b] = [three[0]!.id, three[1]!.id];
    let held = three;
    vi.spyOn(demo, "listThreads").mockImplementation(async (query) =>
      query.cursor
        ? { threads: held.slice(2) }
        : { threads: held.slice(0, 2), nextCursor: held.length > 2 ? "2" : undefined },
    );
    const moved = deferred<MovedMessage[]>();
    const trash = vi.spyOn(demo, "trash").mockImplementation(() => moved.promise);
    useUi.setState({ search: "" });
    const client = show();
    await waitFor(() => expect(rows()).toEqual([a, b]), WAIT);
    await waitFor(() => expect(watched).toBeDefined(), WAIT);

    let done!: Promise<boolean>;
    act(() => {
      done = trashThreads(client, [a, b], async () => [...(await messagesOf(a)), ...(await messagesOf(b))]);
    });
    expect(rows()).toEqual([]);
    expect(watched!.isConnected).toBe(true);
    await act(async () => comeNear());
    await waitFor(() => expect(rows()).toEqual([third]), WAIT);

    await waitFor(() => expect(trash).toHaveBeenCalled(), WAIT);
    held = three.slice(2);
    await act(async () => moved.resolve([]));
    await expect(done).resolves.toBe(true);
    await waitFor(() => expect(rows()).toEqual([third]), WAIT);
  });
});
