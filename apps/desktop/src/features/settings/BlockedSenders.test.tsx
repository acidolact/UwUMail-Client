import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BlockedSender } from "@/backend/types";
import { i18n } from "@/i18n";
import { useSettings } from "@/state/settings";
import { BlockedSenders } from "./BlockedSenders";

const fake = vi.hoisted(() => ({
  blockedSenders: vi.fn(),
  listAccounts: vi.fn(),
  unblockSender: vi.fn(),
}));

vi.mock("@/backend/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/backend/backend")>()),
  backend: () => fake,
}));

const spammer: BlockedSender = { entry: "spam@example.com", accountId: null, serverId: null } as BlockedSender;

function renderList() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <BlockedSenders />
    </QueryClientProvider>,
  );
}

describe("the blocked senders list", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("en");
    useSettings.getState().update({ tone: "neutral" });
  });
  beforeEach(() => {
    vi.clearAllMocks();
    fake.listAccounts.mockResolvedValue([]);
  });
  afterEach(cleanup);

  it("says it is loading, not that nobody is blocked", async () => {
    fake.blockedSenders.mockReturnValue(new Promise(() => {}));
    renderList();
    expect(await screen.findByText("Loading the list …")).toBeTruthy();
    expect(screen.queryByText("Nobody is blocked.")).toBeNull();
  });

  it("says the list could not be loaded and tries again", async () => {
    fake.blockedSenders.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([spammer]);
    renderList();
    expect(await screen.findByText("Couldn’t load the list of blocked senders.")).toBeTruthy();
    expect(screen.queryByText("Nobody is blocked.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("spam@example.com")).toBeTruthy();
    expect(screen.queryByText("Couldn’t load the list of blocked senders.")).toBeNull();
  });

  it("still says nobody is blocked for an empty list", async () => {
    fake.blockedSenders.mockResolvedValue([]);
    renderList();
    expect(await screen.findByText("Nobody is blocked.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Loading the list …")).toBeNull());
  });
});
