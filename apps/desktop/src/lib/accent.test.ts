import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ACCENT_SWATCHES, ACCENTS, DEFAULT_ACCENT, FRAME_COLORS, isAccent, type Accent } from "./accent";

type Variables = Record<string, string>;
interface Rule {
  attributes: [string, string][];
  html: boolean;
  variables: Variables;
}

/** The rules on <html> of a stylesheet, as far as tokens.css and accents.css need it. */
function rules(path: string): Rule[] {
  const css = readFileSync(resolve(path), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selectors = "", body = ""]) =>
    selectors.split(",").flatMap((selector): Rule[] => {
      const match = /^(html)?:root((?:\[data-[a-z]+="[a-z]+"\])*)$/.exec(selector.trim());
      if (!match) return [];
      const attributes = [...(match[2] ?? "").matchAll(/\[data-([a-z]+)="([a-z]+)"\]/g)].map(
        (found): [string, string] => [found[1]!, found[2]!],
      );
      const variables = Object.fromEntries(
        [...body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((found) => [found[1]!, found[2]!.trim()]),
      );
      return [{ attributes, html: match[1] !== undefined, variables }];
    }),
  );
}

const tokens = rules("node_modules/@uwusuite/design/dist/css/tokens.css");
const base = rules("src/styles/app.css");
const own = rules("src/styles/accents.css");

const LOOKS = [
  { theme: "light", contrast: "normal" },
  { theme: "dark", contrast: "normal" },
  { theme: "light", contrast: "high" },
  { theme: "dark", contrast: "high" },
] as const;
type Look = (typeof LOOKS)[number];

/** What the browser ends up with on <html>: by specificity, then in the order of the imports. */
function cascade(accent: Accent, look: Look): Variables {
  const state: Record<string, string> = { accent, ...look };
  const weight = (rule: Rule) => (rule.attributes.length + 1) * 10 + (rule.html ? 1 : 0);
  return Object.assign(
    {},
    ...[...tokens, ...base, ...own]
      .filter((rule) => rule.attributes.every(([name, value]) => state[name] === value))
      .sort((a, b) => weight(a) - weight(b))
      .map((rule) => rule.variables),
  ) as Variables;
}

function luminance(color: string): number {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  if (!hex) throw new Error(`not a #rrggbb colour: ${color}`);
  const [r, g, b] = [0, 2, 4].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function ratio(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high! + 0.05) / (low! + 0.05);
}

/** Text on a background: WCAG AA, 4.5 to 1. */
const TEXT = [
  ["on-pink", "pink-solid"],
  ["on-pink", "pink-solid-hover"],
  ["pink-ink", "surface"],
  ["pink-ink", "canvas"],
  ["pink-ink", "elevated"],
  ["pink-ink", "pink-tint"],
  ["pink-ink", "pink-tint-strong"],
  ["pink-ink", "m3-indicator"],
  ["ink", "pink-tint"],
  ["ink", "pink-tint-strong"],
  ["ink", "m3-container"],
  ["ink", "m3-container-high"],
  ["toast-accent", "toast"],
] as const;

/** Dots, icons and fills that carry a state: 3 to 1 (WCAG 1.4.11). */
const MARKS = [
  ["pink", "surface"],
  ["pink-solid", "surface"],
  ["pink-solid", "canvas"],
  ["pink-solid", "m3-surface"],
] as const;

/** The app's accents are also used for small text (`text-pink`), and muted text sits on the tint. */
const OWN_TEXT = [
  ["pink", "surface"],
  ["muted", "pink-tint"],
] as const;

/** The pairs below `least`, with their ratio, for a readable failure. */
function tooWeak(variables: Variables, pairs: readonly (readonly [string, string])[], least: number): string[] {
  return pairs.flatMap(([front, back]) => {
    const found = ratio(variables[`--uwu-${front}`]!, variables[`--uwu-${back}`]!);
    return found >= least ? [] : [`${front} on ${back}: ${found.toFixed(2)} < ${least}`];
  });
}

const CASES = ACCENTS.flatMap((accent) => LOOKS.map((look) => ({ accent, ...look })));

/**
 * Blue text and icons are the system blue (#007aff / #0a84ff). White on #007aff is about 4.0:1,
 * so those two tokens are not held to 4.5 on a light surface. The fill under white text still is.
 */
function skipsSystemBlueText(accent: Accent, look: Look, front: string): boolean {
  return accent === "blue" && look.contrast === "normal" && (front === "pink" || front === "pink-ink");
}

/** The page and the text of a mail frame (MessageBody's buildDocument). */
const FRAME = {
  light: { page: "#ffffff", text: "#1c1420" },
  dark: { page: "#1c171f", text: "#f8f2f6" },
} as const;
const SCHEMES = ["light", "dark"] as const;

