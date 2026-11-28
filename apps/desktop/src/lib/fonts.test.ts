import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { FONT_STACKS, loadMailFont, MAIL_FAMILY } from "./fonts";

// jsdom shows no glyphs, so these tests read the @font-face rules and pick the face the way a browser
// does: of one family's faces, the last one whose unicode-range holds the letter is asked first.

interface Rule {
  family: string;
  weight: string;
  style: string;
  url: string;
  range: string | null;
}

function fontFaces(css: string): Rule[] {
  return [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, body]) => {
    const read = (pattern: RegExp) => pattern.exec(body!)?.[1]?.trim();
    return {
      family: read(/font-family:\s*["']([^"']+)["']/)!,
      weight: read(/font-weight:\s*([^;]+)/)!,
      style: read(/font-style:\s*([^;]+)/)!,
      url: read(/url\(\s*["']?([^"')]+)/)!,
      range: read(/unicode-range:\s*([^;]+)/) ?? null,
    };
  });
}

function holds(range: string | null, code: number) {
  if (range === null) return true;
  return range.split(",").some((part) => {
    const [from, to] = part.trim().slice(2).split("-");
    return code >= parseInt(from!, 16) && code <= parseInt(to ?? from!, 16);
  });
}

/** The files the browser asks first for the letters of `text`. */
function filesFor(rules: Rule[], family: string, text: string, name: (url: string) => string) {
  const files = [...text].map((letter) => {
    const face = rules.filter((rule) => rule.family === family && holds(rule.range, letter.codePointAt(0)!)).at(-1);
    return face ? name(face.url) : "none";
  });
  return [...new Set(files)];
}

// vitest runs in apps/desktop.
const modules = (path: string) => resolve("node_modules", path);
const fontsource = (font: string, subset: string) =>
  modules(`@fontsource-variable/${font}/files/${font}-${subset}-wght-normal.woff2`);

const UWU = modules("@uwusuite/design/fonts/UwUSans[wght].woff2");
const FONTS = {
  uwu: { latin: UWU, latinExt: UWU, cyrillic: "manrope" },
  manrope: { latin: fontsource("manrope", "latin"), latinExt: fontsource("manrope", "latin-ext"), cyrillic: "manrope" },
  rubik: { latin: fontsource("rubik", "latin"), latinExt: fontsource("rubik", "latin-ext"), cyrillic: "rubik" },
  dmsans: { latin: fontsource("dm-sans", "latin"), latinExt: fontsource("dm-sans", "latin-ext"), cyrillic: "manrope" },
} as const;
const CHOICES = ["uwu", "manrope", "rubik", "dmsans"] as const;

const LATIN = "AZaz09 .,-äöüßé€";
const LATIN_EXT = "ŁłŐő";
// Russian, Ukrainian and Belarusian letters, and the numero sign.
const CYRILLIC = "АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдеёжзийклмнопрстуфхцчшщъыьэюяЄєІіЇїҐґЎў№";
const CYRILLIC_EXT = "Үү";

function expectFaces(rules: Rule[], family: string, choice: (typeof CHOICES)[number], name: (url: string) => string) {
  const { latin, latinExt, cyrillic } = FONTS[choice];
  expect(filesFor(rules, family, LATIN, name)).toEqual([basename(latin)]);
  expect(filesFor(rules, family, LATIN_EXT, name)).toEqual([basename(latinExt)]);
  expect(filesFor(rules, family, CYRILLIC, name)).toEqual([basename(fontsource(cyrillic, "cyrillic"))]);
  expect(filesFor(rules, family, CYRILLIC_EXT, name)).toEqual([basename(fontsource(cyrillic, "cyrillic-ext"))]);
}

describe("Cyrillic in the interface", () => {
  const read = (path: string) => readFileSync(path, "utf8");
  // In the order styles/app.css brings them in.
  const rules = fontFaces(
    [
      modules("@uwusuite/design/dist/css/fonts.css"),
      modules("@fontsource-variable/manrope/index.css"),
      modules("@fontsource-variable/rubik/index.css"),
      modules("@fontsource-variable/dm-sans/index.css"),
      resolve("src/styles/cyrillic.css"),
    ]
      .map(read)
      .join("\n"),
  );
  const familyOf = (choice: (typeof CHOICES)[number]) => /^"([^"]+)"/.exec(FONT_STACKS[choice])![1]!;

  it("imports cyrillic.css after the package's fonts", () => {
    const imports = [...read(resolve("src/styles/app.css")).matchAll(/^@import "([^"]+)";/gm)].map(([, path]) => path);
    expect(imports.indexOf("./cyrillic.css")).toBeGreaterThan(imports.indexOf("@uwusuite/design/tailwind.css"));
    expect(imports.indexOf("./cyrillic.css")).toBeGreaterThan(imports.indexOf("@uwusuite/design/font-picker.css"));
  });

  it.each(CHOICES)("takes every letter of %s from one known file", (choice) => {
    expectFaces(rules, familyOf(choice), choice, (url) => basename(url));
    // Faces of one family combine only if they are described alike.
    const own = rules.filter((rule) => rule.family === familyOf(choice));
    expect(new Set(own.map((rule) => `${rule.weight}/${rule.style}`)).size).toBe(1);
  });

  it("leaves the combining accent as it was in UwU Sans and DM Sans", () => {
    expect(filesFor(rules, familyOf("uwu"), "\u0301", basename)).toEqual([basename(UWU)]);
    expect(filesFor(rules, familyOf("dmsans"), "\u0301", basename)).toEqual(["none"]);
  });
});

describe("Cyrillic in mail frames", () => {
  const dataUrl = (path: string) => `data:font/woff2;base64,${readFileSync(path).toString("base64")}`;

  it.each(CHOICES)("hands every letter of %s to the frame as data", async (choice) => {
    const { latin, latinExt, cyrillic } = FONTS[choice];
    const files = [latin, latinExt, fontsource(cyrillic, "cyrillic"), fontsource(cyrillic, "cyrillic-ext")];
    const names = new Map(files.map((path) => [dataUrl(path), basename(path)]));
    const rules = fontFaces(await loadMailFont(choice));
    expect(rules.every((rule) => rule.url.startsWith("data:"))).toBe(true);
    // The data: URL holds a semicolon, so the name is looked up by the whole URL.
    expectFaces(rules, MAIL_FAMILY, choice, (url) => names.get(url) ?? "unknown");
  });
});
