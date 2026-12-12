import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { loadBackend } from "@/backend/backend";
import { i18n } from "@/i18n";
import { ThreadList } from "./ThreadList";

function show(variant: "pro" | "simple") {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ThreadList variant={variant} />
    </QueryClientProvider>,
  );
}

describe("the header of the mail list", () => {
  beforeAll(async () => {
    await loadBackend();
    await i18n.changeLanguage("en");
  }, 30_000);

  afterEach(cleanup);

  it("is a 52 px toolbar strip in the pro layout", () => {
    show("pro");
    const strip = screen.getByRole("heading", { level: 1 }).parentElement!.parentElement!;
    expect([...strip.classList]).toEqual(expect.arrayContaining(["h-[52px]", "border-b", "border-hairline"]));
  });

  it("names the folder, tells the demo quietly and counts the mails", async () => {
    show("pro");
    const title = screen.getByRole("heading", { level: 1 });
    expect(title.textContent).toBe("Inbox · demo");
    expect(await screen.findByText(/^\d+ messages?, \d+ unread$/, undefined, { timeout: 5000 })).toBeTruthy();
  });

  it("groups refresh in a capsule", () => {
    show("pro");
    const refresh = screen.getByRole("button", { name: "Check for new mail" });
    expect(refresh.parentElement!.classList.contains("uwu-capsule")).toBe(true);
  });

  it("keeps the simple layout's header as tall as its content", () => {
    show("simple");
    const strip = screen.getByRole("heading", { level: 1 }).parentElement!.parentElement!;
    expect(strip.classList.contains("h-[52px]")).toBe(false);
  });
});
