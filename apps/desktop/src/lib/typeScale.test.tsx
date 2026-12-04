import "@/test/dom";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useApplyTypeScale } from "./theme";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete document.documentElement.dataset.type;
  document.documentElement.style.removeProperty("--uwu-type-scale");
  document.documentElement.style.removeProperty("--uwu-type-optical");
});

describe("the type scale on <html>", () => {
  it("sets data-type and the scale variables", () => {
    renderHook(() => useApplyTypeScale());
    expect(["desktop", "macos", "ios", "android"]).toContain(document.documentElement.dataset.type);
    expect(document.documentElement.style.getPropertyValue("--uwu-type-scale")).not.toBe("");
    expect(document.documentElement.style.getPropertyValue("--uwu-type-optical")).not.toBe("");
  });

  it("uses the iOS scale on an iPhone", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)");
    renderHook(() => useApplyTypeScale());
    expect(document.documentElement.dataset.type).toBe("ios");
  });

  it("uses the macOS scale on a Mac", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)");
    renderHook(() => useApplyTypeScale());
    expect(document.documentElement.dataset.type).toBe("macos");
  });

  it("is called in App", () => {
    const app = readFileSync(resolve("src/app/App.tsx"), "utf8");
    expect(app).toContain("useApplyTypeScale();");
  });
});
