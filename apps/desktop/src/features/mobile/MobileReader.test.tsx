import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { loadBackend } from "@/backend/backend";
import type { DemoBackend } from "@/backend/demo";
import { MobileReader } from "@/features/mobile/MobileReader";
import { i18n, translate } from "@/i18n";

let demo: DemoBackend;

const headerMore = () =>
  screen
    .queryAllByRole("button", { name: translate("mobile.more") })
    .find((button) => button.hasAttribute("aria-expanded"));

describe("phone reader action bar", () => {
  beforeAll(async () => {
    demo = (await loadBackend()) as DemoBackend;
    await i18n.changeLanguage("en");
  }, 30_000);

  afterEach(() => cleanup());

  it("is opaque and keeps clear of the gesture bar", async () => {
    const page = await demo.listThreads({
      view: { kind: "unified", role: "inbox" },
      filter: "all",
      search: "",
      conversations: true,
      limit: 1,
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MobileReader threadId={page.threads[0]!.id} />
      </QueryClientProvider>,
    );
    const bar = await screen.findByRole("navigation", { name: translate("mobile.actions") }, { timeout: 5000 });
    await waitFor(() => expect(bar.className).toContain("bg-surface"));
    const classes = bar.className.split(/\s+/);
    expect(classes).toContain("bg-surface");
    expect(classes).toContain("pb-[max(0.375rem,var(--uwu-safe-bottom))]");
    expect(classes).not.toContain("bg-surface/95");
    expect(classes).not.toContain("backdrop-blur");
    expect(classes).not.toContain("pb-1.5");
  });

  it("closes its menu when going back", async () => {
    const page = await demo.listThreads({
      view: { kind: "unified", role: "inbox" },
      filter: "all",
      search: "",
      conversations: true,
      limit: 1,
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MobileReader threadId={page.threads[0]!.id} />
      </QueryClientProvider>,
    );
    // The header's menu button is the one that says whether its menu is open.
    await waitFor(() => expect(headerMore()).toBeTruthy(), { timeout: 5000 });
    const more = headerMore()!;
    fireEvent.click(more);
    expect(screen.getByText(translate("reader.move"))).toBeTruthy();
    await waitFor(() => expect((window.history.state as { uwuLayer?: boolean } | null)?.uwuLayer).toBe(true));
    await act(async () => {
      window.history.replaceState(null, "");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.queryByText(translate("reader.move"))).toBeNull();
  });
});
