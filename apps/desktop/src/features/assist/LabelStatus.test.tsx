import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AssistLabel,
  AssistLabelLogEntry,
  AssistScope,
  LabelActivity,
  LabelRun,
  LabelRunLabel,
  LabelSource,
  ThreadSummary,
} from "@/backend/types";
import { ThreadRow } from "@/features/mail/ThreadRow";
import { i18n } from "@/i18n";
import { queryKeys } from "@/lib/queries";
import { ThreadLabelStatus } from "./LabelStatus";

const scope = (id: string, kind: "device" | "server", accountId: string) =>
  ({ id, kind, accountIds: [accountId], options: {} }) as AssistScope;

const label = (id: string, name: string, keyword: string) =>
  ({ id, name, keyword, description: "", color: null }) as AssistLabel;

const quiet: LabelActivity = { pending: [], failed: [], labelled: [] };

const fake = {
  assistScopes: vi.fn(async () => [scope("device", "device", "local"), scope("uwu", "server", "uwu")]),
  assistLabels: vi.fn(async () => [label("l1", "Invoices", "invoices"), label("l2", "Travel", "travel")]),
  assistLabelActivity: vi.fn(async () => quiet),
  assistLabelLog: vi.fn(async (): Promise<AssistLabelLogEntry[]> => []),
};

vi.mock("@/backend/backend", async (original) => ({
  ...(await original<typeof import("@/backend/backend")>()),
  backend: () => fake,
}));

const thread = (id: string, accountId = "local", keywords: string[] = []): ThreadSummary => ({
  id,
  accountIds: [accountId],
  subject: "Subject",
  participants: [{ email: "someone@example.com" }],
  snippet: "",
  lastDate: "2026-11-30T10:00:00Z",
  messageCount: 1,
  unreadCount: 0,
  flagged: false,
  hasAttachments: false,
  hasDraft: false,
  keywords,
});

const pending = (messageId: string, threadId: string, state: "waiting" | "working") => ({
  messageId,
  threadId,
  accountId: "local",
  state,
});

const set = (id: string, source: LabelSource, undone = false): LabelRunLabel => ({
  logId: `log-${id}`,
  id,
  name: id,
  source,
  undone,
});

const run = (messageId: string, createdAt: string, labels: LabelRunLabel[] = []): LabelRun => ({
  id: `run-${messageId}-${createdAt}`,
  accountId: "local",
  messageId,
  threadId: `thread-${messageId}`,
  subject: null,
  from: null,
  createdAt,
  trigger: "new",
  outcome: labels.length > 0 ? "labelled" : "failed",
  via: "device",
  providerName: "Mistral",
  model: "small",
  skipped: null,
  error: null,
  labels,
});

const entry = (emailId: string, labelId: string, undone = false) =>
  ({
    id: `entry-${emailId}-${labelId}`,
    emailId,
    threadId: `thread-${emailId}`,
    labelId,
    source: "ai",
    createdAt: "2026-11-30T09:00:00Z",
    undone,
    providerName: "Server model",
    model: null,
  }) as AssistLabelLogEntry;

function show(threads: ThreadSummary[], client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const tree = (rows: ThreadSummary[]) => (
    <QueryClientProvider client={client}>
      {rows.map((row) => (
        <div key={row.id} data-testid={row.id}>
          <ThreadLabelStatus thread={row} onClick={() => {}} />
        </div>
      ))}
    </QueryClientProvider>
  );
  const view = render(tree(threads));
  return (rows: ThreadSummary[]) => view.rerender(tree(rows));
}

/** What the icons of a row say. */
const says = (id: string) =>
  within(screen.getByTestId(id))
    .queryAllByRole("img")
    .map((icon) => icon.getAttribute("aria-label"));

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

