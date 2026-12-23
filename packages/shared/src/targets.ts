/** Wording for today's calorie and macro targets. */
import { formatNumber } from "./format";

export type EnergyGoal = "lose" | "maintain" | "gain";

export const ENERGY_GOAL_TEXT: Record<EnergyGoal, string> = {
  lose: "Losing weight",
  maintain: "Keeping your weight",
  gain: "Gaining weight",
};

export const MACROS = [
  { key: "protein_g", label: "Protein" },
  { key: "carbs_g", label: "Carbs" },
  { key: "fat_g", label: "Fat" },
] as const;

export const NO_TARGETS_TEXT = "Complete your profile to see today's calorie and macro targets.";

/** Why today's targets are what they are (the API's codes, ADR-0023). */
export type TargetReasonCode =
  | "training_planned"
  | "training_plan_done"
  | "training_logged"
  | "training_below_plan"
  | "walking_included"
  | "same_workout"
  | "workout_kcal_capped"
  | "maintenance_capped"
  | "safe_minimum"
  | "rate_capped"
  | "measured_maintenance";

export interface TargetReason {
  code: TargetReasonCode;
  /** Training calories the targets include. */
  kcal?: number | null;
  /** Planned minutes a day on average, or the minutes logged today. */
  minutes?: number | null;
}

/** Each reason's text from its calories and minutes, already formatted. */
export type TargetReasonTexts = Record<TargetReasonCode, (kcal: string, minutes: string) => string>;

export const TARGET_REASON_TEXT: TargetReasonTexts = {
  training_planned: (kcal, minutes) =>
    `No training logged today yet: the target includes about ${kcal} kcal for it, estimated from your available ` +
    `time (${minutes} min a day on average). A workout you log replaces this estimate.`,
  training_plan_done: () =>
    "You have already done this week's planned training days, so nothing is added for training today until you " +
    "log a workout.",
  training_logged: (kcal, minutes) =>
    `Includes about ${kcal} kcal for the ${minutes} min of training logged today. To be careful we count less than ` +
    "a watch shows: its calories are only an estimate.",
  training_below_plan: (kcal, minutes) =>
    `${minutes} min of training logged today, less than planned so far: the target keeps the planned estimate of ` +
    `about ${kcal} kcal for training.`,
  walking_included: () => "Walks are part of your daily movement, which the target already includes.",
  same_workout: () => "Two entries look like the same workout, so it is counted once.",
  workout_kcal_capped: () => "The calories reported for a workout are implausibly high, so they are limited.",
  maintenance_capped: () => "The calories burned today are limited to the highest plausible value for a day.",
  safe_minimum: () => "The target is held at a safe minimum, so the deficit is smaller than planned.",
  rate_capped: () => "The speed of weight change is limited for safety.",
  measured_maintenance: () => "Based on your measured intake and weight trend.",
};

/** The reasons in one language. A code this version does not know is left out, never shown raw. */
export function targetReasons(
  reasons: readonly TargetReason[],
  texts: TargetReasonTexts,
  locale: "en" | "mk",
): string[] {
  const number = (value: number | null | undefined) => formatNumber(value ?? 0, locale);
  return reasons
    .filter((reason) => Object.hasOwn(texts, reason.code))
    .map((reason) => texts[reason.code](number(reason.kcal), number(reason.minutes)));
}
