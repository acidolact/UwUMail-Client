import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const view = readFileSync(resolve("src/features/mail/MessageView.tsx"), "utf8");
const reader = readFileSync(resolve("src/features/mail/ThreadReader.tsx"), "utf8");

describe("hover capsule under the message header (mockup)", () => {
  it("shows on hover only, never on the phone, and stays out of the keyboard and screen-reader way", () => {
    expect(view).toContain('<header className="group/msg relative flex items-start gap-3">');
    expect(view).toContain("opacity-0");
    expect(view).toContain("group-hover/msg:opacity-100");
    expect(view).not.toContain("focus-within:opacity-100");
    expect(view).toContain("tabIndex={-1}");
    expect(view).toContain("phone:hidden");
  });

  it("holds delete, reply, reply all and forward, and none of it on a draft", () => {
    expect(view).toContain("-bottom-[19px]");
    expect(view).toContain("{!message.flags.draft && (");
    expect(view).toContain('openCompose({ mode: "reply", source: message })');
    expect(view).toContain('openCompose({ mode: "replyAll", source: message })');
    expect(view).toContain('openCompose({ mode: "forward", source: message })');
    expect(view).toContain("{onTrash && (");
  });

  it("gets its delete from the reader, which knows the whole conversation", () => {
    expect(reader).toContain("onTrash={");
    expect(reader).toContain("actions.trash(data.thread.id, all, () => closeThread(data.thread.id))");
  });
});
