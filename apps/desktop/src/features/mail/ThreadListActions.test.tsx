import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { backend, loadBackend } from "@/backend/backend";
import { i18n } from "@/i18n";
import { useToasts } from "@/state/toasts";
import { useUi } from "@/state/ui";
import { ThreadList } from "./ThreadList";

const WAIT = { timeout: 5000 };
const bar = () => screen.getByRole("toolbar", { name: "1 selected" });

async function showTicked() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ThreadList variant="pro" />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(document.querySelectorAll("[data-thread-id]").length).toBeGreaterThan(1), WAIT);
  const id = document.querySelector("[data-thread-id]")!.getAttribute("data-thread-id")!;
  act(() => useUi.getState().setCheckedThreadIds([id]));
  return id;
}

describe("the selection bar of the desktop list", () => {
  beforeAll(async () => {
    await loadBackend();
    await i18n.changeLanguage("en");
  }, 30_000);

  beforeEach(() => {
    useToasts.setState({ toasts: [] });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    useUi.setState({ checkedThreadIds: [] });
  });

  it("keeps the ticks and tells the person when the action fails", async () => {
    const id = await showTicked();
    vi.spyOn(backend(), "getThread").mockRejectedValue(new Error("Not reachable."));
    fireEvent.click(within(bar()).getByRole("button", { name: "Flag" }));
    await waitFor(() => expect(useToasts.getState().toasts.map((each) => each.message)).toContain("Not reachable."));
    expect(useUi.getState().checkedThreadIds).toEqual([id]);
  });

  it("clears the ticks once the action went through", async () => {
    await showTicked();
    fireEvent.click(within(bar()).getByRole("button", { name: "Flag" }));
    await waitFor(() => expect(useUi.getState().checkedThreadIds).toEqual([]), WAIT);
  });
});
