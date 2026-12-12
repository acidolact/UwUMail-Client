import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const src = readFileSync(resolve("src/features/compose/Composer.tsx"), "utf8");

describe("compose: the From field (mockup)", () => {
  it("is a menu button, not a select", () => {
    expect(src).not.toContain("<select");
    expect(src).not.toContain("<optgroup");
    expect(src).not.toContain("<option");
    expect(src).toContain('id="compose-from"');
    expect(src).toContain("items={fromItems}");
    expect(src).toContain('<MailIcon name="chevUD" size={12}');
  });

  it("sits under the subject and has no account dot", () => {
    expect(src.indexOf('id="compose-subject"')).toBeLessThan(src.indexOf('id="compose-from"'));
    expect(src).not.toContain("AccountDot");
  });

  it("keeps the signature switch and the workspace groups of the old select", () => {
    expect(src).toContain("defaultSignature(signatures, sender.email, signatureKind)");
    expect(src).toContain("{ heading: workspaceName(group.workspace) }");
  });
});
