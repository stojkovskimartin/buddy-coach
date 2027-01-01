/** Wording for body weight. */
import { formatDate, formatNumber } from "./format";
import { displayWeight, weightUnitLabel, type UnitSystem } from "./units";

export const WEIGHT_EMPTY_TEXT =
  "Log your weight, or connect a smart scale: through Apple Health or Health Connect on your phone, or " +
  "through an account under Connections on the website.";

export const WEIGHT_INPUT_ERROR = "Enter a weight between 30 and 300 kg.";

/** "77.4" or "77,4" → 77.4; null when it is not a plausible adult weight. */
export function parseWeightKg(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+([.,]\d+)?$/.test(trimmed)) return null;
  const value = Number(trimmed.replace(",", "."));
  if (value < 30 || value > 300) return null;
  return Math.round(value * 10) / 10;
}

/** Whether this is a weight goal whose numbers the server holds back: such a goal always has a
 * target weight otherwise. The title is the athlete's own and may name a weight, so the apps then
 * show the kind of goal instead. */
export function weightGoalPaused(goal: { goal_type: string; target_weight_kg?: number | null }): boolean {
  return (goal.goal_type === "lose_weight" || goal.goal_type === "gain_weight") && goal.target_weight_kg == null;
}

/** How the trend moved over the period shown, e.g. "−1.2 kg since 21 Aug". */
export function trendChangeText(
  trend: readonly { day: string; weight_kg: number }[],
  units: UnitSystem = "metric",
): string | null {
  if (trend.length < 2) return null;
  const first = trend[0]!;
  const last = trend[trend.length - 1]!;
  const change =
    Math.round((displayWeight(last.weight_kg, units) - displayWeight(first.weight_kg, units)) * 10) / 10;
  if (change === 0) return `Steady since ${formatDate(first.day, "en", "short")}`;
  const sign = change > 0 ? "+" : "−";
  return `${sign}${formatNumber(Math.abs(change), "en", 1)} ${weightUnitLabel(units, "en")} since ${formatDate(first.day, "en", "short")}`;
}

export const WEIGHT_SOURCE_LABEL: Record<"manual" | "apple_health" | "health_connect" | "withings", string> = {
  manual: "Entered",
  apple_health: "Apple Health",
  health_connect: "Health Connect",
  withings: "Withings",
};

/**
 * Whether the newest weight is from today, as the server counts days (the profile's time zone).
 * `latestDay` is null without any weight; null (unknown) while either value is still loading or
 * could not be loaded, so the caller can keep a "Log weight" action hidden until it knows.
 */
export function weighedToday(latestDay: string | null | undefined, today: string | null): boolean | null {
  if (latestDay === undefined || today === null) return null;
  return latestDay === today;
}
