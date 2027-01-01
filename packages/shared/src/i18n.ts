/**
 * Languages and the shared wording in each of them. English stays the source (the constants in
 * checkin.ts, targets.ts, ... are the English texts); Macedonian must have every key, which the
 * `SharedText` type enforces at compile time.
 */
import type { BriefMode, DailyBrief } from "./brief";
import {
  CHECKIN_QUESTIONS,
  PAIN_LABEL,
  PAIN_NOTE,
  NEW_BASELINE_NOTE,
  READINESS_NOTE,
  READINESS_TEXT,
  SLEEP_HOURS_ERROR,
  limitingText,
  scaleOptionLabel,
  type CheckinScale,
  type ReadinessLevel,
} from "./checkin";
import {
  CONNECTION_STATUS_LABEL,
  DATA_KIND_LABEL,
  UNAVAILABLE_REASON,
  autoSyncText,
  importText,
  runText,
  syncText,
  type AutoSync,
  type ConnectionStatus,
  type DataKind,
  type SyncRunSummary,
  type SyncCounts,
  type SyncedData,
  type UnavailableSource,
} from "./connections";
import { ALL_NUMBERS } from "./conversation";
import { MEAL_LABEL, OFF_ATTRIBUTION } from "./foods";
import { formatDate, formatNumber, lowerFirst } from "./format";
import {
  ACTIVITY_LABEL,
  NO_LOAD_TEXT,
  RAMP_TEXT,
  foodSummary,
  readinessSummary,
  trainingSummary,
  CHECKIN_RANGE_DAYS,
  average,
  type Activity,
} from "./progress";
import { HEALTH_TEXT, type HealthText } from "./health";
import { nextMilestone, reachedMilestones } from "./streaks";
import type { RaceCategory, RaceRegion } from "./races";
import type { ReviewWindow } from "./review";
import { START_TEXT } from "./start";
import {
  DAILY_MOVEMENT_TEXT,
  ENERGY_GOAL_TEXT,
  NO_TARGETS_TEXT,
  TARGET_REASON_TEXT,
  TRAINING_BEYOND_USUAL_TEXT,
  targetReasons,
  type DailyMovement,
  type EnergyGoal,
  type ReasonText,
  type TargetReason,
  type TargetReasonTexts,
} from "./targets";
import { displayWeight, weightUnitLabel, type UnitSystem } from "./units";
import { WEIGHT_EMPTY_TEXT, WEIGHT_INPUT_ERROR, WEIGHT_SOURCE_LABEL, trendChangeText } from "./weight";

export type Locale = "en" | "de" | "mk";

export const LOCALES: readonly Locale[] = ["en", "de", "mk"];

/** Each language's own name, for the language switch. */
export const LOCALE_NAMES: Record<Locale, string> = { en: "English", de: "Deutsch", mk: "Македонски" };

/** A saved choice wins; otherwise the first supported device language; otherwise English. */
export function pickLocale(saved: string | null | undefined, languages: readonly string[]): Locale {
  if (saved === "en" || saved === "de" || saved === "mk") return saved;
  for (const language of languages) {
    const base = language.toLowerCase().split("-")[0];
    if (base === "mk" || base === "de" || base === "en") return base;
  }
  return "en";
}

/**
 * Macedonian plural: the singular after 1, 21, 31, ... but not after 11 ("1 ден", "21 ден",
 * "11 дена"). Written by hand because Hermes (Android) has no Intl.PluralRules.
 */
export function mkPlural(n: number): "one" | "other" {
  return Math.abs(n) % 10 === 1 && Math.abs(n) % 100 !== 11 ? "one" : "other";
}

/** "1 ден", "5 дена". */
export function mkCount(n: number, one: string, other: string): string {
  return `${n} ${mkPlural(n) === "one" ? one : other}`;
}

/** A wait in whole seconds, rounded up to minutes from one minute and to hours from one hour on:
 * "42 seconds", "14 minutes", "23 hours" / "42 Sekunden", "14 Minuten", "23 Stunden" / "42 секунди", "14 минути", "23 часа". */
export function waitText(seconds: number, locale: Locale): string {
  const count = (n: number, en: string, deOne: string, deOther: string, mkOne: string, mkOther: string) => {
    if (locale === "mk") return mkCount(n, mkOne, mkOther);
    if (locale === "de") return n === 1 ? `1 ${deOne}` : `${n} ${deOther}`;
    return n === 1 ? `1 ${en}` : `${n} ${en}s`;
  };
  if (seconds < 60) return count(seconds, "second", "Sekunde", "Sekunden", "секунда", "секунди");
  if (seconds < 3600) return count(Math.ceil(seconds / 60), "minute", "Minute", "Minuten", "минута", "минути");
  return count(Math.ceil(seconds / 3600), "hour", "Stunde", "Stunden", "час", "часа");
}

export type Meal = keyof typeof MEAL_LABEL;
export type WeightSource = keyof typeof WEIGHT_SOURCE_LABEL;
export type RangeDays = 28 | 90 | 365;

export type GoalType =
  | "lose_weight"
  | "gain_weight"
  | "maintain_weight"
  | "recomposition"
  | "endurance_event"
  | "mountain_sport"
  | "strength"
  | "general_fitness";

export type Agent = "head_coach" | "nutrition" | "training" | "recovery" | "progress" | "motivation";

/** Shared API error codes (plus network/unknown). `unauthenticated` stays app-specific because
 * web handles wrong credentials separately in LoginPage while mobile combines both cases. */
export type SharedErrorCode =
  | "conflict"
  | "red_flag_changed"
  | "validation_failed"
  | "target_not_below_weight"
  | "target_not_above_weight"
  | "fit_unreadable"
  | "fit_no_activity"
  | "not_found"
  | "payload_too_large"
  | "forbidden"
  | "invalid_password"
  | "consent_required"
  | "consent_text_outdated"
  | "registration_closed"
  | "email_not_verified"
  | "invalid_code"
  | "too_many_attempts"
  | "mfa_expired"
  | "mfa_already_enabled"
  | "mfa_not_enabled"
  | "backup_email_same"
  | "email_same"
  | "email_changed_recently"
  | "workout_synced"
  | "goal_not_active"
  | "recovery_needs_account_address"
  | "provider_error"
  | "reconnect_required"
  | "export_running"
  | "export_unavailable"
  | "recognition_busy"
  | "recognition_unavailable"
  | "photo_quota_exceeded"
  | "server_outdated"
  | "network"
  | "unknown";

export interface SharedText {
  checkinQuestions: readonly { key: CheckinScale; question: string; low: string; high: string }[];
  scaleOptionLabel: (value: number, question: { low: string; high: string }) => string;
  readinessText: Record<ReadinessLevel, string>;
  readinessNote: string;
  newBaseline: Record<"hrv_ms" | "resting_hr", string>;
  painNote: string;
  painLabel: string;
  limitingText: (factors: readonly string[]) => string | null;
  sleepHoursError: string;
  energyGoalText: Record<EnergyGoal, string>;
  macroLabels: Record<"protein_g" | "carbs_g" | "fat_g", string>;
  /** A page or screen that could not be drawn. */
  brokenTitle: string;
  brokenText: string;
  noTargets: string;
  targetReasons: (reasons: readonly TargetReason[]) => string[];
  dailyMovement: typeof DAILY_MOVEMENT_TEXT;
  start: typeof START_TEXT;
  /** The health check and the food habits. */
  health: HealthText;
  importText: (result: { created: number; updated: number; skipped?: number }) => string;
  syncText: (
    result: SyncCounts,
    what: SyncedData,
  ) => string;
  dataKindLabel: Record<DataKind, string>;
  connectionStatusLabel: Record<ConnectionStatus, string>;
  unavailableReason: Record<UnavailableSource, string>;
  runText: (run: SyncRunSummary) => string;
  autoSyncText: (auto: AutoSync) => string;
  weightEmpty: string;
  weightInputError: string;
  trendChangeText: (trend: readonly { day: string; weight_kg: number }[], units?: UnitSystem) => string | null;
  unitsLabel: string;
  unitSystemLabels: Record<UnitSystem, string>;
  unitsNote: string;
  weightSourceLabel: Record<WeightSource, string>;
  offAttribution: string;
  /** The numbers to call, always on the coach's screen. */
  allNumbers: string;
  /** In place of food and body-weight numbers while the app hides them, with the way to help. Neither
   * may say why: somebody may be looking over the athlete's shoulder (ADR-0021). */
  numbersPaused: string;
  helpContacts: string;
  /** A search for food without a hit while there is no form to type one in. */
  nothingFound: string;
  /** Asked once more after "I am safe now", and its answer. */
  safeQuestion: string;
  safeYes: string;
  /** After that answer. */
  safeAgain: string;
  mealLabel: Record<Meal, string>;
  rangeLabel: Record<RangeDays, string>;
  foodSummary: (
    days: readonly { kcal: number; protein_g: number }[],
    target: { kcal: number; protein_g: number } | null,
  ) => string;
  trainingSummary: (today: { fitness: number; fatigue: number; form: number }, ratio: number | null) => string;
  readinessSummary: (scores: readonly number[], days: number) => string;
  activityLabel: Record<Activity, string>;
  rampText: typeof RAMP_TEXT;
  noLoad: string;
  consistencyTitle: string;
  streakCheckinsLabel: string;
  streakFoodLabel: string;
  streakTrainingLabel: string;
  streakSummary: (current: number, best: number, windowDays: number, capped?: boolean) => string;
  trainingDaysSummary: (activeDays: number, totalDays: number) => string;
  trainingDaysNote: string;
  reviewTitle: (hasMonthly: boolean) => string;
  reviewLast7Label: string;
  reviewPrev7Label: string;
  reviewLast30Label: string;
  reviewSummary: (window: ReviewWindow, previousLoad?: number, units?: UnitSystem) => string;
  plannedTitle: string;
  phaseLabel: Record<"base" | "build" | "peak" | "taper" | "recovery" | "maintenance", string>;
  sessionKindLabel: Record<"easy" | "tempo" | "intervals" | "long" | "strength" | "recovery" | "rest", string>;
  plannedSessionText: (session: { kind: "easy" | "tempo" | "intervals" | "long" | "strength" | "recovery" | "rest"; duration_min: number; target_rpe: number | null }) => string;
  plannedWeekNote: (phase: "base" | "build" | "peak" | "taper" | "recovery" | "maintenance", targetLoad: number, painReported: boolean, readiness: "green" | "amber" | "red" | null) => string;
  doneAsPlanned: string;
  plannedActivityLabel: string;
  plannedActivityChoose: string;
  plannedMinutesLabel: string;
  plannedRpeLabel: string;
  plannedRpeHint: (rpe: number) => string;
  plannedSave: string;
  plannedMinutesError: string;
  plannedActivityRequired: string;
  plannedDayChanged: string;
  plannedFiles: string;
  plannedCalendarFile: string;
  plannedWorkoutFile: string;
  briefTitle: Record<BriefMode, string>;
  briefSummary: (brief: DailyBrief) => string;
  coachFollowUps: Record<Agent, readonly string[]>;
  micronutrients: {
    title: string;
    intro: string;
    refLabel: string;
    limitLabel: string;
    foodLabel: string;
    limitAll: string;
    limitSupp: string;
    unavailable: string;
    names: Record<
      | "vitamin_d"
      | "vitamin_b12"
      | "vitamin_c"
      | "folate"
      | "iron"
      | "calcium"
      | "magnesium"
      | "zinc"
      | "potassium"
      | "fibre",
      string
    >;
    sources: Record<
      | "vitamin_d"
      | "vitamin_b12"
      | "vitamin_c"
      | "folate"
      | "iron"
      | "calcium"
      | "magnesium"
      | "zinc"
      | "potassium"
      | "fibre",
      string
    >;
  };
  goalTypes: Record<GoalType, string>;
  agents: Record<Agent, string>;
  races: {
    title: string;
    intro: string;
    disclaimer: string;
    searchLabel: string;
    searchPlaceholder: string;
    categoryLabel: string;
    regionLabel: string;
    all: string;
    categories: Record<RaceCategory, string>;
    regions: Record<RaceRegion, string>;
    typicalMonth: (month: string) => string;
    flagshipDistance: string;
    dateHint: (month: string) => string;
    taperHint: string;
    setAsGoal: string;
    officialSite: string;
    empty: string;
    linkFailed: string;
    back: string;
    browseLink: string;
    goalSaved: (title: string) => string;
  };
  tooManyAttempts: (seconds: number) => string;
  /** English leaves server error codes empty because it shows the server's own message. */
  errors: Record<SharedErrorCode, string>;
}

