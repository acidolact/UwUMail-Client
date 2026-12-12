import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@/backend/types";
import { i18n } from "@/i18n";
import { MessageAssistCards } from "./ReaderAssist";
import { useAssistReader } from "./readerState";
import { AssistForAccount } from "./useAssist";

let summarize = true;
const fake = {
  assistScopes: vi.fn(async () => []),
  assistFeatures: vi.fn(async () => ({
    compose: false,
    summarize,
    spamCheck: false,
    extractEvents: false,
    autoLabels: false,
  })),
  calendarsAvailable: vi.fn(async () => false),
  assistSettings: vi.fn(async () => null),
  assistSummarize: vi.fn(async () => ({ summary: "x" })),
};

vi.mock("@/backend/backend", async (original) => ({
  ...(await original<typeof import("@/backend/backend")>()),
  backend: () => fake,
}));

const message = (draft = false) =>
  ({
    id: "m1",
    threadId: "t1",
    accountId: "acc",
    flags: { seen: true, flagged: false, answered: false, draft },
  }) as unknown as Message;

function show(node: Message) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AssistForAccount accountId="acc">
        <MessageAssistCards message={node} />
      </AssistForAccount>
    </QueryClientProvider>,
  );
}

beforeAll(async () => {
  await i18n.changeLanguage("en");
});
beforeEach(() => {
  summarize = true;
  vi.clearAllMocks();
  act(() => useAssistReader.setState({ summaries: {}, done: {}, spamChecks: {}, labelChecks: {} }));
});
afterEach(cleanup);

describe("the folded summary row", () => {
  it("is there above the mail and opens the summary without asking the model by itself", async () => {
    show(message());
    const row = await screen.findByRole("button", { name: /Summary/ });
    expect(row.textContent).toContain("Tap to summarize");
    expect(fake.assistSummarize).not.toHaveBeenCalled();
    fireEvent.click(row);
    expect(useAssistReader.getState().summaries["mail:m1"]).toBe(true);
  });

  it("is not there where the summary is off, or for a draft", async () => {
    summarize = false;
    const first = show(message());
    await vi.waitFor(() => expect(fake.assistFeatures).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: /Summary/ })).toBeNull();
    first.unmount();
    summarize = true;
    show(message(true));
    await vi.waitFor(() => expect(fake.assistFeatures).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("button", { name: /Summary/ })).toBeNull();
  });
});
