import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(path), "utf8");
const css = read("src/styles/mac-motion.css");
const nav = read("src/features/mail/MailboxNav.tsx");
const composer = read("src/features/compose/Composer.tsx");
const reader = read("src/features/mail/ThreadReader.tsx");
const list = read("src/features/mail/ThreadList.tsx");

describe("mac-motion.css (the mail, the sections, the compose window)", () => {
  it("fades the mail in, opens a section by its height and scales the compose window from 0.96", () => {
    expect(css).toContain("@keyframes mac-fade-in");
    expect(css).toContain(".mac-fade-in {");
    expect(css).toContain("animation: mac-fade-in 220ms var(--mac-ease);");
    expect(css).toContain("@keyframes mac-expand");
    expect(css).toContain("grid-template-rows: 0fr;");
    expect(css).toContain("grid-template-rows: 1fr;");
    expect(css).toContain("animation: mac-expand 240ms var(--mac-ease);");
    expect(css).toContain("@keyframes mac-scale-in");
    expect(css).toContain("transform: scale(0.96);");
    expect(css).toContain("animation: mac-scale-in 200ms var(--mac-ease);");
  });

  it("presses a toolbar button: 6% darker and scaled to 0.96, on a mouse only", () => {
    expect(css).toContain("--mac-press: rgb(0 0 0 / 0.06);");
    expect(css).toContain("--mac-press: rgb(255 255 255 / 0.06);");
    expect(css).toContain("@media (hover: hover) and (pointer: fine)");
    expect(css).toContain(".uwu-capsule > button:not(:disabled):active");
    expect(css).toContain(".reader-toolbar button:not(:disabled):active");
    expect(css).toContain("box-shadow: inset 0 0 0 100vmax var(--mac-press);");
    expect(css).toContain("transform: scale(0.96);");
  });

  it("does none of it when motion is reduced", () => {
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain(':root[data-motion="reduced"] :is(.mac-fade-in, .mac-expand, .mac-compose-in)');
  });

  it("is used by the reader, the sidebar, the compose window and the list's capsules", () => {
    expect(reader).toContain("mac-fade-in");
    expect(reader).toContain("key={data.thread.id}");
    expect(reader).toContain("reader-toolbar");
    expect(nav).toContain('className="mac-expand"');
    expect(nav).toContain("mac-expand-inner");
    expect(composer).toContain("mac-compose-in");
    expect(composer).toContain("animate-slide-up");
    expect(list).toContain("active:scale-[0.96]");
  });
});
