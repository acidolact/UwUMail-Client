// The demo's auto-labels: made-up passes over the sample mail of this device's mailboxes, and the
// journal of them, in the shapes of the engine's `assist_label_activity` and `assist_label_runs`.
// No model anywhere; everything starts over with every reload.

import { BackendError } from "./backend";
import type { DemoAssist } from "./demo-assist";
import type {
  AssistAnswer,
  AssistEffective,
  LabelActivity,
  LabelPending,
  LabelRun,
  LabelRunLabel,
  LabelRunPage,
  LabelRunQuery,
  LabelRunVia,
  Message,
} from "./types";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** Like the engine: failures of this many days, and at most this many passes of each kind. */
const FAILED_DAYS = 7;
const ACTIVITY_PASSES = 200;

/** A pass as the journal keeps it: the mail's headings and `undone` are read when it is shown. */
type Pass = Omit<LabelRun, "threadId" | "subject" | "from" | "labels"> & { labels: Omit<LabelRunLabel, "undone">[] };

export class DemoLabeling {
  /** The passes, the latest written first. */
  private passes: Pass[] = [];
  /** The mail that waits or is being labelled; in the demo it stays so. */
  private pending: Omit<LabelPending, "threadId">[] = [];
  private nextId = 1;

  constructor(
    private readonly lang: "de" | "en",
    /** All of the demo's mail, as it is now. */
    private readonly messages: () => Message[],
    /** This device's assistant: the journal goes by its label log. */
    private readonly device: DemoAssist,
    private readonly changed: () => void,
  ) {
    this.seed();
  }

  /** One example of everything the page can show, on the sample mail of this device's mailboxes. */
  private seed() {
    const de = this.lang === "de";
    const who = this.device.getSettings().effective.autoLabels;
    const asked = { via: "device" as const, providerName: who?.providerName ?? null, model: who?.model ?? null };
    const unasked = { via: null, providerName: null, model: null };

    // Set before the journal began: in the label log only.
    this.device.seedAutoLabel(
      "msg-18",
      "personal",
      de ? "Du schreibst mit dieser Person." : "You write with this person.",
      { source: "detector", code: "personal", params: { known: true } },
    );

    const byModel = this.device.seedAutoLabel(
      "msg-5",
      "work",
      de ? "Die Mail fragt nach einem Workshop, also nach Arbeit." : "The mail asks about a workshop, so about work.",
    );
    if (byModel) {
      this.add("msg-5", byModel.createdAt, {
        ...asked,
        trigger: "new",
        outcome: "labelled",
        labels: [{ logId: byModel.id, id: byModel.labelId, name: byModel.name, source: byModel.source }],
      });
      this.add("msg-5", this.after("msg-5", 20), { ...asked, trigger: "again", outcome: "checked" });
    }

    const byDetector = this.device.seedAutoLabel(
      "msg-6",
      "work",
      de ? "Die Mail kommt von einem Arbeitskontakt." : "The mail is from a work contact.",
      { source: "detector", code: "work", params: { known: true } },
    );
    if (byDetector) {
      this.add("msg-6", byDetector.createdAt, {
        ...unasked,
        trigger: "new",
        outcome: "labelled",
        skipped: "limit",
        labels: [{ logId: byDetector.id, id: byDetector.labelId, name: byDetector.name, source: byDetector.source }],
      });
      this.add("msg-6", this.after("msg-6", 20), { ...asked, trigger: "now", outcome: "none" });
    }

    this.add("msg-21", this.after("msg-21", 2), {
      ...asked,
      trigger: "new",
      outcome: "failed",
      error: "providerFailed",
    });
    for (const [messageId, state] of [
      ["msg-9", "working"],
      ["msg-7", "waiting"],
    ] as const) {
      const message = this.message(messageId);
      if (message) this.pending.push({ messageId, accountId: message.accountId, state });
    }
  }

  private message(id: string): Message | undefined {
    return this.messages().find((message) => message.id === id);
  }

  /** The time so many minutes after a mail came. */
  private after(messageId: string, minutes: number): string {
    const came = this.message(messageId)?.date;
    return new Date((came ? Date.parse(came) : Date.now()) + minutes * MINUTE).toISOString();
  }

  private add(
    messageId: string,
    createdAt: string,
    pass: Pick<Pass, "trigger" | "outcome" | "via" | "providerName" | "model"> &
      Partial<Pick<Pass, "skipped" | "error" | "labels">>,
  ) {
    const message = this.message(messageId);
    if (!message) return;
    this.passes.unshift({
      id: `r${this.nextId++}`,
      accountId: message.accountId,
      messageId,
      createdAt,
      skipped: null,
      error: null,
      labels: [],
      ...pass,
    });
  }

  /** Writes a pass asked for by hand into the journal and tells the page, like the engine. */
  private keep(messageId: string, pass: Parameters<DemoLabeling["add"]>[2]) {
    this.add(messageId, new Date().toISOString(), pass);
    this.changed();
  }

