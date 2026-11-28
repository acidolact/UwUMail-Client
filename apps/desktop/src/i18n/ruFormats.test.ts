import { afterAll, describe, expect, it } from "vitest";
import type { OccurrenceBirthday } from "@/backend/types";
import {
  calendarLocale,
  formatDayLong,
  formatHour,
  formatMonthTitle,
  formatTime,
  weekStart,
} from "@/features/calendar/format";
import { pictureErrorText } from "@/features/pictures/PictureCropDialog";
import { i18n } from "@/i18n";
import { birthdayTitle } from "@/lib/birthdays";
import { formatSize } from "@/lib/format";
import { PictureError } from "@/lib/pictures";

// The formats code picks by language. Russian is checked here whether or not the app offers it.
const initial = i18n.language;
afterAll(async () => {
  await i18n.changeLanguage(initial);
});

describe("calendar dates", () => {
  it("writes Russian dates the Russian way, the week starting on Monday", async () => {
    await i18n.changeLanguage("ru");
    expect(calendarLocale()).toBe("ru-RU");
    expect(weekStart()).toBe(1);
    expect(formatTime("2026-09-22T18:30:00")).toBe("18:30");
    expect(formatHour(14)).toBe("14:00");
    expect(formatDayLong("2026-09-22")).toBe("вторник, 22 сентября");
    expect(formatMonthTitle("2026-09-22")).toMatch(/^сентябрь 2026\sг\.$/);
  });

  it("keeps German and English as they were", async () => {
    await i18n.changeLanguage("de");
    expect(calendarLocale()).toBe("de-DE");
    await i18n.changeLanguage("en");
    expect(calendarLocale()).toBe("en-US");
  });
});

describe("birthday titles in Russian", () => {
  const wedding: OccurrenceBirthday = {
    contactId: "a:k1",
    kind: "wedding",
    label: null,
    name: "Анна",
    year: 2021,
    age: 5,
  };

  it("names wedding anniversaries, other ones and those with their own name", () => {
    expect(birthdayTitle(wedding, "ru")).toBe("Годовщина свадьбы: Анна (5 лет)");
    expect(birthdayTitle({ ...wedding, age: null }, "ru-RU")).toBe("Годовщина свадьбы: Анна");
    expect(birthdayTitle({ ...wedding, kind: "other", age: null }, "ru")).toBe("Годовщина: Анна");
    expect(birthdayTitle({ ...wedding, kind: "other", label: "Знакомство", age: 2 }, "ru")).toBe(
      "Знакомство: Анна (2 года)",
    );
  });

  it("writes birthdays as the name and the age", () => {
    expect(birthdayTitle({ ...wedding, kind: "birth", age: 30 }, "ru")).toBe("Анна (30)");
    expect(birthdayTitle({ ...wedding, kind: "birth", age: null }, "ru")).toBe("Анна");
  });

  it.each([
    [1, "1 год"],
    [2, "2 года"],
    [4, "4 года"],
    [5, "5 лет"],
    [11, "11 лет"],
    [12, "12 лет"],
    [14, "14 лет"],
    [21, "21 год"],
    [22, "22 года"],
    [25, "25 лет"],
    [101, "101 год"],
    [111, "111 лет"],
  ])("counts %i years as «%s»", (age, years) => {
    expect(birthdayTitle({ ...wedding, age }, "ru")).toBe(`Годовщина свадьбы: Анна (${years})`);
  });

  it("keeps German and English as they were", () => {
    expect(birthdayTitle({ ...wedding, kind: "other", age: 1 }, "de")).toBe("Jahrestag von Анна (1 Jahr)");
    expect(birthdayTitle({ ...wedding, kind: "other", label: "First date", age: 2 }, "en")).toBe(
      "First date of Анна (2 years)",
    );
  });
});

describe("sizes", () => {
  it("uses Russian units and a decimal comma", () => {
    expect(formatSize(512, "ru")).toBe("512 Б");
    expect(formatSize(2048, "ru")).toBe("2 КБ");
    expect(formatSize(1_204_331, "ru-RU")).toBe("1,1 МБ");
    expect(formatSize(3 * 1024 ** 3, "ru")).toBe("3 ГБ");
  });

  it("keeps German and English units", () => {
    expect(formatSize(1_204_331, "de")).toBe("1,1 MB");
    expect(formatSize(1_204_331, "en")).toBe("1.1 MB");
    expect(formatSize(512, "en")).toBe("512 B");
  });

  it.each([
    ["de", "20 MB"],
    ["en", "20 MB"],
    ["ru", "20 МБ"],
  ])("names the largest picture in %s as %s", async (language, size) => {
    await i18n.changeLanguage(language);
    expect(pictureErrorText(new PictureError("tooLarge"))).toContain(size);
  });
});