const deDays = (count: number) => `${formatNumber(count, "de")} ${count === 1 ? "Tag" : "Tage"}`;
const enDays = (count: number) => `${formatNumber(count, "en")} ${count === 1 ? "day" : "days"}`;
const mkDays = (count: number) => mkCount(count, "ден", "дена");

const en: SharedText = {
  checkinQuestions: CHECKIN_QUESTIONS,
  scaleOptionLabel,
  readinessText: READINESS_TEXT,
  readinessNote: READINESS_NOTE,
  newBaseline: NEW_BASELINE_NOTE,
  painNote: PAIN_NOTE,
  painLabel: PAIN_LABEL,
  limitingText,
  sleepHoursError: SLEEP_HOURS_ERROR,
  energyGoalText: ENERGY_GOAL_TEXT,
  macroLabels: { protein_g: "Protein", carbs_g: "Carbs", fat_g: "Fat" },
  brokenTitle: "This page could not be shown",
  brokenText: "Something went wrong here. What you have saved is not affected.",
  noTargets: NO_TARGETS_TEXT,
  targetReasons: (reasons) => targetReasons(reasons, TARGET_REASON_TEXT, "en", TRAINING_BEYOND_USUAL_TEXT),
  dailyMovement: DAILY_MOVEMENT_TEXT,
  start: START_TEXT,
  health: HEALTH_TEXT.en,
  importText,
  syncText,
  dataKindLabel: DATA_KIND_LABEL,
  connectionStatusLabel: CONNECTION_STATUS_LABEL,
  unavailableReason: UNAVAILABLE_REASON,
  runText,
  autoSyncText,
  weightEmpty: WEIGHT_EMPTY_TEXT,
  weightInputError: WEIGHT_INPUT_ERROR,
  trendChangeText,
  unitsLabel: "Units",
  unitSystemLabels: { metric: "Metric (kg, km)", imperial: "Imperial (lb, mi)" },
  unitsNote: "Display units (entries stay metric).",
  weightSourceLabel: WEIGHT_SOURCE_LABEL,
  offAttribution: OFF_ATTRIBUTION,
  allNumbers: ALL_NUMBERS,
  numbersPaused: "Some numbers are not shown for now. Everything you log is kept.",
  helpContacts: "Help and contacts",
  nothingFound: "Nothing found. Try other words.",
  safeQuestion: "Are you really safe now? You can leave this open for as long as you need.",
  safeYes: "Yes, I am safe",
  safeAgain: "Thank you for telling me. I am glad you are safe. Take all the time you need; I am here.",
  mealLabel: MEAL_LABEL,
  rangeLabel: { 28: "4 weeks", 90: "3 months", 365: "1 year" },
  foodSummary,
  trainingSummary,
  readinessSummary,
  activityLabel: ACTIVITY_LABEL,
  rampText: RAMP_TEXT,
  noLoad: NO_LOAD_TEXT,
  consistencyTitle: "Consistency & milestones",
  streakCheckinsLabel: "Check-ins",
  streakFoodLabel: "Food logging",
  streakTrainingLabel: "Training load",
  streakSummary: (current, best, windowDays, capped = false) => {
    const scope = capped ? ` (last ${CHECKIN_RANGE_DAYS} days)` : "";
    if (best === 0) return `No days logged in this period yet.${scope}`;
    const reached = reachedMilestones(best);
    const highest = reached[reached.length - 1];
    const next = nextMilestone(best, windowDays);
    const parts = [`${enDays(current)} in a row`, `best in this period: ${enDays(best)}`];
    if (highest !== undefined) parts.push(`${enDays(highest)} reached`);
    if (next !== null) parts.push(`next: ${enDays(next)}`);
    return `${parts.join(" · ")}${scope}`;
  },
  trainingDaysSummary: (activeDays, totalDays) =>
    `${formatNumber(activeDays, "en")} of ${enDays(totalDays)} with training load`,
  trainingDaysNote: "Walking, alpine skiing and yoga carry no training load here; rest days are part of training.",
  reviewTitle: (hasMonthly) => (hasMonthly ? "Weekly & monthly review" : "Weekly review"),
  reviewLast7Label: "Last 7 days",
  reviewPrev7Label: "Previous 7 days",
  reviewLast30Label: "Last 30 days",
  reviewSummary: (window, previousLoad, units = "metric") => {
    if (window.isEmpty) return "No entries in this window yet.";
    const parts: string[] = [];
    if (window.trainingLoadDays > 0 || window.totalLoad > 0) {
      let loadPart = `${enDays(window.trainingLoadDays)} with load (${formatNumber(window.totalLoad, "en")})`;
      if (previousLoad !== undefined && (window.totalLoad > 0 || previousLoad > 0)) {
        const diff = window.totalLoad - previousLoad;
        const sign = diff > 0 ? "+" : "";
        loadPart += `, prev. ${formatNumber(previousLoad, "en")} (${sign}${formatNumber(diff, "en")})`;
      }
      parts.push(loadPart);
    }
    if (window.checkinCount > 0 && window.avgReadiness !== null) {
      const checkins = `${formatNumber(window.checkinCount, "en")} ${window.checkinCount === 1 ? "check-in" : "check-ins"}`;
      parts.push(`${checkins} (avg readiness ${window.avgReadiness})`);
    }
    if (window.foodDays > 0 && window.avgKcal !== null && window.avgProteinG !== null) {
      parts.push(
        `${enDays(window.foodDays)} logged (avg ${formatNumber(window.avgKcal, "en")} kcal, ${window.avgProteinG} g protein)`,
      );
    }
    const weightChange = trendChangeText(window.trend, units);
    if (weightChange !== null) parts.push(weightChange);
    return parts.join(" · ");
  },
  plannedTitle: "Today's planned session",
  goalTypes: {
    lose_weight: "Lose weight",
    gain_weight: "Gain weight",
    maintain_weight: "Maintain weight",
    recomposition: "Recomposition",
    endurance_event: "Endurance event",
    mountain_sport: "Mountain sport",
    strength: "Strength",
    general_fitness: "General fitness",
  },
  agents: {
    head_coach: "Head Coach",
    nutrition: "Nutrition",
    training: "Training",
    recovery: "Recovery",
    progress: "Progress",
    motivation: "Motivation",
  },
  tooManyAttempts: (seconds: number) => `Too many attempts. Try again in ${waitText(seconds, "en")}.`,
  errors: {
    conflict: "",
    red_flag_changed: "",
    validation_failed: "",
    target_not_below_weight: "",
    target_not_above_weight: "",
    fit_unreadable: "",
    fit_no_activity: "",
    not_found: "",
    payload_too_large: "",
    forbidden: "",
    invalid_password: "",
    consent_required: "",
    consent_text_outdated: "",
    registration_closed: "",
    email_not_verified: "",
    invalid_code: "",
    too_many_attempts: "",
    mfa_expired: "",
    mfa_already_enabled: "",
    mfa_not_enabled: "",
    backup_email_same: "",
    email_same: "",
    email_changed_recently: "",
    workout_synced: "",
    goal_not_active: "",
    recovery_needs_account_address: "",
    provider_error: "",
    reconnect_required: "",
    export_running: "",
    export_unavailable: "",
    recognition_busy: "",
    recognition_unavailable: "",
    photo_quota_exceeded: "",
    server_outdated: "",
    network: "The server cannot be reached. Check your connection and try again.",
    unknown: "Something went wrong. Please try again.",
  },
  phaseLabel: {
    base: "Base",
    build: "Build",
    peak: "Peak",
    taper: "Taper",
    recovery: "Recovery week",
    maintenance: "Maintenance",
  },
  sessionKindLabel: {
    easy: "Easy session",
    tempo: "Tempo session",
    intervals: "Intervals",
    long: "Long session",
    strength: "Strength training",
    recovery: "Easy recovery",
    rest: "Rest day",
  },
  plannedSessionText: (session) => {
    const label = en.sessionKindLabel[session.kind];
    if (session.kind === "rest") return label;
    const rpe = session.target_rpe !== null ? ` · effort ${formatNumber(session.target_rpe, "en")}/10` : "";
    return `${label} · ${session.duration_min} min${rpe}`;
  },
  plannedWeekNote: (phase, targetLoad, painReported, readiness) => {
    const base = `${en.phaseLabel[phase]} · week load ${formatNumber(Math.round(targetLoad), "en")}`;
    if (painReported) return `${base} · rested due to pain`;
    if (readiness === "red") return `${base} · rested due to red readiness`;
    if (readiness === "amber") return `${base} · eased due to amber readiness`;
    return base;
  },
  doneAsPlanned: "Done as planned",
  plannedActivityLabel: "Activity",
  plannedActivityChoose: "Choose activity",
  plannedMinutesLabel: "Minutes",
  plannedRpeLabel: "Effort (optional, 1–10)",
  plannedRpeHint: (rpe) => `Planned RPE: ${rpe}. Leave blank so watch heart rate takes priority.`,
  plannedSave: "Save workout",
  plannedMinutesError: "Enter minutes between 1 and 1440.",
  plannedActivityRequired: "Choose an activity first.",
  plannedDayChanged: "Today changed — refreshed your plan.",
  plannedFiles: "Download the plan",
  plannedCalendarFile: "Week as calendar (.ics)",
  plannedWorkoutFile: "Today as cycling workout (.zwo)",
  briefTitle: { morning: "Morning brief", evening: "Evening wrap-up" },
  briefSummary: (brief) =>
    brief.parts
      .map((part) => {
        if (part.type === "readiness") return `Readiness ${part.score}`;
        if (part.type === "checkin_prompt") return "Check-in ready";
        if (part.type === "planned") {
          const label = en.sessionKindLabel[part.kind];
          return part.kind === "rest" ? label : `${label} (${part.durationMin} min)`;
        }
        if (part.type === "workouts") {
          return `${part.count} ${part.count === 1 ? "workout" : "workouts"} (${part.totalMin} min)`;
        }
        return `${formatNumber(part.eaten, "en")} / ${formatNumber(part.target, "en")} kcal`;
      })
      .join(" · "),
  coachFollowUps: {
    head_coach: ["What is my plan this week?", "How is my progress?"],
    nutrition: ["What should I eat after training?", "How does my training week look?"],
    training: ["Adjust for today's readiness", "What should I eat after this?"],
    recovery: ["What is my plan this week?", "Easy day or rest?"],
    progress: ["What is my plan this week?", "Any food focus?"],
    motivation: ["What is my plan this week?", "One small step today?"],
  },
  micronutrients: {
    title: "Vitamins & minerals reference (D-A-CH)",
    intro:
      "Daily reference intakes for adults (19–65) — food first, not measured intake or a diagnosis. " +
      "Female iron assumes before menopause. Open Food Facts products do not include these values.",
    refLabel: "Reference",
    limitLabel: "Upper limit",
    foodLabel: "Food sources",
    limitAll: "all sources",
    limitSupp: "supplements only",
    unavailable: "Complete onboarding to see sex-specific reference values.",
    names: {
      vitamin_d: "Vitamin D",
      vitamin_b12: "Vitamin B12",
      vitamin_c: "Vitamin C",
      folate: "Folate",
      iron: "Iron",
      calcium: "Calcium",
      magnesium: "Magnesium",
      zinc: "Zinc",
      potassium: "Potassium",
      fibre: "Fibre",
    },
    sources: {
      vitamin_d: "fatty fish (salmon, herring, mackerel), eggs, sunlight on skin",
      vitamin_b12: "meat, fish, dairy, eggs, fortified plant drinks (vegans)",
      vitamin_c: "peppers, citrus fruit, kiwi, broccoli, berries",
      folate: "leafy greens, legumes, whole grains, asparagus",
      iron: "red meat, legumes, whole grains, seeds (pair with vitamin C)",
      calcium: "dairy, calcium-rich mineral water, fortified plant drinks, kale",
      magnesium: "nuts and seeds, whole grains, legumes, dark chocolate",
      zinc: "meat, seafood, legumes, seeds, whole grains",
      potassium: "potatoes, bananas, legumes, vegetables",
      fibre: "whole grains, legumes, vegetables, fruit, nuts",
    },
  },
  races: {
    title: "Worldwide races",
    intro: "Browse marathons, half marathons, trail ultras and triathlons worldwide, then set one as an endurance goal.",
    disclaimer:
      "Independent catalogue with no affiliation or endorsement by event organisers (including IRONMAN® / 70.3®). " +
      "Distances for multi-distance festivals show the flagship course. Confirm official dates, rules and routes on the event website.",
    searchLabel: "Search races",
    searchPlaceholder: "City, country or race name",
    categoryLabel: "Event type",
    regionLabel: "Region",
    all: "All",
    categories: {
      marathon: "Marathon",
      half_marathon: "Half marathon",
      trail: "Trail & ultra",
      ironman: "Full-distance (226 km)",
      half_ironman: "Half-distance (113 km)",
      triathlon: "Olympic triathlon",
    } satisfies Record<RaceCategory, string>,
    regions: {
      europe: "Europe",
      north_america: "North America",
      asia_pacific: "Asia-Pacific",
      other: "Africa & Americas",
    } satisfies Record<RaceRegion, string>,
    typicalMonth: (month: string) => `Typical month: ${month}`,
    flagshipDistance: "Flagship distance",
    dateHint: (month: string) => `Usually in ${month}. Enter the official race date from the event website.`,
    taperHint: "Make this your main goal if you want the weekly plan to build a race taper toward it.",
    setAsGoal: "Set as goal",
    officialSite: "Official site",
    empty: "No races match these filters.",
    linkFailed: "Could not open the official website.",
    back: "Back",
    browseLink: "Browse races",
    goalSaved: (title: string) => `Added "${title}" as a goal.`,
  },
};

