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

type ReasonText = (kcal: string, minutes: string) => string;

/** The text of each reason code of the API (ADR-0023) from its calories and minutes, formatted. */
export const TARGET_REASON_TEXT = {
  training_planned: (kcal: string, minutes: string) =>
    `No training logged today yet: the target includes about ${kcal} kcal for it, estimated from your available ` +
    `time (${minutes} min a day on average). A logged workout with more energy replaces this estimate.`,
  training_plan_done: () =>
    "In the six days before today you already trained on as many days as you planned for a week, so nothing is " +
    "added for training today until you log a workout.",
  training_logged: (kcal: string, minutes: string) =>
    `Includes about ${kcal} kcal for the ${minutes} min of training logged today. This is a careful estimate, so ` +
    "it can differ from what your watch shows.",
  training_below_plan: (kcal: string, minutes: string) =>
    `${minutes} min of training logged today. That is less energy than the planned estimate, so the target keeps ` +
    `the estimate of about ${kcal} kcal for training.`,
  walking_included: () => "Walks are part of your daily movement, which the target already includes.",
  same_workout: () => "Two entries look like the same workout, so it is counted once.",
  workout_kcal_capped: () => "The calories reported for a workout are implausibly high, so they are limited.",
  maintenance_capped: () => "The calories burned today are limited to the highest plausible value for a day.",
  safe_minimum: () => "The target is held at a safe minimum and never goes below it.",
  rate_capped: () => "The speed of weight change is limited for safety.",
  measured_maintenance: () => "Based on your measured intake and weight trend.",
};

export type TargetReasonCode = keyof typeof TARGET_REASON_TEXT;
export type TargetReasonTexts = Record<TargetReasonCode, ReasonText>;

/** What a reason's text needs of the API's `TargetReason`. */
export interface TargetReason {
  code: TargetReasonCode;
  kcal?: number | null;
  minutes?: number | null;
}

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
