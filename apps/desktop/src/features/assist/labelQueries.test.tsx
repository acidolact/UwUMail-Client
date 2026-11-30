import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BackendEvent, LabelActivity, LabelRun, LabelRunPage, LabelRunQuery } from "@/backend/types";
import { LABEL_RUNS_PAGE, useLabelActivity, useLabelLogList, useLabelRuns } from "@/features/assist/useAssist";
import { useBackendEvents } from "@/lib/queries";

const listeners = new Set<(event: BackendEvent) => void>();

/** What is pending: these mails are being labelled. */
const activity = (...working: string[]): LabelActivity => ({
  pending: working.map((messageId) => ({ messageId, threadId: null, accountId: "a", state: "working" })),
  failed: [],
  labelled: [],
});

/** A page of the journal with entries of these ids. */
const page = (next: string | null, ...ids: string[]): LabelRunPage => ({
  entries: ids.map((id) => ({ id }) as LabelRun),
  next,
});

/** Two pages of all passes, one of the failed ones. */
const journal = async ({ before, failedOnly }: LabelRunQuery = {}) => {
  if (failedOnly) return page(null, "failed");
  return before ? page(null, "older") : page("place", "newest");
};

const fake = {
  listAccounts: vi.fn(async () => []),
  setRunInBackground: vi.fn(async () => {}),
  setNotificationPrefs: vi.fn(async () => {}),
  setPrivacyProxy: vi.fn(async () => {}),
  updateStatus: vi.fn(async () => null),
  takeMailto: vi.fn(async () => null),
  subscribe: vi.fn((listener: (event: BackendEvent) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }),
  assistLabelActivity: vi.fn(async () => activity()),
  assistLabelRuns: vi.fn(journal),
  assistLabelLog: vi.fn(async () => []),
};

vi.mock("@/backend/backend", async (original) => ({
  ...(await original<typeof import("@/backend/backend")>()),
  backend: () => fake,
}));

/** A fresh cache, and what renders a hook inside it. */
function cache() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { wrapper };
}

const emit = (event: BackendEvent) =>
  act(async () => {
    for (const listener of listeners) listener(event);
  });

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

const ids = (data: { pages: LabelRunPage[] } | undefined) =>
  data?.pages.flatMap((each) => each.entries.map((run) => run.id));

/** The events of the backend, mounted as in the app, next to both hooks. */
function useBoth() {
  useBackendEvents();
  return { activity: useLabelActivity(), runs: useLabelRuns() };
}

