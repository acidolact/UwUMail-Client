import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve("src/styles/controls.css"), "utf8");
const app = readFileSync(resolve("src/styles/app.css"), "utf8");

describe("controls.css", () => {
  it("is imported once from app.css, between cyrillic.css and accents.css", () => {
    const cyrillic = app.indexOf('@import "./cyrillic.css";');
    const controls = app.indexOf('@import "./controls.css";');
    const accents = app.indexOf('@import "./accents.css";');
    expect(cyrillic).toBeGreaterThan(-1);
    expect(controls).toBeGreaterThan(cyrillic);
    expect(accents).toBeGreaterThan(controls);
    expect(app.split('@import "./controls.css";').length).toBe(2);
  });

  it("dims a dialog without blurring it", () => {
    expect(css).toContain("dialog::backdrop {");
    expect(css).toContain("background: rgb(0 0 0 / 0.16);");
    expect(css).toContain("backdrop-filter: none;");
  });

  it("draws the focus ring 3.5 px wide in the accent at 50 %, except in high contrast", () => {
    expect(css).toContain("--shadow-focus: 0 0 0 3.5px color-mix(in srgb, var(--uwu-pink) 50%, transparent);");
    expect(css).toContain('html:root:not([data-contrast="high"]) :focus-visible {');
  });

  it("keeps the ring on a chosen segment that has the keyboard focus, above its own shadow", () => {
    const rule = css.slice(css.indexOf('> [aria-checked="true"]:focus-visible {'));
    expect(rule.length).toBeGreaterThan(0);
    const body = rule.slice(0, rule.indexOf("}"));
    expect(body).toContain("var(--shadow-focus),");
    expect(body).toContain("0 1px 2px rgb(0 0 0 / 0.12)");
    // It sits after the rule that gives the chosen segment its shadow, so it is the last word.
    expect(css.indexOf('> [aria-checked="true"]:focus-visible {')).toBeGreaterThan(
      css.indexOf('> [aria-checked="true"] {'),
    );
  });

  it("sizes segments 24 px with a 7 px radius and buttons 24 px with a 6 px radius, from 700 px up", () => {
    expect(css).toContain("@media (min-width: 700px) {");
    expect(css).toContain("border-radius: 7px;");
    expect(css).toContain("border-radius: 5px;");
    expect(css).toContain("height: 24px;");
    expect(css).toContain("border-radius: 6px;");
    expect(css.match(/height: 24px;/g)).toHaveLength(2);
  });

  it("shows a pressed button: 96 % size and 6 % darker", () => {
    expect(css).toContain("scale: 0.96;");
    expect(css).toContain("filter: brightness(0.94);");
  });

  it("shrinks a pressed segment and a pressed switch", () => {
    expect(css).toContain('[role="radio"]:not(:disabled):active {');
    expect(css).toContain('button[role="switch"]:not(:disabled):active {');
    expect(css.match(/scale: 0\.96;/g)).toHaveLength(3);
  });

  it("keeps every rule for 700 px and up, so a phone keeps the package's look", () => {
    const media = css.indexOf("@media (min-width: 700px) {");
    expect(media).toBeGreaterThan(-1);
    for (const rule of ["dialog::backdrop {", ":focus-visible {", '[role="radiogroup"]', "dialog button.inline-flex"]) {
      expect(css.indexOf(rule)).toBeGreaterThan(media);
    }
    // One media block, and it is the last thing in the file.
    expect(css.split("@media").length).toBe(2);
    expect(css.trimEnd().endsWith("\n}")).toBe(true);
  });
});
