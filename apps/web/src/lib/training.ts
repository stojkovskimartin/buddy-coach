/** Small date rules of the training page, in the device's time zone. */

const pad = (n: number) => String(Math.abs(n)).padStart(2, "0");

/**
 * A local date ("2026-11-19") and time ("07:30") as an ISO time with this device's UTC offset.
 * A time that does not exist on that day (skipped when clocks go forward, e.g. 02:30 on
 * 2027-03-28 in Zurich) is moved forward the way the browser normalises it (03:30 +02:00): the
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

/** "2026-11" of a moment in local time. */
export function monthOf(now: Date): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
}

/** The month `delta` months after "2026-11". */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const date = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}`;
}

/** First and last ISO day of "2026-11". */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y ?? 0, m ?? 1, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${pad(last)}` };
}
