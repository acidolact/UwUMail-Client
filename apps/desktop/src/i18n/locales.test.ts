import { createInstance } from "i18next";
import { describe, expect, it } from "vitest";
import deNeutral from "./locales/de/neutral.json";
import dePlayful from "./locales/de/playful.json";
import enNeutral from "./locales/en/neutral.json";
import enPlayful from "./locales/en/playful.json";
import ruNeutral from "./locales/ru/neutral.json";

type Tree = { [key: string]: string | Tree };

function entries(tree: Tree, prefix = ""): [string, string][] {
  return Object.entries(tree).flatMap(([key, value]): [string, string][] =>
    typeof value === "string" ? [[`${prefix}${key}`, value]] : entries(value, `${prefix}${key}.`),
  );
}

const keys = (tree: Tree) => entries(tree).map(([key]) => key);

/** The suffix i18next puts on a counted string, one per plural form. */
const FORM = /_(zero|one|two|few|many|other)$/;
const baseOf = (key: string) => key.replace(FORM, "");

/** The plural forms each language has, as `Intl.PluralRules` names them. */
const LANGUAGES = [
  { language: "en", tree: enNeutral, forms: ["one", "other"] },
  { language: "de", tree: deNeutral, forms: ["one", "other"] },
  { language: "ru", tree: ruNeutral, forms: ["one", "few", "many", "other"] },
] as const;

/** The keys a language needs: the English ones, counted strings in the language's own forms. */
function expectedKeys(forms: readonly string[]): string[] {
  const all = keys(enNeutral).flatMap((key) =>
    FORM.test(key) ? forms.map((form) => `${baseOf(key)}_${form}`) : [key],
  );
  return [...new Set(all)].sort();
}

const placeholders = (text: string) => text.match(/\{\{[^}]*\}\}/g) ?? [];

/** Every placeholder the English text has, over all forms of a counted string. */
const englishPlaceholders = new Map<string, Set<string>>();
for (const [key, text] of entries(enNeutral)) {
  const set = englishPlaceholders.get(baseOf(key)) ?? new Set<string>();
  for (const placeholder of placeholders(text)) set.add(placeholder);
  englishPlaceholders.set(baseOf(key), set);
}

/** Russian strings that read the same as the English ones: names, addresses, operators, symbols. */
const SAME_AS_ENGLISH = new Set([
  "account.emailPlaceholder",
  "accountCalendar.source.caldav",
  "accountCalendar.source.google",
  "accountCalendar.source.microsoft",
  "accountContacts.source.carddav",
  "accountContacts.source.google",
  "accountContacts.source.microsoft",
  "assist.cost.about",
  "assist.cost.below",
  "assist.estimate.times",
  "language.de",
  "language.en",
  "language.ru",
  "rules.forwardPlaceholder",
  "searchHelp.example.after",
  "searchHelp.example.before",
  "searchHelp.example.flagged",
  "searchHelp.example.from",
  "searchHelp.example.hasAttachment",
  "searchHelp.example.to",
  "searchHelp.example.unread",
  "security.starttls",
  "security.tls",
  "shared.addressPlaceholder",
  "shipments.carrier.amazonLogistics",
  "shipments.carrier.deutschePost",
  "shipments.carrier.dhl",
  "shipments.carrier.dpd",
  "shipments.carrier.fedex",
  "shipments.carrier.gls",
  "shipments.carrier.hermes",
  "shipments.carrier.ups",
  "shipments.window",
  "update.version",
]);

