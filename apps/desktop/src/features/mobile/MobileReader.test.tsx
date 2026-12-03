import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { loadBackend } from "@/backend/backend";
import type { DemoBackend } from "@/backend/demo";
import { MobileReader } from "@/features/mobile/MobileReader";
import { i18n, translate } from "@/i18n";

let demo: DemoBackend;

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
});