  /** "Label recent mail" over a mail whose own server did it: that server answers label ids only. */
  appliedByServer(messageId: string, labelIds: string[]) {
    this.keep(messageId, {
      trigger: "now",
      outcome: labelIds.length > 0 ? "labelled" : "none",
      via: "server",
      providerName: null,
      model: null,
      labels: labelIds.map((id) => ({ logId: null, id, name: null, source: null })),
    });
  }

  /**
   * "Label recent mail" over a mail of this device, once its labels are on it: what the pass set is
   * what the label log has for the mail beyond the entries `before`. `via` is who was asked, this
   * device or the server that does its AI.
   */
  appliedHere(messageId: string, via: LabelRunVia, who: AssistEffective | null, before: ReadonlySet<string>) {
    const labels = this.device
      .labelLog([messageId], 500)
      .filter((entry) => !before.has(entry.id))
      .map((entry) => ({ logId: entry.id, id: entry.labelId, name: entry.name, source: entry.source }));
    this.keep(messageId, {
      trigger: "now",
      outcome: labels.length > 0 ? "labelled" : "none",
      via,
      providerName: who?.providerName ?? null,
      model: who?.model ?? null,
      labels,
    });
  }

  /** "Label again": a model judged the mail and nothing was to be set. */
  judged(messageId: string, via: LabelRunVia, answer: AssistAnswer) {
    this.keep(messageId, {
      trigger: "again",
      outcome: "checked",
      via,
      providerName: answer.providerName,
      model: answer.model,
    });
  }

  /** Newest first; of the same time the later written first. */
  private newest<T extends { createdAt: string }>(entries: T[]): T[] {
    return [...entries].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  private shown(pass: Pass): LabelRun {
    const message = this.message(pass.messageId);
    const log = this.device.labelLog(null, 500);
    return structuredClone({
      ...pass,
      threadId: message?.threadId ?? null,
      subject: message?.subject ?? null,
      from: message?.from ?? null,
      labels: pass.labels.map((label) => {
        // `logId` is named only while the log has the entry, as undoing goes by it.
        const entry = log.find((each) => each.id === label.logId);
        return { ...label, logId: entry?.id ?? null, undone: entry?.undone ?? false };
      }),
    });
  }

  activity(): LabelActivity {
    const since = Date.now() - FAILED_DAYS * DAY;
    const passes = this.newest(this.passes);
    // Of each mail the latest pass that settled something: one that set no label because no model
    // was asked settles nothing.
    const settled = new Map<string, Pass>();
    for (const pass of passes) {
      if (Date.parse(pass.createdAt) < since || (pass.outcome === "none" && pass.skipped !== null)) continue;
      if (!settled.has(pass.messageId)) settled.set(pass.messageId, pass);
    }
    const listed = (list: Pass[]) => list.slice(0, ACTIVITY_PASSES).map((pass) => this.shown(pass));
    return {
      pending: this.pending.map((entry) => ({
        ...entry,
        threadId: this.message(entry.messageId)?.threadId ?? null,
      })),
      failed: listed([...settled.values()].filter((pass) => pass.outcome === "failed")),
      labelled: listed(passes.filter((pass) => pass.outcome === "labelled")),
    };
  }

  /** The journal a page at a time: the passes, and the label log's entries no pass names. */
  runs({ limit = 100, before, failedOnly = false }: LabelRunQuery = {}): LabelRunPage {
    const named = new Set(this.passes.flatMap((pass) => pass.labels.map((label) => label.logId)));
    const unnamed: Pass[] = this.device
      .labelLog(null, 500)
      .filter((entry) => !named.has(entry.id))
      .map((entry) => ({
        id: entry.id,
        accountId: this.message(entry.emailId)?.accountId ?? "",
        messageId: entry.emailId,
        createdAt: entry.createdAt,
        trigger: null,
        outcome: "labelled",
        via: null,
        providerName: entry.providerName,
        model: entry.model,
        skipped: null,
        error: null,
        labels: [{ logId: entry.id, id: entry.labelId, name: entry.name, source: entry.source }],
      }));
    const all = this.newest(
      failedOnly ? this.passes.filter((pass) => pass.outcome === "failed") : [...this.passes, ...unnamed],
    );
    // The demo's place in the journal is the id of the last entry of the page before.
    const start = before ? all.findIndex((pass) => pass.id === before) + 1 : 0;
    if (before && start === 0) throw new BackendError("invalid_input", "This isn't a place in the journal.");
    const end = start + Math.min(500, Math.max(1, limit));
    const entries = all.slice(start, end);
    return {
      entries: entries.map((pass) => this.shown(pass)),
      next: end < all.length ? (entries[entries.length - 1]?.id ?? null) : null,
    };
  }
}
