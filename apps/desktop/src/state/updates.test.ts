import { describe, expect, it } from "vitest";
import { notesFor } from "./updates";

const twoLanguages = JSON.stringify({ de: "- Neu", en: "- New" });
const threeLanguages = JSON.stringify({ de: "- Neu", en: "- New", ru: "- Новое" });

describe("notesFor", () => {
  it("shows the notes in the app's language", () => {
    expect(notesFor(threeLanguages, "de")).toBe("- Neu");
    expect(notesFor(threeLanguages, "de-AT")).toBe("- Neu");
    expect(notesFor(threeLanguages, "en")).toBe("- New");
    expect(notesFor(threeLanguages, "ru")).toBe("- Новое");
    expect(notesFor(threeLanguages, "fr")).toBe("- New");
  });

  it("shows the English notes when there are no Russian ones", () => {
    expect(notesFor(twoLanguages, "ru")).toBe("- New");
  });

  it("keeps plain text notes and shows nothing without notes", () => {
    expect(notesFor("- Plain", "ru")).toBe("- Plain");
    expect(notesFor(null, "ru")).toBe("");
  });
});
