import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message, MovedMessage, ThreadDetail, ThreadSummary } from "@/backend/types";
import { useSelectionActions } from "@/features/mail/selection";
import { useThreadActions as useSwipeActions } from "@/features/mobile/threadActions";
import { i18n } from "@/i18n";
import { useToasts } from "@/state/toasts";
import { useUi } from "@/state/ui";

const row = (id: string) => ({ id, accountIds: ["a"], unreadCount: 1, flagged: false }) as ThreadSummary;
const mail = (threadId: string) =>
  ({ id: `mail-${threadId}`, threadId, accountId: "a", folderId: "inbox", flags: { seen: false } }) as Message;

const fake = {
  listAccounts: vi.fn(async () => []),
  listFolders: vi.fn(async () => []),
  getThread: vi.fn(async (id: string): Promise<ThreadDetail> => ({ thread: row(id), messages: [mail(id)] })),
  archive: vi.fn(async (_ids: string[]): Promise<MovedMessage[]> => []),
  markSpam: vi.fn(async (_ids: string[], _spam: boolean): Promise<MovedMessage[]> => []),
  setFlags: vi.fn(async (_ids: string[], _change: unknown): Promise<void> => undefined),
};

vi.mock("@/backend/backend", async (original) => ({
  ...(await original<typeof import("@/backend/backend")>()),
  backend: () => fake,
}));

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = renderHook(() => ({ selection: useSelectionActions(), swipe: useSwipeActions() }), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  return () => view.result.current;
}

const errors = () => useToasts.getState().toasts.filter((each) => each.tone === "error");

describe("actions on several conversations tell when they fail", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("en");
  });

  beforeEach(() => {
    vi.resetAllMocks();
    fake.listAccounts.mockResolvedValue([]);
    fake.listFolders.mockResolvedValue([]);
    fake.getThread.mockImplementation(async (id: string) => ({ thread: row(id), messages: [mail(id)] }));
    fake.archive.mockResolvedValue([]);
    fake.markSpam.mockResolvedValue([]);
    fake.setFlags.mockResolvedValue(undefined);
    useToasts.setState({ toasts: [] });
    useUi.setState({ moving: null, snoozing: null });
  });

  afterEach(cleanup);

  it.each(["archive", "spam", "read", "flag", "move"] as const)(
    "%s: a mail that can't be looked up gives a toast and a false answer",
    async (name) => {
      const current = show();
      fake.getThread.mockImplementation(async () => {
        throw new Error("Not reachable.");
      });
      const { selection } = current();
      let answer: boolean | undefined;
      await act(async () => {
        if (name === "archive") answer = await selection.archive(["t1"]);
        if (name === "spam") answer = await selection.spam(["t1"], true);
        if (name === "read") answer = await selection.read(["t1"], true);
        if (name === "flag") answer = await selection.flag(["t1"], true);
        if (name === "move") answer = await selection.move(["t1"]);
      });
      expect(answer).toBe(false);
      expect(errors().map((each) => each.message)).toEqual(["Not reachable."]);
      expect(fake.archive).not.toHaveBeenCalled();
      expect(fake.markSpam).not.toHaveBeenCalled();
      expect(fake.setFlags).not.toHaveBeenCalled();
      expect(useUi.getState().moving).toBeNull();
    },
  );

  it("a server that refuses gives a toast and a false answer", async () => {
    const current = show();
    fake.setFlags.mockRejectedValue(new Error("The server said no."));
    let answer: boolean | undefined;
    await act(async () => {
      answer = await current().selection.read(["t1"], true);
    });
    expect(answer).toBe(false);
    expect(errors().map((each) => each.message)).toEqual(["The server said no."]);
  });

  it("an action that went answers true and says nothing", async () => {
    const current = show();
    const answers: boolean[] = [];
    await act(async () => {
      answers.push(await current().selection.read(["t1", "t2"], true));
      answers.push(await current().selection.flag(["t1"], true));
      answers.push(await current().selection.archive(["t1"]));
      answers.push(await current().selection.spam(["t1"], true));
    });
    expect(answers).toEqual([true, true, true, true]);
    expect(errors()).toEqual([]);
    expect(fake.setFlags).toHaveBeenCalledWith(["mail-t1", "mail-t2"], { seen: true });
  });

  it("the phone's actions answer the same way", async () => {
    const current = show();
    fake.getThread.mockImplementationOnce(async () => {
      throw new Error("Not reachable.");
    });
    const answers: boolean[] = [];
    await act(async () => {
      answers.push(await current().swipe.run("flag", [row("t1")]));
      answers.push(await current().swipe.run("flag", [row("t1")]));
    });
    expect(answers).toEqual([false, true]);
    expect(errors().map((each) => each.message)).toEqual(["Not reachable."]);
    expect(fake.setFlags).toHaveBeenCalledTimes(1);

    fake.setFlags.mockRejectedValue(new Error("The server said no."));
    await act(async () => {
      answers.push(await current().swipe.run("read", [row("t1")]));
    });
    expect(answers).toEqual([false, true, false]);
  });
});
