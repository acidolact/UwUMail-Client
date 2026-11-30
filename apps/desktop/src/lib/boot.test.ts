import "@/test/dom";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACCENTS } from "./accent";

const script = readFileSync(resolve("public/boot.js"), "utf8");

/** Runs public/boot.js as index.html does, with these settings stored; returns the accent it set. */
function boot(state?: Record<string, unknown>) {
  if (state) localStorage.setItem("uwumail.settings", JSON.stringify({ state, version: 1 }));
  new Function(script)();
  return document.documentElement.dataset.accent;
}

describe("the accent before the first paint", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    for (const name of ["accent", "theme", "contrast", "motion"]) delete document.documentElement.dataset[name];
  });

  it("knows the same accents as the app", () => {
    expect(script).toContain(`[${ACCENTS.map((accent) => `"${accent}"`).join(", ")}]`);
  });

  it.each(ACCENTS)("takes the stored %s", (accent) => {
    expect(boot({ accent })).toBe(accent);
  });

  it("is neutral with nothing stored, and for settings saved before there was a choice", () => {
    expect(boot()).toBe("neutral");
    delete document.documentElement.dataset.accent;
    expect(boot({ theme: "dark" })).toBe("neutral");
  });

  it.each(["rainbow", "Pink", "", 3, null, ["blue"]])("is neutral for the unknown value %j", (accent) => {
    expect(boot({ accent })).toBe("neutral");
  });

  it("is set even where asking the system for its look fails", () => {
    vi.spyOn(window, "matchMedia").mockImplementation(() => {
      throw new Error("no media queries");
    });
    expect(boot({ accent: "teal" })).toBe("teal");
  });
});