const MK_FACTORS: Record<string, string> = {
  sleep: "сонот",
  soreness: "болните мускули",
  mood: "расположението",
  hrv: "варијабилноста на срцевиот ритам",
  resting_hr: "пулсот во мирување",
  training_load: "неодамнешното тренажно оптоварување",
  pain: "болката",
};

const mkNumber = (value: number, digits?: number) => formatNumber(value, "mk", digits);
const mkShortDate = (day: string) => formatDate(day, "mk", "short");

const MK_DAILY_MOVEMENT: typeof DAILY_MOVEMENT_TEXT = {
  mostly_sitting: { label: "Главно седење", example: "На пример канцеларија или возење" },
  partly_on_feet: {
    label: "Дел од денот на нозе",
    example: "Седење со повремено одење и стоење, на пример како студент или во лабораторија",
  },
  mostly_on_feet: {
    label: "Поголемиот дел од денот на нозе",
    example: "На пример продавница, ресторан или работилница",
  },
  physical_work: { label: "Физичка работа", example: "На пример градилиште, земјоделство или шумарство" },
};

const MK_START: typeof START_TEXT = {
  step: (n, of) => `Чекор ${n} од ${of}`,
  back: "Назад",
  skip: "Прескокни го чекорот",
  goOn: "Продолжи",
  movementTitle: "Твојот обичен ден",
  movementText:
    "Колку се движиш надвор од тренинзите влијае на тоа колку енергија ти треба. Тука се бројат пешачењето " +
    "и обврските, а и патот до работа, освен ако го внесуваш како тренинг. Тренинзите се додаваат посебно.",
  movementQuestion: "Што најмногу одговара на твојот обичен ден?",
  movementSkip:
    "Можеш да одговориш и подоцна во профилот. Дотогаш твоите цели користат претпазлива, ниска вредност; " +
    "секој одговор дава повисока цел.",
  dailyMovement: "Обичен ден без тренинзите",
  notAnswered: "Сè уште без одговор",
  sayMovement: "Кажи колку се движиш во обичен ден",
  goalTitle: "Твојата главна цел",
  goalText:
    "Според оваа цел се одредуваат твоите дневни цели и советите од тренерот. Подоцна можеш да ја смениш или да " +
    "додадеш други.",
  firstTitle: "Прво: како си денес?",
  firstText:
    "Три кратки прашања за сонот, мускулите и расположението. Одговорите ја покажуваат твојата подготвеност за денес.",
  firstButton: "Започни ја проверката",
};

const mkMovementReason = (choice: DailyMovement) =>
  `Го вклучува твојот обичен ден без тренинзите: ${MK_DAILY_MOVEMENT[choice].label.toLowerCase()}.`;

const MK_TRAINING_BEYOND_USUAL: ReasonText = (kcal, minutes) =>
  `Денес се внесени ${minutes} мин тренинг. Целта вклучува околу ${kcal} ккал за делот над твојот вообичаен тренинг-ден, ` +
  "бидејќи измерениот внес и тежината веќе го одразуваат вообичаениот тренинг.";

const MK_TARGET_REASON: TargetReasonTexts = {
  training_planned: (kcal, minutes) =>
    `Денес сè уште нема внесен тренинг: целта вклучува околу ${kcal} ккал за тренинг, проценети според времето ` +
    `што го имаш (просечно ${minutes} мин дневно). Внесен тренинг со повеќе енергија ја заменува оваа проценка.`,
  training_plan_done: () =>
    "Во шесте дена пред денес веќе тренираше онолку денови колку што планираш за една недела, па денес не се " +
    "додава ништо за тренинг додека не внесеш нов.",
  training_logged: (kcal, minutes) =>
    `Вклучува околу ${kcal} ккал за ${minutes} мин тренинг внесен денес. Ова е претпазлива проценка, па ` +
    "може да се разликува од она што го покажува часовникот.",
  training_below_plan: (kcal, minutes) =>
    `Денес се внесени ${minutes} мин тренинг. Тоа е помалку енергија од планираната проценка, па целта ја ` +
    `задржува проценката од околу ${kcal} ккал за тренинг.`,
  walking_included: () => "Пешачењето е дел од секојдневното движење, кое целта веќе го вклучува.",
  movement_assumed: () =>
    "Сè уште нема одговор колку се движиш во обичен ден. Дотогаш твоите цели користат претпазлива, ниска " +
    "вредност; секој одговор дава повисока цел.",
  movement_mostly_sitting: () => mkMovementReason("mostly_sitting"),
  movement_partly_on_feet: () => mkMovementReason("partly_on_feet"),
  movement_mostly_on_feet: () => mkMovementReason("mostly_on_feet"),
  movement_physical_work: () => mkMovementReason("physical_work"),
  same_workout: () => "Два записа изгледаат како ист тренинг, па тој се смета само еднаш.",
  workout_kcal_capped: () => "Калориите пријавени за еден тренинг се нереално високи, па затоа се ограничени.",
  maintenance_capped: () => "Потрошените калории за денес се ограничени на највисоката реална вредност за еден ден.",
  safe_minimum: () => "Целта се задржува на безбеден минимум и никогаш не паѓа под него.",
  rate_capped: () => "Брзината на промена на тежината е ограничена заради безбедност.",
  no_weight_loss_now: () =>
    "За време на бременост и во месеците по породување ништо не се одзема за слабеење. Дополнителната енергија за бременост " +
    "или доење не е вклучена: прашај го твојот лекар или бабица колку ти треба.",
  measured_maintenance: () => "Според измерениот внес и трендот на тежината.",
};

