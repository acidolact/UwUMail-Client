import "@/test/dom";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Row } from "./Row";

describe("settings row", () => {
  afterEach(cleanup);

  it("keeps the touch sizes below 700 px and takes the Mac sizes only from 700 px up", () => {
    render(
      <Row label="Theme" description="Light or dark">
        <span>control</span>
      </Row>,
    );
    const box = screen.getByText("Theme").closest("[data-row]")!;
    const classes = box.className.split(/\s+/);
    // Phone: the unprefixed classes stay as they were.
    expect(classes).toContain("px-4");
    expect(classes).toContain("py-2.5");
    expect(classes).toContain("[&:not([data-row]+[data-row])]:rounded-t-lg");
    expect(classes).toContain("[&:not(:has(+[data-row]))]:rounded-b-lg");
    expect(classes).not.toContain("min-h-10");
    // Desktop: only behind the 700 px variant.
    expect(classes).toContain("min-[700px]:min-h-10");
    expect(classes).toContain("min-[700px]:px-3");
    expect(classes).toContain("min-[700px]:py-2");
    expect(classes).toContain("min-[700px]:[&:not([data-row]+[data-row])]:rounded-t-[10px]");
    expect(classes).toContain("min-[700px]:[&:not(:has(+[data-row]))]:rounded-b-[10px]");
    const label = screen.getByText("Theme");
    expect(label.className).toContain("font-medium");
    expect(label.className).toContain("min-[700px]:font-normal");
    expect(screen.getByText("Light or dark").className).toContain("min-[700px]:text-[11px]");
  });
});
