/** The morning check-in: questions, readiness wording and input rules. */

export type CheckinScale = "sleep_quality" | "soreness" | "mood";
export type ReadinessLevel = "green" | "amber" | "red";

/** The three morning questions, answered 1 (bad) to 5 (great). */
export const CHECKIN_QUESTIONS: readonly {
  key: CheckinScale;
  question: string;
  low: string;
  high: string;
}[] = [
  { key: "sleep_quality", question: "How did you sleep?", low: "Very badly", high: "Great" },
  { key: "soreness", question: "How do your muscles feel?", low: "Very sore", high: "Fresh" },
  { key: "mood", question: "How do you feel?", low: "Very low", high: "Great" },
];

export const SCALE_VALUES = [1, 2, 3, 4, 5] as const;

/** Accessible name of one answer, e.g. "1 of 5 (Very badly)". */
export function scaleOptionLabel(
  value: number,
  question: { low: string; high: string },
): string {
  const end = value === 1 ? ` (${question.low})` : value === 5 ? ` (${question.high})` : "";
  return `${value} of 5${end}`;
}

/** Guidance, not orders: the athlete decides. */
export const READINESS_TEXT: Record<ReadinessLevel, string> = {
  green: "Good to train as planned.",
  amber: "Consider an easier session today.",
  red: "Consider rest or light recovery today.",
};

/** Shown once per value, on the first check-in in which it comes from another source. */
export const NEW_BASELINE_NOTE: Record<"hrv_ms" | "resting_hr", string> = {
  hrv_ms:
    "Your heart rate variability comes from another source now. It counts towards readiness again after 7 check-ins.",
  resting_hr:
    "Your resting heart rate comes from another source now. It counts towards readiness again after 3 check-ins.",
};

export const READINESS_NOTE = "A training guide based on your answers, not medical advice.";

export const PAIN_NOTE =
  "You reported pain. If it does not ease, see a doctor or physio. If the pain is severe or " +
  "sudden, or you have chest pain, get medical help now.";

export const PAIN_LABEL = "I have pain today (not normal muscle soreness)";

const FACTOR_LABELS: Record<string, string> = {
  sleep: "sleep",
  soreness: "sore muscles",
  mood: "mood",
  hrv: "heart rate variability",
  resting_hr: "resting heart rate",
  training_load: "recent training load",
  pain: "pain",
};

/** "Held back by: sleep, pain." or null when nothing held readiness back. */
export function limitingText(factors: readonly string[]): string | null {
  if (factors.length === 0) return null;
  return `Held back by: ${factors.map((f) => FACTOR_LABELS[f] ?? f).join(", ")}.`;
}

export const MAX_SLEEP_HOURS = 16;
export const SLEEP_HOURS_ERROR = `Enter 0 to ${MAX_SLEEP_HOURS} hours.`;

/**
 * Parses the optional sleep-hours field. Accepts "7.5" and "7,5". Returns null for an empty
 * field, a number for a valid value, and "invalid" otherwise.
 */
export function parseSleepHours(input: string): number | null | "invalid" {
  return parseOptional(input, 0, MAX_SLEEP_HOURS);
}

/** Like `parseSleepHours`, for heart rate variability in ms (the server's limits). */
export function parseHrv(input: string): number | null | "invalid" {
  return parseOptional(input, 1, 300);
}

/** Like `parseSleepHours`, for the resting heart rate (the server's limits). */
export function parseRestingHr(input: string): number | null | "invalid" {
  return parseOptional(input, 25, 150);
}

function parseOptional(input: string, min: number, max: number): number | null | "invalid" {
  const text = input.trim();
  if (!text) return null;
  if (!/^\d+([.,]\d+)?$/.test(text)) return "invalid";
  const value = Number(text.replace(",", "."));
  return value >= min && value <= max ? value : "invalid";
}

/**
 * A check-in can be entered or changed for today and up to this many days back (the server's
 * MAX_LATE_DAYS in services/api/.../checkin/domain.py; keep in sync).
 */
export const MAX_LATE_DAYS = 7;

/**
 * Whether the check-in of an ISO day can still be changed, counted in this device's calendar.
 * The server counts in the profile's time zone, so near midnight it may still refuse; its error
 * is then shown.
 */
export function checkinEditable(day: string, today: string): boolean {
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);
  return days >= 0 && days <= MAX_LATE_DAYS;
}
