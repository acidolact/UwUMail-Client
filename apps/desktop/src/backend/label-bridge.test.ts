import { beforeEach, describe, expect, it, vi } from "vitest";
import { toLabelLogEntry } from "./assistConvert";
import { DemoBackend } from "./demo";
import type { BackendEvent, LabelRun } from "./types";

const invoke = vi.fn();
const listen = vi.fn(async (_name: string, _handler: (event: { payload: unknown }) => void) => () => {});
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (command: string, args?: unknown) => invoke(command, args),
  Channel: class {},
  convertFileSrc: (path: string) => path,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: (name: string, handler: (event: { payload: unknown }) => void) => listen(name, handler),
}));

const { TauriBackend } = await import("./tauri");

const outline = (run: LabelRun) => [run.messageId, run.trigger, run.outcome];

describe("the labelling through the engine", () => {
  beforeEach(() => {
    invoke.mockReset();
    listen.mockClear();
  });

  it("asks for the activity and for pages of the journal", async () => {
    const backend = new TauriBackend();
    const activity = { pending: [], failed: [], labelled: [] };
    invoke.mockResolvedValueOnce(activity);
    expect(await backend.assistLabelActivity()).toEqual(activity);
    expect(invoke).toHaveBeenLastCalledWith("assist_label_activity", undefined);

    const page = { entries: [], next: null };
    invoke.mockResolvedValue(page);
    expect(await backend.assistLabelRuns()).toEqual(page);
    expect(invoke).toHaveBeenLastCalledWith("assist_label_runs", { limit: null, before: null, failedOnly: false });
    await backend.assistLabelRuns({ limit: 20, before: "1760000000.1.7", failedOnly: true });
    expect(invoke).toHaveBeenLastCalledWith("assist_label_runs", {
      limit: 20,
      before: "1760000000.1.7",
      failedOnly: true,
    });
  });

  it("passes the engine's labelling event on", () => {
    const events: BackendEvent[] = [];
    const stop = new TauriBackend().subscribe((event) => events.push(event));
    const call = listen.mock.calls.find(([name]) => name === "labeling:changed");
    expect(call).toBeDefined();
    call![1]({ payload: { type: "labeling:changed" } });
    expect(events).toEqual([{ type: "labeling:changed" }]);
    stop();
  });

  it("keeps the thread a server's label log names", () => {
    const entry = { id: "l1", emailId: "e1", labelId: "g1" };
    expect(toLabelLogEntry({ ...entry, threadId: "t1" }).threadId).toBe("t1");
    expect(toLabelLogEntry(entry).threadId).toBeUndefined();
    expect(toLabelLogEntry({ ...entry, threadId: null }).threadId).toBeUndefined();
  });
});

