import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssistSettings } from "@/backend/types";
import { i18n } from "@/i18n";
import { useUi } from "@/state/ui";
import { AiConsentQuestion } from "../AiConsentQuestion";
import { forgetDeclinedConsents } from "../consent";
import { AssistScopeProvider } from "../useAssist";
import { LabelingOverview } from "./LabelingOverview";

const WHO = { providerId: "q1", providerName: "Mistral", model: "small", scope: "personal" } as const;
const HOST = { destination: "provider:q1", kind: "mistral", name: "Mistral", host: "api.mistral.example" };
// A chosen server's destination, named after the mailbox as the engine does (`consent::for_server`).
const SERVER = { destination: "server:uwu", kind: "uwumailServer", name: "mini@uwu.example", host: "mail.uwu.example" };

let target = HOST;
let granted = false;
let autoLabel = true;

const fake = {
  listAccounts: vi.fn(async () => [{ id: "uwu", email: "mini@uwu.example" }]),
  assistScopes: vi.fn(async () => [
    { id: "device", kind: "device", accountId: null, accountIds: ["other"], options: {} },
    { id: "acc", kind: "server", accountId: "acc", accountIds: ["acc"], options: {} },
  ]),
  assistLabels: vi.fn(async () => [{ id: "g1", name: "Travel", keyword: "travel", auto: autoLabel }]),
  assistDestination: vi.fn(async () => ({ ...target, granted })),
  grantAssistConsent: vi.fn(async () => {
    granted = true;
  }),
  updateAssistSettings: vi.fn(async () => {}),
};

vi.mock("@/backend/backend", async (original) => ({
  ...(await original<typeof import("@/backend/backend")>()),
  backend: () => fake,
}));

function settings(patch: Partial<AssistSettings> = {}): AssistSettings {
  return {
    default: null,
    features: { compose: null, summarize: null, spamCheck: null, extractEvents: null, autoLabels: null },
    autoLabels: true,
    nonAiLabels: true,
    serverAssist: null,
    effective: { compose: null, summarize: null, spamCheck: null, extractEvents: null, autoLabels: WHO },
    ...patch,
  };
}

function show(value: AssistSettings, { scope = "device", available = true } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AssistScopeProvider scope={scope}>
        <LabelingOverview available={available} settings={value} />
      </AssistScopeProvider>
      <AiConsentQuestion />
    </QueryClientProvider>,
  );
}

const text = () => screen.getByRole("group", { name: "How new mail is labelled now" }).textContent ?? "";

beforeAll(async () => {
  await i18n.changeLanguage("en");
});
beforeEach(() => {
  target = HOST;
  granted = false;
  autoLabel = true;
  forgetDeclinedConsents();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useUi.setState({ settingsOpen: null, settingsFormDirty: false });
});

describe("how new mail is labelled", () => {
  it("says a model isn't asked without consent, and grants it only through the question", async () => {
    show(settings());
    await waitFor(() =>
      expect(text()).toContain("you haven’t allowed sending mail to Mistral (api.mistral.example) yet"),
    );
    expect(text()).not.toContain("On: Mistral");
    expect(fake.grantAssistConsent).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Review permission" }));
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(fake.grantAssistConsent).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Review permission" }));
    fireEvent.click(await screen.findByRole("button", { name: "Allow" }));
    await waitFor(() => expect(text()).toContain("On: Mistral · small."));
    expect(fake.grantAssistConsent).toHaveBeenCalledWith("provider:q1", "api.mistral.example");
    expect(text()).toContain("only about labels the ways without AI leave unsure");
    expect(text()).toContain("After 200 label requests in a day");
    expect(text()).toContain("at most 20 new mails");
    expect(fake.updateAssistSettings).not.toHaveBeenCalled();
  });

  it("asks nothing about a destination while the model is switched off", () => {
    show(settings({ autoLabels: false }));
    expect(text()).toContain("Off. No model is asked about the labels of new mail by itself.");
    expect(screen.queryByRole("button", { name: "Review permission" })).toBeNull();
    expect(fake.assistDestination).not.toHaveBeenCalled();
  });

  it("warns when nothing labels at all", async () => {
    show(settings({ autoLabels: false, nonAiLabels: false }));
    expect(await screen.findByText("Nothing labels new mail by itself at the moment.")).toBeTruthy();
  });

  it("warns when no label is put on by itself", async () => {
    autoLabel = false;
    show(settings({ autoLabels: false }));
    expect(await screen.findByText(/No label is put on by itself at the moment/)).toBeTruthy();
  });

  it("names the chosen UwUMail server, and says when it can't do it", async () => {
    granted = true;
    const chosen = settings({
      serverAssist: "uwu",
      effective: { compose: null, summarize: null, spamCheck: null, extractEvents: null, autoLabels: null },
    });
    show(chosen);
    await waitFor(() => expect(text()).toContain("On: the UwUMail server of mini@uwu.example."));
    cleanup();
    show(chosen, { available: false });
    expect(text()).toContain("can’t do it now, so no model labels new mail");
  });

  it("names a chosen server as the destination that still needs consent", async () => {
    target = SERVER;
    show(settings({ serverAssist: "uwu" }));
    await waitFor(() =>
      expect(text()).toContain(
        "you haven’t allowed sending mail to the UwUMail server of mini@uwu.example (mail.uwu.example) yet",
      ),
    );
    expect(fake.grantAssistConsent).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Review permission" }));
    fireEvent.click(await screen.findByRole("button", { name: "Allow" }));
    await waitFor(() => expect(text()).toContain("On: the UwUMail server of mini@uwu.example."));
    expect(fake.grantAssistConsent).toHaveBeenCalledWith("server:uwu", "mail.uwu.example");
  });

  it("calls the findings without AI a hint only for a provider of this device", async () => {
    granted = true;
    show(settings({ nonAiLabels: false }));
    await waitFor(() => expect(text()).toContain("On: Mistral · small."));
    expect(text()).toContain("only a hint for the model");
    cleanup();
    target = SERVER;
    show(settings({ nonAiLabels: false, serverAssist: "uwu" }));
    await waitFor(() => expect(text()).toContain("On: the UwUMail server of mini@uwu.example."));
    expect(text()).toContain("Without AIOff.");
    expect(text()).not.toContain("hint for the model");
  });

  it("describes a server scope without asking this device about consent", () => {
    show(settings(), { scope: "acc" });
    expect(text()).toContain("also while this app is closed");
    expect(text()).toContain("On: Mistral · small.");
    expect(text()).not.toContain("label requests in a day");
    expect(fake.assistDestination).not.toHaveBeenCalled();
  });

  it("leads to the provider choice, but not over a label being edited", () => {
    useUi.setState({ settingsFormDirty: true });
    show(settings({ autoLabels: false }));
    const change = screen.getByRole<HTMLButtonElement>("button", { name: "Choose provider and model" });
    expect(change.disabled).toBe(true);
    cleanup();
    useUi.setState({ settingsFormDirty: false });
    show(settings({ autoLabels: false }));
    fireEvent.click(screen.getByRole("button", { name: "Choose provider and model" }));
    expect(useUi.getState().settingsOpen).toBe("assistant");
  });
});
