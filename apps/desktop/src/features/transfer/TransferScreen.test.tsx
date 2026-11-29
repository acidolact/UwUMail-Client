import "@/test/dom";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransferError, type Backend } from "@/backend/backend";
import type { TransferNote, TransferView } from "@/backend/types";
import { i18n } from "@/i18n";
import de from "@/i18n/locales/de/neutral.json";
import en from "@/i18n/locales/en/neutral.json";
import ru from "@/i18n/locales/ru/neutral.json";
import { useAppLock } from "@/state/lock";
import { useSettings } from "@/state/settings";
import { CODE_MS, TRANSFER_ENABLED, TransferEntry, TransferScreen } from "./TransferScreen";
import { SHOW_MS, useTransferStatus } from "./useTransferShow";

const transferShow = vi.fn<Backend["transferShow"]>();
const transferHide = vi.fn<Backend["transferHide"]>();

vi.mock("@/backend/backend", async (original) => ({
  ...(await original<typeof import("@/backend/backend")>()),
  backend: () => ({ transferShow, transferHide }),
}));

const texts = en.transfer;
const CODE = "TEST-CODE-ABCD-1234";
const VIEW: TransferView = {
  code: CODE,
  codes: [
    { size: 2, rows: ["10", "01"] },
    { size: 2, rows: ["11", "00"] },
    { size: 2, rows: ["00", "11"] },
  ],
  notes: [],
  screenProtected: true,
};

const initialLanguage = i18n.language;
const initialTone = useSettings.getState().tone;
let visibility: DocumentVisibilityState = "visible";