describe("the labelling state of a row", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("en");
  });

  beforeEach(() => {
    vi.clearAllMocks();
    fake.assistLabelActivity.mockImplementation(async () => quiet);
    fake.assistLabelLog.mockImplementation(async () => []);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows working before waiting, and both before any pass", async () => {
    fake.assistLabelActivity.mockImplementation(async () => ({
      pending: [
        pending("a", "thread-a", "waiting"),
        pending("b", "thread-a", "working"),
        pending("c", "thread-c", "waiting"),
      ],
      failed: [run("c", "2026-11-30T09:00:00Z")],
      labelled: [],
    }));
    show([thread("thread-a"), thread("m:c"), thread("thread-c", "other"), thread("thread-x")]);
    await waitFor(() => expect(says("thread-a")).toEqual(["Being labelled"]));
    expect(says("m:c")).toEqual(["Waiting to be labelled"]);
    // The same thread id in another mailbox is another row.
    expect(says("thread-c")).toEqual([]);
    expect(says("thread-x")).toEqual([]);
    const spinner = within(screen.getByTestId("thread-a")).getByRole("img").querySelector("svg");
    expect(spinner?.getAttribute("class")).toContain("motion-reduce:animate-none");
    expect(fake.assistLabelActivity).toHaveBeenCalledTimes(1);
    expect(fake.assistLabelLog).not.toHaveBeenCalled();
  });

  it("shows a failure unless a label was set after it", async () => {
    fake.assistLabelActivity.mockImplementation(async () => ({
      pending: [],
      failed: [run("a", "2026-11-30T09:00:00Z"), run("b", "2026-11-30T09:00:00Z"), run("c", "2026-11-30T11:00:00Z")],
      labelled: [
        run("b", "2026-11-30T10:00:00Z", [set("l1", "rule")]),
        run("c", "2026-11-30T10:00:00Z", [set("l1", "rule")]),
      ],
    }));
    show([thread("thread-a"), thread("thread-b", "local", ["invoices"]), thread("thread-c", "local", ["invoices"])]);
    await waitFor(() => expect(says("thread-b")).toEqual(["Set automatically\nInvoices: Rule"]));
    expect(says("thread-a")).toEqual(["Labelling failed"]);
    expect(says("thread-c")).toEqual(["Labelling failed"]);
  });

  it("names who put each label of the row on", async () => {
    fake.assistLabelActivity.mockImplementation(async () => ({
      pending: [],
      failed: [],
      labelled: [
        run("a", "2026-11-30T10:00:00Z", [set("l1", "ai")]),
        run("a", "2026-11-30T09:00:00Z", [set("l1", "rule"), set("l2", "rule")]),
        run("b", "2026-11-30T10:00:00Z", [set("l1", "ai")]),
        run("c", "2026-11-30T10:00:00Z", [set("l1", "ai", true), set("l2", "ai")]),
      ],
    }));
    show([
      thread("thread-a", "local", ["invoices", "travel"]),
      thread("m:b", "local", ["invoices"]),
      // One label was undone, the other is no longer on the mail.
      thread("thread-c", "local", ["invoices"]),
    ]);
    await waitFor(() =>
      expect(says("thread-a")).toEqual(["Set automatically\nInvoices: AI · Mistral · small\nTravel: Rule"]),
    );
    expect(says("m:b")).toEqual(["Set by the assistant\nInvoices: AI · Mistral · small"]);
    expect(says("thread-c")).toEqual([]);
  });

  it("reads a server's log once for all its rows", async () => {
    fake.assistLabelLog.mockImplementation(async () => [entry("a", "l1"), entry("b", "l1"), entry("c", "l1", true)]);
    const rows = [
      thread("thread-a", "uwu", ["invoices"]),
      thread("m:b", "uwu", ["invoices"]),
      thread("thread-c", "uwu", ["invoices"]),
      thread("thread-d", "uwu"),
      thread("thread-e", "local", ["invoices"]),
    ];
    const rerender = show(rows);
    const said = ["Set by the assistant\nInvoices: AI · Server model"];
    await waitFor(() => expect(says("thread-a")).toEqual(said));
    expect(says("m:b")).toEqual(said);
    expect(says("thread-c")).toEqual([]);
    expect(says("thread-e")).toEqual([]);
    rerender([...rows, thread("thread-f", "uwu", ["invoices"])]);
    await settle();
    expect(fake.assistLabelLog.mock.calls).toEqual([["uwu", null, 200]]);
  });

  it("asks no server's log for a row whose keywords are no label", async () => {
    show([thread("thread-a", "uwu", ["unrelated"])]);
    await waitFor(() => expect(fake.assistLabels).toHaveBeenCalled());
    await settle();
    expect(says("thread-a")).toEqual([]);
    expect(fake.assistLabelLog).not.toHaveBeenCalled();
  });

  it("asks nothing again for a new row after a failure, for a minute", async () => {
    fake.assistLabelActivity.mockRejectedValue(new Error("no activity"));
    fake.assistLabelLog.mockRejectedValue(new Error("no log"));
    const first = thread("thread-a", "uwu", ["invoices"]);
    const rerender = show([first]);
    await waitFor(() => expect(fake.assistLabelLog).toHaveBeenCalledTimes(1));
    await settle();
    expect(says("thread-a")).toEqual([]);
    const second = thread("thread-b", "uwu", ["invoices"]);
    rerender([first, second]);
    await settle();
    expect(fake.assistLabelActivity).toHaveBeenCalledTimes(1);
    expect(fake.assistLabelLog).toHaveBeenCalledTimes(1);

    const later = Date.now() + 61_000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    rerender([first, second, thread("thread-c", "uwu", ["invoices"])]);
    await waitFor(() => expect(fake.assistLabelLog).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(fake.assistLabelActivity).toHaveBeenCalledTimes(2));
  });

  it("asks nothing again for a new row after a failed reload, for a minute", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const first = thread("thread-a", "uwu", ["invoices"]);
    const rerender = show([first], client);
    await waitFor(() => expect(fake.assistLabelLog).toHaveBeenCalledTimes(1));
    await settle();

    fake.assistLabelActivity.mockRejectedValue(new Error("no activity"));
    fake.assistLabelLog.mockRejectedValue(new Error("no log"));
    await client.invalidateQueries({ queryKey: queryKeys.labelActivity });
    await client.invalidateQueries({ queryKey: queryKeys.assistLabelLog });
    await settle();
    expect(fake.assistLabelActivity).toHaveBeenCalledTimes(2);
    expect(fake.assistLabelLog).toHaveBeenCalledTimes(2);

    const second = thread("thread-b", "uwu", ["invoices"]);
    rerender([first, second]);
    await settle();
    expect(fake.assistLabelActivity).toHaveBeenCalledTimes(2);
    expect(fake.assistLabelLog).toHaveBeenCalledTimes(2);

    const later = Date.now() + 61_000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    rerender([first, second, thread("thread-c", "uwu", ["invoices"])]);
    await waitFor(() => expect(fake.assistLabelActivity).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(fake.assistLabelLog).toHaveBeenCalledTimes(3));
  });

  it.each(["relaxed", "compact"] as const)("opens the mail from the icon of a %s row", async (density) => {
    fake.assistLabelActivity.mockImplementation(async () => ({
      ...quiet,
      pending: [pending("a", "thread-a", "waiting")],
    }));
    const onSelect = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ThreadRow
          thread={thread("thread-a")}
          variant="pro"
          density={density}
          selected={false}
          accounts={[]}
          showAccount={false}
          actions={{} as Parameters<typeof ThreadRow>[0]["actions"]}
          onSelect={onSelect}
        />
      </QueryClientProvider>,
    );
    const icon = await screen.findByRole("img", { name: "Waiting to be labelled" });
    expect(icon.getAttribute("title")).toBe("Waiting to be labelled");
    // The row's own button lies below the content: without these two the tooltip never shows.
    expect(icon.classList.contains("pointer-events-auto")).toBe(true);
    expect(icon.classList.contains("relative")).toBe(true);
    fireEvent.click(icon);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});