describe("locales", () => {
  it.each(LANGUAGES)("$language has every English string, in its own plural forms", ({ tree, forms }) => {
    expect(keys(tree).sort()).toEqual(expectedKeys(forms));
  });

  // German and English may leave the number out of the form for one ("Every day"). Russian may
  // not: its form for one is also used for 21, 31 and so on.
  it.each(LANGUAGES)("$language keeps the placeholders of the English strings", ({ language, tree }) => {
    const problems = entries(tree).flatMap(([key, text]) => {
      const expected = englishPlaceholders.get(baseOf(key)) ?? new Set<string>();
      const found = new Set(placeholders(text));
      const mayLeaveOutCount = language !== "ru" && key.endsWith("_one");
      const missing = [...expected].filter((p) => !found.has(p) && !(mayLeaveOutCount && p === "{{count}}"));
      const extra = [...found].filter((p) => !expected.has(p));
      return missing.length || extra.length ? [{ key, missing, extra }] : [];
    });
    expect(problems).toEqual([]);
  });

  it("leaves no Russian string empty or in English", () => {
    const english = new Map(entries(enNeutral));
    const untranslated = entries(ruNeutral).flatMap(([key, text]) => {
      // The forms English doesn't have (few, many) are compared with its form for other numbers.
      const original = english.get(key) ?? english.get(`${baseOf(key)}_other`) ?? "";
      if (original === "") return [];
      const same = text === original && !SAME_AS_ENGLISH.has(key);
      return text.trim() === "" || same ? [key] : [];
    });
    expect(untranslated).toEqual([]);
  });

  // i18next checks the playful namespace in every language before falling back
  // to neutral, so a playful key missing in one language would show the other
  // language's text. Russian has no playful strings of its own.
  it("German and English playful strings have the same keys", () => {
    expect(keys(dePlayful).sort()).toEqual(keys(enPlayful).sort());
  });

  it("every playful key overrides an existing neutral key", () => {
    const neutral = new Set(keys(enNeutral));
    expect(keys(enPlayful).filter((key) => !neutral.has(key))).toEqual([]);
  });
});

/** An i18next of its own with one language's strings, set up like the app's. */
async function only(language: string, neutral: Tree) {
  const instance = createInstance();
  await instance.init({
    lng: language,
    resources: { [language]: { neutral } },
    ns: ["neutral"],
    defaultNS: "neutral",
    interpolation: { escapeValue: false },
  });
  return instance;
}

describe("Russian plural forms", () => {
  it("are picked by the number", async () => {
    const russian = await only("ru", ruNeutral);
    const every = (count: number) => russian.t("calendar.repeat.every.daily", { count });
    expect([1, 21, 101].map(every)).toEqual(["Раз в 1 день", "Раз в 21 день", "Раз в 101 день"]);
    expect([2, 4, 22].map(every)).toEqual(["Раз в 2 дня", "Раз в 4 дня", "Раз в 22 дня"]);
    expect([0, 5, 11, 12, 25].map(every)).toEqual([
      "Раз в 0 дней",
      "Раз в 5 дней",
      "Раз в 11 дней",
      "Раз в 12 дней",
      "Раз в 25 дней",
    ]);
    expect(every(1.5)).toBe("Раз в 1.5 дня");
  });
});

describe("a rule's value in its summary", () => {
  it.each([
    { language: "en", tree: enNeutral, quoted: "„{{x}} $t(language.de)“" },
    { language: "de", tree: deNeutral, quoted: "„{{x}} $t(language.de)“" },
    { language: "ru", tree: ruNeutral, quoted: "«{{x}} $t(language.de)»" },
  ])("is quoted the way $language writes it, and taken as it is", async ({ language, tree, quoted }) => {
    const instance = await only(language, tree);
    expect(instance.t("rules.summary.value", { value: "{{x}} $t(language.de)" })).toBe(quoted);
  });
});

describe("the system's language", () => {
  it("is the first of the preferred languages the app speaks", async () => {
    const { systemLanguage } = await import("./index");
    expect(systemLanguage(["fr-FR", "de-CH", "en"])).toBe("de");
    expect(systemLanguage(["en-GB", "de"])).toBe("en");
    expect(systemLanguage(["ja", "zh_Hans"])).toBe("en");
    expect(systemLanguage([])).toBe("en");
  });
});
