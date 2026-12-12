import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import de from "@/i18n/locales/de/neutral.json";
import en from "@/i18n/locales/en/neutral.json";
import ru from "@/i18n/locales/ru/neutral.json";

const view = readFileSync(resolve("src/features/mail/MessageView.tsx"), "utf8");
const reader = readFileSync(resolve("src/features/mail/ThreadReader.tsx"), "utf8");

describe("message header (mockup)", () => {
  it("opens the address details with a text chip, not a chevron", () => {
    expect(view).toContain('{t("reader.details")}');
    expect(view).toContain("aria-expanded={showDetails}");
    expect(view).not.toContain('showDetails && "rotate-180"');
  });

  it("names the folder and the mailbox next to the date", () => {
    expect(view).toContain("folderLabel(folder, t)");
    expect(view).toContain("mailbox.displayName");
    expect(view).toContain('<MailIcon name="folder" size={12}');
  });

  it("has the chip text in every language", () => {
    expect(en.reader.details).toBe("Details");
    expect(de.reader.details).toBe("Details");
    expect(ru.reader.details).toBe("Подробнее");
  });
});

describe("empty reader (mockup)", () => {
  it("is one quiet line without a picture", () => {
    expect(reader).toContain('<div className="t-empty text-faint">');
    expect(reader).toContain('<p>{t("reader.empty.title")}</p>');
    expect(reader).not.toContain('NyuScene name="pick"');
    expect(reader).not.toContain('t("reader.empty.body")');
  });
});
