import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Folder } from "@/backend/types";
import { i18n } from "@/i18n";
import { useSettings } from "@/state/settings";
import { useUi } from "@/state/ui";
import { MoveDialog } from "./MoveDialog";

const fake = vi.hoisted(() => ({ listFolders: vi.fn(), subscribe: vi.fn() }));

vi.mock("@/backend/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/backend/backend")>()),
  backend: () => fake,
}));

const folder = (id: string, name: string, extra: Partial<Folder> = {}): Folder => ({
  id,
  accountId: "a1",
  name,
  path: name,
  role: null,
  parentId: null,
  selectable: true,
  unread: 0,
  total: 0,
  ...extra,
});

function renderDialog() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MoveDialog />
    </QueryClientProvider>,
  );
  act(() => useUi.getState().openMove({ messageIds: ["m1"], accountIds: ["a1"] }));
}

describe("the move dialog", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("en");
    useSettings.getState().update({ tone: "neutral" });
  });
  beforeEach(() => {
    vi.clearAllMocks();
    fake.subscribe.mockReturnValue(() => {});
  });
  afterEach(() => {
    cleanup();
    useUi.getState().closeMove();
  });

  it("says it is loading, not that no folder matches", async () => {
    fake.listFolders.mockReturnValue(new Promise(() => {}));
    renderDialog();
    expect(await screen.findByText("Loading folders …")).toBeTruthy();
    expect(screen.queryByText("No matching folder")).toBeNull();
  });

  it("says the folders could not be loaded and tries again", async () => {
    fake.listFolders
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce([folder("inbox", "Inbox", { role: "inbox" }), folder("r", "Receipts")]);
    renderDialog();
    expect(await screen.findByText("Couldn’t load the folders.")).toBeTruthy();
    expect(screen.queryByText("No matching folder")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Receipts")).toBeTruthy();
    expect(screen.queryByText("Couldn’t load the folders.")).toBeNull();
  });

  it("still says no folder matches when the search finds none", async () => {
    fake.listFolders.mockResolvedValue([folder("r", "Receipts")]);
    renderDialog();
    await screen.findByText("Receipts");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });
    expect(screen.getByText("No matching folder")).toBeTruthy();
  });
});