const mk: SharedText = {
  checkinQuestions: [
    { key: "sleep_quality", question: "Како спиеше?", low: "Многу лошо", high: "Одлично" },
    { key: "soreness", question: "Како ги чувствуваш мускулите?", low: "Многу болни", high: "Свежи" },
    { key: "mood", question: "Како се чувствуваш?", low: "Многу лошо", high: "Одлично" },
  ],
  scaleOptionLabel: (value, question) => {
    const end = value === 1 ? ` (${question.low})` : value === 5 ? ` (${question.high})` : "";
    return `${value} од 5${end}`;
  },
  readinessText: {
    green: "Може да тренираш според планот.",
    amber: "Размисли за полесен тренинг денес.",
    red: "Размисли за одмор или лесно закрепнување денес.",
  },
  readinessNote: "Насока за тренингот според твоите одговори, не медицински совет.",
  newBaseline: {
    hrv_ms:
      "Варијабилноста на срцевиот ритам сега доаѓа од друг извор. Повторно ќе влијае на подготвеноста по 7 проверки.",
    resting_hr:
      "Пулсот во мирување сега доаѓа од друг извор. Повторно ќе влијае на подготвеноста по 3 проверки.",
  },
  painNote:
    "Кажа дека имаш болка. Ако не поминува, оди на лекар или физиотерапевт. Ако болката е силна " +
    "или ненадејна, или имаш болка во градите, веднаш побарај медицинска помош.",
  painLabel: "Денес имам болка (не обичната болка во мускулите по тренинг)",
  limitingText: (factors) =>
    factors.length === 0 ? null : `Ја намалуваат: ${factors.map((f) => MK_FACTORS[f] ?? f).join(", ")}.`,
  sleepHoursError: "Внеси од 0 до 16 часа.",
  energyGoalText: { lose: "Слабеење", maintain: "Одржување на тежината", gain: "Зголемување на тежината" },
  macroLabels: { protein_g: "Протеини", carbs_g: "Јаглехидрати", fat_g: "Масти" },
  brokenTitle: "Оваа страница не може да се прикаже",
  brokenText: "Нешто тргна наопаку тука. Она што го имаш зачувано не е засегнато.",
  noTargets: "Пополни го профилот за да ги видиш денешните цели за калории и макронутриенти.",
  targetReasons: (reasons) => targetReasons(reasons, MK_TARGET_REASON, "mk", MK_TRAINING_BEYOND_USUAL),
  dailyMovement: MK_DAILY_MOVEMENT,
  start: MK_START,
  health: HEALTH_TEXT.mk,
  importText: (result) => {
    const added =
      mkPlural(result.created) === "one"
        ? `${result.created} нов тренинг`
        : `${result.created} нови тренинзи`;
    const parts = [added];
    if (result.updated) parts.push(mkCount(result.updated, "ажуриран", "ажурирани"));
    if (result.skipped)
      parts.push(
        mkPlural(result.skipped) === "one"
          ? `${result.skipped} прескокнат (претходно избришан)`
          : `${result.skipped} прескокнати (претходно избришани)`,
      );
    return parts.join(", ");
  },
  syncText: (result, what) => {
    if (!result.synced) return "Синхронизирано пред помалку од 10 минути, обиди се подоцна";
    const withMissing = (text: string) =>
      result.missing?.length ? `${text}. Сонот и закрепнувањето не стигнаа; обиди се подоцна` : text;
    if (!result.created && !result.updated)
      return withMissing({ weight: "Нема нови мерења", workout: "Нема нови тренинзи", entry: "Нема нови записи" }[what]);
    const one = mkPlural(result.created) === "one";
    const words = {
      weight: ["ново мерење", "нови мерења"],
      workout: ["нов тренинг", "нови тренинзи"],
      entry: ["нов запис", "нови записи"],
    }[what];
    const added = `${result.created} ${one ? words[0] : words[1]}`;
    return withMissing(result.updated ? `${added}, ${mkCount(result.updated, "ажурирано", "ажурирани")}` : added);
  },
  dataKindLabel: { weights: "Тежина", workouts: "Тренинзи", recovery: "Сон и закрепнување" },
  connectionStatusLabel: {
    not_connected: "Не е поврзано",
    connected: "Поврзано",
    error: "Последната синхронизација не успеа",
    needs_reauth: "Најави се повторно",
  },
  unavailableReason: {
    garmin:
      "Garmin мора да ја одобри оваа апликација пред да може да се поврзат сметки. Дотогаш користи ја " +
      "здравствената апликација на телефонот или прикачи датотеки од часовникот (.fit).",
    strava:
      "Условите на Strava API забрануваат нејзините податоци да се користат со вештачка интелигенција, " +
      "што го вклучува и твојот тренер. Тренинзите од Strava стигнуваат преку здравствената апликација " +
      "на телефонот или датотеки од часовникот.",
    oura:
      "Условите на Oura API дозволуваат нејзините податоци со модел на вештачка интелигенција само преку " +
      "сопствениот AI-сервер на Oura и може да наплатуваат пристап. Тренинзите снимени со Oura " +
      "стигнуваат преку здравствената апликација на телефонот.",
  },
  runText: (run) => {
    const how = { connect: "При поврзување", manual: "Синхронизирај сега", auto: "Автоматски" }[run.trigger];
    if (run.outcome === "reauth") return `${how} · одбиено: најави се повторно`;
    if (run.outcome === "failed") {
      const reasons: Record<string, string> = {
        provider_error: "сервисот не одговори како што се очекува",
        recovery_failed: "сонот и закрепнувањето не стигнаа, другото стигна",
        reconnect_required: "сервисот ја одби врската",
        consent_required: "недостасува согласноста за здравствени податоци",
      };
      return `${how} · не успеа: ${reasons[run.error_code ?? ""] ?? "грешка кај нас"}`;
    }
    const created = mkPlural(run.created) === "one" ? `${run.created} нов` : `${run.created} нови`;
    return `${how} · ${created}, ${mkCount(run.updated, "ажуриран", "ажурирани")}, ${mkCount(
      run.skipped,
      "прескокнат",
      "прескокнати",
    )}`;
  },
  autoSyncText: ({ every_hours: hours, active_days: days }) =>
    `Се синхронизира само, приближно ${hours === 1 ? "на секој час" : `на секои ${mkCount(hours, "час", "часа")}`}, ` +
    `ако си го користел(а) Buddy Coach во последните ${days} дена.`,
  weightEmpty:
    "Внеси ја тежината или поврзи паметна вага: преку Apple Health или Health Connect на телефонот, или преку " +
    "сметка во „Поврзувања“ на веб-страницата.",
  weightInputError: "Внеси тежина помеѓу 30 и 300 кг.",
  trendChangeText: (trend, units = "metric") => {
    if (trend.length < 2) return null;
    const first = trend[0]!;
    const last = trend[trend.length - 1]!;
    const change =
      Math.round((displayWeight(last.weight_kg, units) - displayWeight(first.weight_kg, units)) * 10) / 10;
    if (change === 0) return `Стабилно од ${mkShortDate(first.day)}`;
    const sign = change > 0 ? "+" : "−";
    return `${sign}${mkNumber(Math.abs(change), 1)} ${weightUnitLabel(units, "mk")} од ${mkShortDate(first.day)}`;
  },
  unitsLabel: "Единици",
  unitSystemLabels: { metric: "Метрички (кг, км)", imperial: "Империјални (lb, mi)" },
  unitsNote: "Единици за приказ (внесовите остануваат метрички).",
  weightSourceLabel: {
    manual: "Внесено",
    apple_health: "Apple Health",
    health_connect: "Health Connect",
    withings: "Withings",
  },
  offAttribution: "Податоци за храна од Open Food Facts (ODbL).",
  allNumbers:
    "Во итен случај: 112 или 194 (Северна Македонија) или 144 (Швајцарија). " +
    "За разговор во секое време: 143 (Швајцарија).",
  numbersPaused: "Некои бројки засега не се прикажуваат. Сè што внесуваш останува зачувано.",
  helpContacts: "Помош и контакти",
  nothingFound: "Ништо не е најдено. Пробај со други зборови.",
  safeQuestion: "Дали навистина си на безбедно? Можеш да го оставиш ова отворено колку што ти треба.",
  safeYes: "Да, на безбедно сум",
  safeAgain: "Ти благодарам што ми кажа. Мило ми е што си на безбедно. Земи си време колку што ти треба; тука сум.",
  mealLabel: { breakfast: "Појадок", lunch: "Ручек", dinner: "Вечера", snack: "Ужина" },
  rangeLabel: { 28: "4 недели", 90: "3 месеци", 365: "1 година" },
  foodSummary: (days, target) => {
    const goal = target ? ` (денешна цел: ${mkNumber(target.kcal)} ккал, ${target.protein_g} г протеини)` : "";
    return `Внесено за ${mkCount(days.length, "ден", "дена")} · просечно ${mkNumber(
      average(days.map((d) => d.kcal)) ?? 0,
    )} ккал и ${average(days.map((d) => d.protein_g))} г протеини${goal}`;
  },
  trainingSummary: (today, ratio) => {
    const load = ratio !== null ? ` · сооднос на оптоварување ${mkNumber(ratio)}` : "";
    return `Кондиција ${mkNumber(today.fitness)} · замор ${mkNumber(today.fatigue)} · форма ${mkNumber(
      today.form,
    )}${load}`;
  },
  readinessSummary: (scores, days) => {
    const recent = days > CHECKIN_RANGE_DAYS ? ` (последните ${CHECKIN_RANGE_DAYS} дена)` : "";
    return `${mkCount(scores.length, "проверка", "проверки")} · просечно ${average(scores)} од 100${recent}`;
  },
  activityLabel: {
    running: "Трчање",
    trail_running: "Планинско трчање",
    cycling: "Велосипедизам",
    indoor_cycling: "Велосипед во затворено",
    swimming: "Пливање",
    walking: "Пешачење",
    hiking: "Планинарење",
    ski_touring: "Ски-туринг",
    cross_country_skiing: "Нордиско скијање",
    alpine_skiing: "Алпско скијање",
    rowing: "Веслање",
    strength: "Тренинг за сила",
    hiit: "HIIT",
    climbing: "Спортско качување",
    yoga: "Јога",
    team_sport: "Екипен спорт",
    other: "Друго",
  },
  rampText: {
    ok: (load, max) =>
      `Оптоварувањето оваа недела е ${mkNumber(load)}, безбеден чекор нагоре од минатата недела (до ${mkNumber(max)}).`,
    too_steep: (load, max) =>
      `Оптоварувањето оваа недела е ${mkNumber(load)} и расте побрзо од безбедното (до ${mkNumber(max)}). Планирај полесен ден.`,
    first_ok: (load) =>
      `Оптоварувањето оваа недела е ${mkNumber(load)}. Минатата недела нема оптоварување за споредба.`,
    first_too_steep: (load, max) =>
      `Оптоварувањето оваа недела е ${mkNumber(load)}, многу по недела без тренинг (до ${mkNumber(max)}). Планирај полесен ден.`,
  },
  noLoad: "Оваа недела сè уште нема тренажно оптоварување.",
  consistencyTitle: "Доследност и пресвртници",
  streakCheckinsLabel: "Проверки",
  streakFoodLabel: "Дневник на храна",
  streakTrainingLabel: "Оптоварување од тренинг",
  streakSummary: (current, best, windowDays, capped = false) => {
    const scope = capped ? ` (последните ${CHECKIN_RANGE_DAYS} дена)` : "";
    if (best === 0) return `Сè уште нема внесени денови во овој период.${scope}`;
    const reached = reachedMilestones(best);
    const highest = reached[reached.length - 1];
    const next = nextMilestone(best, windowDays);
    const parts = [`${mkDays(current)} по ред`, `најдобро во овој период: ${mkDays(best)}`];
    if (highest !== undefined) parts.push(`достигнати ${mkDays(highest)}`);
    if (next !== null) parts.push(`следно: ${mkDays(next)}`);
    return `${parts.join(" · ")}${scope}`;
  },
  trainingDaysSummary: (activeDays, totalDays) =>
    `${mkNumber(activeDays)} од ${mkDays(totalDays)} со оптоварување`,
  trainingDaysNote: "Пешачењето, алпското скијање и јогата не носат оптоварување тука; деновите за одмор се дел од тренингот.",
  reviewTitle: (hasMonthly) => (hasMonthly ? "Неделен и месечен преглед" : "Неделен преглед"),
  reviewLast7Label: "Последните 7 дена",
  reviewPrev7Label: "Претходните 7 дена",
  reviewLast30Label: "Последните 30 дена",
  reviewSummary: (window, previousLoad, units = "metric") => {
    if (window.isEmpty) return "Сè уште нема записи во овој период.";
    const parts: string[] = [];
    if (window.trainingLoadDays > 0 || window.totalLoad > 0) {
      let loadPart = `${mkDays(window.trainingLoadDays)} со оптоварување (${mkNumber(window.totalLoad)})`;
      if (previousLoad !== undefined && (window.totalLoad > 0 || previousLoad > 0)) {
        const diff = window.totalLoad - previousLoad;
        const sign = diff > 0 ? "+" : "";
        loadPart += `, претх. ${mkNumber(previousLoad)} (${sign}${mkNumber(diff)})`;
      }
      parts.push(loadPart);
    }
    if (window.checkinCount > 0 && window.avgReadiness !== null) {
      parts.push(`${mkCount(window.checkinCount, "проверка", "проверки")} (просек ${window.avgReadiness})`);
    }
    if (window.foodDays > 0 && window.avgKcal !== null && window.avgProteinG !== null) {
      parts.push(
        `внесено ${mkDays(window.foodDays)} (просек ${mkNumber(window.avgKcal)} ккал, ${window.avgProteinG} г протеини)`,
      );
    }
    const weightChange = mk.trendChangeText(window.trend, units);
    if (weightChange !== null) parts.push(weightChange);
    return parts.join(" · ");
  },
  plannedTitle: "Планиран тренинг за денес",
  goalTypes: {
    lose_weight: "Слабеење",
    gain_weight: "Зголемување на тежината",
    maintain_weight: "Одржување на тежината",
    recomposition: "Рекомпозиција на телото",
    endurance_event: "Издржливост (трка)",
    mountain_sport: "Планински спорт",
    strength: "Сила",
    general_fitness: "Општа кондиција",
  },
  agents: {
    head_coach: "Главен тренер",
    nutrition: "Исхрана",
    training: "Тренинг",
    recovery: "Закрепнување",
    progress: "Напредок",
    motivation: "Мотивација",
  },
  tooManyAttempts: (seconds) => `Премногу обиди. Обиди се повторно за ${waitText(seconds, "mk")}.`,
  errors: {
    conflict: "Ова веќе постои, на пример сметка со оваа е-пошта.",
    red_flag_changed: "Ова предупредување е променето. Отвори го разговорот повторно.",
    validation_failed: "Некои податоци не се точни. Провери ги и обиди се повторно.",
    target_not_below_weight: "За слабеење, целната тежина мора да е под сегашната.",
    target_not_above_weight: "За зголемување на тежината, целната тежина мора да е над сегашната.",
    fit_unreadable:
      "Датотеката не може да се прочита: не е FIT, GPX или TCX датотека или е оштетена. Извези ја повторно од часовникот.",
    fit_no_activity: "Во датотеката нема активност. Прикачи датотека од снимен тренинг.",
    not_found: "Не е пронајдено.",
    payload_too_large: "Датотеката е преголема.",
    forbidden: "Немаш дозвола за ова.",
    invalid_password: "Лозинката не е точна.",
    consent_required: "За ова е потребна твоја согласност.",
    consent_text_outdated:
      "Текстот на оваа согласност е променет. Ажурирај ја апликацијата или вчитај ја страницата повторно, па прочитај го повторно. " +
      "Ништо не е зачувано.",
    registration_closed: "Овој сервер моментално не прима нови сметки.",
    email_not_verified: "Твојата е-пошта уште не е потврдена. Внеси го кодот од пораката.",
    invalid_code: "Кодот не е точен или истекол. Побарај нов.",
    too_many_attempts: "Премногу обиди. Почекај неколку минути и обиди се повторно.",
    mfa_expired: "Ова траеше предолго. Почни одново.",
    mfa_already_enabled: "Најавата во два чекора е веќе вклучена.",
    mfa_not_enabled: "Најавата во два чекора е исклучена.",
    backup_email_same: "Резервната адреса мора да се разликува од адресата на сметката.",
    email_same: "Ова веќе е адресата на сметката.",
    email_changed_recently: "Адресата е сменета пред помалку од 7 дена.",
    workout_synced:
      "Тренинг од часовник или апликација не може да се менува: следната синхронизација би ја вратила промената.",
    goal_not_active: "Најпрвин врати ја целта меѓу активните, па потоа измени ја.",
    recovery_needs_account_address:
      "Побарај код на адресата на сметката: со кодот од резервната адреса не може да почне обнова.",
    provider_error: "Поврзаната услуга не одговори како што треба. Обиди се подоцна.",
    reconnect_required: "Поврзи ја сметката повторно.",
    export_running: "Претходното преземање сè уште трае. Почекај да заврши.",
    export_unavailable: "Во моментов има премногу преземања. Обиди се повторно за неколку минути.",
    recognition_busy:
      "Веќе се препознава една фотографија (откажаната можеби сè уште завршува). Обиди се повторно за една минута.",
    recognition_unavailable:
      "Препознавањето храна е зафатено во моментов. Обиди се повторно за една минута.",
    photo_quota_exceeded:
      "Го достигна ограничувањето за фотографии (дневното за овој вид или вкупното за сметката). Избриши некои или обиди се повторно утре.",
    server_outdated:
      "Ова бара понова верзија на серверот. Рестартирај го API-то со најновиот код (docs/running.md).",
    network: "Серверот не е достапен. Провери ја врската и обиди се повторно.",
    unknown: "Нешто тргна наопаку. Обиди се повторно.",
  },
  phaseLabel: {
    base: "Основа",
    build: "Изградба",
    peak: "Врв",
    taper: "Намалување пред настан",
    recovery: "Недела за закрепнување",
    maintenance: "Одржување",
  },
  sessionKindLabel: {
    easy: "Лесен тренинг",
    tempo: "Темпо тренинг",
    intervals: "Интервали",
    long: "Долг тренинг",
    strength: "Тренинг за сила",
    recovery: "Лесно закрепнување",
    rest: "Ден за одмор",
  },
  plannedSessionText: (session) => {
    const label = mk.sessionKindLabel[session.kind];
    if (session.kind === "rest") return label;
    const rpe = session.target_rpe !== null ? ` · напор ${mkNumber(session.target_rpe)}/10` : "";
    return `${label} · ${session.duration_min} мин${rpe}`;
  },
  plannedWeekNote: (phase, targetLoad, painReported, readiness) => {
    const base = `${mk.phaseLabel[phase]} · неделно оптоварување ${mkNumber(Math.round(targetLoad))}`;
    if (painReported) return `${base} · одмор поради болка`;
    if (readiness === "red") return `${base} · одмор поради црвена подготвеност`;
    if (readiness === "amber") return `${base} · олеснето поради жолта подготвеност`;
    return base;
  },
  doneAsPlanned: "Завршено според план",
  plannedActivityLabel: "Активност",
  plannedActivityChoose: "Избери активност",
  plannedMinutesLabel: "Минути",
  plannedRpeLabel: "Напор (опционално, 1–10)",
  plannedRpeHint: (rpe) => `Планиран RPE: ${rpe}. Остави празно за да важи пулсот од часовникот.`,
  plannedSave: "Зачувај тренинг",
  plannedMinutesError: "Внеси минути помеѓу 1 и 1440.",
  plannedActivityRequired: "Прво избери активност.",
  plannedDayChanged: "Денот се смени — планот е освежен.",
  plannedFiles: "Преземи го планот",
  plannedCalendarFile: "Неделата како календар (.ics)",
  plannedWorkoutFile: "Денес како велосипедски тренинг (.zwo)",
  briefTitle: { morning: "Утрински преглед", evening: "Вечерен преглед" },
  briefSummary: (brief) =>
    brief.parts
      .map((part) => {
        if (part.type === "readiness") return `Подготвеност ${part.score}`;
        if (part.type === "checkin_prompt") return "Проверката е спремна";
        if (part.type === "planned") {
          const label = mk.sessionKindLabel[part.kind];
          return part.kind === "rest" ? label : `${label} (${part.durationMin} мин)`;
        }
        if (part.type === "workouts") {
          return `${mkCount(part.count, "тренинг", "тренинзи")} (${part.totalMin} мин)`;
        }
        return `${mkNumber(part.eaten)} / ${mkNumber(part.target)} ккал`;
      })
      .join(" · "),
  coachFollowUps: {
    head_coach: ["Кој ми е планот оваа недела?", "Како напредувам?"],
    nutrition: ["Што да јадам после тренинг?", "Како ми изгледа тренинг-неделата?"],
    training: ["Прилагоди според подготвеноста", "Што да јадам после ова?"],
    recovery: ["Кој ми е планот оваа недела?", "Лесен ден или одмор?"],
    progress: ["Кој ми е планот оваа недела?", "Фокус за исхрана?"],
    motivation: ["Кој ми е планот оваа недела?", "Еден мал чекор денес?"],
  },
  micronutrients: {
    title: "Референца за витамини и минерали (D-A-CH)",
    intro:
      "Дневни референтни вредности за возрасни (19–65 год.) — храна на прво место, не се измерен внес ниту дијагноза. " +
      "Железото за жени важи пред менопауза. Производите од Open Food Facts ги немаат овие вредности.",
    refLabel: "Референца",
    limitLabel: "Горна граница",
    foodLabel: "Извори во храна",
    limitAll: "сите извори",
    limitSupp: "само додатоци",
    unavailable: "Пополни го профилот за да ги видиш референтните вредности.",
    names: {
      vitamin_d: "Витамин D",
      vitamin_b12: "Витамин B12",
      vitamin_c: "Витамин C",
      folate: "Фолат",
      iron: "Железо",
      calcium: "Калциум",
      magnesium: "Магнезиум",
      zinc: "Цинк",
      potassium: "Калиум",
      fibre: "Влакна",
    },
    sources: {
      vitamin_d: "мрсна риба (лосос, харинга, скуша), јајца, сончева светлина",
      vitamin_b12: "месо, риба, млечни производи, јајца, збогатени растителни пијалоци",
      vitamin_c: "пиперки, цитрусно овошје, киви, брокула, бобинки",
      folate: "зелен лиснат зеленчук, мешунки, цели зрна, аспарагус",
      iron: "црвено месо, мешунки, цели зрна, семки (со витамин C)",
      calcium: "млечни производи, минерална вода богата со калциум, кељ",
      magnesium: "јаткасти плодови и семки, цели зрна, мешунки, темно чоколадо",
      zinc: "месо, морска храна, мешунки, семки, цели зрна",
      potassium: "компири, банани, мешунки, зеленчук",
      fibre: "цели зрна, мешунки, зеленчук, овошје, јаткасти плодови",
    },
  },
  races: {
    title: "Светски трки",
    intro: "Разгледај маратони, полумаратони, планински ултри и триатлони низ светот и постави трка како цел.",
    disclaimer:
      "Независен каталог без поврзаност или одобрување од организаторите (вклучувајќи IRONMAN® / 70.3®). " +
      "Кај фестивалите со повеќе дистанци е прикажана главната патека. Провери ги официјалните датуми, правила и рути на веб-страницата.",
    searchLabel: "Пребарај трки",
    searchPlaceholder: "Град, земја или име на трка",
    categoryLabel: "Вид на трка",
    regionLabel: "Регион",
    all: "Сите",
    categories: {
      marathon: "Маратон",
      half_marathon: "Полумаратон",
      trail: "Трејл и ултра",
      ironman: "Полна дистанца (226 км)",
      half_ironman: "Полу-дистанца (113 км)",
      triathlon: "Олимписки триатлон",
    },
    regions: {
      europe: "Европа",
      north_america: "Северна Америка",
      asia_pacific: "Азија-Пацифик",
      other: "Африка и Ј. Америка",
    },
    typicalMonth: (month: string) => `Вообичаен месец: ${month}`,
    flagshipDistance: "Главна дистанца",
    dateHint: (month: string) => `Вообичаено во ${month}. Внеси го официјалниот датум од веб-страницата на настанот.`,
    taperHint: "Постави ја како главна цел ако сакаш неделниот план да гради тапер кон трката.",
    setAsGoal: "Постави како цел",
    officialSite: "Официјална страница",
    empty: "Нема трки што одговараат на овие филтри.",
    linkFailed: "Официјалната веб-страница не можеше да се отвори.",
    back: "Назад",
    browseLink: "Разгледај трки",
    goalSaved: (title: string) => `„${title}“ е додадена како цел.`,
  },
};

