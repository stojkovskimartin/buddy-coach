/**
 * Client-side copies of backend business rules, shared by the web and mobile forms, so they
 * explain problems before a round trip. The backend stays the source of truth
 * (services/api/.../profile/domain.py and schemas.py); keep these in sync.
 */

export const MIN_AGE_YEARS = 18;
export const MAX_GOAL_HORIZON_DAYS = 3 * 365;

/** Limits of the profile fields (the latest birth year is `maxBirthYear()`). */
export const PROFILE_LIMITS = {
  birthYear: { min: 1920 },
  heightCm: { min: 100, max: 250 },
  weightKg: { min: 30, max: 300 },
  daysPerWeek: { min: 1, max: 7 },
  minutesPerSession: { min: 10, max: 600 },
} as const;

/** Limits of the goal fields (target dates: `goalDateBounds()`). */
export const GOAL_LIMITS = {
  titleMax: 120,
  // Deliberately stricter than the API, which accepts any distance above 0 km.
  distanceKm: { min: 0.1, max: 10000 },
  targetWeightKg: { min: 30, max: 300 },
} as const;

/** Latest birth year allowed today. Mirrors the backend's mid-year birthday assumption. */
export function maxBirthYear(today: Date = new Date()): number {
  const beforeJuly = today.getMonth() < 6; // getMonth: 0 = January
  return today.getFullYear() - MIN_AGE_YEARS - (beforeJuly ? 1 : 0);
}

/** ISO date (YYYY-MM-DD) in local time. */
export function isoDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Earliest and latest allowed target dates: tomorrow to three years ahead, in local time. The
 * server compares with its UTC date, so close to midnight it may refuse the first or last day
 * offered here; its error is then shown.
 */
export function goalDateBounds(today: Date = new Date()): { min: string; max: string } {
  const min = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  const max = new Date(today.getFullYear(), today.getMonth(), today.getDate() + MAX_GOAL_HORIZON_DAYS);
  return { min: isoDate(min), max: isoDate(max) };
}

/** Whole days from today until a YYYY-MM-DD date, both read as local calendar days. */
export function daysUntil(isoDay: string, today: Date = new Date()): number {
  const [y, m, d] = isoDay.split("-").map(Number);
  const target = new Date(y ?? 0, (m ?? 1) - 1, d ?? 1);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((target.getTime() - start.getTime()) / 86_400_000);
}
