import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { ThreadSummary } from "@/backend/types";
import { ThreadRow } from "@/features/mail/ThreadRow";
import "@/i18n";

const src = readFileSync(resolve("src/features/mail/ThreadRow.tsx"), "utf8");
const css = readFileSync(resolve("src/features/mail/ThreadRow.css"), "utf8");

const thread: ThreadSummary = {
  id: "t1",
  accountIds: ["a1"],
  subject: "Quarterly plan",
  participants: [{ name: "Emma Vogt", email: "emma@example.com" }],
  snippet: "Here is the plan for the next quarter",
  lastDate: "2026-11-30T10:00:00Z",
  messageCount: 1,
  unreadCount: 1,
  flagged: true,
  hasAttachments: true,
  hasDraft: false,
  keywords: [],
};

function row(extra: Partial<React.ComponentProps<typeof ThreadRow>> = {}) {
  return render(
    <ThreadRow
      thread={thread}
      variant="pro"
      density="relaxed"
      selected={false}
      accounts={[]}
      showAccount={false}
      actions={{} as React.ComponentProps<typeof ThreadRow>["actions"]}
      onSelect={vi.fn()}
      {...extra}
    />,
  );
}

describe("ThreadRow (mockup row: sender and date, subject, two lines of preview)", () => {
  it("shows the three layers and no avatar, no chevron, no quick-action buttons on the desktop", () => {
    const { container } = row();
    expect(screen.getByText("Emma Vogt")).toBeTruthy();
    expect(screen.getByText("Quarterly plan")).toBeTruthy();
    expect(screen.getByText("Here is the plan for the next quarter")).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
    // Only the row's own button: the quick actions are gone.
    expect(container.querySelectorAll("button")).toHaveLength(1);
    expect(src).not.toContain("chevR");
  });

  it("marks the row's state with data-state for the stylesheet", () => {
    const open = row({ selected: true });
    expect(open.container.querySelector('[data-state="selected"]')).not.toBeNull();
    open.unmount();
    const ticked = row({ checked: true });
    expect(ticked.container.querySelector('[data-state="checked"]')).not.toBeNull();
    ticked.unmount();
    const plain = row();
    expect(plain.container.querySelector("[data-state]")).toBeNull();
  });

  it("keeps the picture only when the phone list asks for it", () => {
    expect(src).toContain("showAvatar = false");
    expect(src).toContain("{showAvatar && (");
    expect(src).toContain("{showAvatar && !readOnly && (");
  });

  it("clips the preview to two lines, to one in the compact density", () => {
    expect(src).toContain('compact ? "line-clamp-1" : "line-clamp-2"');
  });

  it("keeps the row's hooks for the tests and the list", () => {
    expect(src).toContain("data-thread-id={thread.id}");
    expect(src).toContain("absolute inset-0 rounded-[inherit]");
    expect(src).toContain("rounded-[10px]");
    expect(src).toContain("tabIndex={-1}");
    expect(src).toContain("focus:outline-none");
    expect(src).toContain("after:h-[0.5px]");
    expect(src).toContain("after:bg-hairline");
  });

  it("takes sizes from the mail type scale and puts no alpha on text", () => {
    expect(src).not.toMatch(/text-\[\d/);
    expect(src).toContain("t-strong");
    expect(src).toContain("t-secondary");
    expect(src).toContain("t-nums");
    expect(src).not.toMatch(/text-(ink|muted|faint)\/\d/);
    expect(src).not.toContain("font-bold");
  });
});

describe("ThreadRow.css (states of the row)", () => {
  it("hovers with a light neutral fill, not an accent tint", () => {
    expect(css).toContain("--row-hover: rgb(0 0 0 / 0.05)");
    expect(css).toContain(".thread-row:not([data-state]):hover");
    expect(src).not.toContain("hover:bg-pink-tint/45");
    expect(src).not.toContain("active:bg-pink-tint");
  });

  it("fills the open row with the accent and turns it grey when the list has no focus", () => {
    expect(css).toContain("--row-sel-bg: var(--uwu-pink-solid)");
    expect(css).toContain("[data-thread-list]:not(:focus-within) .thread-row");
    expect(css).toContain("--row-sel-bg: rgb(0 0 0 / 0.09)");
  });

  it("draws the flag orange", () => {
    expect(css).toContain("color: var(--uwu-warning)");
  });
});

describe("ThreadRow (ticked rows)", () => {
  it("fills a ticked row on the desktop like the open one, without the pink tint and ring", () => {
    const { container } = row({ checked: true });
    const el = container.querySelector('[data-state="checked"]')!;
    expect(el.hasAttribute("data-avatar")).toBe(false);
    expect(el.className).not.toContain("bg-pink-tint");
    expect(el.className).not.toContain("ring-1");
    expect(css).toContain('.thread-row:is([data-state="selected"], [data-state="checked"]:not([data-avatar])) {');
    expect(css).toContain('[data-state="checked"]:not([data-avatar])) .row-sub {');
    expect(css).toContain('[data-state="checked"]:not([data-avatar])) .row-dot {');
    expect(css).toContain('[data-state="checked"]:not([data-avatar])) .row-flag {');
  });

  it("keeps the tint and ring on the phone list, which has the picture", () => {
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <ThreadRow
          thread={thread}
          variant="pro"
          density="relaxed"
          selected={false}
          accounts={[]}
          showAccount={false}
          actions={{} as React.ComponentProps<typeof ThreadRow>["actions"]}
          onSelect={vi.fn()}
          checked
          showAvatar
        />
      </QueryClientProvider>,
    );
    const el = container.querySelector('[data-state="checked"]')!;
    expect(el.hasAttribute("data-avatar")).toBe(true);
    expect(el.className).toContain("bg-pink-tint");
  });

  it("shows the draft word red on a plain row and not on a ticked one", () => {
    const draft = { ...thread, hasDraft: true };
    const plain = row({ thread: draft });
    expect(plain.container.querySelector(".t-w-600")?.className).toContain("text-danger-ink");
    plain.unmount();
    const ticked = row({ thread: draft, checked: true });
    expect(ticked.container.querySelector(".t-w-600")?.className).not.toContain("text-danger-ink");
  });
});
