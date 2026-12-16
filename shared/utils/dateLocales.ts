// How each language writes a date, on the page and in the e-mails alike. A
// language left out here gets the American way, which is what Ukrainian,
// Portuguese and Czech got on the page while their e-mails were right: the two
// had a list each, and only one of them was kept up. A new language goes here.
const DATE_LOCALES: Record<string, string> = {
  en: "en-US",
  de: "de-DE",
  fr: "fr-FR",
  es: "es-ES",
  it: "it-IT",
  nl: "nl-NL",
  pl: "pl-PL",
  uk: "uk-UA",
  pt: "pt-BR",
  cs: "cs-CZ",
  uz: "uz-UZ",
};

/** The locale dates are written in for this language. */
export function dateLocale(language: string | null | undefined): string {
  return DATE_LOCALES[String(language || "")] ?? "en-US";
}

/**
 * A date written the way this language writes it. Every date the app shows
 * goes through here, on the server and in the browser, and the two have to
 * come to the same string or the page changes as it loads.
 */
export function formatInLanguage(
  date: Date,
  language: string | null | undefined,
  options: Intl.DateTimeFormatOptions,
): string {
  if (language === "uz") return uzbekDate(date, options);
  const parts = new Intl.DateTimeFormat(dateLocale(language), options).formatToParts(date);
  // The narrow space before "PM" is a plain one in what `toLocaleString`
  // writes — browsers swap it for the sake of pages that compare dates as
  // text — but not in the parts. A plain one, as it always was.
  return joinedPlainly(parts)
    .map(({ value }) => value)
    .join("")
    .replace(/\u202f/g, " ");
}

/**
 * A date and a time joined by a comma where they were joined by a word.
 *
 * Safari joins a date with a month name to its time with a word — "Dec 18 at
 * 03:30 PM", "18 déc. à 15:30", "18 gru o 15:30" — where Node and Chrome write
 * "Dec 18, 03:30 PM". The server wrote one and Safari the other, so the text
 * changed as the page loaded. The date and the time on their own come out the
 * same everywhere; only the word between them does not, and a comma is what
 * the server and Chrome put there. Where a language joins them without a word,
 * as Czech does with a space, that stays.
 */
export function joinedPlainly(parts: Intl.DateTimeFormatPart[]): Intl.DateTimeFormatPart[] {
  const time = parts.findIndex(({ type }) => type === "hour");
  const between = parts[time - 1];
  const dated = parts.slice(0, Math.max(time - 1, 0)).some(({ type }) => type === "day" || type === "month");
  if (!dated || between?.type !== "literal" || !/\p{L}/u.test(between.value)) return parts;
  return parts.map((part, index) => (index === time - 1 ? { type: "literal", value: ", " } : part));
}

// Chrome — and Edge and every other browser built on it — has no Uzbek dates.
// It says it has, and then writes "2026-12-18 15:30" or "M12 18" for what Node
// and Safari write as "18/12/2026, 15:30" and "18-dek". So Uzbek takes only
// the numbers from the browser, which every browser has, and brings its own
// month names; put together the way the Unicode locale data writes Uzbek
// (CLDR), which is what Node and Safari do. test/dateLocales.test.ts holds the
// two to each other.
const UZBEK_MONTHS = {
  short: ["yan", "fev", "mar", "apr", "may", "iyn", "iyl", "avg", "sen", "okt", "noy", "dek"],
  long: ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr"],
};

function uzbekDate(date: Date, options: Intl.DateTimeFormatOptions): string {
  const part = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: options.timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(date)
      .map(({ type, value }) => [type, value]),
  );
  // British English writes "04/01"; the numbers are taken bare and padded
  // only where two digits are asked for.
  const number = (value: string, digits: unknown) =>
    digits === "2-digit" ? value.padStart(2, "0") : String(Number(value));
  const day = number(part.day, options.day);

  let text = "";
  if (options.month === "short" || options.month === "long") {
    const month = UZBEK_MONTHS[options.month][Number(part.month) - 1];
    text = `${options.day ? `${day}-` : ""}${month}${options.year ? `, ${part.year}` : ""}`;
  } else if (options.day || options.month || options.year) {
    const month = number(part.month, options.month);
    text = [options.day && day, options.month && month, options.year && part.year]
      .filter(Boolean)
      .join("/");
  }
  if (options.hour) {
    const time = [part.hour, options.minute && part.minute, options.second && part.second]
      .filter(Boolean)
      .join(":");
    text = text ? `${text}, ${time}` : time;
  }
  return text;
}
