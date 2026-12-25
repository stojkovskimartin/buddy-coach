/** Ranges and summaries for the progress page. */
import { formatNumber } from "./format";

export const PROGRESS_RANGES = [
  { days: 28, label: "4 weeks" },
  { days: 90, label: "3 months" },
  { days: 365, label: "1 year" },
] as const;

/** Check-ins can be read for at most 92 days at a time. */
export const CHECKIN_RANGE_DAYS = 92;

/** ISO day `days` before an ISO day. */
export function daysBefore(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
}

/** Today in this device's time zone as an ISO day. */
export function localToday(now: Date = new Date()): string {
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

/** Remembers the day something was loaded on, to tell whether it is of another day by now: what a
 * screen left open overnight still holds must not be shown as today's. */
export function dayMark() {
  let day: string | null = null;
  return {
    set: () => {
      day = localToday();
    },
    past: () => day !== null && day !== localToday(),
  };
}

/**
 * Today as an ISO day in a time zone (the profile's, as the server counts days); this device's
 * day when the zone is missing or unknown.
 */
export function todayIn(timeZone: string | null | undefined, now: Date = new Date()): string {
  if (!timeZone) return localToday(now);
  try {
    // en-CA formats as YYYY-MM-DD.
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return localToday(now);
  }
}

const amount = (value: number | null) => formatNumber(value ?? 0, "en");

/** Mean of the values, rounded; null without values. */
export function average(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return Math.round(values.reduce((sum, v) => sum + v, 0) / values.length);
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** "12 days logged · on average 2,310 kcal and 140 g protein (today's target: …)". */
export function foodSummary(
  days: readonly { kcal: number; protein_g: number }[],
  target: { kcal: number; protein_g: number } | null,
): string {
  const goal = target ? ` (today's target: ${amount(target.kcal)} kcal, ${target.protein_g} g protein)` : "";
  return `${plural(days.length, "day")} logged · on average ${amount(average(days.map((d) => d.kcal)))} kcal and ${average(
    days.map((d) => d.protein_g),
  )} g protein${goal}`;
}

/** "Fitness 42 · fatigue 55 · form −13 · load ratio 1.2". */
export function trainingSummary(
  today: { fitness: number; fatigue: number; form: number },
  ratio: number | null,
): string {
  const load = ratio !== null ? ` · load ratio ${ratio}` : "";
  return `Fitness ${amount(today.fitness)} · fatigue ${amount(today.fatigue)} · form ${amount(today.form)}${load}`;
}

/** "8 check-ins · on average 74 of 100", noting when a long period shows only recent ones. */
export function readinessSummary(scores: readonly number[], days: number): string {
  const recent = days > CHECKIN_RANGE_DAYS ? ` (last ${CHECKIN_RANGE_DAYS} days)` : "";
  return `${plural(scores.length, "check-in")} · on average ${average(scores)} of 100${recent}`;
}

/** English names of the workout activities (the API's `ActivityType`). */
export const ACTIVITY_LABEL = {
  running: "Running",
  trail_running: "Trail running",
  cycling: "Cycling",
  indoor_cycling: "Indoor cycling",
  swimming: "Swimming",
  walking: "Walking",
  hiking: "Hiking",
  ski_touring: "Ski touring",
  cross_country_skiing: "Cross-country skiing",
  alpine_skiing: "Alpine skiing",
  rowing: "Rowing",
  strength: "Strength training",
  hiit: "HIIT",
  climbing: "Climbing",
  yoga: "Yoga",
  team_sport: "Team sport",
  other: "Other",
} as const;

export type Activity = keyof typeof ACTIVITY_LABEL;

/** The weekly ramp check's verdict (`TrainingLoad.ramp.verdict`). */
export type RampVerdict = "ok" | "too_steep";

/** In place of the ramp check while this week has no load (a new account, or a week of rest). */
export const NO_LOAD_TEXT = "No training load this week yet.";

/** This week's load against the safe step up from last week. */
export const RAMP_TEXT: Record<RampVerdict | "first_ok" | "first_too_steep", (load: number, max: number) => string> = {
  ok: (load, max) =>
    `This week's load is ${amount(load)}, within a safe step up from last week (up to ${amount(max)}).`,
  too_steep: (load, max) =>
    `This week's load is ${amount(load)}, rising faster than is safe (up to ${amount(max)}). Plan an easier day.`,
  first_ok: (load) => `This week's load is ${amount(load)}. There is no load last week to compare it with.`,
  first_too_steep: (load, max) =>
    `This week's load is ${amount(load)}, a lot after a week without any (up to ${amount(max)}). Plan an easier day.`,
};

/** The text for a ramp check; without a load last week (a new account, a break) nothing is
 * compared with it. */
export function rampKey(ramp: { verdict: RampVerdict; last_week_load: number }): keyof typeof RAMP_TEXT {
  return ramp.last_week_load > 0 ? ramp.verdict : `first_${ramp.verdict}`;
}
