import {
  memoryTokenStore,
  type ChatReply,
  type Checkin,
  type CheckinIn,
  type ConsentPurpose,
  type Consents,
  type DataKind,
  type DeviceValues,
  type Goal,
  type GoalIn,
  type IntegrationProvider,
  type MealDay,
  type MealEntry,
  type Profile,
  type ProfileIn,
  type ProfileUpdate,
  type Recognition,
  type RecognitionStatus,
  type ProviderStatus,
  type TrainingLoad,
  type Weight,
  type WeightIn,
  type Workout,
  type WorkoutEdit,
  type WorkoutFeedback,
  type WorkoutIn,
} from "@buddy/api-client";

import type { CoachApi } from "../src/lib/session";

export function reply(overrides: Partial<ChatReply> = {}): ChatReply {
  return {
    agent: "nutrition",
    reply: "Eat 30 g protein after training.",
    escalated: false,
    degraded: false,
    safety_category: "none",
    tools_used: [],
    language: "en",
    turn_id: null,
    flag: null,
    ...overrides,
  };
}

export function checkin(
  day: string,
  c: CheckinIn,
  readiness: Checkin["readiness"] = { score: 81, level: "green", limiting_factors: [] },
): Checkin {
  return {
    day,
    sleep_quality: c.sleep_quality,
    soreness: c.soreness,
    mood: c.mood,
    sleep_hours: c.sleep_hours ?? null,
    hrv_ms: c.hrv_ms ?? null,
    resting_hr: c.resting_hr ?? null,
    pain: c.pain ?? false,
    readiness,
  };
}

/** What the athlete's devices have for a day; nothing unless given. */
export function deviceValues(day: string, values: Partial<DeviceValues> = {}): DeviceValues {
  return { day, sleep_hours: null, hrv_ms: null, resting_hr: null, ...values };
}

export function goal(overrides: Partial<Goal> = {}): Goal {
  return {
    id: "g1",
    title: "Zurich Marathon",
    goal_type: "endurance_event",
    priority: "primary",
    status: "active",
    sport: "running",
    target_date: null,
    target_weight_kg: null,
    event_distance_km: 42.2,
    created_at: "2026-11-01T10:00:00Z",
    ...overrides,
  } as Goal;
}

export function profile(overrides: Partial<ProfileIn> = {}): Profile {
  return {
    user_id: "u1",
    updated_at: "2026-11-01T10:00:00Z",
    birth_year: 1998,
    sex: "male",
    height_cm: 182,
    weight_kg: 79.5,
    experience: "intermediate",
    coach_style: "friendly",
    available_days_per_week: 5,
    minutes_per_session: 60,
    timezone: "Europe/Zurich",
    locale: "en",
    ...overrides,
  };
}

export function weight(weight_kg: number, overrides: Partial<Weight> = {}): Weight {
  return {
    id: `w-${weight_kg}`,
    source: "manual",
    measured_at: "2026-11-19T06:30:00Z",
    day: "2026-11-19",
    weight_kg,
    ...overrides,
  };
}

export function workout(overrides: Partial<Workout> = {}): Workout {
  return {
    id: "r1",
    source: "apple_health",
    activity: "running",
    started_at: "2026-11-19T06:30:00Z",
    day: "2026-11-19",
    duration_min: 50,
    distance_km: 10.2,
    elevation_gain_m: null,
    avg_hr: 150,
    max_hr: 172,
    kcal: 700,
    rpe: null,
    feeling: null,
    pain: false,
    load: 312.4,
    load_source: "heart_rate",
    ...overrides,
  };
}

export function trainingLoad(days: TrainingLoad["days"]): TrainingLoad {
  const today = days[days.length - 1] ?? { day: "2026-11-19", load: 0, fitness: 0, fatigue: 0, form: 0 };
  return {
    days,
    today,
    acute_chronic_ratio: null,
    excluded_activities: [],
    ramp: { last_week_load: 0, this_week_load: 0, max_allowed_load: 0, verdict: "ok" },
  } satisfies TrainingLoad;
}

