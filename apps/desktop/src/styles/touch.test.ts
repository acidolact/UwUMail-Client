import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve("src/styles/app.css"), "utf8");

describe("app.css touch feedback", () => {
  it("switches off the tap flash and the callout for the whole page", () => {
    expect(css).toContain("-webkit-tap-highlight-color: transparent;");
    expect(css).toContain("-webkit-touch-callout: none;");
  });

  it("dims a pressed button in the mobile shell where there is no hover", () => {
    expect(css).toContain("@media (hover: none)");
    expect(css).toContain(".uwu-mshell button:not(:disabled):active");
  });
});
