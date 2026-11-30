import { describe, expect, it, vi } from "vitest";
import { DemoBackend } from "./demo";
import { CHIP_COUNT_LABELS, type ChipQuery, type LabelRef, type ListFilter, type MailboxView } from "./types";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (command: string, args?: unknown) => invoke(command, args),
  Channel: class {},
  convertFileSrc: (path: string) => path,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

const { TauriBackend } = await import("./tauri");

const FILTERS = ["all", "unread", "flagged", "attachments"] as const;
const INBOX: MailboxView = { kind: "unified", role: "inbox" };

/** How many rows the list itself shows under a chip: a filter, or a label. */
async function rows(demo: DemoBackend, query: ChipQuery, filter: ListFilter, label?: LabelRef) {
  const page = await demo.listThreads({
    view: query.view,
    filter,
    conversations: query.conversations,
    accountIds: query.accountIds,
    includeFolderIds: query.includeFolderIds,
    labels: label ? [[label]] : undefined,
    limit: 1000,
  });
  expect(page.nextCursor).toBeUndefined();
  return page.threads.length;
}

/** The demo's numbers, checked against the rows of its list. */
async function counted(demo: DemoBackend, query: ChipQuery) {
  const [counts, filters, labels] = await Promise.all([
    demo.chipCounts(query),
    Promise.all(FILTERS.map((filter) => rows(demo, query, filter))),
    Promise.all((query.labels ?? []).map((label) => rows(demo, query, "all", label))),
  ]);
  expect(FILTERS.map((filter) => counts[filter])).toEqual(filters);
  expect(counts.labels).toEqual(labels);
  return counts;
}

describe("chip counts", () => {
  it("asks the engine", async () => {
    const answer = { all: 3, unread: 1, flagged: 0, attachments: 0, labels: [2] };
    invoke.mockResolvedValueOnce(answer);
    const query: ChipQuery = { view: INBOX, conversations: true, labels: [{ keyword: "a", accountIds: ["acc"] }] };
    expect(await new TauriBackend().chipCounts(query)).toEqual(answer);
    expect(invoke).toHaveBeenLastCalledWith("chip_counts", { query });
  });

  it("agrees in the demo with the rows of the list", async () => {
    const demo = new DemoBackend();
    const page = await demo.listThreads({ view: INBOX, filter: "all", conversations: true, limit: 1000 });
    const long = page.threads.find((each) => each.messageCount > 1 && each.accountIds[0] === "acc-private")!;
    const { messages } = await demo.getThread(long.id, true);
    // A conversation with a label, one of whose mails lies in the trash.
    await demo.setKeywords(
      messages.map((message) => message.id),
      { chips: true },
    );
    await demo.trash([messages[0]!.id]);

    const trash = "acc-private:trash";
    const views: [MailboxView, string[]][] = [
      [INBOX, []],
      [INBOX, [trash]],
      [{ kind: "unified", role: "unread" }, [trash]],
      [{ kind: "unified", role: "flagged" }, []],
      [{ kind: "folder", accountId: "acc-private", folderId: trash }, []],
    ];
    const labels: LabelRef[] = [
      { keyword: "chips", accountIds: ["acc-private"] },
      { keyword: "chips", accountIds: ["acc-studio"] },
    ];
    for (const conversations of [true, false]) {
      for (const [view, includeFolderIds] of views) {
        await counted(demo, { view, conversations, includeFolderIds, labels });
      }
      await counted(demo, { view: INBOX, conversations, accountIds: ["acc-studio"], labels });
    }

    const inbox = await counted(demo, { view: INBOX, conversations: true, labels });
    expect(FILTERS.every((filter) => inbox[filter] > 0)).toBe(true);
    expect(inbox.labels).toEqual([1, 0]);
  });

  it("counts nothing without mailboxes and no more labels than the engine", async () => {
    const demo = new DemoBackend();
    const label: LabelRef = { keyword: "x", accountIds: ["acc-private"] };
    expect(await demo.chipCounts({ view: INBOX, conversations: true, accountIds: [], labels: [label] })).toEqual({
      all: 0,
      unread: 0,
      flagged: 0,
      attachments: 0,
      labels: [0],
    });
    const many = Array.from({ length: CHIP_COUNT_LABELS + 1 }, () => label);
    const counts = await demo.chipCounts({ view: INBOX, conversations: true, labels: many });
    expect(counts.labels).toHaveLength(CHIP_COUNT_LABELS);
  });
});
