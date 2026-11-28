import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useBackendEvents } from "@/lib/queries";
import { SECTIONS } from "./AppSwitch";

const fake = {
  listAccounts: vi.fn(async () => []),
  domainSignatures: vi.fn(async () => []),
  setRunInBackground: vi.fn(async () => {}),
  setNotificationPrefs: vi.fn(async (_prefs: Record<string, unknown>) => {}),
  setPrivacyProxy: vi.fn(async () => {}),
  updateStatus: vi.fn(async () => null),
  takeMailto: vi.fn(async () => null),
  subscribe: vi.fn(() => () => {}),
};

vi.mock("@/backend/backend", async (original) => ({
  ...(await original<typeof import("@/backend/backend")>()),
  backend: () => fake,
}));

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;
}

describe("without parcels", () => {
  afterEach(cleanup);

  it("offers mail, calendar and contacts only", () => {
    expect(SECTIONS.map((section) => section.id)).toEqual(["mail", "calendar", "contacts"]);
  });

  it("tells the shell to keep parcels silent", async () => {
    renderHook(() => useBackendEvents(), { wrapper });
    await waitFor(() => expect(fake.setNotificationPrefs).toHaveBeenCalled());
    for (const [prefs] of fake.setNotificationPrefs.mock.calls) expect(prefs.shipments).toBe(false);
  });
});
