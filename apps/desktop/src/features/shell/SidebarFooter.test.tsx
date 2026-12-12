import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { loadBackend } from "@/backend/backend";
import { i18n } from "@/i18n";
import { useUi } from "@/state/ui";
import { SidebarFooter } from "./SidebarFooter";

function show() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SidebarFooter />
    </QueryClientProvider>,
  );
}

describe("the foot of the sidebar", () => {
  beforeAll(async () => {
    await loadBackend();
    await i18n.changeLanguage("en");
  }, 30_000);

  afterEach(() => {
    cleanup();
    useUi.setState({ section: "mail", settingsOpen: null });
  });

  it("switches between the sections the mailboxes offer", async () => {
    show();
    const tabs = await screen.findAllByRole("tab");
    expect(tabs.map((tab) => tab.getAttribute("aria-label"))).toEqual(["Mail", "Calendar", "Contacts"]);
    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual(["true", "false", "false"]);
    fireEvent.click(tabs[1]!);
    expect(useUi.getState().section).toBe("calendar");
    fireEvent.click(tabs[2]!);
    expect(useUi.getState().section).toBe("contacts");
  });

  it("opens the settings from the gear", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(useUi.getState().settingsOpen).not.toBeNull();
  });

  it("is the origin of the circle that opens the window", () => {
    show();
    expect(document.querySelector("[data-uwu-reveal-origin]")).not.toBeNull();
  });
});
