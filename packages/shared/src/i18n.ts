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
import { formatDate, formatNumber } from "./format";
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
import { nextMilestone, reachedMilestones } from "./streaks";
import type { RaceCategory, RaceRegion } from "./races";
import type { ReviewWindow } from "./review";
import { START_TEXT } from "./start";
import {
  DAILY_MOVEMENT_TEXT,
  ENERGY_GOAL_TEXT,
  NO_TARGETS_TEXT,
  TARGET_REASON_TEXT,
  targetReasons,
  type DailyMovement,
  type EnergyGoal,
  type TargetReason,
  type TargetReasonTexts,
} from "./targets";
import { displayWeight, weightUnitLabel, type UnitSystem } from "./units";
import { WEIGHT_EMPTY_TEXT, WEIGHT_INPUT_ERROR, WEIGHT_SOURCE_LABEL, trendChangeText } from "./weight";

export type Locale = "en" | "mk";

export const LOCALES: readonly Locale[] = ["en", "mk"];

/** Each language's own name, for the language switch. */
export const LOCALE_NAMES: Record<Locale, string> = { en: "English", mk: "Македонски" };

/** A saved choice wins; otherwise the first supported device language; otherwise English. */
export function pickLocale(saved: string | null | undefined, languages: readonly string[]): Locale {
  if (saved === "en" || saved === "mk") return saved;
  for (const language of languages) {
    const base = language.toLowerCase().split("-")[0];
    if (base === "mk" || base === "en") return base;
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
 * "42 seconds", "14 minutes", "23 hours" / "42 секунди", "14 минути", "23 часа". */
export function waitText(seconds: number, locale: Locale): string {
  const count = (n: number, en: string, mkOne: string, mkOther: string) =>
    locale === "mk" ? mkCount(n, mkOne, mkOther) : n === 1 ? `1 ${en}` : `${n} ${en}s`;
  if (seconds < 60) return count(seconds, "second", "секунда", "секунди");
  if (seconds < 3600) return count(Math.ceil(seconds / 60), "minute", "минута", "минути");
  return count(Math.ceil(seconds / 3600), "hour", "час", "часа");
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
    dateHint: string;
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
  targetReasons: (reasons) => targetReasons(reasons, TARGET_REASON_TEXT, "en"),
  dailyMovement: DAILY_MOVEMENT_TEXT,
  start: START_TEXT,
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
    dateHint: "Typical month — confirm the official race date before saving.",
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
  targetReasons: (reasons) => targetReasons(reasons, MK_TARGET_REASON, "mk"),
  dailyMovement: MK_DAILY_MOVEMENT,
  start: MK_START,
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
      "Garmin го отвора пристапот до сметките само за одобрени деловни партнери. Користи ја " +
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
    fit_no_activity: "Во FIT датотеката нема активност. Прикачи датотека од снимен тренинг.",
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
    dateHint: "Вообичаен месец — потврди го официјалниот датум пред да зачуваш.",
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

/** The shared wording in one language. */
export const SHARED_TEXT: Record<Locale, SharedText> = { en, mk };
