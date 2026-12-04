import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

  const renderReader = async () => {
    const page = await demo.listThreads({
      view: { kind: "unified", role: "inbox" },
      filter: "all",
      search: "",
      conversations: true,
      limit: 1,
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      <QueryClientProvider client={client}>
        <MobileReader threadId={page.threads[0]!.id} />
      </QueryClientProvider>,
    );
    const bar = await screen.findByRole("navigation", { name: translate("mobile.actions") }, { timeout: 5000 });
    return { ...view, bar };
  };

  it("shows icon-only actions with the name for screen readers and a 44px target", async () => {
    const { bar } = await renderReader();
    expect(bar.className.split(/\s+/)).toContain("uwu-reader-bar");
    const reply = within(bar).getByRole("button", { name: translate("reader.reply") });
    expect(reply.className.split(/\s+/)).toContain("h-11");
    const label = within(reply).getByText(translate("reader.reply"));
    expect(label.className.split(/\s+/)).toContain("sr-only");
    expect(label.className).not.toContain("text-[11px]");
  });

  it("has a compact header that keeps the subject for screen readers", async () => {
    const { container } = await renderReader();
    const header = container.querySelector("section > header")!;
    const classes = header.className.split(/\s+/);
    expect(classes).toContain("h-11");
    expect(classes).not.toContain("h-14");
    const title = header.querySelector("h1")!;
    expect(title.className.split(/\s+/)).toContain("sr-only");
    expect(title.textContent).not.toBe("");
  });

  it("opens the menu as a 14px tile with 44px items", async () => {
    await renderReader();
    await waitFor(() => expect(headerMore()).toBeTruthy(), { timeout: 5000 });
    fireEvent.click(headerMore()!);
    const item = screen.getByText(translate("reader.move")).closest("button")!;
    expect(item.className.split(/\s+/)).toContain("h-11");
    expect(item.className.split(/\s+/)).not.toContain("h-12");
    const tile = item.parentElement!;
    expect(tile.className.split(/\s+/)).toContain("rounded-[14px]");
    expect(tile.className.split(/\s+/)).not.toContain("rounded-2xl");
  });

  it("lays the mail out flat with a hairline between messages", async () => {
    const { container } = await renderReader();
    await waitFor(() => expect(container.querySelector("article")).toBeTruthy(), { timeout: 5000 });
    const wrapper = container.querySelector("article")!.parentElement!;
    expect(wrapper.className.split(/\s+/)).toContain("border-t");
    expect(wrapper.className.split(/\s+/)).toContain("border-hairline");
    const feed = wrapper.parentElement!.className.split(/\s+/);
    expect(feed).toContain("gap-0");
    expect(feed).toContain("px-0");
    expect(feed).not.toContain("gap-2.5");
  });
});

describe("phone reader action bar material", () => {
  const css = readFileSync(resolve("src/styles/app.css"), "utf8");

  it("is frosted only outside Android", () => {
    expect(css).toContain("backdrop-filter: blur(24px) saturate(1.8);");
    const uses = css.split(".uwu-reader-bar").length - 1;
    const guarded = css.split('.uwu-mshell:not([data-platform="android"]) .uwu-reader-bar').length - 1;
    expect(uses).toBeGreaterThan(0);
    expect(guarded).toBe(uses);
  });

  it("falls back to a solid bar when transparency is reduced", () => {
    expect(css).toContain("@media (prefers-reduced-transparency: reduce)");
    expect(css).toContain(
      ':root[data-transparency="reduced"] .uwu-mshell:not([data-platform="android"]) .uwu-reader-bar',
    );
  });
});