const DE_FACTORS: Record<string, string> = {
  sleep: "Schlaf",
  soreness: "Muskelkater",
  mood: "Stimmung",
  hrv: "Herzfrequenzvariabilität",
  resting_hr: "Ruhepuls",
  training_load: "jüngste Trainingsbelastung",
  pain: "Schmerzen",
};

const deNumber = (value: number, digits?: number) => formatNumber(value, "de", digits);
const deShortDate = (day: string) => formatDate(day, "de", "short");
const deCount = (n: number, one: string, other: string) => (n === 1 ? `1 ${one}` : `${n} ${other}`);

const DE_DAILY_MOVEMENT: typeof DAILY_MOVEMENT_TEXT = {
  mostly_sitting: { label: "Überwiegend sitzend", example: "Zum Beispiel Büro oder Fahren" },
  partly_on_feet: {
    label: "Teilweise auf den Beinen",
    example: "Sitzen mit gelegentlichem Gehen und Stehen, z. B. im Studium oder Labor",
  },
  mostly_on_feet: {
    label: "Überwiegend auf den Beinen",
    example: "Zum Beispiel Geschäft, Restaurant oder Werkstatt",
  },
  physical_work: { label: "Körperliche Arbeit", example: "Zum Beispiel Baustelle, Landwirtschaft oder Forstwirtschaft" },
};

