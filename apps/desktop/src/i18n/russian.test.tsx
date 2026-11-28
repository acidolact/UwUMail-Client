import "@/test/dom";
import { LABELS_EN } from "@uwusuite/design";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { SettingsSectionBody } from "@/features/settings/SettingsDialog";
import { i18n, resolveLanguage, systemLanguage, translate } from "@/i18n";
import { designLabels } from "@/i18n/designLabels";
import { applyToSettings, isSyncable, settingsToValues } from "@/lib/settingsSync";
import { DEFAULT_SETTINGS, useSettings } from "@/state/settings";
import enPlayful from "./locales/en/playful.json";

type Tree = { [key: string]: string | Tree };

function keys(tree: Tree, prefix = ""): string[] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === "string" ? [`${prefix}${key}`] : keys(value, `${prefix}${key}.`),
  );
}

const initial = i18n.language;

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  useSettings.setState({ language: DEFAULT_SETTINGS.language, tone: DEFAULT_SETTINGS.tone });
  await i18n.changeLanguage(initial);
});
afterAll(async () => {
  await i18n.changeLanguage(initial);
});

describe("choosing Russian", () => {
  it("follows a Russian device", () => {
    expect(systemLanguage(["ru-RU", "en-US"])).toBe("ru");
    expect(systemLanguage(["fr-FR", "ru"])).toBe("ru");
    expect(systemLanguage(["de-DE", "ru-RU"])).toBe("de");
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["ru-RU"]);
    expect(resolveLanguage("system")).toBe("ru");
  });

  it("keeps a chosen language, whatever the device speaks", () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["de-DE"]);
    expect(resolveLanguage("ru")).toBe("ru");
    expect(resolveLanguage("en")).toBe("en");
    expect(resolveLanguage("de")).toBe("de");
    expect(resolveLanguage("system")).toBe("de");
  });

  it("is offered in the settings", async () => {
    await i18n.changeLanguage("en");
    render(<SettingsSectionBody section="appearance" />);
    const select = screen.getByRole<HTMLSelectElement>("combobox", { name: "Language" });
    expect([...select.options].map((option) => [option.value, option.textContent])).toEqual([
      ["system", "System"],
      ["de", "Deutsch"],
      ["en", "English"],
      ["ru", "Русский"],
    ]);
    fireEvent.change(select, { target: { value: "ru" } });
    expect(useSettings.getState().language).toBe("ru");
  });

  it("follows the account like the other languages", () => {
    expect(isSyncable("language", "ru")).toBe(true);
    expect(isSyncable("language", "fr")).toBe(false);
    expect(settingsToValues({ ...DEFAULT_SETTINGS, language: "ru" }).language).toBe("ru");
    expect(applyToSettings(DEFAULT_SETTINGS, { language: "ru" })).toEqual({ language: "ru" });
  });
});

describe("the playful tone in Russian", () => {
  it("shows the plain Russian text, never the English playful one", async () => {
    await i18n.changeLanguage("ru");
    const playful = i18n.getFixedT("ru", "playful");
    const neutral = i18n.getFixedT("ru", "neutral");
    const overridden = keys(enPlayful);
    expect(overridden.length).toBeGreaterThan(0);
    expect(overridden.map((key) => playful(key))).toEqual(overridden.map((key) => neutral(key)));
    useSettings.setState({ tone: "playful" });
    expect(translate("toast.sent")).toBe("Письмо отправлено");
  });
});

describe("the design package's words", () => {
  it("are the package's own in German and English", () => {
    expect(designLabels("de")).toBe("de");
    expect(designLabels("en")).toBe("en");
  });

  it("are all there in Russian", () => {
    const russian = designLabels("ru") as unknown as Record<string, string>;
    expect(Object.keys(russian).sort()).toEqual(Object.keys(LABELS_EN).sort());
    for (const text of Object.values(russian)) expect(text).toMatch(/[а-яё]/i);
    expect(russian.resultCount).toContain("{count}");
  });
});
