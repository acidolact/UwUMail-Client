import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { LabelRun, LabelRunPage, LabelRunQuery } from "@/backend/types";
import { i18n } from "@/i18n";
import { useUi } from "@/state/ui";
import { AssistScopeProvider } from "../assist/useAssist";
import { LabelJournal } from "./LabelJournal";
import { LabelsSettings } from "./LabelsSettings";

// The labels' own settings above the journal are not what is tested here.
vi.mock("../assist/settings/LabelSettings", () => ({ LabelSettings: () => null }));

function run(patch: Partial<LabelRun> = {}): LabelRun {
  return {
    id: "r1",
    accountId: "home",
    messageId: "m1",
    threadId: "t1",
    subject: "Workshop in May",
    from: { name: "Ada", email: "ada@example.org" },
    createdAt: "2026-05-04T10:00:00Z",
    trigger: "new",
    outcome: "labelled",
    via: "device",
    providerName: "Mistral",
    model: "small",
    skipped: null,
    error: null,
    labels: [],
    ...patch,
  };
}

const logEntry = (id: string, name: string, reason: string) => ({
  id,
  emailId: "m1",
  labelId: "g1",
  name,
  keyword: name.toLowerCase(),
  source: "ai",
  reason,
  code: "ai",
  params: {},
  createdAt: "2026-05-04T10:00:00Z",
  undone: false,
  providerName: null,
  model: null,
});

const DEVICE = { id: "device", kind: "device", accountId: null, accountIds: ["home", "work"], options: {} };
const SERVER = { id: "uwu", kind: "server", accountId: "uwu", accountIds: ["uwu"], options: {} };

let scopes = [DEVICE, SERVER];
let runs: LabelRun[] = [];

const page = async ({ failedOnly }: LabelRunQuery = {}): Promise<LabelRunPage> => ({
  entries: failedOnly ? runs.filter((each) => each.outcome === "failed") : runs,
  next: null,
});

const fake = {
  listAccounts: vi.fn(async () => [
    { id: "home", email: "home@example.org" },
    { id: "uwu", email: "mini@uwu.example" },
  ]),
  assistScopes: vi.fn(async () => scopes),
  assistLabels: vi.fn(async (scope: string) =>
    scope === "uwu" ? [{ id: "s1", name: "Invoices", color: null }] : [{ id: "g1", name: "Travel", color: "#10b981" }],
  ),
  assistLabelLog: vi.fn(async (scope: string) =>
    scope === "uwu"
      ? [logEntry("s-log", "Invoices", "It asks for money.")]
      : [logEntry("l1", "Travel", "It is about a trip.")],
  ),
  assistLabelRuns: vi.fn(page),
  undoAssistLabels: vi.fn(async () => {}),
};

vi.mock("@/backend/backend", async (original) => ({
  ...(await original<typeof import("@/backend/backend")>()),
  backend: () => fake,
}));

function show(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
  return { client };
}

const journal = () =>
  show(
    <AssistScopeProvider scope="device">
      <LabelJournal />
    </AssistScopeProvider>,
  );

const headings = () => screen.queryAllByRole("heading", { name: "Label journal" });

beforeAll(async () => {
  await i18n.changeLanguage("en");
});
beforeEach(() => {
  scopes = [DEVICE, SERVER];
  runs = [];
  fake.assistLabelRuns.mockReset();
  fake.assistLabelRuns.mockImplementation(page);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useUi.setState({ settingsOpen: null, selectedThreadId: null });
});

