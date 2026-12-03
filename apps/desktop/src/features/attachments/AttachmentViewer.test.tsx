import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Address, Attachment } from "@/backend/types";
import { i18n } from "@/i18n";
import { useSettings } from "@/state/settings";
import { AttachmentViewer } from "./AttachmentViewer";

const fake = vi.hoisted(() => ({
  getAttachment: vi.fn(),
}));

vi.mock("@/backend/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/backend/backend")>()),
  backend: () => fake,
}));

const sender: Address = { name: "Ann", email: "ann@example.com" };
const attachment: Attachment = {
  id: "a1",
  filename: "notes.txt",
  mimeType: "text/plain",
  size: 12,
  inline: false,
};

function renderViewer() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AttachmentViewer attachments={[attachment]} index={0} sender={sender} onIndexChange={() => {}} />
    </QueryClientProvider>,
  );
}

describe("the attachment viewer when the preview fails", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("en");
    useSettings.getState().update({ tone: "neutral" });
  });
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(cleanup);

  it("shows the reason and a retry button that loads the file again", async () => {
    fake.getAttachment.mockRejectedValueOnce(new Error("offline")).mockReturnValueOnce(new Promise(() => {}));
    renderViewer();
    expect(await screen.findByText("Couldn't show the preview. offline")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(fake.getAttachment).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Loading attachment")).toBeTruthy();
    expect(screen.queryByText("Couldn't show the preview. offline")).toBeNull();
  });

  it("says it plainly, without a dangling reason, when there is no reason", async () => {
    fake.getAttachment.mockRejectedValueOnce("");
    renderViewer();
    const message = await screen.findByText("Couldn't show the preview.");
    expect(message.textContent).toBe("Couldn't show the preview.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
