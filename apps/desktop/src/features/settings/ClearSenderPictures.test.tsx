import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import { useSettings } from "@/state/settings";
import { useToasts } from "@/state/toasts";
import { ClearSenderPictures } from "./ClearSenderPictures";

const fake = vi.hoisted(() => ({ clearSenderPictures: vi.fn() }));

vi.mock("@/backend/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/backend/backend")>()),
  backend: () => fake,
}));

function renderButton() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ClearSenderPictures />
    </QueryClientProvider>,
  );
}

describe("clearing the saved sender pictures", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("en");
    useSettings.getState().update({ tone: "neutral" });
  });
  beforeEach(() => {
    vi.clearAllMocks();
    useToasts.setState({ toasts: [] });
  });
  afterEach(cleanup);

  it("says so when it worked", async () => {
    fake.clearSenderPictures.mockResolvedValue(undefined);
    renderButton();
    fireEvent.click(screen.getByRole("button", { name: "Delete saved pictures" }));
    await waitFor(() =>
      expect(useToasts.getState().toasts.map((toast) => toast.message)).toEqual(["Saved pictures deleted"]),
    );
  });

  it("shows an error toast when it failed", async () => {
    fake.clearSenderPictures.mockRejectedValue(new Error("disk full"));
    renderButton();
    fireEvent.click(screen.getByRole("button", { name: "Delete saved pictures" }));
    await waitFor(() => expect(useToasts.getState().toasts).toHaveLength(1));
    const [shown] = useToasts.getState().toasts;
    expect(shown?.tone).toBe("error");
    expect(shown?.message).toBe("Couldn’t delete the saved pictures. Try again.");
  });

  it("is busy while it runs and can be used again afterwards", async () => {
    let finish: () => void = () => {};
    fake.clearSenderPictures.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    renderButton();
    const button = screen.getByRole("button", { name: "Delete saved pictures" });
    fireEvent.click(button);
    await waitFor(() =>
      expect(button.hasAttribute("disabled") || button.getAttribute("aria-busy") === "true").toBe(true),
    );
    fireEvent.click(button);
    expect(fake.clearSenderPictures).toHaveBeenCalledTimes(1);
    finish();
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
  });
});
