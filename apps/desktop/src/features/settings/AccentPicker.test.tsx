import "@/test/dom";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import { ACCENT_SWATCHES, ACCENTS } from "@/lib/accent";
import { DEFAULT_SETTINGS, useSettings } from "@/state/settings";
import { AccentPicker } from "./AccentPicker";

/** The color as jsdom reports a style set from "#rrggbb". */
function rgb(color: string) {
  return `rgb(${[1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)).join(", ")})`;
}

const options = () => screen.getAllByRole("radio");
const dots = () => options().map((option) => option.querySelector("span")!.style.backgroundColor);

describe("accent picker", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("en");
  });
  afterEach(async () => {
    cleanup();
    useSettings.setState({ theme: DEFAULT_SETTINGS.theme });
    delete document.documentElement.dataset.accent;
    await i18n.changeLanguage("en");
  });

  it.each([
    {
      language: "de",
      title: "Akzentfarbe",
      description: "Farbe für Schaltflächen, Auswahl und Links.",
      names: ["Neutral", "Blau", "Türkis", "Violett"],
    },
    {
      language: "en",
      title: "Accent color",
      description: "The color of buttons, selections and links.",
      names: ["Neutral", "Blue", "Teal", "Violet"],
    },
    {
      language: "ru",
      title: "Цвет акцентов",
      description: "Цвет кнопок, выделения и ссылок.",
      names: ["Нейтральный", "Синий", "Бирюзовый", "Фиолетовый"],
    },
  ])("offers every accent by name in $language", async ({ language, title, description, names }) => {
    await i18n.changeLanguage(language);
    render(<AccentPicker value="neutral" onChange={() => {}} />);
    expect(screen.getByRole("radiogroup", { name: title })).toBeTruthy();
    expect(screen.getByText(description)).toBeTruthy();
    expect(options().map((option) => option.textContent)).toEqual(names);
  });

  it("checks the given accent alone and reports a click", () => {
    const onChange = vi.fn();
    render(<AccentPicker value="blue" onChange={onChange} />);
    expect(options().map((option) => option.getAttribute("aria-checked"))).toEqual(["false", "true", "false", "false"]);
    fireEvent.click(screen.getByRole("radio", { name: "Violet" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith("violet");
  });

  it.each(["light", "dark"] as const)("%s theme: each dot keeps its own color under any accent", (theme) => {
    useSettings.setState({ theme });
    document.documentElement.dataset.accent = "pink";
    render(<AccentPicker value="teal" onChange={() => {}} />);
    expect(dots()).toEqual(ACCENTS.map((accent) => rgb(ACCENT_SWATCHES[accent][theme])));
  });
});