describe("the demo's labelling", () => {
  it("has one example of every state", async () => {
    const demo = new DemoBackend();
    const activity = await demo.assistLabelActivity();
    expect(activity.pending.map((entry) => [entry.messageId, entry.state, entry.accountId])).toEqual([
      ["msg-9", "working", "acc-studio"],
      ["msg-7", "waiting", "acc-studio"],
    ]);
    expect(activity.pending.every((entry) => entry.threadId !== null)).toBe(true);
    expect(activity.failed.map(outline)).toEqual([["msg-21", "new", "failed"]]);
    expect(activity.failed[0]).toMatchObject({ error: "providerFailed", via: "device", providerName: "Ollama" });
    expect(activity.labelled.map(outline)).toEqual([
      ["msg-5", "new", "labelled"],
      ["msg-6", "new", "labelled"],
    ]);
    expect(activity.labelled[0]).toMatchObject({ threadId: "thr-3", via: "device" });
    expect(activity.labelled[0]!.labels[0]).toMatchObject({ source: "ai", undone: false });
    expect(activity.labelled[1]).toMatchObject({ via: null, skipped: "limit" });
    expect(activity.labelled[1]!.labels[0]).toMatchObject({ source: "detector", undone: false });
    expect(activity.labelled.every((run) => run.subject && run.from && run.labels[0]!.logId)).toBe(true);
  });

  it("pages through the journal, with the labels of before it", async () => {
    const demo = new DemoBackend();
    const all = await demo.assistLabelRuns();
    expect(all.next).toBeNull();
    expect(all.entries).toHaveLength(6);
    expect(new Set(all.entries.map((run) => run.outcome))).toEqual(new Set(["labelled", "none", "checked", "failed"]));
    expect(all.entries.filter((run) => run.trigger === null).map((run) => run.messageId)).toEqual(["msg-18"]);
    const times = all.entries.map((run) => run.createdAt);
    expect(times).toEqual([...times].sort().reverse());

    const paged: LabelRun[] = [];
    let before: string | null = null;
    do {
      const page = await demo.assistLabelRuns({ limit: 4, before });
      paged.push(...page.entries);
      before = page.next;
    } while (before);
    expect(paged).toEqual(all.entries);

    const failed = await demo.assistLabelRuns({ failedOnly: true });
    expect(failed.entries.map(outline)).toEqual([["msg-21", "new", "failed"]]);
    await expect(demo.assistLabelRuns({ before: "nowhere" })).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("marks an undone label and forgets the entry of a deleted one", async () => {
    const demo = new DemoBackend();
    const first = (await demo.assistLabelActivity()).labelled[0]!.labels[0]!;
    await demo.undoAssistLabels("device", [first.logId!]);
    expect((await demo.assistLabelActivity()).labelled[0]!.labels[0]).toMatchObject({
      logId: first.logId,
      undone: true,
    });
    await demo.deleteAssistLabel("device", first.id);
    expect((await demo.assistLabelActivity()).labelled[0]!.labels[0]).toMatchObject({ logId: null, undone: false });
  });

  it("writes passes asked for by hand into the journal and says so", async () => {
    const demo = new DemoBackend();
    for (const label of await demo.assistLabels("device")) {
      await demo.updateAssistLabel("device", label.id, { auto: false });
    }
    const own = await demo.createAssistLabel("device", {
      name: "Reviews",
      description: "review besprechung",
      color: null,
    });
    const events: BackendEvent["type"][] = [];
    demo.subscribe((event) => events.push(event.type));

    await demo.applyAssistLabels(["msg-21"]);
    expect(events).toContain("labeling:changed");
    const applied = (await demo.assistLabelRuns({ limit: 1 })).entries[0]!;
    expect(applied).toMatchObject({ messageId: "msg-21", trigger: "now", outcome: "labelled", via: "device" });
    expect(applied.labels).toMatchObject([{ id: own.id, name: "Reviews", source: "ai", undone: false }]);
    expect(applied.labels[0]!.logId).not.toBeNull();
    // A later pass that settled the mail takes its failure away.
    expect((await demo.assistLabelActivity()).failed).toEqual([]);

    events.length = 0;
    await demo.suggestLabels("msg-21");
    expect(events).toEqual(["labeling:changed"]);
    expect((await demo.assistLabelRuns({ limit: 1 })).entries[0]).toMatchObject({
      messageId: "msg-21",
      trigger: "again",
      outcome: "checked",
      via: "device",
      providerName: "Ollama",
      labels: [],
    });
  });

  it("notes a pass over the server's mail with label ids only, and none without consent", async () => {
    const demo = new DemoBackend();
    const count = (await demo.assistLabelRuns()).entries.length;
    await expect(demo.applyAssistLabels(["msg-8"])).rejects.toMatchObject({ type: "consentRequired" });
    expect((await demo.assistLabelRuns()).entries).toHaveLength(count);
    await demo.grantAssistConsent("server:acc-private", "uwumail.example");
    const labelled = await demo.applyAssistLabels(["msg-8"]);
    const run = (await demo.assistLabelRuns({ limit: 1 })).entries[0]!;
    expect(run).toMatchObject({ messageId: "msg-8", trigger: "now", via: "server", providerName: null });
    expect(run.labels).toEqual(
      labelled["msg-8"]!.map((id) => ({ logId: null, id, name: null, source: null, undone: false })),
    );
  });

  it("names the thread in the server's label log only", async () => {
    const demo = new DemoBackend();
    const server = await demo.assistLabelLog("acc-private", ["msg-8"]);
    expect(server.map((entry) => entry.threadId)).toEqual(["thr-6"]);
    const device = await demo.assistLabelLog("device", null);
    expect(device).toHaveLength(3);
    expect(device.every((entry) => entry.threadId === undefined)).toBe(true);
  });
});
