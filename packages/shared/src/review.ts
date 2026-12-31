/** Pure deterministic weekly and monthly progress summaries (no LLM, no API changes). */
import { average, daysBefore } from "./progress";
import { trainingLoadDaysCount } from "./streaks";

export interface TrendPoint {
  day: string;
  weight_kg: number;
}

export interface ReviewInput {
  weights: { trend: readonly TrendPoint[] };
  food: readonly { day: string; kcal: number; protein_g: number }[];
  load: {
    days: readonly { day: string; load: number }[];
    ramp?: { this_week_load: number; last_week_load: number } | null | undefined;
  };
  checkins: readonly { day: string; readiness: { score: number } }[];
  /** The athlete's day now: its diary is unfinished and stays out of the food averages. */
  today: string;
}

export interface ReviewWindow {
  from: string;
  to: string;
  windowDays: number;
  /** Chronologically sorted trend points in the window (at least 2 points needed for a delta). */
  trend: TrendPoint[];
  foodDays: number;
  avgKcal: number | null;
  avgProteinG: number | null;
  trainingLoadDays: number;
  totalLoad: number;
  checkinCount: number;
  avgReadiness: number | null;
  isEmpty: boolean;
}

/** Prefer the server's `load.today.day` anchor so client/server midnight skew never drops a day. */
export function reviewAnchorDay(loadTodayDay: string | undefined, fallbackDay: string): string {
  return loadTodayDay || fallbackDay;
}

function inWindow<T extends { day: string }>(items: readonly T[], from: string, to: string): T[] {
  return items.filter((item) => item.day >= from && item.day <= to);
}

/** Summarize a `[to - (windowDays - 1), to]` window without inventing zeros for missing data. */
export function summarizeWindow(
  input: ReviewInput,
  to: string,
  windowDays: number,
  options?: { exactTotalLoad?: number | undefined },
): ReviewWindow {
  const from = daysBefore(to, windowDays - 1);
  const trend = inWindow(input.weights.trend, from, to)
    .map((point) => ({ day: point.day, weight_kg: point.weight_kg }))
    .sort((a, b) => a.day.localeCompare(b.day));
  const food = inWindow(input.food, from, to).filter((d) => d.day < input.today);
  const loadDays = inWindow(input.load.days, from, to);
  const checkins = inWindow(input.checkins, from, to);

  const foodDays = food.length;
  const avgKcal = foodDays > 0 ? average(food.map((d) => d.kcal)) : null;
  const avgProteinG = foodDays > 0 ? average(food.map((d) => d.protein_g)) : null;
  const trainingLoadDays = trainingLoadDaysCount(loadDays);
  const summedLoad = Math.round(loadDays.reduce((sum, d) => sum + d.load, 0));
  const totalLoad =
    options?.exactTotalLoad !== undefined ? Math.round(options.exactTotalLoad) : summedLoad;
  const checkinCount = checkins.length;
  const avgReadiness = checkinCount > 0 ? average(checkins.map((c) => c.readiness.score)) : null;
  const hasWeightDelta = trend.length >= 2;
  const isEmpty = !hasWeightDelta && foodDays === 0 && trainingLoadDays === 0 && totalLoad === 0 && checkinCount === 0;

  return {
    from,
    to,
    windowDays,
    trend,
    foodDays,
    avgKcal,
    avgProteinG,
    trainingLoadDays,
    totalLoad,
    checkinCount,
    avgReadiness,
    isEmpty,
  };
}