/** Consents as the server lists them; health data and the AI coach given unless overridden, food
 * photos not. */
export function consents(ai = true, recipient = "Anthropic (USA)", photos = false): Consents {
  const given = (granted: boolean) => ({
    granted,
    current: granted,
    changed_at: granted ? "2026-11-18T10:00:00Z" : null,
  });
  return {
    consents: [
      { purpose: "health_data", ...given(true) },
      { purpose: "ai_coach", ...given(ai) },
      { purpose: "food_photos_ai", ...given(photos) },
    ],
    ai_recipient: recipient,
  };
}

/** The development recogniser's answer. */
export function recognition(overrides: Partial<Recognition> = {}): Recognition {
  return {
    dish: "Pasta with tomato sauce",
    items: [
      { name: "pasta", grams: 180 },
      { name: "tomato sauce", grams: 120 },
    ],
    provider: "dev",
    ...overrides,
  };
}

/** A diary entry, typed in unless `source` says otherwise. */
export function meal(name: string, changes: Partial<MealEntry> = {}): MealEntry {
  return {
    id: `m-${name}`,
    meal: "breakfast",
    name,
    grams: 80,
    kcal: 300,
    protein_g: 10.4,
    carbs_g: 47.2,
    fat_g: 5.6,
    day: "2026-11-19",
    eaten_at: "2026-11-19T07:00:00Z",
    source: "manual",
    barcode: null,
    ...changes,
  };
}

/** The API calls the app uses (`CoachApi`). */
type FakeKeys = keyof CoachApi;

/** An account as `GET /integrations` lists it; WHOOP, offered and connected by default. */
export function account(changes: Partial<ProviderStatus> = {}): ProviderStatus {
  return {
    provider: "whoop",
    available: true,
    connected: true,
    status: "connected",
    last_sync_at: null,
    last_error: null,
    kinds: ["workouts"],
    imports: ["workouts"],
    ...changes,
  };
}

export const TOTP_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
export const TOTP_URI = `otpauth://totp/Buddy%20Coach:ana@example.com?secret=${TOTP_SECRET}&issuer=Buddy%20Coach`;
export const RECOVERY_CODES = ["abcde-fghij", "klmno-pqrst", "uvwxy-z2345", "bcdef-ghijk", "lmnop-qrstu",
  "vwxyz-23456", "cdefg-hijkl", "mnopq-rstuv", "wxyz2-34567", "defgh-ijklm"];
export const MFA_REQUIRED = {
  status: "mfa_required" as const,
  mfa_token: "mfa-token",
  methods: ["totp" as const, "recovery_code" as const],
  expires_in: 300,
};

