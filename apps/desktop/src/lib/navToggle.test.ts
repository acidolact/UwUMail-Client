import { afterEach, describe, expect, it } from "vitest";
import { usePaneWidths } from "./paneWidths";

describe("hiding the sidebar", () => {
  afterEach(() => usePaneWidths.setState({ navHidden: false }));

  it("starts shown and toggles", () => {
    expect(usePaneWidths.getState().navHidden).toBe(false);
    usePaneWidths.getState().toggleNav();
    expect(usePaneWidths.getState().navHidden).toBe(true);
    usePaneWidths.getState().toggleNav();
    expect(usePaneWidths.getState().navHidden).toBe(false);
  });
});