describe("the queries of the labelling", () => {
  beforeEach(() => {
    listeners.clear();
    fake.assistLabelActivity.mockReset();
    fake.assistLabelActivity.mockImplementation(async () => activity());
    fake.assistLabelRuns.mockReset();
    fake.assistLabelRuns.mockImplementation(journal);
    fake.assistLabelLog.mockClear();
  });
  afterEach(cleanup);

  it.each<BackendEvent>([
    { type: "labeling:changed" },
    { type: "assist:changed" },
    { type: "accounts:changed" },
    { type: "mail:changed", accountId: "a" },
  ])("asks for the activity and the journal again after $type", async (event) => {
    const { result } = renderHook(useBoth, cache());
    await waitFor(() => expect(result.current.activity.data).toBeDefined());
    await waitFor(() => expect(result.current.runs.data).toBeDefined());
    fake.assistLabelActivity.mockImplementation(async () => activity("m1"));
    await emit(event);
    await waitFor(() => expect(result.current.activity.data).toEqual(activity("m1")));
    expect(fake.assistLabelActivity).toHaveBeenCalledTimes(2);
    expect(fake.assistLabelRuns).toHaveBeenCalledTimes(2);
  });

  it("leaves them alone after an event about something else", async () => {
    const { result } = renderHook(useBoth, cache());
    await waitFor(() => expect(result.current.activity.data).toBeDefined());
    await waitFor(() => expect(result.current.runs.data).toBeDefined());
    await emit({ type: "calendar:changed" });
    await settle();
    expect(fake.assistLabelActivity).toHaveBeenCalledTimes(1);
    expect(fake.assistLabelRuns).toHaveBeenCalledTimes(1);
  });

  it("asks again when an event arrives during the first load, and drops that load's answer", async () => {
    let firstActivity!: (answer: LabelActivity) => void;
    let firstPage!: (answer: LabelRunPage) => void;
    fake.assistLabelActivity.mockImplementationOnce(() => new Promise((resolve) => (firstActivity = resolve)));
    fake.assistLabelRuns.mockImplementationOnce(() => new Promise((resolve) => (firstPage = resolve)));
    const { result } = renderHook(useBoth, cache());
    await waitFor(() => expect(fake.assistLabelRuns).toHaveBeenCalledTimes(1));
    await emit({ type: "labeling:changed" });
    await waitFor(() => expect(result.current.activity.data).toEqual(activity()));
    await waitFor(() => expect(ids(result.current.runs.data)).toEqual(["newest"]));
    await act(async () => {
      firstActivity(activity("old"));
      firstPage(page(null, "old"));
    });
    await settle();
    expect(result.current.activity.data).toEqual(activity());
    expect(ids(result.current.runs.data)).toEqual(["newest"]);
    expect(fake.assistLabelActivity).toHaveBeenCalledTimes(2);
    expect(fake.assistLabelRuns).toHaveBeenCalledTimes(2);
  });

  it("shares one activity between rows, and renders a row again only for its own part", async () => {
    fake.assistLabelActivity.mockImplementation(async () => activity("m1"));
    const options = cache();
    renderHook(() => useBackendEvents(), options);
    let renders = 0;
    const row = renderHook(() => {
      renders += 1;
      return useLabelActivity((all) => all.pending.find((entry) => entry.messageId === "m1")?.state ?? null).data;
    }, options);
    const all = renderHook(() => useLabelActivity().data, options);
    await waitFor(() => expect(row.result.current).toBe("working"));
    await waitFor(() => expect(all.result.current).toEqual(activity("m1")));
    expect(fake.assistLabelActivity).toHaveBeenCalledTimes(1);
    const before = renders;
    fake.assistLabelActivity.mockImplementation(async () => activity("m1", "m2"));
    await emit({ type: "labeling:changed" });
    await waitFor(() => expect(all.result.current?.pending).toHaveLength(2));
    await settle();
    expect(renders).toBe(before);
  });

  it("loads the journal a page at a time, and the failed passes from their own start", async () => {
    const { result, rerender } = renderHook(
      ({ failedOnly }: { failedOnly: boolean }) => {
        useBackendEvents();
        return useLabelRuns(failedOnly);
      },
      { ...cache(), initialProps: { failedOnly: false } },
    );
    await waitFor(() => expect(ids(result.current.data)).toEqual(["newest"]));
    expect(fake.assistLabelRuns).toHaveBeenLastCalledWith({
      limit: LABEL_RUNS_PAGE,
      before: null,
      failedOnly: false,
    });
    expect(result.current.hasNextPage).toBe(true);

    await act(() => result.current.fetchNextPage());
    await waitFor(() => expect(ids(result.current.data)).toEqual(["newest", "older"]));
    expect(fake.assistLabelRuns).toHaveBeenLastCalledWith({
      limit: LABEL_RUNS_PAGE,
      before: "place",
      failedOnly: false,
    });
    expect(result.current.hasNextPage).toBe(false);

    // Every loaded page is asked for again, each with the place the page before it names now.
    fake.assistLabelRuns.mockClear();
    await emit({ type: "labeling:changed" });
    await waitFor(() => expect(fake.assistLabelRuns).toHaveBeenCalledTimes(2));
    expect(fake.assistLabelRuns.mock.calls.map(([query]) => query?.before)).toEqual([null, "place"]);

    rerender({ failedOnly: true });
    await waitFor(() => expect(ids(result.current.data)).toEqual(["failed"]));
    expect(fake.assistLabelRuns).toHaveBeenLastCalledWith({
      limit: LABEL_RUNS_PAGE,
      before: null,
      failedOnly: true,
    });
    expect(result.current.hasNextPage).toBe(false);
  });

  it("asks for a label log only where it is wanted", async () => {
    renderHook(() => useLabelLogList(200, false), cache());
    await settle();
    expect(fake.assistLabelLog).not.toHaveBeenCalled();
    renderHook(() => useLabelLogList(200), cache());
    await waitFor(() => expect(fake.assistLabelLog).toHaveBeenCalledWith("device", null, 200));
  });
});
