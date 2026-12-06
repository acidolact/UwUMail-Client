import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { loadBackend } from "@/backend/backend";
import { i18n, translate } from "@/i18n";
import { useUi } from "@/state/ui";
import { ThreadList } from "./ThreadList";

// jsdom lays nothing out: these check what takes up room in the list header, not pixels.

function show() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ThreadList variant="pro" />
    </QueryClientProvider>,
  );
  const chips = screen.getByRole("toolbar");
  const slot = chips.parentElement!;
  return { chips, slot, header: slot.parentElement! };
}

const tick = (ids: string[]) => act(() => useUi.getState().setCheckedThreadIds(ids));
const selectionBar = () => screen.queryByRole("toolbar", { name: translate("list.selected", { count: 2 }) });
/** The children that take up room: an absolutely placed one doesn't. */
const inFlow = (box: Element) => [...box.children].filter((child) => !child.classList.contains("absolute"));

describe("the selection bar of the mail list", () => {
  beforeAll(async () => {
    await loadBackend();
    await i18n.changeLanguage("en");
  }, 30_000);

  afterEach(() => {
    cleanup();
    useUi.setState({ checkedThreadIds: [] });
  });

  it("leaves the height of the filter row to the chips, so the list stays where it is", () => {
    const { chips, slot, header } = show();
    expect(header.tagName).toBe("HEADER");
    expect([...slot.classList]).toEqual(["relative"]);
    const chipClasses = chips.className;
    const parts = header.children.length;
    expect(chips.classList.contains("invisible")).toBe(false);
    expect(inFlow(slot)).toHaveLength(1);

    tick(["a", "b"]);
    const bar = selectionBar()!;
    expect(bar.parentElement).toBe(slot);
    expect(header.children).toHaveLength(parts);
    expect(slot.className).toBe("relative");
    expect(inFlow(slot)).toHaveLength(1);
    expect(inFlow(slot)[0]).toBe(chips);
    // Hidden, not gone: it still takes its room, a sideways scrollbar included.
    expect(chips.className).toBe(`${chipClasses} invisible`);
    expect([...bar.classList]).toEqual(expect.arrayContaining(["absolute", "inset-x-0", "top-0"]));

    tick([]);
    expect(selectionBar()).toBeNull();
    expect(slot.firstElementChild).toBe(chips);
    expect(slot.children).toHaveLength(1);
    expect(chips.className).toBe(chipClasses);
  });

  it("is no taller than the row of chips", () => {
    const { chips } = show();
    // A chip (h-7) and the space under it (pb-0.5) are as tall as the bar (h-7 plus the gap).
    expect(chips.classList.contains("pb-0.5")).toBe(true);
    for (const chip of within(chips).getAllByRole("button")) expect(chip.classList.contains("h-7!")).toBe(true);
    tick(["a", "b"]);
    expect(selectionBar()!.classList.contains("h-7")).toBe(true);
  });

  it("keeps every action of the selection within reach", () => {
    show();
    tick(["a", "b"]);
    const buttons = within(selectionBar()!).getAllByRole("button");
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual(
      [
        "list.clearSelection",
        "reader.archive",
        "reader.trash",
        "reader.markUnread",
        "reader.flag",
        "reader.move",
        "labels.pick",
        "reader.spam",
      ].map((key) => translate(key)),
    );
    expect(buttons.filter((button) => button.closest(".invisible"))).toEqual([]);
  });
});
