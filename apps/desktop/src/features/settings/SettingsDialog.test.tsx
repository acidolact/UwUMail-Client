import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import { useUi } from "@/state/ui";
import { SettingsDialog } from "./SettingsDialog";

const fake = {
  kind: "jmap",
  listAccounts: vi.fn(async () => []),
  mailRulesAvailable: vi.fn(async () => false),
  ruleAccounts: vi.fn(async () => []),
  assistScopes: vi.fn(async () => []),
  serverAccountFeatures: vi.fn(async () => []),
};

vi.mock("@/backend/backend", async (original) => ({
  ...(await original<typeof import("@/backend/backend")>()),
  backend: () => fake,
}));

function renderDialog() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SettingsDialog />
    </QueryClientProvider>,
  );
}

describe("settings window", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("en");
  });
  afterEach(() => {
    cleanup();
    act(() => useUi.getState().closeSettings());
  });

  it("shows the sections as a row of tabs and names the window after the open one", async () => {
    act(() => useUi.getState().openSettings("appearance"));
    renderDialog();
    const nav = await screen.findByRole("navigation", { name: "Settings" });
    const tabs = within(nav).getAllByRole("button");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Appearance", "Reading", "Writing", "Mailboxes", "About"]);
    expect(tabs[0]!.getAttribute("aria-current")).toBe("page");
    expect(tabs[0]!.querySelector("svg")).not.toBeNull();
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Appearance");

    fireEvent.click(within(nav).getByRole("button", { name: "About" }));
    expect(useUi.getState().settingsOpen).toBe("about");
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("About");
    expect(within(nav).getByRole("button", { name: "About" }).getAttribute("aria-current")).toBe("page");
  });

  it("keeps the tab row above a scrolling pane", async () => {
    act(() => useUi.getState().openSettings("mail"));
    renderDialog();
    const nav = await screen.findByRole("navigation", { name: "Settings" });
    expect(nav.className).toContain("border-b");
    // A long name (Masked addresses, Profile picture) wraps to two lines instead of being cut off.
    const name = nav.querySelector("button span")!;
    expect(name.className).toContain("line-clamp-2");
    expect(name.className).not.toContain("truncate");
    // A word is never split: the tab grows to fit it (at most 104 px) and the row scrolls if all do not fit.
    expect(name.className).not.toContain("break-words");
    const tab = nav.querySelector("button")!;
    expect(tab.className).toContain("min-w-[72px]");
    expect(tab.className).toContain("max-w-[104px]");
    expect(tab.className.split(" ")).not.toContain("w-[72px]");
    const pane = nav.nextElementSibling as HTMLElement;
    expect(pane.className).toContain("overflow-y-auto");
    expect(pane.className).toContain("min-h-0");
  });
});
