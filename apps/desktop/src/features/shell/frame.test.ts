import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(resolve("src/features", file), "utf8");

describe("the desktop frame has no fourth column", () => {
  it("has no rail and no section switch component", () => {
    expect(existsSync(resolve("src/features/shell/SectionRail.tsx"))).toBe(false);
    expect(read("shell/AppSwitch.tsx")).not.toContain("export function AppSwitch");
  });

  it("does not draw the rail or the workspace switch on the desktop", () => {
    expect(read("shell/MailShell.tsx")).not.toContain("SectionRail");
    expect(read("mail/MailboxNav.tsx")).not.toContain("WorkspaceSwitch");
  });

  it("keeps the workspace switch of the phone and of the simple layout's list", () => {
    expect(read("mobile/MobileMailboxes.tsx")).toContain("WorkspaceSwitch");
    expect(read("mail/ThreadList.tsx")).toContain("WorkspaceSwitch");
  });

  it("keeps a write button in the simple layout's list header", () => {
    const list = read("mail/ThreadList.tsx");
    expect(list).toContain('variant === "simple" && (');
    expect(list).toContain('t("nav.compose")');
  });

  it("puts the sections in the foot of the three sidebars", () => {
    for (const file of ["mail/MailboxNav.tsx", "calendar/CalendarSidebar.tsx", "contacts/ContactsSidebar.tsx"]) {
      expect(read(file)).toContain("<SidebarFooter");
    }
  });

  it("gives the mail sidebar the frosted glass", () => {
    expect(read("shell/MailShell.tsx")).toContain("uwu-sidebar");
  });
});