describe("the label journal", () => {
  it("says when, which mail, who and what, why a label went on, and undoes it", async () => {
    runs = [
      run({
        labels: [
          { logId: "l1", id: "g1", name: "Travel", source: "ai", undone: false },
          { logId: "l2", id: "g2", name: "Work", source: "rule", undone: true },
        ],
      }),
    ];
    journal();
    expect(await screen.findByText("Workshop in May")).toBeTruthy();
    expect(await screen.findByText("Ada <ada@example.org> · home@example.org")).toBeTruthy();
    expect(screen.getByText(/2026.* · New mail$/)).toBeTruthy();
    expect(screen.getByText("Labels set")).toBeTruthy();
    expect(screen.getByText("Travel")).toBeTruthy();
    expect(screen.getByText("AI")).toBeTruthy();
    expect(screen.getByText("Work")).toBeTruthy();
    expect(screen.getByText("Rule")).toBeTruthy();
    expect(screen.getByText("undone")).toBeTruthy();
    expect(await screen.findByText("It is about a trip.")).toBeTruthy();
    expect(screen.getByText("Asked the model: Mistral · small")).toBeTruthy();
    // Only the label that is still on can be undone, by its entry in the label log.
    const undo = screen.getAllByRole("button", { name: "Undo" });
    expect(undo).toHaveLength(1);
    fireEvent.click(undo[0]!);
    await waitFor(() => expect(fake.undoAssistLabels).toHaveBeenCalledWith("device", ["l1"]));
  });

  it("names failures and why no model was asked, and shows the failures alone on request", async () => {
    runs = [
      run({ outcome: "failed", error: "providerFailed", subject: "", from: null, via: "server", providerName: null }),
      run({ id: "r2", outcome: "none", skipped: "limit", via: null, providerName: null, model: null }),
      run({ id: "r3", trigger: "again", outcome: "checked", error: "something_new" }),
    ];
    journal();
    expect(await screen.findByText("Failed")).toBeTruthy();
    expect(screen.getByText("(no subject)")).toBeTruthy();
    expect(screen.getByText("Error: The model didn’t give a usable answer.")).toBeTruthy();
    expect(screen.getByText("Asked the UwUMail server")).toBeTruthy();
    expect(screen.getByText("No label set")).toBeTruthy();
    expect(screen.getByText("No model asked: the day’s limit of label requests was reached.")).toBeTruthy();
    expect(screen.getByText("Model asked, nothing was to be set")).toBeTruthy();
    expect(screen.getByText("Error: Something went wrong.")).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: "Failures only" }));
    await waitFor(() => expect(screen.queryByText("No label set")).toBeNull());
    expect(await screen.findByText("Failed")).toBeTruthy();
    expect(fake.assistLabelRuns).toHaveBeenLastCalledWith({ limit: 50, before: null, failedOnly: true });
  });

  it("says so when there is nothing, and when there are no failures", async () => {
    journal();
    expect(await screen.findByText("Nothing yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: "Failures only" }));
    expect(await screen.findByText("No failures.")).toBeTruthy();
  });

  it("opens a stored mail, and offers nothing to open or undo for one that is gone", async () => {
    const labels = [{ logId: "l1", id: "g1", name: "Travel", source: "ai" as const, undone: false }];
    runs = [run(), run({ id: "r2", messageId: "m2", threadId: null, subject: null, from: null, labels })];
    useUi.setState({ settingsOpen: "labels" });
    journal();
    expect(await screen.findByText("Mail no longer stored")).toBeTruthy();
    expect(screen.getByText("Travel")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    const open = screen.getAllByRole("button", { name: "Open mail" });
    expect(open).toHaveLength(1);
    fireEvent.click(open[0]!);
    expect(useUi.getState().settingsOpen).toBeNull();
    expect(useUi.getState().selectedThreadId).toBe("m:m1");
  });

  it("shows entries from the label log alone, and names a server's labels by its own", async () => {
    runs = [
      run({ id: "l9", trigger: null, via: null, providerName: "Ollama", model: null }),
      run({
        id: "r2",
        accountId: "uwu",
        trigger: "now",
        via: "server",
        providerName: null,
        labels: [
          { logId: null, id: "s1", name: null, source: null, undone: false },
          { logId: null, id: "gone", name: null, source: null, undone: false },
        ],
      }),
    ];
    journal();
    expect(await screen.findByText("Model: Ollama")).toBeTruthy();
    expect(await screen.findByText("Invoices")).toBeTruthy();
    expect(screen.getByText("Unknown label")).toBeTruthy();
    expect(screen.getByText(/ · On request$/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(fake.assistLabels).toHaveBeenCalledWith("uwu");
  });

  it("undoes in this device's label log, whichever mailbox the mail is in", async () => {
    const labels = [{ logId: "l1", id: "s1", name: "Invoices", source: "ai" as const, undone: false }];
    runs = [run({ accountId: "uwu", trigger: "now", labels })];
    journal();
    // The mailbox's own scope has been asked for its labels, so the label sits inside that scope.
    await waitFor(() => expect(fake.assistLabels).toHaveBeenCalledWith("uwu"));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(fake.undoAssistLabels).toHaveBeenCalledWith("device", ["l1"]));
  });

  it("offers no older entries while the journal is loading again", async () => {
    fake.assistLabelRuns.mockImplementation(async () => ({ entries: [run()], next: "place" }));
    const { client } = journal();
    const more = await screen.findByRole<HTMLButtonElement>("button", { name: "Show more" });
    await waitFor(() => expect(more.disabled).toBe(false));
    fake.assistLabelRuns.mockImplementation(() => new Promise<LabelRunPage>(() => {}));
    void client.invalidateQueries();
    await waitFor(() => expect(more.disabled).toBe(true));
  });

  it("loads older entries on request", async () => {
    fake.assistLabelRuns.mockImplementation(async ({ before }: LabelRunQuery = {}) =>
      before
        ? { entries: [run({ id: "r2", subject: "Older mail" })], next: null }
        : { entries: [run()], next: "place" },
    );
    journal();
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    expect(await screen.findByText("Older mail")).toBeTruthy();
    expect(screen.getByText("Workshop in May")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("says when it can't be loaded, and tries again", async () => {
    runs = [run()];
    fake.assistLabelRuns.mockImplementationOnce(async () => {
      throw new Error("broken");
    });
    journal();
    expect((await screen.findByRole("alert")).textContent).toBe("The journal can’t be loaded right now.");
    expect(screen.queryByText("Nothing yet.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Workshop in May")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});

describe("the journals in Settings → Labels", () => {
  it("are this device's journal and the list a server reports", async () => {
    runs = [run()];
    show(<LabelsSettings />);
    expect(await screen.findByText("Workshop in May")).toBeTruthy();
    expect(await screen.findByText("It asks for money.")).toBeTruthy();
    expect(headings()).toHaveLength(2);
    expect(screen.getByText(/The server only reports labels that were set/)).toBeTruthy();
    expect(screen.getAllByRole("switch", { name: "Failures only" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(fake.undoAssistLabels).toHaveBeenCalledWith("uwu", ["s-log"]));
  });

  it("keep this device's journal in reach when every mailbox has a server of its own", async () => {
    scopes = [SERVER];
    runs = [run({ accountId: "uwu", trigger: "now", via: "server" })];
    show(<LabelsSettings />);
    expect(await screen.findByText("Workshop in May")).toBeTruthy();
    expect(headings()).toHaveLength(2);
  });

  it("show no empty journal of this device then", async () => {
    scopes = [SERVER];
    show(<LabelsSettings />);
    expect(await screen.findByText("It asks for money.")).toBeTruthy();
    await waitFor(() => expect(fake.assistLabelRuns).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(headings()).toHaveLength(1);
    expect(screen.queryByRole("switch", { name: "Failures only" })).toBeNull();
  });
});
