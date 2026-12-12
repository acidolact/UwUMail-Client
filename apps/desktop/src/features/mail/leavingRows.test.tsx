import { act, renderHook } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadSummary } from "@/backend/types";
import { hideThreads, useLeaving } from "@/state/leaving";
import { ROW_EXIT_MS, useLeavingRows, withGhosts } from "./leavingRows";

const css = readFileSync(resolve("src/styles/mac-motion.css"), "utf8");
const app = readFileSync(resolve("src/styles/app.css"), "utf8");

const row = (id: string): ThreadSummary => ({
  id,
  accountIds: ["a1"],
  subject: id,
  participants: [],
  snippet: "",
  lastDate: "2026-11-30T10:00:00Z",
  messageCount: 1,
  unreadCount: 0,
  flagged: false,
  hasAttachments: false,
  hasDraft: false,
  keywords: [],
});
const [a, b, c, d] = ["a", "b", "c", "d"].map(row) as [ThreadSummary, ThreadSummary, ThreadSummary, ThreadSummary];
const ids = (rows: ThreadSummary[]) => rows.map((each) => each.id);

describe("withGhosts", () => {
  it("puts the rows that left back at their old places", () => {
    expect(
      ids(
        withGhosts(
          [a, d],
          [
            { thread: c, index: 2 },
            { thread: b, index: 1 },
          ],
        ),
      ),
    ).toEqual(["a", "b", "c", "d"]);
  });

  it("does not double a row that is in the list again, and keeps an index past the end in range", () => {
    expect(ids(withGhosts([a, b], [{ thread: b, index: 1 }]))).toEqual(["a", "b"]);
    expect(ids(withGhosts([a], [{ thread: c, index: 9 }]))).toEqual(["a", "c"]);
  });
});

describe("useLeavingRows", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useLeaving.setState({ batches: [], gone: [] });
  });
  afterEach(() => vi.useRealTimers());

  it("keeps a deleted row for the length of its exit and then drops it", () => {
    const { result, rerender } = renderHook(({ rows }) => useLeavingRows(rows), { initialProps: { rows: [a, b, c] } });
    expect(ids(result.current.rows)).toEqual(["a", "b", "c"]);
    act(() => {
      hideThreads(["b"]);
    });
    rerender({ rows: [a, c] });
    expect(ids(result.current.rows)).toEqual(["a", "b", "c"]);
    expect(result.current.leaving.has("b")).toBe(true);
    act(() => {
      vi.advanceTimersByTime(ROW_EXIT_MS);
    });
    expect(ids(result.current.rows)).toEqual(["a", "c"]);
    expect(result.current.leaving.size).toBe(0);
  });

  it("drops a row at once when it left for another reason", () => {
    const { result, rerender } = renderHook(({ rows }) => useLeavingRows(rows), { initialProps: { rows: [a, b, c] } });
    rerender({ rows: [c] });
    expect(ids(result.current.rows)).toEqual(["c"]);
    expect(result.current.leaving.size).toBe(0);
  });
});

describe("mac-motion.css (the row's exit)", () => {
  it("is imported once from app.css after ios-motion.css", () => {
    const ios = app.indexOf('@import "./ios-motion.css";');
    const mac = app.indexOf('@import "./mac-motion.css";');
    expect(mac).toBeGreaterThan(ios);
    expect(app.split('@import "./mac-motion.css";').length).toBe(2);
  });

  it("slides the row out and collapses it on the mockup's curve, with no motion when it is reduced", () => {
    expect(css).toContain("--mac-ease: cubic-bezier(0.2, 0.8, 0.2, 1);");
    expect(css).toContain("@keyframes mac-row-out");
    expect(css).toContain("transform: translateX(-24px);");
    expect(css).toContain(".thread-row[data-leaving] {");
    expect(css).toContain("animation: mac-row-out 220ms var(--mac-ease) forwards;");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain(':root[data-motion="reduced"] .thread-row[data-leaving]');
  });
});
