import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadBackend } from "@/backend/backend";
import type { ChipCounts } from "@/backend/types";
import { i18n } from "@/i18n";
import { queryKeys } from "@/lib/queries";
import { useUi } from "@/state/ui";
import { MobileList } from "./MobileList";

const WAIT = { timeout: 5000 };

const counts = (change: Partial<ChipCounts> = {}): ChipCounts => ({
  all: 5,
  unread: 2,
  flagged: 0,
  attachments: 1,
  labels: [],
  ...change,
});

let demo: Awaited<ReturnType<typeof loadBackend>>;

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MobileList platform="android" onBack={() => {}} />
    </QueryClientProvider>,
  );
  return { reload: () => act(() => client.invalidateQueries({ queryKey: queryKeys.threads })) };
}

const buttons = () => within(screen.getByRole("toolbar")).getAllByRole("button");
/** The chips of the filter row: each one's name with its number right after it. */
const chips = () => buttons().map((button) => button.textContent);
const chip = (text: string) => buttons().find((button) => button.textContent === text)!;
const pressed = () =>
  buttons()
    .filter((button) => button.getAttribute("aria-pressed") === "true")
    .map((button) => button.textContent);

describe("the filter chips of the mail list on a phone", () => {
  beforeAll(async () => {
    demo = await loadBackend();
    await i18n.changeLanguage("en");
  }, 30_000);

  beforeEach(() => {
    useUi.setState({ view: { kind: "unified", role: "inbox" }, filter: "all", search: "" });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows only All and the picked filter until the numbers are there", () => {
    vi.spyOn(demo, "chipCounts").mockImplementation(() => new Promise<ChipCounts>(() => {}));
    useUi.setState({ filter: "flagged" });
    show();
    expect(chips()).toEqual(["All", "Flagged"]);
    expect(pressed()).toEqual(["Flagged"]);
  });

  it("puts the numbers on the chips and hides the empty ones", async () => {
    vi.spyOn(demo, "chipCounts").mockResolvedValue(counts());
    show();
    await waitFor(() => expect(chips()).toEqual(["All5", "Unread2", "Attachments1"]), WAIT);
  });

  it("keeps All and the picked filter when nothing is behind them", async () => {
    vi.spyOn(demo, "chipCounts").mockResolvedValue(counts({ all: 0, unread: 0, flagged: 3, attachments: 0 }));
    useUi.setState({ filter: "unread" });
    show();
    await waitFor(() => expect(chips()).toEqual(["All", "Unread", "Flagged3"]), WAIT);

    fireEvent.click(chip("All"));
    expect(chips()).toEqual(["All", "Flagged3"]);
    expect(pressed()).toEqual(["All"]);
  });

  it("follows the numbers when the list loads again", async () => {
    const counted = vi.spyOn(demo, "chipCounts").mockResolvedValue(counts());
    const { reload } = show();
    await waitFor(() => expect(chips()).toEqual(["All5", "Unread2", "Attachments1"]), WAIT);

    counted.mockResolvedValue(counts({ all: 4, unread: 0, flagged: 1 }));
    await reload();
    await waitFor(() => expect(chips()).toEqual(["All4", "Flagged1", "Attachments1"]), WAIT);
  });

  it("shows every filter without a number when counting fails", async () => {
    vi.spyOn(demo, "chipCounts").mockRejectedValue(new Error("busy"));
    show();
    await waitFor(() => expect(chips()).toEqual(["All", "Unread", "Flagged", "Attachments"]), WAIT);
  });

  it("asks for the list first, and for the numbers of the same folder without labels", async () => {
    const listed = vi.spyOn(demo, "listThreads");
    const counted = vi.spyOn(demo, "chipCounts");
    show();
    await waitFor(() => expect(counted).toHaveBeenCalled(), WAIT);
    expect(listed.mock.invocationCallOrder[0]).toBeLessThan(counted.mock.invocationCallOrder[0]!);
    expect(counted.mock.calls[0]![0]).toMatchObject({
      view: { kind: "unified", role: "inbox" },
      conversations: true,
      labels: [],
    });

    // The demo's own numbers arrive on the chips.
    const real = await demo.chipCounts(counted.mock.calls[0]![0]);
    await waitFor(() => expect(chips()[0]).toBe(`All${real.all}`), WAIT);
  });
});
