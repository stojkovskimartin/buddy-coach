/** Pure streak and milestone calculations over ISO calendar days (UTC arithmetic, DST-safe). */
import { daysBefore } from "./progress";

export const MILESTONES = [3, 7, 14, 30, 60, 100, 365] as const;

/** Unique ISO days on or before `today` (never lets duplicates or future dates distort a run). */
function uniqueDaysUpTo(days: readonly string[], today?: string): string[] {
  const seen = new Set<string>();
  for (const day of days) {
    if (today === undefined || day <= today) seen.add(day);
  }
  return [...seen].sort();
}

/** Consecutive days ending on `today`, or on yesterday if `today` is not logged yet. */
export function currentStreak(days: readonly string[], today: string): number {
  const seen = new Set(uniqueDaysUpTo(days, today));
  const yesterday = daysBefore(today, 1);
  let cursor = seen.has(today) ? today : seen.has(yesterday) ? yesterday : null;
  if (cursor === null) return 0;
  let count = 0;
  while (seen.has(cursor)) {
    count += 1;
    cursor = daysBefore(cursor, 1);
  }
  return count;
}

/** Longest consecutive run of ISO days in the given list (within the supplied window). */
export function longestStreak(days: readonly string[], today?: string): number {
  const sorted = uniqueDaysUpTo(days, today);
  let best = 0;
  let run = 0;
  let prev: string | null = null;
  for (const day of sorted) {
    run = prev !== null && day === daysBefore(prev, -1) ? run + 1 : 1;
    if (run > best) best = run;
    prev = day;
  }
  return best;
}

/** Milestones already reached by `best` days. */
export function reachedMilestones(best: number): number[] {
  return MILESTONES.filter((m) => best >= m);
}

/** Next milestone strictly above `current`, omitted when beyond the observable `maxDays` window. */
export function nextMilestone(current: number, maxDays?: number): number | null {
  for (const m of MILESTONES) {
    if (m > current) {
      if (maxDays !== undefined && m > maxDays) return null;
      return m;
    }
  }
  return null;
}

/** Count of days with positive training load in `TrainingLoad.days` (excludes low-intensity
 * activities such as walking, alpine skiing and yoga that carry zero load). */
export function trainingLoadDaysCount(days: readonly { load: number }[]): number {
  return days.filter((d) => d.load > 0).length;
}
