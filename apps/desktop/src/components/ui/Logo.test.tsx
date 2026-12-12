import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AppWordmark, BrandName, LogoSymbol } from "./Logo";

// Written in halves so that this file itself stays free of the hex codes it forbids.
const PINK = new RegExp(
  ["ff6f" + "a6", "ffb8" + "d3", "4b1d" + "3f", "ff7f" + "b0", "fff3" + "f8", "ffd3" + "e5", "ff4d" + "8d"].join("|"),
  "i",
);

describe("Logo", () => {
  afterEach(cleanup);

  it("draws the envelope as a line in the text color", () => {
    const { container } = render(<LogoSymbol title="UwUMail" />);
    const svg = container.querySelector("svg");
    expect(svg?.getAttribute("stroke")).toBe("currentColor");
    expect(svg?.getAttribute("fill")).toBe("none");
    expect(svg?.getAttribute("aria-label")).toBe("UwUMail");
    expect(container.querySelector("[fill]:not(svg)")).toBeNull();
  });

  it("hides the envelope from screen readers without a title", () => {
    const { container } = render(<LogoSymbol />);
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("writes the word in one color", () => {
    const { container } = render(<BrandName />);
    expect(container.textContent).toBe("UwUMail");
    expect(container.innerHTML).not.toMatch(/pink|style=|uwu-brand/);
  });

  it("puts the envelope and the word side by side", () => {
    const { container } = render(<AppWordmark />);
    expect(container.querySelector("svg")).not.toBeNull();
    expect(container.textContent).toBe("UwUMail");
  });

  it("has no pink in the sources", () => {
    expect(readFileSync(resolve("src/components/ui/Logo.tsx"), "utf8")).not.toMatch(PINK);
    for (const file of [
      "public/uwumail-app-icon.svg",
      "../../brand/uwumail-app-icon.svg",
      "../../brand/uwumail-envelope.svg",
      "../../brand/uwumail-symbol.svg",
      "../../brand/uwumail-symbol-mono.svg",
      "../../brand/uwumail-taskbar-icon.svg",
      "../../brand/uwumail-taskbar-icon-small.svg",
    ]) {
      expect(readFileSync(resolve(file), "utf8"), file).not.toMatch(PINK);
    }
  });

  it("keeps the app icon svg for the favicon the same as the brand one", () => {
    expect(readFileSync(resolve("public/uwumail-app-icon.svg"), "utf8")).toBe(
      readFileSync(resolve("../../brand/uwumail-app-icon.svg"), "utf8"),
    );
  });
});
