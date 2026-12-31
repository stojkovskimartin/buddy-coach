/**
 * Dates, times and numbers in the app's language, for the web and the phone. Written by hand:
 * Chrome has no Macedonian locale data and Hermes (Android) may lack it, so Intl would fall back
 * to another language there. English uses the British order ("22 December 2026").
 */
import type { Locale } from "./i18n";

export type FormatLocale = Locale;

const MONTHS: Record<FormatLocale, readonly string[]> = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  de: ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"],
  mk: ["јануари", "февруари", "март", "април", "мај", "јуни", "јули", "август", "септември", "октомври", "ноември", "декември"],
};
const MONTHS_SHORT: Record<FormatLocale, readonly string[]> = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  de: ["Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sep.", "Okt.", "Nov.", "Dez."],
  mk: ["јан", "фев", "мар", "апр", "мај", "јун", "јул", "авг", "сеп", "окт", "ное", "дек"],
};
/** Sunday first, like `Date.getDay()`. */
const WEEKDAYS: Record<FormatLocale, readonly string[]> = {
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  de: ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"],
  mk: ["недела", "понеделник", "вторник", "среда", "четврток", "петок", "сабота"],
};
const WEEKDAYS_SHORT: Record<FormatLocale, readonly string[]> = {
  en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  de: ["So.", "Mo.", "Di.", "Mi.", "Do.", "Fr.", "Sa."],
  mk: ["нед", "пон", "вто", "сре", "чет", "пет", "саб"],
};

/**
 * - `long`: "Tuesday 22 December" / "Dienstag, 22. Dezember" / "вторник, 22 декември"
 * - `weekday`: "Tue 22 Dec" / "Di., 22. Dez." / "вто, 22 дек"
 * - `short`: "22 Dec" / "22. Dez." / "22 дек"
 * - `medium`: "22 Dec 2026" / "22. Dez. 2026" / "22 дек 2026"
 * - `full`: "22 December 2026" / "22. Dezember 2026" / "22 декември 2026"
 * - `month`: "December 2026" / "Dezember 2026" / "декември 2026"
 */
export type DateStyle = "long" | "weekday" | "short" | "medium" | "full" | "month";

/** An ISO day ("2026-12-22", the same everywhere) or a moment (its day on this device) as text. */
export function formatDate(day: string | Date, locale: FormatLocale, style: DateStyle): string {
  // An ISO day is read as local midnight, so its parts are the ones written in it.
  const date = typeof day === "string" ? new Date(`${day}T00:00:00`) : day;
  const year = date.getFullYear();
  const dayNum = locale === "de" ? `${date.getDate()}.` : String(date.getDate());
  const month = MONTHS[locale][date.getMonth()]!;
  const short = `${dayNum} ${MONTHS_SHORT[locale][date.getMonth()]!}`;
  const comma = locale === "mk" || locale === "de" ? "," : "";
  switch (style) {
    case "long":
      return `${WEEKDAYS[locale][date.getDay()]!}${comma} ${dayNum} ${month}`;
    case "weekday":
      return `${WEEKDAYS_SHORT[locale][date.getDay()]!}${comma} ${short}`;
    case "short":
      return short;
    case "medium":
      return `${short} ${year}`;
    case "full":
      return `${dayNum} ${month} ${year}`;
    case "month":
      return `${month} ${year}`;
  }
}

/** "18:05" on this device's clock, in 24 hours. */
export function formatTime(at: Date): string {
  return [at.getHours(), at.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":");
}

/** "21 Dec 2026, 18:00" / "21. Dez. 2026, 18:00" / "21 дек 2026, 18:00" on this device's clock. */
export function formatDateTime(at: Date, locale: FormatLocale): string {
  return `${formatDate(at, locale, "medium")}, ${formatTime(at)}`;
}

/** The same moment inside a sentence: "21 December 2026 at 18:00" / "21. Dezember 2026 um 18:00" / "21 декември 2026 во 18:00". */
export function formatMoment(at: Date, locale: FormatLocale): string {
  const prep = locale === "mk" ? "во" : locale === "de" ? "um" : "at";
  return `${formatDate(at, locale, "full")} ${prep} ${formatTime(at)}`;
}

/** A number for a text field to edit: every decimal, the language's own point or comma, and no
 * separator between thousands (it would be read as a decimal one): "1250.5" / "1250,5". */
export function editableNumber(value: number, locale: FormatLocale): string {
  return locale === "mk" || locale === "de" ? String(value).replace(".", ",") : String(value);
}

/** "2,573" / "2.573" and "78.4" / "78,4"; `digits` fixes the decimals ("78.0" / "78,0"). Negative
 * numbers get a real minus sign ("−9.3"), and what rounds to zero gets none. */
export function formatNumber(value: number, locale: FormatLocale, digits?: number): string {
  const size = Math.abs(value);
  const text = digits === undefined ? String(size) : size.toFixed(digits);
  const [whole, decimals] = text.split(".");
  const [group, point] = locale === "mk" || locale === "de" ? [".", ","] : [",", "."];
  const grouped = whole!.replace(/\B(?=(\d{3})+$)/g, group);
  const sign = value < 0 && Number(text) !== 0 ? "−" : "";
  return `${sign}${grouped}${decimals ? `${point}${decimals}` : ""}`;
}

const iso = (year: number, month: number, day: number) =>
  `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

/** Month name without a year (1 = January .. 12 = December). */
export function monthName(month: number, locale: FormatLocale): string {
  return MONTHS[locale][month - 1] ?? "";
}

/** Short weekday names, Monday first, matching the calendar grid. */
export function weekdayHeaders(locale: FormatLocale): readonly string[] {
  return [...WEEKDAYS_SHORT[locale].slice(1), WEEKDAYS_SHORT[locale][0]!];
}

/** Shifts a 1-indexed calendar month (`month` 1–12) by `delta` months. */
export function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const shifted = new Date(Date.UTC(year, month - 1 + delta, 1));
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1 };
}

/** Monday-first week rows of `"YYYY-MM-DD"` strings (or `null` padding) for `month` (1–12). */
export function monthGrid(year: number, month: number): readonly (readonly (string | null)[])[] {
  const leading = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: (string | null)[] = Array.from({ length: leading }, () => null);
  for (let day = 1; day <= days; day += 1) cells.push(iso(year, month, day));
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** A label inside a sentence: only its first letter, because German nouns keep their capital. */
export function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}
