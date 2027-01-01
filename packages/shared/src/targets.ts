/** Wording for today's calorie and macro targets. */
import { formatNumber, type FormatLocale } from "./format";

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

/** An ordinary day outside training, as the profile stores it, in the order the apps show it. */
export const DAILY_MOVEMENTS = ["mostly_sitting", "partly_on_feet", "mostly_on_feet", "physical_work"] as const;

export type DailyMovement = (typeof DAILY_MOVEMENTS)[number];

/** The choices and the examples under them. */
export const DAILY_MOVEMENT_TEXT: Record<DailyMovement, { label: string; example: string }> = {
  mostly_sitting: { label: "Mostly sitting", example: "For example at a desk or driving" },
  partly_on_feet: {
    label: "On your feet part of the day",
    example: "Sitting, with walking and standing in between, for example as a student or in a laboratory",
  },
  mostly_on_feet: {
    label: "On your feet most of the day",
    example: "For example in a shop, a restaurant or a workshop",
  },
  physical_work: { label: "Physical work", example: "For example on a building site, on a farm or in a forest" },
};

export type ReasonText = (kcal: string, minutes: string) => string;

const movementReason = (choice: DailyMovement) =>
  `Includes your ordinary day outside training: ${DAILY_MOVEMENT_TEXT[choice].label.toLowerCase()}.`;

/** The text of each reason code of the API (ADR-0023, ADR-0027) from its calories and minutes, formatted. */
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
  movement_assumed: () =>
    "You have not said yet how much you move on an ordinary day. Until you answer, your targets use a careful low " +
    "value; every answer gives a higher target.",
  movement_mostly_sitting: () => movementReason("mostly_sitting"),
  movement_partly_on_feet: () => movementReason("partly_on_feet"),
  movement_mostly_on_feet: () => movementReason("mostly_on_feet"),
  movement_physical_work: () => movementReason("physical_work"),
  same_workout: () => "Two entries look like the same workout, so it is counted once.",
  workout_kcal_capped: () => "The calories reported for a workout are implausibly high, so they are limited.",
  maintenance_capped: () => "The calories burned today are limited to the highest plausible value for a day.",
  safe_minimum: () => "The target is held at a safe minimum and never goes below it.",
  rate_capped: () => "The speed of weight change is limited for safety.",
  no_weight_loss_now: () =>
    "During a pregnancy and in the months after a birth nothing is taken off for weight loss. The extra energy for " +
    "pregnancy or breastfeeding is not included: ask your doctor or midwife how much you need.",
  measured_maintenance: () => "Based on your measured intake and weight trend.",
};

export type TargetReasonCode = keyof typeof TARGET_REASON_TEXT;
export type TargetReasonTexts = Record<TargetReasonCode, ReasonText>;

/** `training_logged` beside `measured_maintenance`, which already holds the usual training. */
export const TRAINING_BEYOND_USUAL_TEXT: ReasonText = (kcal, minutes) =>
  `${minutes} min of training logged today. The target includes about ${kcal} kcal for the part beyond your usual ` +
  "training day, because your measured intake and weight already reflect your usual training.";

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
  locale: FormatLocale,
  beyondUsual: ReasonText,
): string[] {
  const measured = reasons.some((reason) => reason.code === "measured_maintenance");
  const number = (value: number | null | undefined) => formatNumber(value ?? 0, locale);
  return reasons
    .filter((reason) => Object.hasOwn(texts, reason.code))
    .map((reason) => {
      const text = measured && reason.code === "training_logged" ? beyondUsual : texts[reason.code];
      return text(number(reason.kcal), number(reason.minutes));
    });
}
