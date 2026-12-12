import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(resolve("src/features/contacts", file), "utf8");

describe("the contacts on the shared frame", () => {
  it("lays the columns edge to edge on the desktop", () => {
    const shell = read("ContactsShell.tsx");
    expect(shell).toContain("uwu-sidebar");
    expect(shell).not.toContain("rounded-[22px] border border-hairline");
  });

  it("makes a new contact with a plus capsule in the toolbar strip", () => {
    const shell = read("ContactsShell.tsx");
    expect(shell).toContain("uwu-capsule");
    expect(shell).toContain("h-[52px]");
    expect(read("ContactsSidebar.tsx")).toContain("{phone && (");
  });

  it("writes the section heading without capitals", () => {
    const sidebar = read("ContactsSidebar.tsx");
    expect(sidebar).not.toContain("uppercase");
    expect(sidebar).toContain("t-caption-strong");
  });
});
