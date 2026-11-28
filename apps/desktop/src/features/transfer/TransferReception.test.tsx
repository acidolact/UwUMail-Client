import "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Backend } from "@/backend/backend";
import type { ScanOutcome } from "@/backend/scanner";
import type { TransferAccountPreview } from "@/backend/types";
import { i18n } from "@/i18n";
import en from "@/i18n/locales/en/neutral.json";
import { useSettings } from "@/state/settings";
import { TransferReception } from "./TransferReception";

const addAccount = vi.fn<Backend["addAccount"]>();
const listIdentities = vi.fn<Backend["listIdentities"]>();
const listSignatures = vi.fn<Backend["listSignatures"]>();
const saveSignature = vi.fn<Backend["saveSignature"]>();
const transferOpen = vi.fn<Backend["transferOpen"]>();
const transferImport = vi.fn<Backend["transferImport"]>();
const transferCancel = vi.fn<Backend["transferCancel"]>();

vi.mock("@/backend/backend", async (original) => ({
  ...(await original<typeof import("@/backend/backend")>()),
  backend: () => ({
    addAccount,
    listIdentities,
    listSignatures,
    saveSignature,
    transferOpen,
    transferImport,
    transferCancel,
  }),
}));

vi.mock("@/backend/scanner", () => ({
  scanTransfer: async (): Promise<ScanOutcome> => "complete",
  openCameraSettings: async () => {},
}));

vi.mock("@/state/accountSync", () => ({ signaturesChangedHere: () => {} }));

const texts = en.transfer;
const initialLanguage = i18n.language;
const initialSettings = useSettings.getState();

const NEEDY: TransferAccountPreview = {
  state: "needsSignIn",
  name: "Box",
  email: "sign@example.org",
  displayName: "Miku",
  color: "mint",
  auth: "password",
  protocol: "imap",
  username: "sign@example.org",
  imap: { host: "imap.example.org", port: 993, security: "tls" },
  smtp: { host: "smtp.example.org", port: 465, security: "tls" },
  jmapUrl: null,
  hasPassword: false,
  aliases: [],
  business: false,
};

const SIGNATURE = {
  id: "s",
  email: "sign@example.org",
  name: "Mine",
  html: "<p>Hi</p>",
  forNew: true,
  forReplies: true,
};

const settle = () => act(async () => void (await new Promise((resume) => setTimeout(resume, 0))));
const run = (step: () => unknown) => act(async () => void step());
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const noButton = (name: string) => screen.queryByRole("button", { name });
const press = async (name: string) => {
  await run(() => fireEvent.click(button(name)));
  await settle();
};
const fill = (label: string, value: string) =>
  run(() => fireEvent.change(screen.getByLabelText(label), { target: { value } }));

async function show() {
  const onFinished = vi.fn();
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <TransferReception onFinished={onFinished} />
    </QueryClientProvider>,
  );
  await settle();
  return { ...view, onFinished };
}

async function toPreview() {
  await press(texts.receive.scan);
  await fill(texts.receive.codeLabel, "CODE");
  await press(texts.receive.open);
}

async function toResult() {
  await toPreview();
  await press(texts.preview.import);
}

describe("the whole reception of a transfer", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("en");
    useSettings.setState({ tone: "neutral" });
  });
  afterAll(async () => {
    useSettings.setState(initialSettings, true);
    await i18n.changeLanguage(initialLanguage);
  });
  beforeEach(() => {
    vi.resetAllMocks();
    useSettings.setState({ tone: "neutral", workspaces: false, businessAccounts: [] });
    listIdentities.mockResolvedValue([]);
    listSignatures.mockResolvedValue([]);
    saveSignature.mockImplementation(async (value) => value);
    transferOpen.mockResolvedValue({ number: "n1", accounts: [NEEDY], signatures: [SIGNATURE], settings: {} });
    transferImport.mockResolvedValue({ accounts: [], signatures: [SIGNATURE] });
    transferCancel.mockResolvedValue();
    addAccount.mockImplementation(async (input) => ({
      id: "new",
      name: input.email,
      email: input.email,
      displayName: "Miku",
      color: "pink",
      auth: "password",
      status: { state: "idle" },
      protocol: "imap",
      protocols: ["imap"],
    }));
  });
  afterEach(cleanup);

  it("goes from the sign-ins to the signatures, and is over only at the end", async () => {
    const { onFinished } = await show();
    await toResult();
    await press(texts.result.signIn);
    await fill(en.account.password, "secret");
    await press(en.account.connect);
    await press(texts.result.toSignatures);
    // The mailbox signed in to is new, so its signature is ticked.
    expect(screen.getByRole<HTMLInputElement>("checkbox").checked).toBe(true);
    expect(noButton(texts.result.signIn)).toBeNull();
    await press(texts.signatureChoice.save);
    expect(saveSignature).toHaveBeenCalledTimes(1);
    expect(onFinished).not.toHaveBeenCalled();
    await press(texts.done);
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it("offers no sign-in after going on to the signatures", async () => {
    const { onFinished } = await show();
    await toResult();
    await press(texts.result.toSignatures);
    expect(noButton(texts.result.signIn)).toBeNull();
    expect(screen.getByRole<HTMLInputElement>("checkbox").checked).toBe(false);
    expect(onFinished).not.toHaveBeenCalled();
    await press(texts.signatureChoice.skip);
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(saveSignature).not.toHaveBeenCalled();
  });

  it("is over with Done on the result, once", async () => {
    const { onFinished } = await show();
    await toResult();
    expect(onFinished).not.toHaveBeenCalled();
    await press(texts.done);
    await press(texts.done);
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it.each(["start", "preview", "result", "signIn", "signatures"])(
    "isn't over when it is taken down at the %s",
    async (where) => {
      const { onFinished, unmount } = await show();
      if (where === "preview") await toPreview();
      if (where === "result" || where === "signIn" || where === "signatures") await toResult();
      if (where === "signIn") await press(texts.result.signIn);
      if (where === "signatures") await press(texts.result.toSignatures);
      await run(() => unmount());
      await settle();
      expect(onFinished).not.toHaveBeenCalled();
    },
  );

  it("isn't over when the reception is started over", async () => {
    const { onFinished } = await show();
    await toPreview();
    await press(texts.receive.startOver);
    expect(button(texts.receive.scan)).toBeTruthy();
    expect(onFinished).not.toHaveBeenCalled();
  });
});
