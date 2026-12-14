/** Month rules of the training page, in the device's time zone (start times: `@buddy/shared`). */

const pad = (n: number) => String(Math.abs(n)).padStart(2, "0");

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