const DE_START: typeof START_TEXT = {
  step: (n, of) => `Schritt ${n} von ${of}`,
  back: "Zurück",
  skip: "Schritt überspringen",
  goOn: "Weiter",
  movementTitle: "Dein normaler Tag",
  movementText:
    "Wie viel du dich ausserhalb des Trainings bewegst, beeinflusst deinen Energiebedarf. Dazu zählen Gehen " +
    "und Erledigungen sowie der Arbeitsweg, sofern du ihn nicht als Training einträgst. Trainings kommen extra dazu.",
  movementQuestion: "Was passt am besten zu deinem normalen Tag?",
  movementSkip:
    "Du kannst das auch später im Profil beantworten. Bis dahin nutzen deine Ziele einen vorsichtigen, niedrigen Wert; " +
    "jede Antwort ergibt ein höheres Ziel.",
  dailyMovement: "Normaler Tag ohne Training",
  notAnswered: "Noch nicht beantwortet",
  sayMovement: "Angeben, wie viel du dich täglich bewegst",
  goalTitle: "Dein Hauptziel",
  goalText:
    "Nach diesem Ziel richten sich deine Tagesziele und die Tipps vom Coach. Später kannst du es ändern oder weitere hinzufügen.",
  firstTitle: "Zuerst: Wie geht es dir heute?",
  firstText:
    "Drei kurze Fragen zu Schlaf, Muskulatur und Stimmung. Die Antworten zeigen deine heutige Bereitschaft.",
  firstButton: "Check-in starten",
};

const deMovementReason = (choice: DailyMovement) =>
  `Berücksichtigt deinen normalen Tag ohne Training: ${lowerFirst(DE_DAILY_MOVEMENT[choice].label)}.`;

const DE_TRAINING_BEYOND_USUAL: ReasonText = (kcal, minutes) =>
  `Heute sind ${minutes} min Training eingetragen. Das Ziel enthält etwa ${kcal} kcal für den Teil, der über deinen ` +
  "üblichen Trainingstag hinausgeht, denn die gemessene Aufnahme und das Gewicht spiegeln das übliche Training schon wider.";

const DE_TARGET_REASON: TargetReasonTexts = {
  training_planned: (kcal, minutes) =>
    `Heute noch kein Training eingetragen: Das Ziel enthält etwa ${kcal} kcal fürs Training, geschätzt anhand deiner ` +
    `verfügbaren Zeit (im Schnitt ${minutes} min täglich). Ein eingetragenes Training mit mehr Energie ersetzt diese Schätzung.`,
  training_plan_done: () =>
    "In den letzten sechs Tagen hast du bereits so viele Tage trainiert wie pro Woche geplant; bis zu einem neuen Training kommt heute nichts dazu.",
  training_logged: (kcal, minutes) =>
    `Enthält etwa ${kcal} kcal für ${minutes} min heute eingetragenes Training. Dies ist eine vorsichtige Schätzung und ` +
    "kann von der Angabe deiner Uhr abweichen.",
  training_below_plan: (kcal, minutes) =>
    `Heute sind ${minutes} min Training eingetragen. Das ist weniger Energie als die Planschätzung, daher bleibt das Ziel ` +
    `bei etwa ${kcal} kcal fürs Training.`,
  walking_included: () => "Gehen zählt zur Alltagsbewegung, die das Ziel bereits berücksichtigt.",
  movement_assumed: () =>
    "Noch keine Angabe zur Alltagsbewegung. Bis dahin nutzen deine Ziele einen vorsichtigen, niedrigen Wert; jede Antwort ergibt ein höheres Ziel.",
  movement_mostly_sitting: () => deMovementReason("mostly_sitting"),
  movement_partly_on_feet: () => deMovementReason("partly_on_feet"),
  movement_mostly_on_feet: () => deMovementReason("mostly_on_feet"),
  movement_physical_work: () => deMovementReason("physical_work"),
  same_workout: () => "Zwei Einträge sehen wie dasselbe Training aus, daher wird es nur einmal gezählt.",
  workout_kcal_capped: () => "Die für ein Training gemeldeten Kalorien sind unrealistisch hoch und wurden begrenzt.",
  maintenance_capped: () => "Der heutige Energieverbrauch wurde auf den höchsten realistischen Tageswert begrenzt.",
  safe_minimum: () => "Das Ziel bleibt auf einem sicheren Minimum und fällt nie darunter.",
  rate_capped: () => "Die Geschwindigkeit der Gewichtsveränderung ist aus Sicherheitsgründen begrenzt.",
  no_weight_loss_now: () =>
    "Während einer Schwangerschaft und in den Monaten nach einer Geburt wird nichts zum Abnehmen abgezogen. Die zusätzliche Energie für " +
    "Schwangerschaft oder Stillen ist nicht enthalten: Frage deine Ärztin, deinen Arzt oder deine Hebamme, wie viel du brauchst.",
  measured_maintenance: () => "Basierend auf gemessener Aufnahme und Gewichtstrend.",
};

