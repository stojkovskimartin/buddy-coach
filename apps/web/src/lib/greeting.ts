export type DayPart = "morning" | "afternoon" | "evening";

/** Morning until noon, afternoon until 6 pm, evening after that (device time). */
export function dayPart(now: Date = new Date()): DayPart {
  const hour = now.getHours();
  if (hour < 12) return "morning";
  if (hour < 18) return "afternoon";
  return "evening";
}

/** "Friday, 20 November" ("петок, 20 ноември" in Macedonian). */
export function longDate(now: Date = new Date(), locale = "en-GB"): string {
  return now.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" });
}

/** "Fri 20 Nov" for an ISO day, the same everywhere (the day is not shifted by time zones). */
export function shortDay(day: string, locale = "en-GB"): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

/** "21 December 2026 at 09:30" in the device's time zone (when a recovery becomes possible). */
export function momentText(at: Date, locale = "en-GB"): string {
  return at.toLocaleString(locale, { dateStyle: "long", timeStyle: "short" });
}

const SKIP_KEY = "buddy-checkin-skipped";

/** True when the athlete chose "Not now" on this device for `day` (the server's today, which
 * follows the profile's time zone, not the device's). */
export function checkinSkippedOn(day: string): boolean {
  try {
    return window.localStorage.getItem(SKIP_KEY) === day;
  } catch {
    return false;
  }
}

/** Remember "Not now" for `day`, or forget it (null). One key, so old days never pile up. */
export function skipCheckinOn(day: string | null): void {
  try {
    if (day) window.localStorage.setItem(SKIP_KEY, day);
    else window.localStorage.removeItem(SKIP_KEY);
  } catch {
    // Not remembered: the check-in shows again after a reload, which is harmless.
  }
}