export function fakeApi(overrides: Partial<Record<FakeKeys, jest.Mock>> = {}) {
  const api = {
    register: jest.fn().mockResolvedValue({ status: "check_email" }),
    login: jest.fn().mockResolvedValue({ status: "ok" }),
    completeMfa: jest.fn().mockResolvedValue(undefined),
    verify: jest.fn().mockResolvedValue(undefined),
    resendVerification: jest.fn().mockResolvedValue(undefined),
    forgotPassword: jest.fn().mockResolvedValue(undefined),
    resetPassword: jest.fn().mockResolvedValue({ status: "ok" }),
    resetPasswordMfa: jest.fn().mockResolvedValue(undefined),
    mfaStatus: jest.fn().mockResolvedValue({ totp: false, recovery_codes_left: 0 }),
    startTotp: jest.fn().mockResolvedValue({ secret: TOTP_SECRET, otpauth_uri: TOTP_URI }),
    confirmTotp: jest.fn().mockResolvedValue(RECOVERY_CODES),
    disableTotp: jest.fn().mockResolvedValue(undefined),
    renewRecoveryCodes: jest.fn().mockResolvedValue(RECOVERY_CODES),
    startMfaRecovery: jest.fn().mockResolvedValue("2099-12-21T09:30:00Z"),
    cancelMfaRecovery: jest.fn().mockResolvedValue(undefined),
    me: jest.fn().mockResolvedValue({ id: "u1", email: "athlete@example.com", is_active: true, created_at: "2026-01-01T00:00:00Z" }),
    requestEmailChange: jest.fn().mockResolvedValue(undefined),
    confirmEmailChange: jest.fn().mockResolvedValue(undefined),
    setBackupEmail: jest.fn().mockResolvedValue(undefined),
    verifyBackupEmail: jest.fn().mockResolvedValue(undefined),
    removeBackupEmail: jest.fn().mockResolvedValue(undefined),
    listSessions: jest.fn().mockResolvedValue([]),
    revokeSession: jest.fn().mockResolvedValue(undefined),
    revokeOtherSessions: jest.fn().mockResolvedValue(undefined),
    logout: jest.fn().mockResolvedValue(undefined),
    getProfile: jest.fn().mockResolvedValue({} as Profile),
    saveProfile: jest.fn(async (p: ProfileIn) => profile(p)),
    updateProfile: jest.fn(async (changes: ProfileUpdate): Promise<Profile | null> => profile(changes as Partial<ProfileIn>)),
    listGoals: jest.fn().mockResolvedValue([]),
    createGoal: jest.fn(async (g: GoalIn) => goal({ ...g, id: "new" } as Partial<Goal>)),
    updateGoalStatus: jest.fn(async (id: string, status: Goal["status"]) => goal({ id, status })),
    chat: jest.fn().mockResolvedValue(reply()),
    releaseRedFlag: jest.fn().mockResolvedValue(null),
    coachConversation: jest.fn().mockResolvedValue({ turns: [], has_more: false, flag: null }),
    clearCoachConversation: jest.fn().mockResolvedValue(undefined),
    getTodayCheckin: jest.fn().mockResolvedValue(null),
    getTodayTargets: jest.fn().mockResolvedValue(null),
    getPlannedWeek: jest.fn().mockResolvedValue(null),
    exportPlannedWeek: jest.fn(async () => new Blob(["BEGIN:VCALENDAR"], { type: "text/calendar" })),
    exportPlannedWorkout: jest.fn(async () => new Blob(["<workout_file/>"], { type: "application/xml" })),
    getMicronutrients: jest.fn().mockResolvedValue(null),
    logWeight: jest.fn(async (w: WeightIn) => weight(w.weight_kg)),
    listWeights: jest.fn().mockResolvedValue({ weights: [], trend: [] }),
    deleteWeight: jest.fn().mockResolvedValue(undefined),
    saveTodayCheckin: jest.fn(async (c: CheckinIn) => checkin("2026-11-19", c)),
    saveCheckin: jest.fn(async (day: string, c: CheckinIn) => checkin(day, c)),
    importWorkouts: jest.fn().mockResolvedValue({ created: 0, updated: 0 }),
    importWeights: jest.fn().mockResolvedValue({ created: 0, updated: 0, skipped: 0 }),
    importNights: jest.fn().mockResolvedValue({ created: 0, updated: 0, skipped: 0 }),
    deleteNights: jest.fn().mockResolvedValue(undefined),
    deviceValues: jest.fn().mockResolvedValue(deviceValues("2026-11-19")),
    getMealDay: jest.fn(async (day?: string): Promise<MealDay> => ({
      day: day ?? "2026-11-19",
      entries: [],
      totals: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 },
    })),
    logMeal: jest.fn().mockResolvedValue({}),
    editMeal: jest.fn().mockResolvedValue({}),
    recentFoods: jest.fn().mockResolvedValue([]),
    deleteMeal: jest.fn().mockResolvedValue(undefined),
    getMealDayBefore: jest.fn(async (day: string): Promise<MealDay> => ({
      day,
      entries: [],
      totals: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 },
    })),
    copyMeal: jest.fn().mockResolvedValue([]),
    deleteMeals: jest.fn().mockResolvedValue(undefined),
    listDailyTotals: jest.fn().mockResolvedValue([]),
    getTrainingLoad: jest.fn().mockResolvedValue(trainingLoad([])),
    listWorkouts: jest.fn().mockResolvedValue([]),
    logWorkout: jest.fn(async (w: WorkoutIn) =>
      workout({
        id: "new",
        source: "manual",
        ...w,
        day: w.started_at.slice(0, 10),
        distance_km: w.distance_km ?? null,
        avg_hr: w.avg_hr ?? null,
        max_hr: null,
        kcal: null,
        rpe: w.rpe ?? null,
        feeling: w.feeling ?? null,
        pain: w.pain ?? false,
        load: 0,
        load_source: w.rpe ? "rpe" : "typical",
      }),
    ),
    editWorkout: jest.fn(async (id: string, changes: WorkoutEdit) =>
      workout({ id, source: "manual", ...(changes as Partial<Workout>) }),
    ),
    workoutFeedback: jest.fn(async (id: string, f: WorkoutFeedback) => workout({ id, ...f, pain: f.pain ?? false })),
    deleteWorkout: jest.fn().mockResolvedValue(undefined),
    listCheckins: jest.fn().mockResolvedValue([]),
    uploadPhoto: jest.fn().mockResolvedValue({}),
    listPhotos: jest.fn().mockResolvedValue([]),
    photoImage: jest.fn().mockResolvedValue(new Blob(["jpeg"], { type: "image/jpeg" })),
    deletePhoto: jest.fn().mockResolvedValue(undefined),
    workoutSources: jest.fn().mockResolvedValue([]),
    weightSources: jest.fn().mockResolvedValue([]),
    integrations: jest.fn().mockResolvedValue([]),
    syncIntegration: jest.fn().mockResolvedValue({ synced: true, last_sync_at: null, created: 0, updated: 0, skipped: 0 }),
    disconnectIntegration: jest.fn().mockResolvedValue(undefined),
    setIntegrationImports: jest.fn(async (provider: IntegrationProvider, imports: DataKind[]) =>
      account({ provider, imports }),
    ),
    integrationRuns: jest.fn().mockResolvedValue([]),
    getConsents: jest.fn().mockResolvedValue(consents()),
    setConsent: jest.fn(async (purpose: ConsentPurpose, granted: boolean) => ({
      purpose,
      granted,
      current: granted,
      changed_at: "2026-11-24T09:00:00Z",
    })),
    exportArchive: jest.fn(async () => new Blob(["PK"], { type: "application/zip" })),
    deleteAccount: jest.fn().mockResolvedValue(undefined),
    recognitionStatus: jest.fn(async (): Promise<RecognitionStatus> => ({ enabled: false, provider_label: null })),
    recognisePhoto: jest.fn(async () => recognition()),
    ...overrides,
  };
  return api satisfies Record<FakeKeys, jest.Mock>;
}

/** An API that remembers the profile (null: a new athlete) and the goals. Fields left out of a save
 * stay, as on the server. */
export function rememberingApi(stored: Partial<ProfileIn> | null, goals: Goal[] = []) {
  let now: Profile | null = stored && profile(stored);
  return fakeApi({
    getProfile: jest.fn(async () => now),
    saveProfile: jest.fn(async (p: ProfileIn) => (now = { ...profile(), ...now, ...p })),
    updateProfile: jest.fn(async (changes: ProfileUpdate) => (now = now && { ...now, ...(changes as Partial<ProfileIn>) })),
    listGoals: jest.fn(async () => [...goals]),
    createGoal: jest.fn(async (g: GoalIn) => {
      const created = goal({ target_date: null, event_distance_km: null, ...g } as Partial<Goal>);
      goals.push(created);
      return created;
    }),
  });
}

/** Renders the app with a fake API, already logged in or out (no secure storage involved). */
export function appProps(api: ReturnType<typeof fakeApi>, loggedIn: boolean) {
  return {
    createApi: () => api,
    tokens: memoryTokenStore(),
    restore: async () => loggedIn,
  };
}
