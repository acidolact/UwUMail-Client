import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const src = readFileSync(resolve("src/features/mail/ThreadRow.tsx"), "utf8");

describe("ThreadRow styles (Apple Mail row)", () => {
  it("is a flat row with a hairline divider that starts at the text", () => {
    expect(src).toContain("mx-1.5");
    expect(src).toContain("rounded-md text-left");
    expect(src).not.toContain("rounded-lg");
    expect(src).not.toContain("rounded-2xl");
    expect(src).not.toContain("rounded-xl");
    expect(src).toContain("after:bg-hairline");
    expect(src).toContain("after:h-px");
    expect(src).toContain("after:left-[62px]");
    expect(src).toContain("after:left-[74px]");
    expect(src).toContain("after:left-[78px]");
  });

  it("fills the open row with the accent and turns its text white", () => {
    expect(src).toContain('"bg-pink-solid text-on-pink after:hidden"');
    expect(src).toContain("const sel = selected && !checked");
    expect(src).toContain('"bg-pink-tint after:hidden"');
  });

  it("keeps the avatar where the phone's selection circle expects it", () => {
    expect(src).toContain("pl-1 ");
    expect(src).toContain("w-2.5");
    expect(src).not.toContain("pl-1.5");
  });

  it("draws the unread dot at 10px", () => {
    expect(src).toContain('"size-2.5 rounded-full"');
    expect(src).toContain('"bg-pink"');
  });

  it("takes sizes from the package's roles, not from pixel values", () => {
    expect(src).not.toMatch(/text-\[\d/);
    expect(src).toContain("text-type-headline");
    expect(src).toContain("text-type-callout");
    expect(src).toContain("text-type-subheadline");
    expect(src).toContain("text-type-caption1");
  });

  it("has no alpha on text and no bold time", () => {
    expect(src).not.toMatch(/text-(ink|muted|faint)\/\d/);
    expect(src).not.toContain("font-bold");
    expect(src).not.toContain("font-medium");
  });

  it("shows two lines of preview, an orange flag and a chevron", () => {
    expect(src).toContain("line-clamp-2");
    expect(src).not.toContain('"truncate"');
    expect(src).toContain("fill-warning text-warning");
    expect(src).toContain('name="chevR"');
  });

  it("puts the quick actions in a flat rounded-md pill", () => {
    expect(src).toContain("rounded-md border border-hairline bg-surface");
    expect(src).not.toContain("shadow-[");
  });

  it("keeps the row's hooks for the tests and the list", () => {
    expect(src).toContain("data-thread-id={thread.id}");
    expect(src).toContain("absolute inset-0 rounded-[inherit]");
  });
});