async function turn(state: DocumentVisibilityState) {
  visibility = state;
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

const button = (name: string) => screen.getByRole("button", { name });
const press = (name: string) => act(async () => void fireEvent.click(button(name)));
const choice = (name: string) => screen.getByRole("switch", { name: new RegExp(name) });
/** The name of the QR code on screen, or null when there is none. */
const qr = () => screen.queryByRole("img", { name: /^QR code/ })?.getAttribute("aria-label") ?? null;
const numbered = (current: number) => `QR code ${current} of 3`;

/** The screen with `view` on it. */
async function showing(view = VIEW) {
  transferShow.mockResolvedValue(view);
  const opened = render(<TransferScreen />);
  await press(texts.show);
  return opened;
}

describe("the transfer screen", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("en");
    useSettings.setState({ tone: "neutral" });
  });
  afterAll(async () => {
    useSettings.setState({ tone: initialTone });
    await i18n.changeLanguage(initialLanguage);
  });
  beforeEach(() => {
    visibility = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
    transferShow.mockReset().mockResolvedValue(null);
    transferHide.mockReset().mockResolvedValue();
    useTransferStatus.setState({ busy: false, notice: null });
    useAppLock.setState({ locked: false, prompting: false, leftAt: null });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("is switched on: the entry offers the window", () => {
    expect(TRANSFER_ENABLED).toBe(true);
    render(<TransferEntry />);
    expect(button(texts.open)).toBeTruthy();
  });

  it("shows nothing at all while switched off", () => {
    const { container } = render(<TransferEntry enabled={false} />);
    expect(container.innerHTML).toBe("");
  });

  it("opens its window from the entry once switched on, without asking for anything yet", async () => {
    render(<TransferEntry enabled />);
    expect(screen.queryByRole("button", { name: texts.show })).toBeNull();
    await press(texts.open);
    expect(button(texts.show).closest("dialog")!.open).toBe(true);
    expect(transferShow).not.toHaveBeenCalled();
  });

  it("takes passwords, signatures and templates along unless they are switched off", async () => {
    useSettings.setState({ templates: {} });
    render(<TransferScreen />);
    for (const name of [texts.passwords, texts.signatures, texts.templates]) {
      expect(choice(name).getAttribute("aria-checked")).toBe("true");
    }
    await press(texts.show);
    expect(transferShow.mock.lastCall![0]).toEqual({ passwords: true, signatures: true });
    expect(transferShow.mock.lastCall![1]).toHaveProperty("templates");
    for (const name of [texts.passwords, texts.signatures, texts.templates]) fireEvent.click(choice(name));
    await press(texts.show);
    expect(transferShow.mock.lastCall![0]).toEqual({ passwords: false, signatures: false });
    expect(transferShow.mock.lastCall![1]).not.toHaveProperty("templates");
  });

  it("can't be asked again while the answer is on its way", async () => {
    transferShow.mockReturnValue(new Promise(() => {}));
    render(<TransferScreen />);
    await press(texts.show);
    expect(button(texts.show)).toHaveProperty("disabled", true);
  });

  it("shows the QR codes one after the other, round and round", async () => {
    vi.useFakeTimers();
    await showing();
    expect(screen.queryByRole("button", { name: texts.show })).toBeNull();
    const seen = [qr()];
    for (let step = 0; step < 3; step++) {
      act(() => {
        vi.advanceTimersByTime(CODE_MS);
      });
      seen.push(qr());
    }
    expect(seen).toEqual([numbered(1), numbered(2), numbered(3), numbered(1)]);
  });

  it("draws a QR code black on white with four light squares around it, not smoothed", async () => {
    await showing();
    const svg = screen.getByRole("img", { name: numbered(1) });
    expect(svg.getAttribute("viewBox")).toBe("0 0 10 10");
    expect(svg.getAttribute("shape-rendering")).toBe("crispEdges");
    const background = svg.querySelector("rect")!;
    expect(["width", "height", "fill"].map((name) => background.getAttribute(name))).toEqual(["10", "10", "#ffffff"]);
    const squares = svg.querySelector("path")!;
    expect(squares.getAttribute("fill")).toBe("#000000");
    expect(squares.getAttribute("d")).toBe("M4 4h1v1h-1zM5 5h1v1h-1z");
  });

  it("never has the one-time code and a QR code on the page together", async () => {
    vi.useFakeTimers();
    const { container } = await showing();
    expect(container.textContent).not.toContain(CODE);
    await press(texts.showCode);
    expect(container.textContent).toContain(CODE);
    expect(container.querySelector('[role="img"][aria-label], rect')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(CODE_MS * 3);
    });
    expect(qr()).toBeNull();
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(CODE);
    await press(texts.showCodes);
    expect(qr()).toBe(numbered(1));
    expect(container.textContent).not.toContain(CODE);
  });

  it("starts the next transfer with the QR codes again", async () => {
    const { container } = await showing();
    await press(texts.showCode);
    await press(texts.done);
    expect(transferHide).toHaveBeenCalledTimes(1);
    expect(container.textContent).not.toContain(CODE);
    await press(texts.show);
    expect(qr()).toBe(numbered(1));
    expect(container.textContent).not.toContain(CODE);
  });

  it("warns about the passwords, and about screenshots where they can't be blocked", async () => {
    await showing();
    expect(screen.queryByText(texts.changePasswords)).not.toBeNull();
    expect(screen.queryByText(texts.unprotected)).toBeNull();
    cleanup();
    useTransferStatus.setState({ busy: false });
    await showing({ ...VIEW, screenProtected: false });
    await press(texts.showCode);
    expect(screen.queryByText(texts.changePasswords)).not.toBeNull();
    expect(screen.queryByText(texts.unprotected)).not.toBeNull();
  });

  it.each([
    ["de", de.transfer],
    ["en", en.transfer],
    ["ru", ru.transfer],
  ] as const)("names in %s what stays here and why, each name in a <bdi>", async (language, strings) => {
    await i18n.changeLanguage(language);
    try {
      const items = Object.keys(strings.item) as TransferNote["item"][];
      const reasons = Object.keys(strings.reason) as TransferNote["reason"][];
      expect([items.length, reasons.length]).toEqual([4, 14]);
      const notes: TransferNote[] = reasons.map((reason, index) => ({
        item: items[index % items.length]!,
        name: `\u202e${index}@example.org`,
        reason,
      }));
      transferShow.mockResolvedValue({ ...VIEW, notes });
      const { container } = render(<TransferScreen />);
      await press(strings.show);
      const rows = [...container.querySelectorAll("li")];
      expect(rows.map((row) => row.querySelector("bdi")?.textContent)).toEqual(notes.map((note) => note.name));
      expect(rows.map((row) => row.textContent)).toEqual(
        notes.map((note) => `${strings.item[note.item]}: ${note.name}${strings.reason[note.reason]}`),
      );
      expect(screen.queryByText(strings.stays)).not.toBeNull();
    } finally {
      await i18n.changeLanguage("en");
    }
  });

  it("suggests leaving something out when it is too big, and says that other failures happened", async () => {
    transferShow.mockRejectedValueOnce(new TransferError("tooBig")).mockRejectedValueOnce(new Error("secret detail"));
    const { container } = render(<TransferScreen />);
    await press(texts.show);
    expect(screen.getByRole("alert").textContent).toBe(texts.tooBig);
    await press(texts.show);
    expect(screen.getByRole("alert").textContent).toBe(texts.failed);
    expect(container.textContent).not.toContain("secret detail");
  });

  it("keeps the window open while hidden during the wait, and shows the answer afterwards", async () => {
    let answer!: (view: TransferView) => void;
    transferShow.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(<TransferEntry enabled />);
    await press(texts.open);
    await press(texts.show);
    await turn("hidden");
    expect(button(texts.show).closest("dialog")!.open).toBe(true);
    expect(transferHide).not.toHaveBeenCalled();
    await turn("visible");
    await act(async () => answer(VIEW));
    expect(qr()).toBe(numbered(1));
  });

  it("says that showing was interrupted when the answer was thrown away", async () => {
    let answer!: (view: TransferView) => void;
    transferShow.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { container } = render(<TransferScreen />);
    await press(texts.show);
    await turn("hidden");
    await act(async () => answer(VIEW));
    await turn("visible");
    expect(screen.getByRole("status").textContent).toBe(texts.interrupted);
    expect(qr()).toBeNull();
    expect(container.textContent).not.toContain(CODE);
    expect(button(texts.show)).toHaveProperty("disabled", false);
  });

  it("says that the time ran out", async () => {
    vi.useFakeTimers();
    await showing();
    await act(() => vi.advanceTimersByTimeAsync(SHOW_MS));
    expect(screen.getByRole("status").textContent).toBe(texts.expired);
    expect(qr()).toBeNull();
  });

  it("closes only its window on going back, and takes the transfer down", async () => {
    transferShow.mockResolvedValue(VIEW);
    const { container } = render(<TransferEntry enabled />);
    await press(texts.open);
    await press(texts.show);
    await waitFor(() => expect(window.history.state).toMatchObject({ uwuLayer: true }));
    await act(async () => {
      window.history.replaceState(null, "");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(container.querySelector("dialog")!.open).toBe(false);
    expect(transferHide).toHaveBeenCalledTimes(1);
  });

  it("takes the transfer down when its window is closed", async () => {
    transferShow.mockResolvedValue(VIEW);
    const { container } = render(<TransferEntry enabled />);
    await press(texts.open);
    await press(texts.show);
    await act(async () => {
      fireEvent(container.querySelector("dialog")!, new Event("cancel", { cancelable: true }));
    });
    expect(transferHide).toHaveBeenCalledTimes(1);
    expect(qr()).toBeNull();
    expect(container.querySelector("dialog")!.open).toBe(false);
  });
});
