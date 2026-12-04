import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import { MailboxNav } from "./MailboxNav";

vi.mock("@/backend/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/backend/backend")>()),
  backend: () => ({
    listAccounts: () => Promise.resolve([]),
    listFolders: () => Promise.resolve([]),
    subscribe: () => () => {},
  }),
}));

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MailboxNav />
    </QueryClientProvider>,
  );
}

/** jsdom lays nothing out, so these tests hold on to the classes that place the button. */
describe("the … button of a sidebar row", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("en");
  });

  afterEach(cleanup);

  it.each(["Inbox", "Unread", "Flagged", "Sent"])("is centered over the height of the %s row", (label) => {
    setup();
    const more = screen.getByRole("button", { name: `More for ${label}` });
    // The button sits in the menu's own box, which sits in the box that places it.
    const place = more.parentElement!.parentElement!;
    expect(more.classList.contains("absolute")).toBe(false);
    expect([...place.classList]).toEqual(expect.arrayContaining(["absolute", "inset-y-0", "flex", "items-center"]));
    // The row keeps its right end free, so the button covers neither the name nor the count.
    expect(place.previousElementSibling!.classList.contains("pr-11")).toBe(true);
  });

  it("takes no room in a row without a menu", () => {
    setup();
    const drafts = screen.getByText("Drafts").closest("button")!;
    expect(drafts.classList.contains("pr-3")).toBe(true);
    expect(drafts.classList.contains("pr-11")).toBe(false);
  });

  it("draws a compact row with solid text and a 44 px … button on a phone", () => {
    setup();
    const drafts = screen.getByText("Drafts").closest("button")!;
    expect([...drafts.classList]).toEqual(expect.arrayContaining(["h-8", "rounded-lg", "text-[13px]", "text-ink"]));
    expect(drafts.classList.contains("text-ink/85")).toBe(false);
    const more = screen.getByRole("button", { name: "More for Inbox" });
    expect([...more.classList]).toEqual(expect.arrayContaining(["size-7!", "phone:size-11!"]));
  });

  it("keeps the section headings at 11 px semibold and the text without alpha", () => {
    const source = readFileSync(resolve("src/features/mail/MailboxNav.tsx"), "utf8");
    expect(source.split("text-[11px] font-semibold").length - 1).toBe(3);
    expect(source).not.toContain("text-[12px] font-bold");
    expect(source).not.toContain("text-ink/85");
  });
});
