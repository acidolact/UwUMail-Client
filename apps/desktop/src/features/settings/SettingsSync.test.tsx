import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import { useAccountSync } from "@/state/accountSync";
import { DEFAULT_SETTINGS, useSettings } from "@/state/settings";
import { SettingsSyncRow } from "./SettingsSync";

const fake = {
  listAccounts: vi.fn(async () => [
    { id: "own", email: "mini@example.net" },
    { id: "brought", email: "other@example.org", fromTransfer: true },
  ]),
};

vi.mock("@/backend/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/backend/backend")>()),
  backend: () => fake,
}));

const NOTE = /Mailboxes that came by transfer don’t sync settings on their own/;

function renderRow() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SettingsSyncRow />
    </QueryClientProvider>,
  );
}

const select = () => screen.findByRole("combobox", { name: "Sync settings" });

describe("the settings sync row and mailboxes that came by transfer", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("en");
  });
  beforeEach(() => {
    useSettings.setState({ ...DEFAULT_SETTINGS, tone: "neutral" });
    useAccountSync.setState({ accountId: null, status: null, candidates: ["brought"] });
  });
  // Vitest runs without globals here, so the automatic cleanup is not registered.
  afterEach(() => {
    cleanup();
    useSettings.setState(DEFAULT_SETTINGS);
    useAccountSync.setState({ accountId: null, candidates: [] });
  });

  it("says that such a mailbox waits for a pick, and takes the pick", async () => {
    renderRow();
    const box = await select();
    expect(screen.getByText(NOTE)).toBeTruthy();
    expect((box as HTMLSelectElement).value).toBe("");
    fireEvent.change(box, { target: { value: "brought" } });
    expect(useSettings.getState().settingsSyncAccount).toBe("brought");
  });

  it("says it in the playful tone too", async () => {
    useSettings.setState({ tone: "playful" });
    renderRow();
    await screen.findByRole("combobox", { name: "Sync settings" });
    expect(screen.getByText(NOTE)).toBeTruthy();
  });

  it("says nothing while another mailbox syncs", async () => {
    useAccountSync.setState({ accountId: "own", candidates: ["own", "brought"] });
    renderRow();
    await select();
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it("says nothing while the sync is off", async () => {
    useSettings.setState({ settingsSyncAccount: "off" });
    renderRow();
    await select();
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it("says nothing without such a mailbox", async () => {
    useAccountSync.setState({ candidates: ["own"] });
    renderRow();
    await select();
    expect(screen.queryByText(NOTE)).toBeNull();
  });
});
