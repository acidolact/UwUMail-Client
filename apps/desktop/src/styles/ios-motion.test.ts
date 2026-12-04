import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve("src/styles/ios-motion.css"), "utf8");
const app = readFileSync(resolve("src/styles/app.css"), "utf8");

describe("ios-motion.css", () => {
  it("is imported once from app.css after accents.css", () => {
    const accents = app.indexOf('@import "./accents.css";');
    const motion = app.indexOf('@import "./ios-motion.css";');
    expect(accents).toBeGreaterThan(-1);
    expect(motion).toBeGreaterThan(accents);
    expect(app.split('@import "./ios-motion.css";').length).toBe(2);
  });

  it("defines the tokens and a fallback for engines without linear()", () => {
    expect(css).toContain("--ios-ease-push: cubic-bezier(0.32, 0.72, 0, 1);");
    expect(css).toContain("--ios-spring-smooth: linear(");
    expect(css).toContain("--ios-spring-snappy: linear(");
    expect(css).toContain("@supports not (transition-timing-function: linear(0, 1))");
  });

  it("leaves Android alone", () => {
    expect(css).toContain('.uwu-push-in:not([data-platform="android"])');
    expect(css).toContain('.uwu-sheet:not([data-platform="android"], [data-platform="ipad"])');
    expect(css).toContain('.uwu-mshell:not([data-platform="android"]) .uwu-menu');
    expect(css).toContain('.uwu-sheet-layer:has(> .uwu-sheet:not([data-platform="android"]))');
    expect(css).toContain('.uwu-mshell:not([data-platform="android"]) button:not(:disabled):active');
    expect(css).not.toContain("ios-dialog-in");
  });

  it("restyles push, sheet, scrim, menu, row, button and switch", () => {
    expect(css).toContain("animation-duration: var(--ios-duration-push);");
    expect(css).toContain("animation-duration: var(--ios-duration-sheet);");
    expect(css).toContain("> .uwu-scrim");
    expect(css).toContain("animation: ios-menu-in 220ms var(--ios-spring-snappy);");
    expect(css).toContain(".uwu-row[data-pressable]:active");
    expect(css).toContain('.uwu-mshell:not([data-platform="android"]) button:not(:disabled):active');
    expect(css).toContain('[role="switch"] > span');
  });

  it("keeps the desktop short and without a bounce", () => {
    expect(css).toContain("@media (hover: hover) and (pointer: fine)");
    expect(css).toContain("--uwu-ease-pop: var(--ios-ease-out);");
  });

  it("only moves under no-preference and fades under reduced motion", () => {
    expect(css).toContain("@media (prefers-reduced-motion: no-preference)");
    expect(css).toContain(':root:not([data-motion="reduced"])');
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain(':root[data-motion="reduced"] :is(');
    expect(css).toContain("animation: uwu-fade 150ms linear both;");
  });
});