const de: SharedText = {
  checkinQuestions: [
    { key: "sleep_quality", question: "Wie hast du geschlafen?", low: "Sehr schlecht", high: "Ausgezeichnet" },
    { key: "soreness", question: "Wie fühlen sich deine Muskeln an?", low: "Starker Muskelkater", high: "Frisch" },
    { key: "mood", question: "Wie fühlst du dich?", low: "Sehr schlecht", high: "Ausgezeichnet" },
  ],
  scaleOptionLabel: (value, question) => {
    const end = value === 1 ? ` (${question.low})` : value === 5 ? ` (${question.high})` : "";
    return `${value} von 5${end}`;
  },
  readinessText: {
    green: "Bereit fürs geplante Training.",
    amber: "Heute eher eine leichtere Einheit einplanen.",
    red: "Heute besser Ruhe oder lockere Erholung einplanen.",
  },
  readinessNote: "Eine Trainingsempfehlung anhand deiner Antworten, kein medizinischer Rat.",
  newBaseline: {
    hrv_ms:
      "Die Herzfrequenzvariabilität kommt jetzt aus einer anderen Quelle. Nach 7 Check-ins fliesst sie wieder in die Bereitschaft ein.",
    resting_hr:
      "Der Ruhepuls kommt jetzt aus einer anderen Quelle. Nach 3 Check-ins fliesst er wieder in die Bereitschaft ein.",
  },
  painNote:
    "Du hast Schmerzen angegeben. Wenn sie anhalten, wende dich an eine Ärztin, einen Arzt oder eine Physiotherapie. " +
    "Bei starken oder plötzlichen Schmerzen oder Brustschmerzen suche sofort ärztliche Hilfe.",
  painLabel: "Ich habe heute Schmerzen (keinen normalen Muskelkater)",
  limitingText: (factors) =>
    factors.length === 0 ? null : `Senkt den Wert: ${factors.map((f) => DE_FACTORS[f] ?? f).join(", ")}.`,
  sleepHoursError: "Gib 0 bis 16 Stunden ein.",
  energyGoalText: { lose: "Abnehmen", maintain: "Gewicht halten", gain: "Zunehmen" },
  macroLabels: { protein_g: "Eiweiss", carbs_g: "Kohlenhydrate", fat_g: "Fett" },
  brokenTitle: "Diese Seite konnte nicht angezeigt werden",
  brokenText: "Hier ist etwas schiefgelaufen. Deine gespeicherten Daten sind nicht betroffen.",
  noTargets: "Vervollständige dein Profil, um deine heutigen Kalorien- und Makroziele zu sehen.",
  targetReasons: (reasons) => targetReasons(reasons, DE_TARGET_REASON, "de", DE_TRAINING_BEYOND_USUAL),
  dailyMovement: DE_DAILY_MOVEMENT,
  start: DE_START,
  health: HEALTH_TEXT.de,
  importText: (result) => {
    const added = deCount(result.created, "neues Training", "neue Trainings");
    const parts = [added];
    if (result.updated) parts.push(`${result.updated} aktualisiert`);
    if (result.skipped) parts.push(`${result.skipped} übersprungen (zuvor gelöscht)`);
    return parts.join(", ");
  },
  syncText: (result, what) => {
    if (!result.synced) return "Vor weniger als 10 Minuten synchronisiert, versuch es später erneut";
    const withMissing = (text: string) =>
      result.missing?.length ? `${text}. Schlaf und Erholung fehlen noch; versuch es später erneut` : text;
    if (!result.created && !result.updated)
      return withMissing({ weight: "Keine neuen Gewichtswerte", workout: "Keine neuen Trainings", entry: "Keine neuen Einträge" }[what]);
    const words = {
      weight: ["neuer Gewichtswert", "neue Gewichtswerte"],
      workout: ["neues Training", "neue Trainings"],
      entry: ["neuer Eintrag", "neue Einträge"],
    } as const;
    const [one, other] = words[what];
    const added = deCount(result.created, one, other);
    return withMissing(result.updated ? `${added}, ${result.updated} aktualisiert` : added);
  },
  dataKindLabel: { weights: "Gewicht", workouts: "Trainings", recovery: "Schlaf und Erholung" },
  connectionStatusLabel: {
    not_connected: "Nicht verbunden",
    connected: "Verbunden",
    error: "Letzte Synchronisierung fehlgeschlagen",
    needs_reauth: "Erneut anmelden",
  },
  unavailableReason: {
    garmin:
      "Garmin muss diese App zulassen, bevor Konten verbunden werden können. Nutze bis dahin die Gesundheits-App auf dem Smartphone oder lade Uhr-Dateien (.fit) hoch.",
    strava:
      "Die Strava-API-Bedingungen verbieten die Nutzung von Strava-Daten mit KI, wozu auch dein Coach gehört. Strava-Trainings kommen über die Smartphone-Gesundheits-App oder Uhr-Dateien herein.",
    oura:
      "Die Oura-API-Bedingungen erlauben KI-Nutzung nur über Ouras eigenen KI-Server und können kostenpflichtig sein. Mit Oura aufgezeichnete Trainings kommen über die Smartphone-Gesundheits-App herein.",
  },
  runText: (run) => {
    const how = { connect: "Beim Verbinden", manual: "Jetzt synchronisieren", auto: "Automatisch" }[run.trigger];
    if (run.outcome === "reauth") return `${how} · abgelehnt: erneut anmelden`;
    if (run.outcome === "failed") {
      const reasons: Record<string, string> = {
        provider_error: "der Dienst hat nicht wie erwartet geantwortet",
        recovery_failed: "Schlaf und Erholung fehlten, der Rest kam an",
        reconnect_required: "der Dienst hat die Verbindung abgelehnt",
        consent_required: "die Einwilligung für Gesundheitsdaten fehlt",
      };
      return `${how} · fehlgeschlagen: ${reasons[run.error_code ?? ""] ?? "Fehler bei uns"}`;
    }
    return `${how} · ${run.created} neu, ${run.updated} aktualisiert, ${run.skipped} übersprungen`;
  },
  autoSyncText: ({ every_hours: hours, active_days: days }) =>
    `Synchronisiert sich selbst, etwa ${hours === 1 ? "jede Stunde" : `alle ${hours} Stunden`}, ` +
    `wenn du Buddy Coach in den letzten ${days} Tagen genutzt hast.`,
  weightEmpty:
    "Trage dein Gewicht ein oder verbinde eine smarte Waage: über Apple Health oder Health Connect auf dem Smartphone oder über ein Konto unter Verbindungen im Web.",
  weightInputError: "Gib ein Gewicht zwischen 30 und 300 kg ein.",
  trendChangeText: (trend, units = "metric") => {
    if (trend.length < 2) return null;
    const first = trend[0]!;
    const last = trend[trend.length - 1]!;
    const change =
      Math.round((displayWeight(last.weight_kg, units) - displayWeight(first.weight_kg, units)) * 10) / 10;
    if (change === 0) return `Stabil seit ${deShortDate(first.day)}`;
    const sign = change > 0 ? "+" : "−";
    return `${sign}${deNumber(Math.abs(change), 1)} ${weightUnitLabel(units, "de")} seit ${deShortDate(first.day)}`;
  },
  unitsLabel: "Einheiten",
  unitSystemLabels: { metric: "Metrisch (kg, km)", imperial: "Imperial (lb, mi)" },
  unitsNote: "Anzeigeeinheiten (Einträge bleiben metrisch).",
  weightSourceLabel: {
    manual: "Manuell",
    apple_health: "Apple Health",
    health_connect: "Health Connect",
    withings: "Withings",
  },
  offAttribution: "Lebensmitteldaten von Open Food Facts (ODbL).",
  allNumbers:
    "Im Notfall: 144 (Schweiz) oder 112 (Europa). " +
    "Zum Reden rund um die Uhr: 143 (Schweiz).",
  numbersPaused: "Einige Zahlen werden im Moment nicht angezeigt. Alles, was du einträgst, bleibt gespeichert.",
  helpContacts: "Hilfe und Kontakte",
  nothingFound: "Nichts gefunden. Versuch es mit anderen Wörtern.",
  safeQuestion: "Bist du wirklich in Sicherheit? Du kannst das hier offen lassen, so lange du es brauchst.",
  safeYes: "Ja, ich bin in Sicherheit",
  safeAgain: "Danke, dass du es mir sagst. Ich bin froh, dass du in Sicherheit bist. Nimm dir alle Zeit, die du brauchst; ich bin da.",
  mealLabel: { breakfast: "Frühstück", lunch: "Mittagessen", dinner: "Abendessen", snack: "Snack" },
  rangeLabel: { 28: "4 Wochen", 90: "3 Monate", 365: "1 Jahr" },
  foodSummary: (days, target) => {
    const goal = target ? ` (heutiges Ziel: ${deNumber(target.kcal)} kcal, ${target.protein_g} g Eiweiss)` : "";
    return `${deDays(days.length)} eingetragen · Ø ${deNumber(
      average(days.map((d) => d.kcal)) ?? 0,
    )} kcal und ${average(days.map((d) => d.protein_g))} g Eiweiss${goal}`;
  },
  trainingSummary: (today, ratio) => {
    const load = ratio !== null ? ` · Belastungsverhältnis ${deNumber(ratio)}` : "";
    return `Fitness ${deNumber(today.fitness)} · Ermüdung ${deNumber(today.fatigue)} · Form ${deNumber(
      today.form,
    )}${load}`;
  },
  readinessSummary: (scores, days) => {
    const recent = days > CHECKIN_RANGE_DAYS ? ` (letzte ${CHECKIN_RANGE_DAYS} Tage)` : "";
    return `${deCount(scores.length, "Check-in", "Check-ins")} · Ø ${average(scores)} von 100${recent}`;
  },
  activityLabel: {
    running: "Laufen",
    trail_running: "Trailrunning",
    cycling: "Radfahren",
    indoor_cycling: "Indoor Cycling",
    swimming: "Schwimmen",
    walking: "Gehen",
    hiking: "Wandern",
    ski_touring: "Skitour",
    cross_country_skiing: "Langlauf",
    alpine_skiing: "Ski Alpin",
    rowing: "Rudern",
    strength: "Krafttraining",
    hiit: "HIIT",
    climbing: "Klettern",
    yoga: "Yoga",
    team_sport: "Teamsport",
    other: "Sonstiges",
  },
  rampText: {
    ok: (load, max) =>
      `Die Belastung dieser Woche beträgt ${deNumber(load)} und liegt in einem sicheren Bereich zur Vorwoche (bis ${deNumber(max)}).`,
    too_steep: (load, max) =>
      `Die Belastung dieser Woche beträgt ${deNumber(load)} und steigt schneller als sicher (bis ${deNumber(max)}). Plane einen leichteren Tag ein.`,
    first_ok: (load) =>
      `Die Belastung dieser Woche beträgt ${deNumber(load)}. Letzte Woche gab es keine Vergleichsbelastung.`,
    first_too_steep: (load, max) =>
      `Die Belastung dieser Woche beträgt ${deNumber(load)}, viel nach einer Woche ohne Training (bis ${deNumber(max)}). Plane einen leichteren Tag ein.`,
  },
  noLoad: "Diese Woche noch keine Trainingsbelastung.",
  consistencyTitle: "Konstanz und Meilensteine",
  streakCheckinsLabel: "Check-ins",
  streakFoodLabel: "Ernährungstagebuch",
  streakTrainingLabel: "Trainingsbelastung",
  streakSummary: (current, best, windowDays, capped = false) => {
    const scope = capped ? ` (letzte ${CHECKIN_RANGE_DAYS} Tage)` : "";
    if (best === 0) return `Noch keine Tage in diesem Zeitraum eingetragen.${scope}`;
    const reached = reachedMilestones(best);
    const highest = reached[reached.length - 1];
    const next = nextMilestone(best, windowDays);
    const parts = [`${deDays(current)} in Folge`, `Bestwert in diesem Zeitraum: ${deDays(best)}`];
    if (highest !== undefined) parts.push(`${deDays(highest)} erreicht`);
    if (next !== null) parts.push(`Nächstes Ziel: ${deDays(next)}`);
    return `${parts.join(" · ")}${scope}`;
  },
  trainingDaysSummary: (activeDays, totalDays) =>
    `${deNumber(activeDays)} von ${deNumber(totalDays)} ${totalDays === 1 ? "Tag" : "Tagen"} mit Trainingsbelastung`,
  trainingDaysNote: "Gehen, Ski Alpin und Yoga tragen hier keine Trainingsbelastung; Ruhetage gehören zum Training dazu.",
  reviewTitle: (hasMonthly) => (hasMonthly ? "Wochen- und Monatsrückblick" : "Wochenrückblick"),
  reviewLast7Label: "Letzte 7 Tage",
  reviewPrev7Label: "Vorherige 7 Tage",
  reviewLast30Label: "Letzte 30 Tage",
  reviewSummary: (window, previousLoad, units = "metric") => {
    if (window.isEmpty) return "Noch keine Einträge in diesem Zeitraum.";
    const parts: string[] = [];
    if (window.trainingLoadDays > 0 || window.totalLoad > 0) {
      let loadPart = `${deDays(window.trainingLoadDays)} mit Belastung (${deNumber(window.totalLoad)})`;
      if (previousLoad !== undefined && (window.totalLoad > 0 || previousLoad > 0)) {
        const diff = window.totalLoad - previousLoad;
        const sign = diff > 0 ? "+" : "";
        loadPart += `, Vorwoche ${deNumber(previousLoad)} (${sign}${deNumber(diff)})`;
      }
      parts.push(loadPart);
    }
    if (window.checkinCount > 0 && window.avgReadiness !== null) {
      parts.push(`${deCount(window.checkinCount, "Check-in", "Check-ins")} (Ø Bereitschaft ${window.avgReadiness})`);
    }
    if (window.foodDays > 0 && window.avgKcal !== null && window.avgProteinG !== null) {
      parts.push(
        `${deDays(window.foodDays)} eingetragen (Ø ${deNumber(window.avgKcal)} kcal, ${window.avgProteinG} g Eiweiss)`,
      );
    }
    const weightChange = de.trendChangeText(window.trend, units);
    if (weightChange !== null) parts.push(weightChange);
    return parts.join(" · ");
  },
  plannedTitle: "Heutige geplante Einheit",
  goalTypes: {
    lose_weight: "Abnehmen",
    gain_weight: "Zunehmen",
    maintain_weight: "Gewicht halten",
    recomposition: "Körperrekomposition",
    endurance_event: "Ausdauerwettkampf",
    mountain_sport: "Bergsport",
    strength: "Kraft",
    general_fitness: "Allgemeine Fitness",
  },
  agents: {
    head_coach: "Chefcoach",
    nutrition: "Ernährung",
    training: "Training",
    recovery: "Erholung",
    progress: "Fortschritt",
    motivation: "Motivation",
  },
  tooManyAttempts: (seconds) => `Zu viele Versuche. Versuch es erneut in ${waitText(seconds, "de")}.`,
  errors: {
    conflict: "Das existiert bereits, zum Beispiel ein Konto mit dieser E-Mail-Adresse.",
    red_flag_changed: "Dieser Warnhinweis hat sich geändert. Öffne das Gespräch erneut.",
    validation_failed: "Einige Angaben sind ungültig. Prüfe sie und versuch es erneut.",
    target_not_below_weight: "Zum Abnehmen muss das Zielgewicht unter deinem aktuellen Gewicht liegen.",
    target_not_above_weight: "Zum Zunehmen muss das Zielgewicht über deinem aktuellen Gewicht liegen.",
    fit_unreadable:
      "Die Datei konnte nicht gelesen werden: Sie ist keine FIT-, GPX- oder TCX-Datei oder beschädigt. Exportiere sie erneut von deiner Uhr.",
    fit_no_activity: "Die Datei enthält keine Aktivität. Lade die Datei eines aufgezeichneten Trainings hoch.",
    not_found: "Nicht gefunden.",
    payload_too_large: "Die Datei ist zu gross.",
    forbidden: "Du hast dafür keine Berechtigung.",
    invalid_password: "Das Passwort ist falsch.",
    consent_required: "Dafür wird deine Einwilligung benötigt.",
    consent_text_outdated:
      "Der Text dieser Einwilligung hat sich geändert. Aktualisiere die App oder lade die Seite neu und lies ihn erneut. Es wurde nichts gespeichert.",
    registration_closed: "Dieser Server nimmt derzeit keine neuen Konten an.",
    email_not_verified: "Deine E-Mail-Adresse ist noch nicht bestätigt. Gib den Code aus der E-Mail ein.",
    invalid_code: "Der Code ist falsch oder abgelaufen. Fordere einen neuen an.",
    too_many_attempts: "Zu viele Versuche. Warte ein paar Minuten und versuch es erneut.",
    mfa_expired: "Das hat zu lange gedauert. Bitte starte erneut.",
    mfa_already_enabled: "Die zweistufige Anmeldung ist bereits aktiviert.",
    mfa_not_enabled: "Die zweistufige Anmeldung ist ausgeschaltet.",
    backup_email_same: "Die Backup-Adresse muss sich von der Kontoadresse unterscheiden.",
    email_same: "Das ist bereits die Adresse des Kontos.",
    email_changed_recently: "Die Adresse wurde vor weniger als 7 Tagen geändert.",
    workout_synced:
      "Ein Training von einer Uhr oder App kann nicht geändert werden: Die nächste Synchronisierung würde die Änderung überschreiben.",
    goal_not_active: "Reaktiviere das Ziel zuerst, bevor du es bearbeitest.",
    recovery_needs_account_address:
      "Fordere den Code an die Kontoadresse an: Mit dem Code der Backup-Adresse kann keine Wiederherstellung starten.",
    provider_error: "Der verbundene Dienst hat nicht wie erwartet geantwortet. Versuch es später erneut.",
    reconnect_required: "Verbinde das Konto erneut.",
    export_running: "Ein Datenexport läuft bereits. Warte einen Moment.",
    export_unavailable: "Der Datenexport ist gerade nicht verfügbar.",
    recognition_busy: "Es wird bereits ein Foto erkannt. Versuch es in einer Minute erneut.",
    recognition_unavailable: "Die Lebensmittelerkennung ist gerade nicht verfügbar.",
    photo_quota_exceeded: "Zu viele Fotos hochgeladen. Versuch es später erneut.",
    server_outdated: "Der Server ist veraltet. Bitte später erneut versuchen.",
    network: "Der Server ist nicht erreichbar. Prüfe deine Verbindung und versuch es erneut.",
    unknown: "Etwas ist schiefgelaufen. Bitte versuch es erneut.",
  },
  phaseLabel: {
    base: "Grundlage",
    build: "Aufbau",
    peak: "Spitze",
    taper: "Taper",
    recovery: "Erholungswoche",
    maintenance: "Erhalt",
  },
  sessionKindLabel: {
    easy: "Lockere Einheit",
    tempo: "Tempoeinheit",
    intervals: "Intervalle",
    long: "Lange Einheit",
    strength: "Krafttraining",
    recovery: "Lockere Erholung",
    rest: "Ruhetag",
  },
  plannedSessionText: (session) => {
    const label = de.sessionKindLabel[session.kind];
    if (session.kind === "rest") return label;
    const rpe = session.target_rpe !== null ? ` · Anstrengung ${deNumber(session.target_rpe)}/10` : "";
    return `${label} · ${session.duration_min} min${rpe}`;
  },
  plannedWeekNote: (phase, targetLoad, painReported, readiness) => {
    const base = `${de.phaseLabel[phase]} · Wochenbelastung ${deNumber(Math.round(targetLoad))}`;
    if (painReported) return `${base} · Ruhe wegen Schmerzen`;
    if (readiness === "red") return `${base} · Ruhe wegen roter Bereitschaft`;
    if (readiness === "amber") return `${base} · reduziert wegen gelber Bereitschaft`;
    return base;
  },
  doneAsPlanned: "Wie geplant erledigt",
  plannedActivityLabel: "Aktivität",
  plannedActivityChoose: "Aktivität wählen",
  plannedMinutesLabel: "Minuten",
  plannedRpeLabel: "Anstrengung (optional, 1–10)",
  plannedRpeHint: (rpe) => `Geplanter RPE: ${rpe}. Leer lassen, damit die Herzfrequenz der Uhr Vorrang hat.`,
  plannedSave: "Training speichern",
  plannedMinutesError: "Gib Minuten zwischen 1 und 1440 ein.",
  plannedActivityRequired: "Wähle zuerst eine Aktivität.",
  plannedDayChanged: "Der Tag hat sich geändert — Plan aktualisiert.",
  plannedFiles: "Plan herunterladen",
  plannedCalendarFile: "Woche als Kalender (.ics)",
  plannedWorkoutFile: "Heute als Radtraining (.zwo)",
  briefTitle: { morning: "Morgenbriefing", evening: "Abendrückblick" },
  briefSummary: (brief) =>
    brief.parts
      .map((part) => {
        if (part.type === "readiness") return `Bereitschaft ${part.score}`;
        if (part.type === "checkin_prompt") return "Check-in bereit";
        if (part.type === "planned") {
          const label = de.sessionKindLabel[part.kind];
          return part.kind === "rest" ? label : `${label} (${part.durationMin} min)`;
        }
        if (part.type === "workouts") {
          return `${deCount(part.count, "Training", "Trainings")} (${part.totalMin} min)`;
        }
        return `${deNumber(part.eaten)} / ${deNumber(part.target)} kcal`;
      })
      .join(" · "),
  coachFollowUps: {
    head_coach: ["Wie ist mein Plan diese Woche?", "Wie läuft mein Fortschritt?"],
    nutrition: ["Was sollte ich nach dem Training essen?", "Wie sieht meine Trainingswoche aus?"],
    training: ["An heutige Bereitschaft anpassen", "Was sollte ich danach essen?"],
    recovery: ["Wie ist mein Plan diese Woche?", "Lockerer Tag oder Ruhetag?"],
    progress: ["Wie ist mein Plan diese Woche?", "Fokus für die Ernährung?"],
    motivation: ["Wie ist mein Plan diese Woche?", "Ein kleiner Schritt heute?"],
  },
  micronutrients: {
    title: "Referenz für Vitamine & Mineralstoffe (D-A-CH)",
    intro:
      "Tägliche Referenzwerte für Erwachsene (19–65 Jahre) — Lebensmittel zuerst, kein gemessener Wert und keine Diagnose. " +
      "Eisen für Frauen gilt vor der Menopause. Produkte von Open Food Facts enthalten diese Werte nicht.",
    refLabel: "Referenzwert",
    limitLabel: "Obergrenze",
    foodLabel: "Lebensmittelquellen",
    limitAll: "alle Quellen",
    limitSupp: "nur Supplemente",
    unavailable: "Vervollständige dein Profil, um geschlechtsspezifische Referenzwerte zu sehen.",
    names: {
      vitamin_d: "Vitamin D",
      vitamin_b12: "Vitamin B12",
      vitamin_c: "Vitamin C",
      folate: "Folat",
      iron: "Eisen",
      calcium: "Calcium",
      magnesium: "Magnesium",
      zinc: "Zink",
      potassium: "Kalium",
      fibre: "Ballaststoffe",
    },
    sources: {
      vitamin_d: "fetter Fisch (Lachs, Hering, Makrele), Eier, Sonnenlicht",
      vitamin_b12: "Fleisch, Fisch, Milchprodukte, Eier, angereicherte Pflanzendrinks",
      vitamin_c: "Paprika, Zitrusfrüchte, Kiwi, Brokkoli, Beeren",
      folate: "grünes Blattgemüse, Hülsenfrüchte, Vollkorn, Spargel",
      iron: "rotes Fleisch, Hülsenfrüchte, Vollkorn, Samen (mit Vitamin C kombinieren)",
      calcium: "Milchprodukte, calciumreiches Mineralwasser, Grünkohl",
      magnesium: "Nüsse und Samen, Vollkorn, Hülsenfrüchte, Zartbitterschokolade",
      zinc: "Fleisch, Meeresfrüchte, Hülsenfrüchte, Samen, Vollkorn",
      potassium: "Kartoffeln, Bananen, Hülsenfrüchte, Gemüse",
      fibre: "Vollkorn, Hülsenfrüchte, Gemüse, Obst, Nüsse",
    },
  },
  races: {
    title: "Rennen weltweit",
    intro: "Entdecke Marathons, Halbmarathons, Trail-Ultras und Triathlons weltweit und setze eines als Ausdauerziel.",
    disclaimer:
      "Unabhängiger Katalog ohne Verbindung zu oder Empfehlung durch Veranstalter (einschliesslich IRONMAN® / 70.3®). " +
      "Bei Mehrfachdistanz-Festivals ist die Hauptdistanz angegeben. Prüfe offizielle Termine, Regeln und Strecken auf der Website des Events.",
    searchLabel: "Rennen suchen",
    searchPlaceholder: "Stadt, Land oder Rennname",
    categoryLabel: "Eventtyp",
    regionLabel: "Region",
    all: "Alle",
    categories: {
      marathon: "Marathon",
      half_marathon: "Halbmarathon",
      trail: "Trail & Ultra",
      ironman: "Langdistanz (226 km)",
      half_ironman: "Mitteldistanz (113 km)",
      triathlon: "Olympischer Triathlon",
    },
    regions: {
      europe: "Europa",
      north_america: "Nordamerika",
      asia_pacific: "Asien-Pazifik",
      other: "Afrika & Südamerika",
    },
    typicalMonth: (month: string) => `Üblicher Monat: ${month}`,
    flagshipDistance: "Hauptdistanz",
    dateHint: (month: string) => `Üblicherweise im ${month}. Gib das offizielle Renndatum von der Website des Events ein.`,
    taperHint: "Lege es als Hauptziel fest, damit der Wochenplan einen Taper auf das Rennen aufbaut.",
    setAsGoal: "Als Ziel setzen",
    officialSite: "Offizielle Website",
    empty: "Keine Rennen passen zu diesen Filtern.",
    linkFailed: "Die offizielle Website konnte nicht geöffnet werden.",
    back: "Zurück",
    browseLink: "Rennen entdecken",
    goalSaved: (title: string) => `„${title}“ wurde als Ziel hinzugefügt.`,
  },
};

/** The shared wording in one language. */
export const SHARED_TEXT: Record<Locale, SharedText> = { en, de, mk };
