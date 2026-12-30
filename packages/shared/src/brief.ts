/** Pure deterministic morning brief / evening wrap-up from already-loaded Today data. */

export type BriefMode = "morning" | "evening";

/** Matches web greeting.ts: evening begins at 18:00 in the athlete's time zone. */
export function briefMode(hour: number): BriefMode {
  return hour >= 18 ? "evening" : "morning";
}

export type PlannedKind = "easy" | "tempo" | "intervals" | "long" | "strength" | "recovery" | "rest";

export type BriefPart =
  | { type: "readiness"; score: number }
  | { type: "checkin_prompt" }
  | { type: "planned"; kind: PlannedKind; durationMin: number }
  | { type: "workouts"; count: number; totalMin: number }
  | { type: "calories"; eaten: number; target: number };

export interface DailyBriefInput {
  mode: BriefMode;
  readinessScore?: number | null | undefined;
  /** True when checked in, false when loaded as empty, null/undefined when loading or unavailable. */
  hasCheckin?: boolean | null | undefined;
  plannedSession?: { kind: PlannedKind; duration_min: number } | null | undefined;
  workoutsCount?: number | null | undefined;
  workoutsMinutes?: number | null | undefined;
  eatenKcal?: number | null | undefined;
  targetKcal?: number | null | undefined;
  /** Hook for future app-wide eating-disorder flag state (not yet exposed outside Coach). */
  suppressCalories?: boolean;
}

export interface DailyBrief {
  mode: BriefMode;
  parts: BriefPart[];
}

/**
 * Builds a concise, factual brief strictly from known values.
 * Returns null when nothing is loaded so empty/failed states render zero UI.
 */
export function buildDailyBrief(input: DailyBriefInput): DailyBrief | null {
  const parts: BriefPart[] = [];
  const hasCalories =
    !input.suppressCalories &&
    typeof input.eatenKcal === "number" &&
    typeof input.targetKcal === "number" &&
    input.targetKcal > 0;

  if (input.mode === "morning") {
    if (typeof input.readinessScore === "number") {
      parts.push({ type: "readiness", score: Math.round(input.readinessScore) });
    } else if (input.hasCheckin === false) {
      parts.push({ type: "checkin_prompt" });
    }
    if (input.plannedSession) {
      parts.push({
        type: "planned",
        kind: input.plannedSession.kind,
        durationMin: Math.round(input.plannedSession.duration_min),
      });
    }
    if (typeof input.workoutsCount === "number" && input.workoutsCount > 0) {
      parts.push({
        type: "workouts",
        count: input.workoutsCount,
        totalMin: Math.round(input.workoutsMinutes ?? 0),
      });
    }
    if (hasCalories) {
      parts.push({
        type: "calories",
        eaten: Math.round(input.eatenKcal as number),
        target: Math.round(input.targetKcal as number),
      });
    }
  } else {
    if (typeof input.workoutsCount === "number" && input.workoutsCount > 0) {
      parts.push({
        type: "workouts",
        count: input.workoutsCount,
        totalMin: Math.round(input.workoutsMinutes ?? 0),
      });
    }
    if (hasCalories) {
      parts.push({
        type: "calories",
        eaten: Math.round(input.eatenKcal as number),
        target: Math.round(input.targetKcal as number),
      });
    }
    if (typeof input.readinessScore === "number") {
      parts.push({ type: "readiness", score: Math.round(input.readinessScore) });
    }
  }

  return parts.length > 0 ? { mode: input.mode, parts } : null;
}
