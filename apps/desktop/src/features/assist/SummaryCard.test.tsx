import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import { useAssistReader } from "./readerState";
import { SummaryCard } from "./SummaryCard";
import { AssistForAccount } from "./useAssist";

const fake = { assistScopes: vi.fn(async () => []), assistFeatures: vi.fn(async () => ({})) };

vi.mock("@/backend/backend", async (original) => ({
  ...(await original<typeof import("@/backend/backend")>()),
  backend: () => fake,
}));

beforeAll(async () => {
  await i18n.changeLanguage("en");
});
beforeEach(() => {
  useAssistReader.setState({
    summaries: { "mail:m1": true },
    done: { "mail:m1": { text: "The park party is on Friday.\n- Bring a blanket\n- It starts at 5 pm", answer: null } },
  });
});
afterEach(cleanup);

describe("the summary card", () => {
  it("is a plain card with grey bullets, and asks nothing for a summary it has", () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <AssistForAccount accountId="acc">
          <SummaryCard kind="mail" id="m1" />
        </AssistForAccount>
      </QueryClientProvider>,
    );
    const card = screen.getByRole("region", { name: "Summary" });
    expect(card.className).toContain("bg-[var(--uwu-fill)]");
    expect(card.className).not.toContain("pink");
    expect(screen.getByText("The park party is on Friday.")).toBeTruthy();
    const points = screen.getAllByRole("listitem");
    expect(points.map((point) => point.textContent)).toEqual(["Bring a blanket", "It starts at 5 pm"]);
    expect(points[0]!.firstElementChild!.className).not.toContain("pink");
  });
});
