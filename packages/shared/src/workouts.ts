/** Rules of a workout typed in by hand, the same on the web and the phone. */
import { parseAmount } from "./foods";
import { editableNumber } from "./format";
import type { Locale } from "./i18n";
import { ACTIVITY_LABEL, athleteDay, localToday, type Activity } from "./progress";

/** A workout lasts at most a day, as the API allows. */
export const MAX_WORKOUT_MINUTES = 1440;

const pad = (n: number) => String(Math.abs(n)).padStart(2, "0");

/**
 * Minutes as typed ("45", "45,5"); null when empty, not a number or outside 1 to 1440. With
 * `anyPositive` (correcting a stored workout) anything above 0 is accepted, as the API does.
 */
export function parseWorkoutMinutes(text: string, { anyPositive = false } = {}): number | null {
  const value = Number(text.trim().replace(",", "."));
  const tooShort = anyPositive ? value <= 0 : value < 1;
  if (!text.trim() || !Number.isFinite(value) || tooShort || value > MAX_WORKOUT_MINUTES) return null;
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

/** The effort scale (RPE): 1 very easy to 10 max. */
export const EFFORT_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

/** Distance in km and average heart rate, as the API accepts them. */
export const DISTANCE_KM_RANGE = { min: 0, max: 1000 } as const;
export const AVG_HR_RANGE = { min: 30, max: 230 } as const;

/**
 * An optional number as typed ("20,5" or "20.5"): undefined when empty, null when no number or
 * outside min to max.
 */
export function parseOptionalNumber(text: string, range: { min: number; max: number }): number | undefined | null {
  if (!text.trim()) return undefined;
  const value = parseAmount(text);
  return value !== null && value >= range.min && value <= range.max ? value : null;
}

/** A typed ISO day ("2026-11-19"), or null when it is no real date. */
export function parseWorkoutDay(text: string): string | null {
  const day = text.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const parsed = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day ? day : null;
}

/** A typed time ("7:30", "07.30") as "07:30", or null when it is no time of day. */
export function parseWorkoutTime(text: string): string | null {
  const match = /^(\d{1,2})[:.](\d{2})$/.exec(text.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${match[2]}`;
}

/** What a workout's feedback says now. */
export interface FeedbackValues {
  rpe?: number | null;
  feeling?: number | null;
  pain: boolean;
}

/**
 * Only what the athlete changed: an untouched device RPE (e.g. 6.5, shown as 7) is never
 * rounded, and an empty answer never clears a rating. Empty when nothing changed.
 */
export function feedbackChanges(
  workout: FeedbackValues,
  answers: { effort: number | null; feeling: number | null; pain: boolean },
): { rpe?: number; feeling?: number; pain?: boolean } {
  const changes: { rpe?: number; feeling?: number; pain?: boolean } = {};
  const shownEffort = workout.rpe !== null && workout.rpe !== undefined ? Math.round(workout.rpe) : null;
  if (answers.effort !== null && answers.effort !== shownEffort) changes.rpe = answers.effort;
  if (answers.feeling !== null && answers.feeling !== (workout.feeling ?? null)) changes.feeling = answers.feeling;
  if (answers.pain !== workout.pain) changes.pain = answers.pain;
  return changes;
}

/** The fields of a workout typed in by hand that can be corrected. */
export interface WorkoutFieldValues {
  activity: string;
  started_at: string;
  duration_min: number;
  distance_km?: number | null;
  avg_hr?: number | null;
}

/**
 * Only the fields the athlete changed in the edit form, null for a cleared distance or heart
 * rate. The start counts as changed only when its minute differs, so seconds the form cannot
 * show are never dropped. Empty when nothing changed.
 */
export function workoutChanges<T extends WorkoutFieldValues>(
  workout: T,
  edited: {
    activity: T["activity"];
    started_at: string;
    duration_min: number;
    distance_km?: number | null;
    avg_hr?: number | null;
  },
): {
  activity?: T["activity"];
  started_at?: string;
  duration_min?: number;
  distance_km?: number | null;
  avg_hr?: number | null;
} {
  const changes: ReturnType<typeof workoutChanges<T>> = {};
  const minute = (iso: string) => Math.floor(Date.parse(iso) / 60_000);
  if (edited.activity !== workout.activity) changes.activity = edited.activity;
  if (minute(edited.started_at) !== minute(workout.started_at)) changes.started_at = edited.started_at;
  if (edited.duration_min !== workout.duration_min) changes.duration_min = edited.duration_min;
  const distance = edited.distance_km ?? null;
  if (distance !== (workout.distance_km ?? null)) changes.distance_km = distance;
  const hr = edited.avg_hr ?? null;
  if (hr !== (workout.avg_hr ?? null)) changes.avg_hr = hr;
  return changes;
}

/** What the workout form holds, as typed. */
export interface WorkoutForm<Activity extends string> {
  activity: Activity;
  minutes: string;
  day: string;
  time: string;
  distance: string;
  avgHr: string;
}

/** The form's values for a stored workout, in this device's time zone (as it was logged). */
export function workoutForm<Activity extends string>(
  workout: WorkoutFieldValues & { activity: Activity },
  locale: Locale,
): WorkoutForm<Activity> {
  const number = (value: number | null | undefined) => (value == null ? "" : editableNumber(value, locale));
  const start = new Date(workout.started_at);
  return {
    activity: workout.activity,
    minutes: number(workout.duration_min),
    day: localToday(start),
    time: localTime(start),
    distance: number(workout.distance_km),
    avgHr: number(workout.avg_hr),
  };
}

/** Whether nothing was changed in a form since it held `given`. */
export function sameWorkoutForm<Activity extends string>(form: WorkoutForm<Activity>, given: WorkoutForm<Activity>) {
  return (Object.keys(given) as (keyof WorkoutForm<Activity>)[]).every((key) => form[key] === given[key]);
}

/** The rule a workout form breaks, for each app's own words. */
export type WorkoutFormError =
  | "minutesError"
  | "minutesEditError"
  | "dateError"
  | "timeError"
  | "future"
  | "distanceError"
  | "avgHrError";

/** The workout the form describes, or what is wrong with it (checked before sending). */
export function readWorkoutForm<Activity extends string>(
  form: WorkoutForm<Activity>,
  { correcting = false } = {},
):
  | {
      data: {
        activity: Activity;
        started_at: string;
        duration_min: number;
        distance_km?: number;
        avg_hr?: number;
      };
    }
  | { error: WorkoutFormError } {
  // A stored workout keeps any duration the API accepts (above 0); a new one is at least 1 min.
  const minutes = parseWorkoutMinutes(form.minutes, { anyPositive: correcting });
  if (minutes === null) return { error: correcting ? "minutesEditError" : "minutesError" };
  const day = parseWorkoutDay(form.day);
  if (day === null) return { error: "dateError" };
  const time = parseWorkoutTime(form.time);
  if (time === null) return { error: "timeError" };
  const startedAt = localStartedAt(day, time);
  if (Date.parse(startedAt) > Date.now()) return { error: "future" };
  const km = parseOptionalNumber(form.distance, DISTANCE_KM_RANGE);
  if (km === null) return { error: "distanceError" };
  const hr = parseOptionalNumber(form.avgHr, AVG_HR_RANGE);
  if (hr === null) return { error: "avgHrError" };
  return {
    data: {
      activity: form.activity,
      started_at: startedAt,
      duration_min: minutes,
      ...(km !== undefined ? { distance_km: km } : {}),
      ...(hr !== undefined ? { avg_hr: hr } : {}),
    },
  };
}

/**
 * When a session of this length that is over now started, but never before the athlete's midnight:
 * it is logged for today.
 */
export function plannedStart(minutes: number, now: Date = new Date()): string {
  const today = athleteDay(now);
  let before = now.getTime() - minutes * 60_000;
  if (athleteDay(new Date(before)) === today) return new Date(before).toISOString();
  // Halve the time in between until the first moment of today is left: right in every zone and
  // when the clocks change.
  let first = now.getTime();
  while (first - before > 1) {
    const middle = Math.floor((before + first) / 2);
    if (athleteDay(new Date(middle)) === today) first = middle;
    else before = middle;
  }
  return new Date(first).toISOString();
}

/** Whether a planned day has a workout to log or to export (a rest day has none). */
export function hasPlannedWorkout(session: { kind: string; duration_min: number }): boolean {
  return session.kind !== "rest" && session.duration_min > 0;
}

/** Whether a planned day can be ridden from a cycling workout file (strength cannot). */
export function hasCyclingFile(session: { kind: string; duration_min: number }): boolean {
  return hasPlannedWorkout(session) && session.kind !== "strength";
}

/** Name of the calendar file with the planned week that starts on `weekStart` (as the server's). */
export function calendarFileName(weekStart: string): `${string}.ics` {
  return `buddy-coach-week-${weekStart}.ics`;
}

/** Name of the cycling workout file of a planned day (as the server's). */
export function workoutFileName(session: { day: string; kind: string }): `${string}.zwo` {
  return `buddy-coach-${session.day}-${session.kind}.zwo`;
}

/**
 * Prefill for "Done as planned": only uses "strength" for strength days or a single-sport
 * primary goal that is itself an Activity (never guesses "running" for cyclists, multi-sport,
 * or goals without a sport).
 */
export function suggestedPlannedActivity(kind: string, primarySport?: string | null): Activity | "" {
  if (kind === "strength") return "strength";
  if (primarySport && primarySport in ACTIVITY_LABEL) return primarySport as Activity;
  return "";
}
