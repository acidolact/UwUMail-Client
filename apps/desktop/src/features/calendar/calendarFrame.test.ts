import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(resolve("src/features/calendar", file), "utf8");

describe("the calendar on the shared frame", () => {
  it("lays the columns edge to edge on the desktop, with a toolbar strip", () => {
    const shell = read("CalendarShell.tsx");
    expect(shell).toContain("uwu-sidebar");
    expect(shell).toContain("h-[52px]");
    expect(shell).not.toContain('className="relative flex min-h-0 flex-1 gap-3 p-3"');
  });

  it("makes a new event with a plus capsule in the toolbar", () => {
    expect(read("CalendarShell.tsx")).toContain("uwu-capsule");
    expect(read("CalendarSidebar.tsx")).toContain("{phone && (");
  });

  it("writes the section heading without capitals", () => {
    const list = read("CalendarList.tsx");
    expect(list).not.toContain("uppercase");
    expect(list).toContain("t-caption-strong");
  });
});
