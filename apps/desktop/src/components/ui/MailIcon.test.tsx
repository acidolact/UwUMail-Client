import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MAIL, MAIL_ICON_NAMES, MAIL_ICON_SIZES, MailIcon, type MailIconName } from "./MailIcon";

const css = readFileSync(resolve("src/styles/app.css"), "utf8");
const block = css.slice(css.indexOf("/* T72-p3 icons */"));

describe("MailIcon", () => {
  afterEach(cleanup);

  it("draws every declared glyph as an svg, with no 1.8 stroke", () => {
    expect(MAIL_ICON_NAMES.length).toBeGreaterThanOrEqual(36);
    for (const name of MAIL_ICON_NAMES) {
      const { container, unmount } = render(<MailIcon name={name} />);
      const svg = container.querySelector("svg");
      expect(svg, name).not.toBeNull();
      expect(svg!.getAttribute("viewBox")).toBe("0 0 24 24");
      expect(svg!.querySelector("path, circle, rect")).not.toBeNull();
      expect(svg!.getAttribute("stroke-width"), name).toBeNull();
      expect(svg!.outerHTML, name).not.toMatch(/stroke-width="1\.8"|strokeWidth="1\.8"/);
      unmount();
    }
  });

  it("ignores a stroke width handed in by a wrapper", () => {
    const Glyph = MAIL.search;
    const { container } = render(<Glyph strokeWidth={1.8} size={18} />);
    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("stroke-width")).toBeNull();
    expect(svg.getAttribute("width")).toBe("18");
    expect(svg.outerHTML).not.toMatch(/1\.8/);
  });

  it("uses the row, sidebar, toolbar and tab sizes", () => {
    for (const size of MAIL_ICON_SIZES) {
      const { container, unmount } = render(<MailIcon name="flag" size={size} />);
      expect(container.querySelector("svg")!.getAttribute("width")).toBe(String(size));
      expect(container.querySelector("svg")!.classList.contains("uwu-mail-flag")).toBe(true);
      unmount();
    }
  });

  it("keeps the line at 1.25 in the icon block, not 1.8", () => {
    expect(block.startsWith("/* T72-p3 icons */")).toBe(true);
    expect(block).toContain("stroke-width: 1.25;");
    expect(block).not.toMatch(/1\.8/);
    const named: MailIconName = "sidebar";
    expect(MAIL_ICON_NAMES).toContain(named);
  });
});