describe("accents in a mail frame", () => {
  it.each(ACCENTS)("%s: take links, quote bar and date marks from accents.css", (accent) => {
    for (const theme of SCHEMES) {
      const variables = cascade(accent, { theme, contrast: "normal" });
      const solid = theme === "light" ? "--uwu-pink-solid" : "--uwu-pink-solid-hover";
      // Grey links need the grey that stands further apart from the text.
      const link = accent === "neutral" ? "--uwu-pink" : solid;
      // A mail darkened for the dark theme keeps the light frame's mark, so that grey is a middle one.
      const mark = accent === "neutral" && theme === "light" ? "#70737b" : variables["--uwu-pink"]!;
      const channels = [1, 3, 5].map((at) => parseInt(mark.slice(at, at + 2), 16));
      expect(FRAME_COLORS[accent][theme]).toEqual({
        link: variables[link],
        quote: variables["--uwu-pink-tint-strong"],
        mark,
        markTint: `rgba(${channels.join(",")},.16)`,
      });
    }
  });

  it.each(ACCENTS)("%s: links reach AA and date marks 3 to 1", (accent) => {
    for (const theme of SCHEMES) {
      const { link, mark } = FRAME_COLORS[accent][theme];
      expect(ratio(link, FRAME[theme].page)).toBeGreaterThanOrEqual(4.5);
      expect(ratio(mark, FRAME[theme].page)).toBeGreaterThanOrEqual(3);
      // A light mail darkened for the dark theme still shows the light frame's mark.
      expect(ratio(mark, FRAME.dark.page)).toBeGreaterThanOrEqual(3);
    }
  });

  it("keep grey links apart from the text", () => {
    for (const theme of SCHEMES) {
      expect(ratio(FRAME_COLORS.neutral[theme].link, FRAME[theme].text)).toBeGreaterThanOrEqual(1.6);
    }
  });
});

