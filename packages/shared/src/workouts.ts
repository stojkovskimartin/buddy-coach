/** Rules of a workout typed in by hand, the same on the web and the phone. */

/** A workout lasts at most a day, as the API allows. */
export const MAX_WORKOUT_MINUTES = 1440;

const pad = (n: number) => String(Math.abs(n)).padStart(2, "0");

/**
 * Minutes as typed ("45", "45,5"); null when empty, not a number or outside 1 to 1440.
 */
export function parseWorkoutMinutes(text: string): number | null {
  const value = Number(text.trim().replace(",", "."));
  if (!text.trim() || !Number.isFinite(value) || value < 1 || value > MAX_WORKOUT_MINUTES) return null;
  return value;
}

/**
 * A local date ("2026-11-19") and time ("07:30") as an ISO time with this device's UTC offset.
 * A time that does not exist on that day (skipped when clocks go forward, e.g. 02:30 on
 * 2027-03-28 in Zurich) is moved forward the way the platform normalises it (03:30 +02:00): the
 * fields and the offset are all read from that one normalised moment.
 */
export function localStartedAt(day: string, time: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const local = new Date(y ?? 0, (m ?? 1) - 1, d ?? 1, hh ?? 0, mm ?? 0);
  const offset = -local.getTimezoneOffset(); // minutes east of UTC at that moment
  const sign = offset >= 0 ? "+" : "-";
  const date = `${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())}`;
  return `${date}T${localTime(local)}:00${sign}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`;
}

/** "07:30" of a moment in local time. */
export function localTime(now: Date): string {
  return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
}
