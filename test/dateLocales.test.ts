import { describe, it, expect } from "vitest";
import { dateLocale, formatInLanguage, joinedPlainly } from "../shared/utils/dateLocales";

// Every shape of date the app asks for (see formatServerDate's callers and the
// notification e-mails).
const SHAPES: Intl.DateTimeFormatOptions[] = [
  { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" },
  { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" },
  { day: "2-digit", month: "2-digit", year: "numeric" },
  { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" },
  { day: "numeric", month: "short", year: "numeric" },
  { day: "numeric", month: "short" },
  { day: "numeric", month: "long", year: "numeric" },
  { hour: "2-digit", minute: "2-digit" },
];
const MOMENTS = ["2026-12-18T14:30:05Z", "2026-01-03T23:05:00Z", "2026-05-31T22:00:00Z"].map((iso) => new Date(iso));

describe("formatInLanguage", () => {
  it("writes Uzbek exactly as the Unicode locale data does, without needing it", () => {
    // Node carries the full data; Chrome does not, which is why Uzbek is put
    // together by hand. This is what holds the two together.
    for (const date of MOMENTS) {
      for (const shape of SHAPES) {
        const options = { ...shape, timeZone: "Asia/Tashkent" };
        expect(formatInLanguage(date, "uz", options)).toBe(date.toLocaleString("uz-UZ", options));
      }
    }
  });

  it("writes Uzbek month names in Uzbek", () => {
    const date = new Date("2026-12-18T14:30:00Z");
    expect(formatInLanguage(date, "uz", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" })).toBe("18-dek, 15:30");
    expect(formatInLanguage(date, "uz", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" })).toBe("18/12/2026, 15:30");
  });

  it("leaves every other language to the browser's own data", () => {
    const date = new Date("2026-12-18T14:30:00Z");
    const options = { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" } as const;
    expect(formatInLanguage(date, "de", options)).toBe("18.12.2026");
    expect(formatInLanguage(date, "cs", options)).toBe(date.toLocaleString("cs-CZ", options));
    expect(formatInLanguage(date, "en", options)).toBe("12/18/2026");
  });
});

describe("a date and a time", () => {
  const LANGUAGES = ["en", "de", "fr", "es", "it", "nl", "pl", "uk", "pt", "cs"];

  it("come out as the server has always written them", () => {
    // Node and Chrome put no word between the two, so for them nothing changes.
    for (const language of LANGUAGES) {
      for (const date of MOMENTS) {
        for (const shape of SHAPES) {
          const options = { ...shape, timeZone: "Europe/Berlin" };
          expect(formatInLanguage(date, language, options)).toBe(date.toLocaleString(dateLocale(language), options));
        }
      }
    }
  });

  // What Safari hands over for "Dec 18, 03:30 PM" and its French and Polish.
  const parts = (...values: [Intl.DateTimeFormatPartTypes, string][]) => values.map(([type, value]) => ({ type, value }));
  const text = (list: Intl.DateTimeFormatPart[]) => joinedPlainly(list).map(({ value }) => value).join("");

  it("are joined by a comma where Safari joins them by a word", () => {
    expect(text(parts(["month", "Dec"], ["literal", " "], ["day", "18"], ["literal", " at "], ["hour", "03"], ["literal", ":"], ["minute", "30"], ["literal", " "], ["dayPeriod", "PM"])))
      .toBe("Dec 18, 03:30 PM");
    expect(text(parts(["day", "18"], ["literal", " "], ["month", "déc."], ["literal", " à "], ["hour", "15"], ["literal", ":"], ["minute", "30"])))
      .toBe("18 déc., 15:30");
    expect(text(parts(["day", "18"], ["literal", " "], ["month", "gru"], ["literal", " o "], ["hour", "15"], ["literal", ":"], ["minute", "30"])))
      .toBe("18 gru, 15:30");
  });

  it("keep a join that is not a word, and a time on its own", () => {
    expect(text(parts(["day", "18"], ["literal", ". "], ["month", "12"], ["literal", ". "], ["hour", "15"], ["literal", ":"], ["minute", "30"])))
      .toBe("18. 12. 15:30");
    expect(text(parts(["hour", "15"], ["literal", ":"], ["minute", "30"]))).toBe("15:30");
    expect(text(parts(["day", "18"], ["literal", " "], ["month", "Dez."]))).toBe("18 Dez.");
  });
});

describe("dateLocale", () => {
  it("knows every language the app speaks, and is American for anything else", () => {
    expect(dateLocale("uk")).toBe("uk-UA");
    expect(dateLocale("pt")).toBe("pt-BR");
    expect(dateLocale("cs")).toBe("cs-CZ");
    expect(dateLocale("uz")).toBe("uz-UZ");
    expect(dateLocale("xx")).toBe("en-US");
    expect(dateLocale(undefined)).toBe("en-US");
  });
});