describe("the accent picker's dots", () => {
  it.each(ACCENTS)("%s: show the accent's solid colour in both themes", (accent) => {
    for (const theme of SCHEMES) {
      expect(ACCENT_SWATCHES[accent][theme]).toBe(cascade(accent, { theme, contrast: "normal" })["--uwu-pink-solid"]);
    }
  });

  it.each(LOOKS)("$theme, contrast $contrast: every dot shows, also on the chosen one's tint", (look) => {
    for (const accent of ACCENTS) {
      const variables = cascade(accent, look);
      const dot = ACCENT_SWATCHES[accent][look.theme];
      expect(ratio(dot, variables["--uwu-surface"]!)).toBeGreaterThanOrEqual(3);
      expect(ratio(dot, variables["--uwu-pink-tint"]!)).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("links under the neutral accent", () => {
  it("stay underlined, since grey text alone doesn't tell them apart", () => {
    const css = readFileSync(resolve("src/styles/accents.css"), "utf8");
    expect(css).toContain(
      'html:root[data-accent="neutral"] .text-pink-ink.hover\\:underline {\n  text-decoration-line: underline;\n}',
    );
  });
});

describe("accents", () => {
  it("start blue and know their names", () => {
    expect(DEFAULT_ACCENT).toBe("blue");
    expect(ACCENTS.every(isAccent)).toBe(true);
    expect([undefined, null, "", "Pink", "sepia", 1].some(isAccent)).toBe(false);
  });

  it("have rules for every look, each with the same variables, and none for pink", () => {
    const names = Object.keys(own[0]!.variables).sort();
    expect(names).toHaveLength(17);
    expect(own).toHaveLength(ACCENTS.length * LOOKS.length);
    for (const rule of own) expect(Object.keys(rule.variables).sort()).toEqual(names);
    const selected = own.map((rule) => rule.attributes.map(([name, value]) => `${name}=${value}`).join(" ")).sort();
    const expected = ACCENTS.flatMap((accent) => [
      `accent=${accent}`,
      `accent=${accent} theme=dark`,
      `accent=${accent} contrast=high`,
      `accent=${accent} contrast=high theme=dark`,
    ]).sort();
    expect(selected).toEqual(expected);
    expect(selected.some((rule) => rule.includes("accent=pink"))).toBe(false);
  });

  it("does not paint the wordmark its own colour", () => {
    const css = readFileSync(resolve("src/styles/accents.css"), "utf8");
    expect(css).not.toMatch(/\.uwu-brand\s*\{[^}]*--uwu-pink-solid/);
  });

  it("reach the cascade in every look", () => {
    for (const accent of ACCENTS) {
      for (const look of LOOKS) {
        const rule = own.find(
          (each) =>
            each.attributes.length === 1 + Number(look.theme === "dark") + Number(look.contrast === "high") &&
            each.attributes.every(([name, value]) => ({ accent, ...look })[name as "accent"] === value),
        );
        expect(cascade(accent, look)).toMatchObject(rule!.variables);
      }
    }
  });

  it.each(CASES)("$accent, $theme, contrast $contrast: text reaches AA", ({ accent, theme, contrast }) => {
    const look = { theme, contrast } as Look;
    const variables = cascade(accent, look);
    const text = TEXT.filter(([front]) => !skipsSystemBlueText(accent, look, front));
    const own = OWN_TEXT.filter(([front]) => !skipsSystemBlueText(accent, look, front));
    expect(tooWeak(variables, text, 4.5)).toEqual([]);
    expect(tooWeak(variables, MARKS, 3)).toEqual([]);
    expect(tooWeak(variables, own, 4.5)).toEqual([]);
  });

  it("uses the system blue for text and icons, and a darker fill under white text", () => {
    const light = cascade("blue", LOOKS[0]);
    expect([light["--uwu-pink"], light["--uwu-pink-ink"]]).toEqual(["#007aff", "#007aff"]);
    expect(ratio("#ffffff", light["--uwu-pink-solid"]!)).toBeGreaterThanOrEqual(4.5);
    expect(ratio("#ffffff", light["--uwu-pink-solid-hover"]!)).toBeGreaterThanOrEqual(4.5);
    const dark = cascade("blue", LOOKS[1]);
    expect([dark["--uwu-pink"], dark["--uwu-pink-ink"]]).toEqual(["#0a84ff", "#0a84ff"]);
    expect(ratio(dark["--uwu-on-pink"]!, dark["--uwu-pink-solid"]!)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(dark["--uwu-on-pink"]!, dark["--uwu-pink-solid-hover"]!)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(CASES)("$accent, $theme, contrast $contrast: the focus ring shows", ({ accent, theme, contrast }) => {
    const variables = cascade(accent, { theme, contrast } as Look);
    const ring = variables["--uwu-focus"]!.split(" ").at(-1)!;
    for (const back of ["surface", "canvas", "elevated"]) {
      expect(ratio(ring, variables[`--uwu-${back}`]!)).toBeGreaterThanOrEqual(3);
    }
  });

  it.each(ACCENTS)("%s: high contrast keeps 7 to 1 for accent text", (accent) => {
    for (const look of LOOKS.filter((each) => each.contrast === "high")) {
      const pairs = [
        ["pink-ink", "surface"],
        ["pink-ink", "elevated"],
        ["on-pink", "pink-solid"],
      ] as const;
      expect(tooWeak(cascade(accent, look), pairs, 7)).toEqual([]);
    }
  });

  it("put the Apple greys under every accent and leave high contrast to the package", () => {
    for (const accent of ACCENTS) {
      const light = cascade(accent, LOOKS[0]);
      expect([light["--uwu-canvas"], light["--uwu-surface"], light["--uwu-ink"]]).toEqual([
        "#f2f2f7",
        "#ffffff",
        "#000000",
      ]);
      const dark = cascade(accent, LOOKS[1]);
      expect([dark["--uwu-canvas"], dark["--uwu-surface"], dark["--uwu-elevated"]]).toEqual([
        "#000000",
        "#1c1c1e",
        "#2c2c2e",
      ]);
      const high = cascade(accent, LOOKS[2]);
      expect([high["--uwu-canvas"], high["--uwu-ink"]]).toEqual(["#ffffff", "#000000"]);
      const highDark = cascade(accent, LOOKS[3]);
      expect([highDark["--uwu-canvas"], highDark["--uwu-surface"]]).toEqual(["#000000", "#000000"]);
    }
  });

  it("make the flag orange in light and dark", () => {
    expect(cascade("neutral", LOOKS[0])["--uwu-warning"]).toBe("#ff9500");
    expect(cascade("neutral", LOOKS[1])["--uwu-warning"]).toBe("#ff9f0a");
  });

  it.each(CASES)("$accent, $theme, contrast $contrast: grey and flag text read on the surfaces", (look) => {
    const variables = cascade(look.accent, look as Look);
    const pairs = [
      ["ink", "surface"],
      ["ink", "canvas"],
      ["ink", "elevated"],
      ["muted", "surface"],
      ["muted", "canvas"],
      ["muted", "elevated"],
      ["warning-ink", "warning-tint"],
      ["warning-ink", "surface"],
    ] as const;
    expect(tooWeak(variables, pairs, 4.5)).toEqual([]);
  });

  it("has a neutral that is grey, not a colour", () => {
    for (const rule of own.filter((each) => each.attributes[0]![1] === "neutral")) {
      for (const value of Object.values(rule.variables).filter((each) => each.startsWith("#"))) {
        const channels = [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16));
        expect(Math.max(...channels) - Math.min(...channels)).toBeLessThanOrEqual(24);
      }
    }
  });
});
