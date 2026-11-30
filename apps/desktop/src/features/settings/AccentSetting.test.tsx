import "@/test/dom";
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Message } from "@/backend/types";
import { i18n } from "@/i18n";
import { FRAME_COLORS, type Accent } from "@/lib/accent";
import { applyToSettings, settingsToValues, SYNCED_FIELDS } from "@/lib/settingsSync";
import { useApplyTheme } from "@/lib/theme";
import { DEFAULT_SETTINGS, useSettings } from "@/state/settings";
import { MessageBody } from "../mail/MessageBody";
import { SettingsSectionBody } from "./SettingsDialog";

const message: Message = {
  id: "m1",
  threadId: "t1",
  accountId: "a1",
  folderId: "f1",
  from: { email: "news@shop.example" },
  to: [],
  cc: [],
  replyTo: [],
  subject: "News",
  date: "2026-09-14T10:00:00Z",
  flags: { seen: false, flagged: false, answered: false, draft: false },
  snippet: "",
  bodyHtml: '<p><a href="https://shop.example/">Shop</a></p>',
  bodyText: null,
  hasRemoteContent: false,
  attachments: [],
};

const pick = (accent: Accent) => act(() => useSettings.getState().update({ accent }));

describe("the accent setting", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("en");
  });
  afterEach(() => {
    cleanup();
    useSettings.setState({ ...DEFAULT_SETTINGS });
    delete document.documentElement.dataset.accent;
  });

  it("sits right under the theme in Appearance and takes the click", () => {
    render(<SettingsSectionBody section="appearance" />);
    const groups = screen.getAllByRole("radiogroup").map((group) => group.getAttribute("aria-label"));
    const theme = groups.indexOf("Theme");
    expect(groups.slice(theme, theme + 3)).toEqual(["Theme", "Accent color", "Contrast"]);
    const picker = within(screen.getByRole("radiogroup", { name: "Accent color" }));
    expect(picker.getByRole("radio", { name: "Neutral" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(picker.getByRole("radio", { name: "Teal" }));
    expect(useSettings.getState().accent).toBe("teal");
    expect(picker.getByRole("radio", { name: "Teal" }).getAttribute("aria-checked")).toBe("true");
    expect(picker.getByRole("radio", { name: "Neutral" }).getAttribute("aria-checked")).toBe("false");
  });

  it("is put on <html> and follows the setting", () => {
    renderHook(() => useApplyTheme());
    expect(document.documentElement.dataset.accent).toBe("neutral");
    pick("blue");
    expect(document.documentElement.dataset.accent).toBe("blue");
    pick("pink");
    expect(document.documentElement.dataset.accent).toBe("pink");
  });

  it("reaches a mail that is already open, in a new frame", () => {
    const { container } = render(
      <MessageBody message={message} allowRemote={false} appearance={{ kind: "light", why: "app" }} />,
    );
    const frame = () => container.querySelector("iframe")!;
    const first = frame();
    expect(first.getAttribute("srcdoc")).toContain(`a{color:${FRAME_COLORS.neutral.light.link}}`);
    pick("violet");
    expect(frame()).not.toBe(first);
    expect(frame().getAttribute("srcdoc")).toContain(`a{color:${FRAME_COLORS.violet.light.link}}`);
  });

  it("follows the account as appearance.accent", () => {
    expect(SYNCED_FIELDS).toContain("accent");
    expect(settingsToValues({ ...DEFAULT_SETTINGS, accent: "blue" })["appearance.accent"]).toBe("blue");
    expect(applyToSettings(DEFAULT_SETTINGS, { "appearance.accent": "teal" })).toEqual({ accent: "teal" });
  });
});
