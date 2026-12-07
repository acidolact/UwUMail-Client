import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const view = readFileSync(resolve("src/features/mail/MessageView.tsx"), "utf8");
const tiles = readFileSync(resolve("src/features/attachments/AttachmentTiles.tsx"), "utf8");

describe("MessageView flat card (Apple Mail style)", () => {
  it("has no card border or big radius, only a hairline between messages", () => {
    expect(view).not.toContain("rounded-[20px]");
    expect(view).toContain(
      "flex animate-fade flex-col gap-3 rounded-none border-b border-hairline bg-surface px-6 py-4 phone:border-t phone:border-b-0 phone:px-4 phone:py-3",
    );
  });

  it("shows a collapsed message as a row with a divider", () => {
    expect(view).toContain("rounded-none border-b border-hairline bg-surface px-6 py-2.5 text-left hover:bg-elevated");
    expect(view).not.toContain("rounded-2xl border border-hairline bg-surface px-4 py-3");
  });

  it("uses the type scale for name, address, recipients and date", () => {
    expect(view).toContain("t-sender");
    expect(view).toContain("break-words");
    expect(view).not.toContain("text-[15px]");
    expect(view).not.toContain("text-[12.5px]");
    expect(view.split("t-caption").length - 1).toBeGreaterThanOrEqual(2);
    expect(view).toContain("t-nums");
  });

  it("keeps the address details on the canvas tone with radius 12", () => {
    expect(view).toContain("rounded-xl bg-canvas px-4 py-3");
    expect(view).toContain("t-secondary");
  });

  it("puts no opacity suffix on text colours it changed", () => {
    expect(view).not.toMatch(/text-(muted|ink|type-[a-z0-9]+)\/\d/);
  });
});

describe("AttachmentTiles soft tiles", () => {
  it("makes the image preview 80px, borderless", () => {
    expect(tiles).toContain("group relative block size-20 overflow-hidden rounded-xl bg-canvas hover:opacity-90");
    expect(tiles).not.toContain("size-28");
  });

  it("makes ordinary file tiles grey without a border and keeps the danger border", () => {
    expect(tiles).toContain('"flex max-w-[280px] items-center gap-2.5 rounded-xl py-2 pr-3 pl-2.5 text-left"');
    expect(tiles).toContain(': "bg-canvas hover:bg-pink-tint/40"');
    expect(tiles).not.toContain("border-line");
    expect(tiles).toContain('? "border border-danger/40 bg-danger-tint hover:border-danger"');
  });

  it("uses the type scale for tile text and file sizes", () => {
    expect(tiles).toContain("t-secondary");
    expect(tiles).toContain("t-w-600");
    expect(tiles).toContain("t-caption");
    expect(tiles).toContain("t-nums");
    expect(tiles).not.toContain("text-[11.5px]");
    expect(tiles).not.toContain("text-[13px] font-semibold");
  });
});
