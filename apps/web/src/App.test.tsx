import type {
  ChatReply,
  Consent,
  DataKind,
  DeviceValues,
  IntegrationProvider,
  SyncRun,
  Consents,
  DailyTotals,
  Checkin,
  CheckinIn,
  Goal,
  MealCopyIn,
  MealDay,
  MealEntry,
  MealEntryEdit,
  MealEntryIn,
  NutritionTargets,
  Photo,
  PhotoKind,
  Profile,
  ProfileIn,
  ProfileUpdate,
  ProviderStatus,
  Recognition,
  TrainingLoad,
  Weight,
  WeightHistory,
  WeightIn,
  WeightSourceSummary,
  Workout,
  WorkoutIn,
  WorkoutSourceSummary,
} from "@buddy/api-client";
import { ApiError, ConsentRequiredError, NetworkError, type SyncResult } from "@buddy/api-client";
import { setAthleteZone } from "@buddy/shared";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import { I18nProvider } from "./i18n";
import { AppBoundary } from "./lib/ErrorBoundary";
import { skipCheckinOn } from "./lib/greeting";
import { reloadPage } from "./lib/reload";
import type { CoachApi } from "./lib/session";

/** The tab is shown again. First lets the page finish drawing, so that it listens. */
async function showTab(): Promise<void> {
  await act(async () => undefined);
  await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
}

vi.mock("./lib/reload", () => ({ reloadPage: vi.fn() }));

const PROFILE: Profile = {
  user_id: "00000000-0000-0000-0000-000000000001",
  birth_year: 1998,
  sex: "male",
  height_cm: 182,
  weight_kg: 79,
  experience: "intermediate",
  coach_style: "friendly",
  available_days_per_week: 5,
  minutes_per_session: 60,
  timezone: "Europe/Zurich",
  locale: "en",
  updated_at: "2026-11-18T10:00:00Z",
};

const GOAL: Goal = {
  id: "00000000-0000-0000-0000-000000000002",
  goal_type: "endurance_event",
  title: "Half Ironman",
  sport: "triathlon",
  target_weight_kg: null,
  event_distance_km: 113,
  target_date: "2027-06-20",
  priority: "primary",
  status: "active",
  created_at: "2026-11-18T10:00:00Z",
};

function checkinFor(day: string, c: CheckinIn, readiness?: Checkin["readiness"]): Checkin {
  return {
    day,
    sleep_quality: c.sleep_quality,
    soreness: c.soreness,
    mood: c.mood,
    sleep_hours: c.sleep_hours ?? null,
    hrv_ms: c.hrv_ms ?? null,
    resting_hr: c.resting_hr ?? null,
    pain: c.pain ?? false,
    readiness: readiness ?? { score: 81, level: "green", limiting_factors: [] },
  };
}

type ConsentState = { granted: boolean; current: boolean; changed_at: string | null };
const GIVEN: ConsentState = { granted: true, current: true, changed_at: "2026-11-18T10:00:00Z" };
const MISSING: ConsentState = { granted: false, current: false, changed_at: null };

function consents(health = GIVEN, ai = GIVEN, recipient = "Anthropic (USA)", photos = MISSING): Consents {
  return {
    consents: [
      { purpose: "health_data", ...health },
      { purpose: "ai_coach", ...ai },
      { purpose: "food_photos_ai", ...photos },
    ],
    ai_recipient: recipient,
  };
}


/** An account as `GET /integrations` lists it; Withings, offered and not connected by default. */
function account(changes: Partial<ProviderStatus> = {}): ProviderStatus {
  return {
    provider: "withings",
    available: true,
    connected: false,
    status: "not_connected",
    last_sync_at: null,
    last_error: null,
    kinds: ["weights"],
    imports: ["weights"],
    ...changes,
  };
}
const TOTP_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
const RECOVERY_CODES = Array.from({ length: 10 }, (_, i) => `abcd${i}-efgh${i}`.replace(/[0-9]/g, (d) => "klmnopqrst"[Number(d)]!));
const MFA_REQUIRED = {
  status: "mfa_required" as const,
  mfa_token: "mfa-token",
  methods: ["totp" as const, "recovery_code" as const],
  expires_in: 300,
};

function fakeApi(overrides: Partial<CoachApi> = {}): CoachApi {
  return {
    register: vi.fn(async () => ({ status: "check_email" })),
    login: vi.fn(async () => ({ status: "ok" as const })),
    completeMfa: vi.fn(async () => undefined),
    verify: vi.fn(async () => undefined),
    resendVerification: vi.fn(async () => undefined),
    forgotPassword: vi.fn(async () => undefined),
    resetPassword: vi.fn(async () => ({ status: "ok" as const })),
    resetPasswordMfa: vi.fn(async () => undefined),
    mfaStatus: vi.fn(async () => ({ totp: false, recovery_codes_left: 0 })),
    startTotp: vi.fn(async () => ({ secret: TOTP_SECRET, otpauth_uri: `otpauth://totp/Buddy%20Coach:ana@example.com?secret=${TOTP_SECRET}` })),
    confirmTotp: vi.fn(async () => RECOVERY_CODES),
    disableTotp: vi.fn(async () => undefined),
    renewRecoveryCodes: vi.fn(async () => RECOVERY_CODES.map((c) => c.replace("a", "b"))),
    startMfaRecovery: vi.fn(async () => "2099-12-21T09:30:00Z"),
    cancelMfaRecovery: vi.fn(async () => undefined),
    me: vi.fn(async () => ({ id: "u1", email: "athlete@example.com", is_active: true, created_at: "2026-01-01T00:00:00Z" })),
    requestEmailChange: vi.fn(async () => undefined),
    confirmEmailChange: vi.fn(async () => undefined),
    setBackupEmail: vi.fn(async () => undefined),
    verifyBackupEmail: vi.fn(async () => undefined),
    removeBackupEmail: vi.fn(async () => undefined),
    listSessions: vi.fn(async () => []),
    revokeSession: vi.fn(async () => undefined),
    revokeOtherSessions: vi.fn(async () => undefined),
    restoreSession: vi.fn(async () => "none" as const),
    forgetAccessToken: vi.fn(),
    logout: vi.fn(async () => undefined),
    getProfile: vi.fn(async () => PROFILE),
    saveProfile: vi.fn(async (p: ProfileIn) => ({ ...PROFILE, ...p })),
    updateProfile: vi.fn(async (changes: ProfileUpdate) => ({ ...PROFILE, ...changes }) as Profile),
    listGoals: vi.fn(async () => [GOAL]),
    createGoal: vi.fn(async () => GOAL),
    updateGoalStatus: vi.fn(async (id: string, status: Goal["status"]) => ({ ...GOAL, id, status })),
    updateGoal: vi.fn(async (id: string) => ({ ...GOAL, id })),
    chat: vi.fn(
      async (): Promise<ChatReply> => ({
        reply: "Aim for 2450 kcal today.",
        agent: "nutrition",
        tools_used: ["get_today_targets"],
        escalated: false,
        safety_category: "none",
        degraded: false,
        language: "en",
        turn_id: null,
          flag: null,
      }),
    ),
    coachConversation: vi.fn(async () => ({ turns: [], has_more: false, flag: null })),
    releaseRedFlag: vi.fn(async () => null),
    clearCoachConversation: vi.fn(async () => undefined),
    getTodayCheckin: vi.fn(async () => null),
    deviceValues: vi.fn(async (day = "2026-11-19"): Promise<DeviceValues> => ({
      day, sleep_hours: null, hrv_ms: null, resting_hr: null,
    })),
    getTodayTargets: vi.fn(async () => null),
    getPlannedWeek: vi.fn(async () => null),
    exportPlannedWeek: vi.fn(async () => new Blob()),
    exportPlannedWorkout: vi.fn(async () => new Blob()),
    getMicronutrients: vi.fn(async () => null),
    logWeight: vi.fn(async (w: WeightIn) => weightOf(w.weight_kg)),
    listWeights: vi.fn(async (): Promise<WeightHistory> => ({ weights: [], trend: [] })),
    deleteWeight: vi.fn(async () => undefined),
    logMeal: vi.fn(async (e: MealEntryIn): Promise<MealEntry> => mealOf(e.name, { grams: e.grams, kcal: e.kcal })),
    getMealDay: vi.fn(async (): Promise<MealDay> => ({ day: "2026-11-19", entries: [], totals: ZERO })),
    editMeal: vi.fn(async (id: string, changes: MealEntryEdit): Promise<MealEntry> => mealOf("Edited", { id, ...(changes as Partial<MealEntry>) })),
    recentFoods: vi.fn(async (): Promise<MealEntry[]> => []),
    deleteMeal: vi.fn(async () => undefined),
    getMealDayBefore: vi.fn(async (day: string): Promise<MealDay> => ({ day, entries: [], totals: ZERO })),
    copyMeal: vi.fn(async (): Promise<MealEntry[]> => []),
    deleteMeals: vi.fn(async () => undefined),
    listDailyTotals: vi.fn(async (): Promise<DailyTotals[]> => []),
    getTrainingLoad: vi.fn(async (): Promise<TrainingLoad> => LOAD),
    logWorkout: vi.fn(async (w: WorkoutIn) => workoutOf({ activity: w.activity, started_at: w.started_at })),
    listWorkouts: vi.fn(async (): Promise<Workout[]> => []),
    workoutFeedback: vi.fn(async (id: string) => workoutOf({ id })),
    editWorkout: vi.fn(async (id: string) => workoutOf({ id })),
    deleteWorkout: vi.fn(async () => undefined),
    listCheckins: vi.fn(async (): Promise<Checkin[]> => []),
    uploadPhoto: vi.fn(async (kind: PhotoKind): Promise<Photo> => photoOf("new", kind)),
    listPhotos: vi.fn(async (): Promise<Photo[]> => []),
    photoImage: vi.fn(async () => new Blob(["jpeg"], { type: "image/jpeg" })),
    deletePhoto: vi.fn(async () => undefined),
    recognitionStatus: vi.fn(async () => ({ enabled: false, provider_label: null })),
    recognisePhoto: vi.fn(async (): Promise<Recognition> => PASTA),
    uploadFit: vi.fn(async () => ({ created: 1, updated: 0, skipped: 0 })),
    workoutSources: vi.fn(async (): Promise<WorkoutSourceSummary[]> => []),
    weightSources: vi.fn(async (): Promise<WeightSourceSummary[]> => []),
    integrations: vi.fn(async (): Promise<ProviderStatus[]> => [account()]),
    setIntegrationImports: vi.fn(async (provider: IntegrationProvider, imports: DataKind[]) =>
      account({ provider, status: "connected", connected: true, imports }),
    ),
    integrationRuns: vi.fn(async (): Promise<SyncRun[]> => []),
    connectIntegration: vi.fn(async () => "https://account.withings.com/oauth2_user/authorize2?state=s"),
    finishIntegration: vi.fn(async () => ({ synced: true, last_sync_at: null, created: 2, updated: 0, skipped: 0 })),
    syncIntegration: vi.fn(async () => ({ synced: false, last_sync_at: null, created: 0, updated: 0, skipped: 0 })),
    disconnectIntegration: vi.fn(async () => undefined),
    saveTodayCheckin: vi.fn(async (c: CheckinIn) => checkinFor("2026-11-19", c)),
    saveCheckin: vi.fn(async (day: string, c: CheckinIn) => checkinFor(day, c)),
    exportDownload: vi.fn(async () => "http://localhost:8000/api/v1/privacy/export/download"),
    deleteAccount: vi.fn(async () => undefined),
    getConsents: vi.fn(async () => consents()),
    setConsent: vi.fn(async (purpose, granted) => ({
      purpose,
      granted,
      current: granted,
      changed_at: "2026-11-24T09:00:00Z",
    })),
    ...overrides,
  };
}

const LOAD: TrainingLoad = {
  today: { day: "2026-11-19", load: 0, fitness: 31.2, fatigue: 40.5, form: -9.3 },
  acute_chronic_ratio: 1.3,
  ramp: { last_week_load: 1500, this_week_load: 1700, max_allowed_load: 1800, verdict: "ok" },
  days: [
    { day: "2026-11-18", load: 300, fitness: 30.8, fatigue: 38.1, form: -7.3 },
    { day: "2026-11-19", load: 0, fitness: 31.2, fatigue: 40.5, form: -9.3 },
  ],
  excluded_activities: [],
};

function workoutOf(overrides: Partial<Workout> = {}): Workout {
  return {
    id: "r1",
    source: "garmin",
    activity: "running",
    started_at: "2026-11-18T06:30:00Z",
    day: "2026-11-18",
    duration_min: 50,
    distance_km: 10.2,
    elevation_gain_m: null,
    avg_hr: 150,
    max_hr: 172,
    kcal: 700,
    rpe: null,
    feeling: 3,
    pain: false,
    load: 312.4,
    load_source: "heart_rate",
    ...overrides,
  };
}

function photoOf(id: string, kind: PhotoKind = "meal"): Photo {
  return { id, kind, day: "2026-11-19", width: 1280, height: 960, created_at: "2026-11-19T07:00:00Z" };
}

const ZERO = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };

const PASTA: Recognition = {
  dish: "Pasta with tomato sauce",
  items: [
    { name: "pasta", grams: 180 },
    { name: "tomato sauce", grams: 100 },
  ],
  provider: "dev",
};

function mealOf(name: string, overrides: Partial<MealEntry> = {}): MealEntry {
  return {
    id: `m-${name}`,
    eaten_at: "2026-11-19T07:30:00Z",
    day: "2026-11-19",
    meal: "breakfast",
    name,
    grams: 80,
    kcal: 300,
    protein_g: 10.4,
    carbs_g: 47.2,
    fat_g: 5.6,
    source: "manual",
    barcode: null,
    ...overrides,
  };
}

function weightOf(weight_kg: number, overrides: Partial<Weight> = {}): Weight {
  return {
    id: `w-${weight_kg}`,
    source: "manual",
    measured_at: "2026-11-19T06:30:00Z",
    day: "2026-11-19",
    weight_kg,
    ...overrides,
  };
}

function renderAt(path: string, api: CoachApi, loggedIn: boolean) {
  window.history.pushState({}, "", path);
  return render(<App api={api} initiallyLoggedIn={loggedIn} />);
}

describe("web app", () => {
  it("shows an unreachable server on load instead of the login page, and tries again", async () => {
    const api = fakeApi({ restoreSession: vi.fn(async () => "unavailable" as const) });
    window.history.pushState({}, "", "/");
    render(<App api={api} />);
    expect(await screen.findByRole("heading", { name: "Can't reach Buddy Coach" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("You may be offline");
    expect(screen.queryByRole("form", { name: "Log in" })).not.toBeInTheDocument();

    vi.mocked(api.restoreSession).mockResolvedValueOnce("none");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("form", { name: "Log in" })).toBeInTheDocument();
    expect(api.restoreSession).toHaveBeenCalledTimes(2);
  });

  it("sends logged-out users to the login page", async () => {
    renderAt("/coach", fakeApi(), false);
    expect(await screen.findByRole("form", { name: "Log in" })).toBeInTheDocument();
  });

  it("goes to the page asked for after the login, and to the overview after logging out", async () => {
    renderAt("/training?x=1", fakeApi(), false);
    const logIn = async () => {
      await userEvent.type(await screen.findByLabelText("Email"), "martin@example.com");
      await userEvent.type(screen.getByLabelText("Password"), "long-password-1");
      await userEvent.click(screen.getByRole("button", { name: "Log in" }));
    };
    await logIn();
    expect(await screen.findByRole("heading", { level: 1, name: "Training" })).toBeInTheDocument();
    expect(window.location.pathname + window.location.search).toBe("/training?x=1");

    await userEvent.click(screen.getByRole("button", { name: "Log out" }));
    await logIn();
    expect(await screen.findByText("Half Ironman")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/");
  });

  it("logs in and shows the goals", async () => {
    const api = fakeApi();
    renderAt("/login", api, false);
    await userEvent.type(screen.getByLabelText("Email"), "martin@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "long-password-1");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));

    expect(api.login).toHaveBeenCalledWith("martin@example.com", "long-password-1");
    expect(await screen.findByText("Half Ironman")).toBeInTheDocument();
    expect(screen.getByText(/· main goal/)).toBeInTheDocument();
  });

  describe("two-step login", () => {
    async function logIn(api: CoachApi) {
      renderAt("/login", api, false);
      await userEvent.type(screen.getByLabelText("Email"), "martin@example.com");
      await userEvent.type(screen.getByLabelText("Password"), "long-password-1");
      await userEvent.click(screen.getByRole("button", { name: "Log in" }));
      return screen.findByRole("form", { name: "Second step" });
    }

    it("asks for the app's code after the password and then logs in", async () => {
      const api = fakeApi({ login: vi.fn(async () => MFA_REQUIRED) });
      const form = await logIn(api);
      expect(screen.getByRole("heading", { name: "Two-step login" })).toBeInTheDocument();
      const code = within(form).getByLabelText("Code from the app");
      expect(code).toHaveAttribute("autocomplete", "one-time-code");
      await userEvent.type(code, "123 456");
      await userEvent.click(within(form).getByRole("button", { name: "Continue" }));

      expect(api.completeMfa).toHaveBeenCalledWith("mfa-token", "totp", "123456");
      expect(await screen.findByText("Half Ironman")).toBeInTheDocument();
    });

    it("starts the 7-day recovery when the phone and the codes are lost and shows its date", async () => {
      const api = fakeApi({ login: vi.fn(async () => MFA_REQUIRED) });
      await logIn(api);
      await userEvent.click(screen.getByRole("button", { name: "Lost your phone and recovery codes?" }));
      expect(screen.getByText(/after a wait of 7 days/)).toBeInTheDocument();
      expect(api.startMfaRecovery).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole("button", { name: "Start the 7-day wait" }));

      expect(api.startMfaRecovery).toHaveBeenCalledWith("mfa-token");
      const status = await screen.findByRole("status");
      expect(status).toHaveTextContent(/From 21 December 2099 at \d\d:30, choose "Forgot password"/);
      // The step is used up: back to the password.
      await userEvent.click(screen.getByRole("button", { name: "Back to log in" }));
      expect(screen.getByRole("form", { name: "Log in" })).toBeInTheDocument();
    });

    it("says to reset the password when the recovery's wait is over", async () => {
      const api = fakeApi({
        login: vi.fn(async () => MFA_REQUIRED),
        startMfaRecovery: vi.fn(async () => "2026-01-01T00:00:00Z"),
      });
      await logIn(api);
      await userEvent.click(screen.getByRole("button", { name: "Lost your phone and recovery codes?" }));
      await userEvent.click(screen.getByRole("button", { name: "Start the 7-day wait" }));

      expect(await screen.findByRole("status")).toHaveTextContent("The wait is over");
    });

    it("sends back to the password when the step expired before starting a recovery", async () => {
      const api = fakeApi({
        login: vi.fn(async () => MFA_REQUIRED),
        startMfaRecovery: vi.fn(async () => {
          throw new ApiError(401, "mfa_expired", "This step has expired.");
        }),
      });
      await logIn(api);
      await userEvent.click(screen.getByRole("button", { name: "Lost your phone and recovery codes?" }));
      await userEvent.click(screen.getByRole("button", { name: "Start the 7-day wait" }));

      expect(await screen.findByRole("form", { name: "Log in" })).toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent("This took too long. Start again.");
    });

    it("takes a recovery code instead", async () => {
      const api = fakeApi({ login: vi.fn(async () => MFA_REQUIRED) });
      await logIn(api);
      await userEvent.click(screen.getByRole("button", { name: "Use a recovery code instead" }));
      expect(screen.getByText("Enter one of your recovery codes. Each one works once.")).toBeInTheDocument();
      const form = screen.getByRole("form", { name: "Second step" });
      await userEvent.type(within(form).getByLabelText("Recovery code"), "abcde-fghij");
      await userEvent.click(within(form).getByRole("button", { name: "Continue" }));

      expect(api.completeMfa).toHaveBeenCalledWith("mfa-token", "recovery_code", "abcde-fghij");
    });

    it("says a wrong code is wrong and stays on the step", async () => {
      const api = fakeApi({
        login: vi.fn(async () => MFA_REQUIRED),
        completeMfa: vi.fn(async () => {
          throw new ApiError(400, "invalid_code", "The code is wrong.");
        }),
      });
      const form = await logIn(api);
      await userEvent.type(within(form).getByLabelText("Code from the app"), "000000");
      await userEvent.click(within(form).getByRole("button", { name: "Continue" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(/Check that your phone's clock is right/);
      expect(within(form).getByLabelText("Code from the app")).toHaveValue("");
    });

    it("starts again from the password when the step has expired", async () => {
      const api = fakeApi({
        login: vi.fn(async () => MFA_REQUIRED),
        completeMfa: vi.fn(async () => {
          throw new ApiError(401, "mfa_expired", "This step has expired.");
        }),
      });
      const form = await logIn(api);
      await userEvent.type(within(form).getByLabelText("Code from the app"), "123456");
      await userEvent.click(within(form).getByRole("button", { name: "Continue" }));

      expect(await screen.findByRole("form", { name: "Log in" })).toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent("This took too long. Start again.");
    });
  });

  it("shows the server's error on failed login", async () => {
    const api = fakeApi({
      login: vi.fn(async () => {
        throw new ApiError(401, "unauthenticated", "Email or password is incorrect.");
      }),
    });
    renderAt("/login", api, false);
    await userEvent.type(screen.getByLabelText("Email"), "a@b.ch");
    await userEvent.type(screen.getByLabelText("Password"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Email or password is incorrect.");
  });

  it("registers with the health-data consent, then confirms the e-mail with the code", async () => {
    const api = fakeApi();
    renderAt("/login", api, false);
    await userEvent.click(screen.getByRole("button", { name: /Create an account/ }));
    await userEvent.type(screen.getByLabelText("Email"), "new@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "long-password-1");
    const consent = screen.getByRole("checkbox", { name: /processes my health data/ });
    expect(consent).not.toBeChecked();
    expect(consent).toBeRequired();
    expect(screen.getByRole("link", { name: "Read the privacy notice" })).toHaveAttribute("href", "/privacy");

    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(api.register).not.toHaveBeenCalled(); // the browser refuses an unticked required box

    await userEvent.click(consent);
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("heading", { name: "Check your inbox" })).toBeInTheDocument();
    expect(api.register).toHaveBeenCalledWith("new@example.com", "long-password-1", true, "en");
    expect(api.login).not.toHaveBeenCalled();

    // A code was just sent: the next one can be asked for in a minute.
    expect(screen.getByRole("button", { name: "Send a new code in 1 minute" })).toBeDisabled();

    const form = screen.getByRole("form", { name: "Confirm e-mail" });
    await userEvent.type(within(form).getByLabelText("Code from the e-mail"), "04 23-17");
    await userEvent.click(within(form).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(api.verify).toHaveBeenCalledWith("new@example.com", "042317", "long-password-1"));
    expect(await screen.findByText("Half Ironman")).toBeInTheDocument();
  });

  it("shows a wrong code's error and stays on the code step", async () => {
    const api = fakeApi({
      verify: vi.fn(async () => {
        throw new ApiError(400, "invalid_code", "The code is wrong or has expired. Ask for a new one.");
      }),
    });
    renderAt("/login", api, false);
    await userEvent.click(screen.getByRole("button", { name: /Create an account/ }));
    await userEvent.type(screen.getByLabelText("Email"), "new@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "long-password-1");
    await userEvent.click(screen.getByRole("checkbox", { name: /processes my health data/ }));
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    await userEvent.type(await screen.findByLabelText("Code from the e-mail"), "111111");
    await userEvent.click(screen.getByRole("button", { name: "Confirm" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The code is wrong or has expired.");
    expect(screen.getByRole("heading", { name: "Check your inbox" })).toBeInTheDocument();
  });

  it("asks for the code when an unconfirmed account logs in", async () => {
    const api = fakeApi({
      login: vi.fn(async () => {
        throw new ApiError(403, "email_not_verified", "Confirm your e-mail address with the code we sent.");
      }),
      verify: vi.fn(async () => {
        throw new ApiError(400, "invalid_code", "The code is wrong or has expired. Ask for a new one.");
      }),
    });
    renderAt("/login", api, false);
    await userEvent.type(screen.getByLabelText("Email"), "late@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "long-password-1");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));

    expect(await screen.findByText(/not confirmed yet/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Code from the e-mail"), "123456");
    await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
    // The password typed to log in goes with the code.
    await waitFor(() => expect(api.verify).toHaveBeenCalledWith("late@example.com", "123456", "long-password-1"));
    // No code was sent by logging in, so a new one can be asked for at once, then not for a minute.
    await userEvent.click(screen.getByRole("button", { name: "Send a new code" }));
    expect(api.resendVerification).toHaveBeenCalledWith("late@example.com", "en");
    expect(await screen.findByRole("status")).toHaveTextContent("a new code is on its way");
    expect(screen.getByRole("button", { name: "Send a new code in 1 minute" })).toBeDisabled();
    await userEvent.click(await screen.findByRole("button", { name: "Back to log in" }));
    expect(screen.getByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
  });

  it("blocks the app until the health-data consent is given", async () => {
    let given = false;
    const api = fakeApi({
      getConsents: vi.fn(async () => consents(given ? GIVEN : MISSING)),
      setConsent: vi.fn(async (purpose, granted) => {
        given = granted;
        return { purpose, granted, current: granted, changed_at: "2026-11-24T09:00:00Z" };
      }),
    });
    renderAt("/", api, true);

    expect(await screen.findByRole("heading", { name: "Your consent is needed" })).toBeInTheDocument();
    expect(screen.queryByText(/^You agreed before/)).not.toBeInTheDocument();
    expect(screen.queryByText("Half Ironman")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Settings" })).toHaveAttribute("href", "/settings");
    expect(screen.getByText(/download your data or delete your account/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "I agree" }));

    expect(api.setConsent).toHaveBeenCalledWith("health_data", true);
    expect(await screen.findByText("Half Ironman")).toBeInTheDocument();
  });

  it.each([
    ["en", /^You agreed before\. .* health check .* your allergies, and what the AI coach gets of them\.$/],
    ["mk", /^Веќе се согласи порано\. .*здравствената проверка .* алергиите, и што од нив добива AI-тренерот/],
    ["de", /^Du hast früher zugestimmt\. .*Gesundheits-Check .* deine Allergien und was der KI-Coach davon erhält/],
  ] as const)("tells who agreed to the earlier text what is new in it (%s)", async (locale, said) => {
    const earlier = { granted: true, current: false, changed_at: "2026-11-24T09:00:00Z" };
    const api = fakeApi({ getConsents: vi.fn(async () => consents(earlier)) });
    window.history.pushState({}, "", "/");
    render(<App api={api} initiallyLoggedIn locale={locale} />);
    expect(await screen.findByText(said)).toBeInTheDocument();
  });

  it("shows the consent screen when the server refuses for want of the health-data consent, then retries", async () => {
    let given = false;
    const getMealDay = vi.fn(async (): Promise<MealDay> => {
      if (!given) throw new ConsentRequiredError("This needs your consent for 'health_data'.", "health_data");
      return { day: "2026-11-19", entries: [mealOf("Oats")], totals: ZERO };
    });
    const api = fakeApi({
      getMealDay,
      setConsent: vi.fn(async (purpose, granted) => {
        given = granted;
        return { purpose, granted, current: granted, changed_at: "2026-11-24T09:00:00Z" };
      }),
    });
    renderAt("/food", api, true); // the consents loaded on start still say "given"

    expect(await screen.findByRole("heading", { name: "Your consent is needed" })).toBeInTheDocument();
    expect(screen.getByText(/stays until you delete it/)).toBeInTheDocument();
    const calls = getMealDay.mock.calls.length;
    await userEvent.click(screen.getByRole("button", { name: "I agree" }));

    expect(api.setConsent).toHaveBeenCalledWith("health_data", true);
    expect(await screen.findByText("Oats")).toBeInTheDocument();
    expect(getMealDay.mock.calls.length).toBeGreaterThan(calls);
  });

  it("ignores consent refusals for other purposes in the consent screen", async () => {
    const api = fakeApi({
      chat: vi.fn(async (): Promise<ChatReply> => {
        throw new ConsentRequiredError("This needs your consent for 'ai_coach'.", "ai_coach");
      }),
    });
    renderAt("/coach", api, true);
    await userEvent.type(await screen.findByRole("textbox"), "hi");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(api.chat).toHaveBeenCalled());
    expect(screen.queryByRole("heading", { name: "Your consent is needed" })).not.toBeInTheDocument();
  });

  it("withdraws the health-data consent in Settings; the other pages then show the consent screen", async () => {
    let given = true;
    const refuseUnlessGiven = <T,>(value: T) =>
      vi.fn(async () => {
        if (!given) throw new ConsentRequiredError("This needs your consent for 'health_data'.", "health_data");
        return value;
      });
    const api = fakeApi({
      listGoals: refuseUnlessGiven([GOAL]),
      getProfile: refuseUnlessGiven(PROFILE),
      setConsent: vi.fn(async (purpose, granted) => {
        if (purpose === "health_data") given = granted;
        return { purpose, granted, current: granted, changed_at: "2026-11-24T09:00:00Z" };
      }),
    });
    renderAt("/settings", api, true);
    const card = within(await screen.findByRole("region", { name: "Privacy" }));
    const toggle = await card.findByRole("switch", { name: "Allow processing of my health data" });
    expect(toggle).toBeChecked();
    // A typed password in the same page survives the consent changes (Settings never remounts).
    await userEvent.type(screen.getByLabelText("Password"), "kept-password");

    await userEvent.click(toggle); // asks first; Cancel keeps the consent
    expect(card.getByText(/Withdraw your consent\?/)).toBeInTheDocument();
    await userEvent.click(card.getByRole("button", { name: "Cancel" }));
    expect(api.setConsent).not.toHaveBeenCalled();
    expect(toggle).toBeChecked();

    await userEvent.click(toggle);
    await userEvent.click(card.getByRole("button", { name: "Withdraw consent" }));
    expect(api.setConsent).toHaveBeenCalledWith("health_data", false);
    await waitFor(() => expect(toggle).not.toBeChecked());
    expect(card.getByText(/Stored data stays until you delete it\./)).toBeInTheDocument();
    await userEvent.click(toggle); // giving it again needs no confirmation
    await waitFor(() => expect(toggle).toBeChecked());
    expect(screen.getByLabelText("Password")).toHaveValue("kept-password");
    await userEvent.click(toggle);
    await userEvent.click(card.getByRole("button", { name: "Withdraw consent" }));
    await waitFor(() => expect(toggle).not.toBeChecked());

    const nav = screen.getByRole("navigation", { name: "Main" });
    await userEvent.click(within(nav).getByRole("link", { name: "Overview" }));
    expect(await screen.findByRole("heading", { name: "Your consent is needed" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "I agree" }));
    expect(await screen.findByText("Half Ironman")).toBeInTheDocument();
  });

  it("saves the language in the profile again once the health-data consent is given", async () => {
    let given = false;
    const api = fakeApi({
      getConsents: vi.fn(async () => consents(MISSING)),
      setConsent: vi.fn(async (purpose, granted) => {
        given = granted;
        return { purpose, granted, current: granted, changed_at: "2026-11-24T09:00:00Z" };
      }),
    });
    window.history.pushState({}, "", "/");
    render(<App api={api} initiallyLoggedIn locale="mk" />);
    await userEvent.click(await screen.findByRole("button", { name: "Се согласувам" }));
    expect(given).toBe(true);
    await waitFor(() => expect(api.updateProfile).toHaveBeenCalledWith({ locale: "mk" }));
  });

  it("keeps settings reachable without the health-data consent, to delete the account", async () => {
    const api = fakeApi({ getConsents: vi.fn(async () => consents(MISSING)) });
    renderAt("/settings", api, true);
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete my account" })).toBeInTheDocument();
    expect(screen.getByText(/^One ZIP file with .*, sleep and recovery values from your devices,/)).toBeInTheDocument();
    expect(screen.getByText("sleep and recovery values from your devices")).toBeInTheDocument();
  });

  it("shows the privacy notice to logged-out visitors", async () => {
    renderAt("/privacy", fakeApi(), false);
    expect(await screen.findByRole("heading", { level: 1, name: "Privacy notice" })).toBeInTheDocument();
    expect(
      screen.getByText(
        "We ask for your explicit consent to process health data (revFADP Art. 6 para. 7; GDPR Art. 9(2)(a)). " +
          "You can withdraw it at any time; this stops future processing only.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/the AI provider this server uses/)).toBeInTheDocument();
    expect(screen.getByText("To be added before launch.")).toBeInTheDocument();
    expect(screen.getByText(/Server logs are kept for 14 days/)).toHaveTextContent(
      "no access logs with IP addresses",
    );
    expect(document.body.textContent).not.toMatch(/compliant|we protect/i);
  });

  it("names the AI recipient in the privacy notice when logged in", async () => {
    renderAt("/privacy", fakeApi(), true);
    expect(await screen.findByText(/go to: Anthropic \(USA\)\./)).toBeInTheDocument();
  });

  it("names who receives meal photos in the privacy notice, where food recognition is on", async () => {
    const api = fakeApi({
      recognitionStatus: vi.fn(async () => ({ enabled: true, provider_label: "none: a model on this server" })),
    });
    renderAt("/privacy", api, true);
    expect(
      await screen.findByText(/Food recognition: the meal photo you choose, .* goes to: no one: a model on this server\./),
    ).toBeInTheDocument();
    expect(screen.getByText(/Recognising the food on a meal photo, only if you allow it/)).toBeInTheDocument();
  });

  it("leaves meal photos out of the recipients where food recognition is off", async () => {
    const api = fakeApi();
    renderAt("/privacy", api, true);
    await screen.findByText(/go to: Anthropic \(USA\)\./);
    await waitFor(() => expect(api.recognitionStatus).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText(/^Food recognition:/)).not.toBeInTheDocument());
  });

  it("sends users without a profile to onboarding and saves it", async () => {
    const api = fakeApi({ getProfile: vi.fn(async () => null), updateProfile: vi.fn(async () => null) });
    renderAt("/", api, true);

    const form = await screen.findByRole("form", { name: "Profile" });
    expect(form).toBeInTheDocument();
    // Body data starts empty: nothing is submitted unless the user enters it.
    expect(screen.getByLabelText("Weight (kg)")).toHaveValue("");
    await userEvent.type(screen.getByLabelText("Birth year"), "1998");
    await userEvent.selectOptions(screen.getByLabelText("Sex"), "male");
    await userEvent.type(screen.getByLabelText("Height (cm)"), "182");
    await userEvent.type(screen.getByLabelText("Weight (kg)"), "79");
    await userEvent.click(screen.getByRole("button", { name: "Save and continue" }));

    await waitFor(() => expect(api.saveProfile).toHaveBeenCalled());
    expect(vi.mocked(api.saveProfile).mock.calls[0]?.[0]).toMatchObject({
      birth_year: 1998,
      sex: "male",
      height_cm: 182,
      weight_kg: 79,
    });
  });

  describe("the guided start", () => {
    /** An API that remembers the profile and the goals, as a new athlete meets it. */
    function newAthlete(stored: Partial<Profile> | null = null, goals: Goal[] = [], more: Partial<CoachApi> = {}) {
      let profile: Profile | null = stored && { ...PROFILE, ...stored };
      return fakeApi({
        getProfile: vi.fn(async () => profile),
        saveProfile: vi.fn(async (p: ProfileIn) => (profile = { ...PROFILE, ...profile, ...p })),
        updateProfile: vi.fn(async (changes: ProfileUpdate) => (profile = profile && ({ ...profile, ...changes } as Profile))),
        listGoals: vi.fn(async () => goals),
        createGoal: vi.fn(async (g) => {
          const goal = { ...GOAL, ...g } as Goal;
          goals.push(goal);
          return goal;
        }),
        ...more,
      });
    }
    const title = (name: string) => screen.findByRole("heading", { level: 1, name });
    const press = async (name: string) => userEvent.click(await screen.findByRole("button", { name }));
    async function fillProfile() {
      await userEvent.type(await screen.findByLabelText("Birth year"), "1998");
      await userEvent.selectOptions(screen.getByLabelText("Sex"), "male");
      await userEvent.type(screen.getByLabelText("Height (cm)"), "182");
      await userEvent.type(screen.getByLabelText("Weight (kg)"), "79");
      await press("Save and continue");
    }

    /** From the ordinary day to the goal, without an answer in between. */
    async function skipHealthAndFood() {
      await title("Health check");
      await press("Skip this step");
      await title("How you eat");
      await press("Skip this step");
    }
    /** The steps before the goal are answered. */
    const ANSWERED = { daily_movement: "mostly_sitting", health_points: [], allergies: [] } satisfies Partial<Profile>;

    it("leads a new athlete through all steps to the check-in", async () => {
      const api = newAthlete();
      renderAt("/", api, true);
      expect(await title("About you")).toHaveAccessibleDescription("Step 1 of 6");
      // Daily movement has a step of its own.
      expect(screen.queryByLabelText("An ordinary day outside training")).not.toBeInTheDocument();
      await fillProfile();

      const day = await title("Your ordinary day");
      expect(day).toHaveFocus();
      expect(day).toHaveAccessibleDescription("Step 2 of 6");
      expect(vi.mocked(api.saveProfile).mock.calls[0]?.[0]).toMatchObject({ setup_open: true });
      await userEvent.click(screen.getByRole("radio", { name: /^On your feet most of the day/ }));
      await press("Save and continue");

      expect(await title("Health check")).toHaveFocus();
      expect(api.updateProfile).toHaveBeenLastCalledWith({ daily_movement: "mostly_on_feet" });
      await userEvent.click(screen.getByRole("checkbox", { name: /^High blood pressure/ }));
      expect(screen.getByText(/^See a doctor before you start\./)).toBeInTheDocument();
      await press("Save and continue");

      expect(await title("How you eat")).toHaveFocus();
      expect(api.updateProfile).toHaveBeenLastCalledWith({
        health_points: ["high_blood_pressure"],
        injury_areas: null,
        cleared_points: null,
      });
      await userEvent.click(screen.getByRole("radio", { name: /^Vegetarian/ }));
      await userEvent.click(screen.getByRole("checkbox", { name: "Nuts" }));
      await press("Save and continue");

      expect(await title("Your main goal")).toHaveFocus();
      expect(api.updateProfile).toHaveBeenLastCalledWith({
        diet_type: "vegetarian",
        allergies: ["nuts"],
        meals_per_day: null,
      });
      expect(screen.queryByRole("checkbox", { name: /main goal/ })).not.toBeInTheDocument();
      await userEvent.selectOptions(screen.getByLabelText("Type"), "strength");
      await press("Save and continue"); // the title may stay empty

      expect(await title("Connect a watch or your phone")).toHaveFocus();
      expect(api.createGoal).toHaveBeenCalledWith({ goal_type: "strength", title: "Strength", priority: "primary" });
      expect(await screen.findByRole("button", { name: "Connect Withings" })).toBeInTheDocument();
      expect(screen.getByRole("img", { name: /^QR code that opens/ })).toBeInTheDocument();
      await press("Go to the overview");

      expect(await screen.findByRole("heading", { name: "First: how are you today?" })).toBeInTheDocument();
      expect(api.updateProfile).toHaveBeenLastCalledWith({ setup_open: false });
      expect(api.saveProfile).toHaveBeenCalledTimes(1); // to create it
      await press("Start the check-in");
      await waitFor(() =>
        expect(within(screen.getByRole("form", { name: "Daily check-in" })).getAllByRole("radio")[0]).toHaveFocus(),
      );
    });

    it("skips every step the server does not need and saves nothing for them", async () => {
      const api = newAthlete();
      renderAt("/", api, true);
      expect(await title("About you")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Skip this step" })).not.toBeInTheDocument();
      await fillProfile();
      await title("Your ordinary day");
      await press("Skip this step");
      await skipHealthAndFood();
      await title("Your main goal");
      await press("Skip this step");
      await title("Connect a watch or your phone");
      expect(api.updateProfile).toHaveBeenCalledTimes(1); // no profile yet: created instead
      await press("Go to the overview");
      await screen.findByRole("heading", { name: "First: how are you today?" });
      expect(api.createGoal).not.toHaveBeenCalled();
      expect(api.updateProfile).toHaveBeenLastCalledWith({ setup_open: false });
    });

    it("goes back without losing what was typed or chosen", async () => {
      renderAt("/", newAthlete(), true);
      await fillProfile();
      await title("Your ordinary day");
      await userEvent.click(screen.getByRole("radio", { name: /^Physical work/ }));
      await press("Skip this step");
      await skipHealthAndFood();
      await title("Your main goal");
      await userEvent.type(screen.getByLabelText("Title – optional"), "Get stronger");
      await press("Back");
      await title("How you eat");
      await press("Back");
      await title("Health check");
      await press("Back");
      expect(await title("Your ordinary day")).toHaveFocus();
      expect(screen.getByRole("radio", { name: /^Physical work/ })).toBeChecked();
      await press("Back");
      await title("About you");
      expect(screen.getByLabelText("Weight (kg)")).toHaveValue("79");
      await press("Save and continue");
      await title("Your ordinary day");
      await press("Skip this step");
      await skipHealthAndFood();
      await title("Your main goal");
      expect(screen.getByLabelText("Title – optional")).toHaveValue("Get stronger");
    });

    it("does not create a second goal after going back", async () => {
      const api = newAthlete({ ...ANSWERED, setup_open: true });
      renderAt("/", api, true);
      await title("Your main goal");
      await press("Save and continue");
      await title("Connect a watch or your phone");
      await press("Back");
      await title("Your main goal");
      expect(screen.getByText(/^Your main goal: General fitness\./)).toBeInTheDocument();
      expect(screen.queryByLabelText("Type")).not.toBeInTheDocument();
      await press("Continue");
      await title("Connect a watch or your phone");
      expect(api.createGoal).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["the ordinary day", {}, [], "Your ordinary day"],
      ["the health check", { daily_movement: "mostly_sitting" as const }, [GOAL], "Health check"],
      ["how you eat", { daily_movement: "mostly_sitting" as const, health_points: [] }, [GOAL], "How you eat"],
      ["the goal", ANSWERED, [], "Your main goal"],
      ["the connection", ANSWERED, [GOAL], "Connect a watch or your phone"],
    ])("comes back at %s when that is the first open step", async (_, saved, goals, name) => {
      renderAt("/", newAthlete({ ...saved, setup_open: true }, goals), true);
      expect(await title(name)).toBeInTheDocument();
    });

    it("needs a choice to save the ordinary day", async () => {
      const api = newAthlete({ setup_open: true });
      renderAt("/", api, true);
      await title("Your ordinary day");
      await press("Save and continue");
      expect(api.updateProfile).not.toHaveBeenCalled();
      expect(screen.getByRole("radio", { name: /^Mostly sitting/ })).toBeInvalid();
    });

    it("only goes forward with a stored answer that was not changed", async () => {
      const api = newAthlete({ setup_open: true, daily_movement: "mostly_sitting" });
      renderAt("/", api, true);
      await title("Health check");
      await press("Back");
      await title("Your ordinary day");
      await press("Save and continue");
      await title("Health check");
      expect(api.updateProfile).not.toHaveBeenCalled();
    });

    it("stays on the step and says so when saving fails", async () => {
      const api = newAthlete({ ...ANSWERED, setup_open: true }, [GOAL]);
      renderAt("/", api, true);
      await title("Connect a watch or your phone");
      vi.mocked(api.updateProfile).mockRejectedValueOnce(new ApiError(500, "internal_error", "Something went wrong on our side."));
      await press("Go to the overview");
      expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong");
      await press("Go to the overview");
      expect(await screen.findByRole("heading", { name: "First: how are you today?" })).toBeInTheDocument();
    });

    it("shows one error at a time in the last step", async () => {
      const down = async () => Promise.reject(new NetworkError(null));
      const api = newAthlete({ ...ANSWERED, setup_open: true }, [GOAL], {
        connectIntegration: vi.fn(down),
      });
      renderAt("/", api, true);
      await press("Connect Withings");
      expect(await screen.findByRole("alert")).toHaveTextContent(/cannot be reached/);
      vi.mocked(api.updateProfile).mockImplementationOnce(down);
      await press("Go to the overview");
      await waitFor(() => expect(api.updateProfile).toHaveBeenCalled());
      await waitFor(() => expect(screen.getByRole("button", { name: "Go to the overview" })).toBeEnabled());
      expect(screen.getAllByRole("alert")).toHaveLength(1);
    });

    it("goes on at the last step after connecting there, also when the steps before were skipped", async () => {
      sessionStorage.setItem("buddy.connecting", "withings");
      sessionStorage.setItem("buddy.start-step", "6"); // as the sign-in of the last step leaves it
      renderAt("/connections/callback?code=abc&state=xyz", newAthlete({ setup_open: true }), true);
      expect(await screen.findByText(/^Withings is connected/)).toBeInTheDocument();
      expect(window.location.href).toMatch(/\/connections$/);
      expect(sessionStorage.getItem("buddy.start-step")).toBeNull();
      await userEvent.click(screen.getByRole("link", { name: "Continue" }));
      expect(await title("Connect a watch or your phone")).toBeInTheDocument();
    });

    it("saves an ordinary day chosen again after the answer to another one was lost", async () => {
      const api = newAthlete({ setup_open: true, daily_movement: "mostly_sitting" });
      const store = vi.mocked(api.updateProfile).getMockImplementation()!;
      renderAt("/", api, true);
      await title("Health check");
      await press("Back");
      await title("Your ordinary day");
      vi.mocked(api.updateProfile).mockImplementationOnce(async (changes) => {
        await store(changes);
        throw new NetworkError(null);
      });
      await userEvent.click(screen.getByRole("radio", { name: /^Physical work/ }));
      await press("Save and continue");
      await screen.findByRole("alert");
      await userEvent.click(screen.getByRole("radio", { name: /^Mostly sitting/ }));
      await press("Save and continue");
      await title("Health check");
      expect((await api.getProfile())?.daily_movement).toBe("mostly_sitting");
    });

    it("saves the old value typed back after the answer to a change was lost", async () => {
      const api = newAthlete({});
      const store = vi.mocked(api.updateProfile).getMockImplementation()!;
      renderAt("/onboarding", api, true);
      const weight = await screen.findByLabelText("Weight (kg)");
      vi.mocked(api.updateProfile).mockImplementationOnce(async (changes) => {
        await store(changes);
        throw new NetworkError(null);
      });
      await userEvent.clear(weight);
      await userEvent.type(weight, "78");
      await press("Save");
      await screen.findByRole("alert");
      await userEvent.clear(weight);
      await userEvent.type(weight, "79");
      await press("Save");
      expect(await screen.findByRole("heading", { name: "Your goals" })).toBeInTheDocument();
      expect(api.updateProfile).toHaveBeenLastCalledWith({ weight_kg: 79 });
      expect((await api.getProfile())?.weight_kg).toBe(79);
    });

    it("shows a link back on other pages while it is not finished", async () => {
      renderAt("/training", newAthlete({ setup_open: true }), true);
      expect(await screen.findByText(/Your setup is not finished yet\./)).toBeInTheDocument();
      await userEvent.click(screen.getByRole("link", { name: "Continue" }));
      expect(await title("Your ordinary day")).toBeInTheDocument();
    });

    it("keeps what was saved elsewhere since the form was opened, in the start and in the profile", async () => {
      for (const stored of [null, {}]) {
        const api = newAthlete(stored);
        const { unmount } = renderAt("/onboarding", api, true);
        if (stored) await screen.findByRole("button", { name: "Save" });
        else {
          await fillProfile();
          await title("Your ordinary day");
          await press("Back");
          await title("About you");
        }
        await api.updateProfile({ locale: "mk", weight_kg: 77.1 }); // the switcher, a scale
        await userEvent.clear(screen.getByLabelText("Height (cm)"));
        await userEvent.type(screen.getByLabelText("Height (cm)"), "183");
        await press(stored ? "Save" : "Save and continue");
        await waitFor(() => expect(api.updateProfile).toHaveBeenLastCalledWith({ height_cm: 183 }));
        expect(await api.getProfile()).toMatchObject({ locale: "mk", weight_kg: 77.1, height_cm: 183 });
        unmount();
      }
    });

    it("sends nothing when the profile was opened and not changed", async () => {
      const api = newAthlete({});
      renderAt("/onboarding", api, true);
      await press("Save");
      expect(await screen.findByRole("heading", { name: "Your goals" })).toBeInTheDocument();
      expect(api.updateProfile).not.toHaveBeenCalled();
      expect(api.saveProfile).not.toHaveBeenCalled();
    });

    it("does not open again from a second tab once it is finished", async () => {
      const api = newAthlete();
      renderAt("/", api, true);
      await screen.findByLabelText("Birth year");
      await api.saveProfile({ ...PROFILE, setup_open: false }); // the other tab went to the end
      vi.mocked(api.saveProfile).mockClear();
      await fillProfile();
      await title("Your ordinary day");
      expect(api.updateProfile).toHaveBeenLastCalledWith({ birth_year: 1998, sex: "male", height_cm: 182, weight_kg: 79 });
      expect(api.saveProfile).not.toHaveBeenCalled();
      expect((await api.getProfile())?.setup_open).toBe(false);
    });

    it("stays where the athlete went when a slow save answers late", async () => {
      const api = newAthlete();
      renderAt("/", api, true);
      await fillProfile();
      await title("Your ordinary day");
      let answer!: () => void;
      vi.mocked(api.updateProfile).mockImplementationOnce(
        () => new Promise((resolve) => (answer = () => resolve(PROFILE))),
      );
      await userEvent.click(screen.getByRole("radio", { name: /^Mostly sitting/ }));
      await press("Save and continue");
      await waitFor(() => expect(answer).toBeDefined());
      act(() => window.history.back());
      await title("About you");
      await act(async () => answer());
      await waitFor(() => expect(screen.getByRole("button", { name: "Save and continue" })).toBeEnabled());
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("About you");
    });

    it("shows the first check-in only on the day the start was finished", async () => {
      window.history.pushState({ usr: { started: "2026-01-01" }, key: "k", idx: 0 }, "", "/");
      render(<App api={newAthlete({})} initiallyLoggedIn />);
      expect(await screen.findByRole("form", { name: "Daily check-in" })).toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "First: how are you today?" })).not.toBeInTheDocument();
    });

    it("never sends an existing athlete into it, whatever is missing", async () => {
      renderAt("/", newAthlete({}), true); // no daily movement, no goal
      expect(await screen.findByRole("heading", { name: "Your goals" })).toBeInTheDocument();
      expect(screen.queryByText(/setup is not finished/)).not.toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "First: how are you today?" })).not.toBeInTheDocument();
    });

    const TARGETS: NutritionTargets = {
      day: "2026-11-19",
      goal: "maintain",
      kcal: 2552,
      protein_g: 126,
      carbs_g: 352,
      fat_g: 71,
      maintenance_kcal: 2552,
      floor_applied: false,
      training_kcal_estimated: true,
      reasons: [{ code: "movement_assumed" }],
    };

    it("hints at daily movement under the targets until it is answered in the profile", async () => {
      const api = newAthlete({}, [], { getTodayTargets: vi.fn(async () => TARGETS) });
      renderAt("/", api, true);
      await userEvent.click(await screen.findByRole("link", { name: "Say how much you move on an ordinary day" }));
      const day = await screen.findByLabelText("An ordinary day outside training");
      expect(day).toHaveFocus(); // the form opens at the question
      expect(day).toHaveDisplayValue("Not answered yet");
      expect(day).toHaveAccessibleDescription(/unless you log it as training/);
      await userEvent.selectOptions(day, "On your feet part of the day");
      expect(day).toHaveAccessibleDescription(/^Sitting, with walking and standing in between.*unless you log it/);
      vi.mocked(api.getTodayTargets).mockResolvedValue({ ...TARGETS, reasons: [{ code: "movement_partly_on_feet" }] });
      await press("Save");
      expect(await screen.findByText(/^Includes your ordinary day .*: on your feet part of the day\.$/)).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: /ordinary day/ })).not.toBeInTheDocument();
      expect(api.updateProfile).toHaveBeenCalledWith({ daily_movement: "partly_on_feet" });
    });

    it("needs an answer to save the health check or how you eat, and takes no for one", async () => {
      const api = newAthlete({ setup_open: true, daily_movement: "mostly_sitting" });
      renderAt("/", api, true);
      await title("Health check");
      await press("Save and continue");
      expect(screen.getByRole("alert")).toHaveTextContent("Tick what applies, or “None of these”.");
      expect(api.updateProfile).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole("checkbox", { name: /^Diabetes/ }));
      await userEvent.click(screen.getByRole("checkbox", { name: "None of these" }));
      expect(screen.getByRole("checkbox", { name: /^Diabetes/ })).not.toBeChecked();
      await press("Save and continue");
      await title("How you eat");
      expect((await api.getProfile())?.health_points).toEqual([]);
      await press("Save and continue");
      expect(screen.getByRole("alert")).toHaveTextContent("Answer at least one question.");
      await userEvent.click(screen.getByRole("checkbox", { name: "No allergies or intolerances" }));
      await press("Save and continue");
      await title("Your main goal");
      expect((await api.getProfile())?.allergies).toEqual([]);
    });
  });

  describe("the health check and the food habits in the profile", () => {
    const form = async (name: string) => within(await screen.findByRole("form", { name }));
    function withProfile(stored: Partial<Profile>, more: Partial<CoachApi> = {}) {
      let profile: Profile = { ...PROFILE, ...stored };
      return fakeApi({
        getProfile: vi.fn(async () => profile),
        updateProfile: vi.fn(async (changes: ProfileUpdate) => (profile = { ...profile, ...changes } as Profile)),
        ...more,
      });
    }

    it("names the injured area, and a doctor's word does not cover a point added later", async () => {
      const api = withProfile({});
      renderAt("/onboarding", api, true);
      const check = await form("Health check");
      await userEvent.click(check.getByRole("checkbox", { name: /^An injury/ }));
      await userEvent.click(check.getByRole("checkbox", { name: "Knee" }));
      await userEvent.click(check.getByRole("checkbox", { name: "A doctor has cleared me for training" }));
      expect(check.queryByText(/^See a doctor before you start/)).not.toBeInTheDocument();
      await userEvent.click(check.getByRole("button", { name: "Save the health check" }));
      expect(await check.findByText("Saved.")).toBeInTheDocument();
      expect(api.updateProfile).toHaveBeenLastCalledWith({
        health_points: ["injury"],
        injury_areas: ["knee"],
        cleared_points: ["injury"],
      });

      await userEvent.click(check.getByRole("checkbox", { name: /^Pain or pressure in the chest/ }));
      expect(check.getByRole("checkbox", { name: "A doctor has cleared me for training" })).not.toBeChecked();
      expect(check.getByText(/call 144 in Switzerland or 112/)).toBeInTheDocument();
      expect(screen.getByRole("heading", { level: 1, name: "Your profile" })).toBeInTheDocument(); // stays here
    });

    it("offers no doctor's word for training under supervision only", async () => {
      renderAt("/onboarding", withProfile({ health_points: ["supervised_only"] }), true);
      const check = await form("Health check");
      expect(check.getByRole("checkbox", { name: /only under supervision/ })).toBeChecked();
      expect(check.queryByRole("checkbox", { name: /has cleared me/ })).not.toBeInTheDocument();
    });

    it("deletes the answers", async () => {
      const api = withProfile({ diet_type: "halal", allergies: ["milk"], meals_per_day: 3 });
      renderAt("/onboarding", api, true);
      const food = await form("How you eat");
      await userEvent.click(food.getByRole("button", { name: "Delete these answers" }));
      expect(await food.findByText("Deleted.")).toBeInTheDocument();
      expect(api.updateProfile).toHaveBeenLastCalledWith({ diet_type: null, allergies: null, meals_per_day: null });
      expect(food.getByRole("radio", { name: "Halal" })).not.toBeChecked();
      expect(food.queryByRole("button", { name: "Delete these answers" })).not.toBeInTheDocument();
    });

    it("keeps the answers on the page when saving fails", async () => {
      const api = withProfile({}, { updateProfile: vi.fn(async () => Promise.reject(new NetworkError(null))) });
      renderAt("/onboarding", api, true);
      const food = await form("How you eat");
      await userEvent.click(food.getByRole("radio", { name: /^Vegan/ }));
      expect(food.getByText(/vitamin B12/)).toBeInTheDocument();
      await userEvent.click(food.getByRole("button", { name: "Save how you eat" }));
      expect(await food.findByRole("alert")).toHaveTextContent(/cannot be reached/);
      expect(food.getByRole("radio", { name: /^Vegan/ })).toBeChecked();
    });

    it("reminds of the allergies where food is added, and only then", async () => {
      const { unmount } = renderAt("/food", withProfile({ allergies: ["nuts", "milk"] }), true);
      expect(await screen.findByText(/^Your allergies and intolerances: nuts, milk and lactose\. Foods here are not checked/)).toBeInTheDocument();
      unmount();
      renderAt("/food", withProfile({ allergies: [] }), true);
      await screen.findByRole("heading", { level: 1, name: "Food" });
      expect(screen.queryByText(/^Your allergies/)).not.toBeInTheDocument();
    });
  });

  it("reads decimal commas in the profile and refuses numbers that are none or out of range", async () => {
    const api = fakeApi();
    renderAt("/onboarding", api, true);
    const type = async (label: string, text: string) => {
      const field = await screen.findByLabelText(label);
      await userEvent.clear(field);
      await userEvent.type(field, text);
    };
    const save = () => userEvent.click(screen.getByRole("button", { name: "Save" }));
    for (const [label, wrong, right, message] of [
      ["Weight (kg)", "7,2,5", "72,5", "Weight (kg): enter 30 to 300."],
      ["Height (cm)", "1,78", "178.5", "Height (cm): enter 100 to 250."],
      ["Training days per week", "3,5", "4", "Training days per week: enter 1 to 7."],
      ["Minutes per session", "1.000", "60", "Minutes per session: enter 10 to 600."],
      ["Birth year", "2015", "1998", "Buddy Coach is for people aged 18 and over."],
    ] as const) {
      await type(label, wrong);
      await save();
      expect(screen.getByRole("alert"), label).toHaveTextContent(message);
      await type(label, right);
    }
    expect(api.updateProfile).not.toHaveBeenCalled();
    await save();
    expect(api.updateProfile).toHaveBeenCalledWith({ weight_kg: 72.5, height_cm: 178.5, available_days_per_week: 4 });
  });

  it("shows an error instead of an empty profile form when loading fails", async () => {
    const api = fakeApi({
      getProfile: vi.fn(async () => {
        throw new ApiError(500, "internal_error", "Something went wrong on our side.");
      }),
    });
    renderAt("/onboarding", api, true);
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong");
    expect(screen.queryByRole("form", { name: "Profile" })).not.toBeInTheDocument();
  });

  it("creates a weight goal with a target weight", async () => {
    const api = fakeApi();
    renderAt("/", api, true);
    await screen.findByText("Half Ironman");
    await userEvent.click(screen.getByRole("button", { name: "New goal" }));

    await userEvent.selectOptions(screen.getByLabelText("Type"), "lose_weight");
    await userEvent.type(screen.getByLabelText("Title"), "Race weight");
    await userEvent.type(screen.getByLabelText("Target weight (kg)"), "75");
    await userEvent.click(screen.getByRole("button", { name: "Add goal" }));

    await waitFor(() => expect(api.createGoal).toHaveBeenCalled());
    // A main goal already exists, so a new goal is secondary unless the user says otherwise.
    expect(vi.mocked(api.createGoal).mock.calls[0]?.[0]).toEqual({
      goal_type: "lose_weight",
      title: "Race weight",
      target_weight_kg: 75,
      priority: "secondary",
    });
  });

  it("first goal becomes the main goal", async () => {
    const api = fakeApi({ listGoals: vi.fn(async () => []) });
    renderAt("/", api, true);
    await screen.findByText(/No active goal yet/);
    await userEvent.click(screen.getByRole("button", { name: "New goal" }));

    await userEvent.type(screen.getByLabelText("Title"), "Get fitter");
    await userEvent.click(screen.getByRole("button", { name: "Add goal" }));

    await waitFor(() => expect(api.createGoal).toHaveBeenCalled());
    expect(vi.mocked(api.createGoal).mock.calls[0]?.[0]).toMatchObject({ priority: "primary" });
  });

  it("endurance goals require a date and send the distance", async () => {
    const api = fakeApi();
    renderAt("/", api, true);
    await screen.findByText("Half Ironman");
    await userEvent.click(screen.getByRole("button", { name: "New goal" }));

    await userEvent.selectOptions(screen.getByLabelText("Type"), "endurance_event");
    expect(screen.getByLabelText("Target date")).toBeRequired();
    await userEvent.type(screen.getByLabelText("Title"), "Zurich Marathon");
    await userEvent.type(screen.getByLabelText("Distance (km)"), "42.2");
    const date = screen.getByLabelText("Target date");
    await userEvent.type(date, "2027-04-18");
    await userEvent.click(screen.getByRole("button", { name: "Add goal" }));

    await waitFor(() => expect(api.createGoal).toHaveBeenCalled());
    expect(vi.mocked(api.createGoal).mock.calls[0]?.[0]).toMatchObject({
      goal_type: "endurance_event",
      sport: "running",
      event_distance_km: 42.2,
      target_date: "2027-04-18",
    });
  });

  it("chats with the coach and labels the specialist", async () => {
    const api = fakeApi();
    renderAt("/coach", api, true);

    await userEvent.type(await screen.findByLabelText("Your message"), "How much should I eat?");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("Aim for 2450 kcal today.")).toBeInTheDocument();
    expect(screen.getByText("Nutrition")).toBeInTheDocument();
    expect(api.chat).toHaveBeenCalledWith("How much should I eat?", expect.any(String));
  });

  it("asks for the AI coach consent before anything can be sent", async () => {
    const api = fakeApi({ getConsents: vi.fn(async () => consents(GIVEN, MISSING, "api.groq.com")) });
    renderAt("/coach", api, true);

    expect(await screen.findByRole("heading", { name: "Allow the AI coach?" })).toBeInTheDocument();
    expect(
      screen.getByText(/to: api\.groq\.com\. The app adds no name, e-mail or food names/),
    ).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Your message"), "hi{Enter}");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(api.chat).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.getByText("The coach stays off until you allow it.")).toBeInTheDocument();
    expect(api.setConsent).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(api.setConsent).toHaveBeenCalledWith("ai_coach", true);
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Allow the AI coach?" })).not.toBeInTheDocument(),
    );
    expect(api.chat).toHaveBeenCalledWith("hi", expect.any(String)); // what was typed meanwhile goes out after Allow
  });

  it("names a provider whose address has no host by a fixed label", async () => {
    const api = fakeApi({
      getConsents: vi.fn(async () => consents(GIVEN, MISSING, "the AI provider this server uses")),
    });
    renderAt("/coach", api, true);
    expect(await screen.findByText(/to: the AI provider this server uses\./)).toBeInTheDocument();
  });

  it("names a coach that sends nothing out", async () => {
    const api = fakeApi({
      getConsents: vi.fn(async () => consents(GIVEN, MISSING, "none: answers come from the app itself")),
    });
    renderAt("/coach", api, true);
    expect(await screen.findByText(/to: no one: answers come from the app itself\./)).toBeInTheDocument();
  });

  it("keeps a message refused for want of consent and sends it after Allow", async () => {
    let allowed = false;
    const api = fakeApi({
      getConsents: vi.fn(async () => consents(GIVEN, allowed ? GIVEN : MISSING)),
      chat: vi.fn(async () => {
        if (!allowed) throw new ApiError(403, "consent_required", "This needs your consent for 'ai_coach'.");
        return {
          reply: "Aim for 2450 kcal today.",
          agent: "nutrition" as const,
          tools_used: [],
          escalated: false,
          safety_category: "none" as const,
          degraded: false,
          language: "en",
          turn_id: null,
          flag: null,
        };
      }),
      setConsent: vi.fn(async (purpose, granted) => {
        allowed = granted;
        return { purpose, granted, current: granted, changed_at: "2026-11-24T09:00:00Z" };
      }),
    });
    renderAt("/coach", api, true); // the page loaded with consent; it was withdrawn elsewhere
    vi.mocked(api.getConsents).mockResolvedValueOnce(consents());
    await userEvent.type(await screen.findByLabelText("Your message"), "How much should I eat?");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));

    const allow = await screen.findByRole("button", { name: "Allow" });
    expect(screen.getByLabelText("Your message")).toHaveValue("How much should I eat?");
    await userEvent.click(allow);
    expect(await screen.findByText("Aim for 2450 kcal today.")).toBeInTheDocument();
    expect(api.chat).toHaveBeenCalledTimes(2);
    expect(vi.mocked(api.chat).mock.calls[1]?.[0]).toBe("How much should I eat?");
    expect(screen.getAllByText("How much should I eat?")).toHaveLength(1);
    expect(screen.queryByText("Could not reach your coach")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Your message")).toHaveValue("");
  });

  it("highlights safety escalations", async () => {
    const api = fakeApi({
      chat: vi.fn(async () => ({
        reply: "This could be serious. Please stop exercising now.",
        agent: "head_coach" as const,
        tools_used: [],
        escalated: true,
        safety_category: "emergency" as const,
        degraded: false,
        language: "en",
        turn_id: null,
          flag: null,
      })),
    });
    renderAt("/coach", api, true);
    await userEvent.click(await screen.findByRole("button", { name: /Should I take creatine/ }));

    const bubble = await screen.findByText(/This could be serious/);
    const container = bubble.closest(".bubble");
    expect(container).toHaveClass("escalated");
    expect(container).toHaveAttribute("role", "alert");
    expect(screen.getByText("Important")).toBeInTheDocument();
  });

  it("marks failed coach calls clearly", async () => {
    const api = fakeApi({
      chat: vi.fn(async () => {
        throw new NetworkError(new TypeError("Failed to fetch"));
      }),
    });
    renderAt("/coach", api, true);
    await userEvent.type(await screen.findByLabelText("Your message"), "hi");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Could not reach your coach")).toBeInTheDocument();
    expect(screen.queryByText(/Failed to fetch/)).not.toBeInTheDocument();
  });

  it("logs out even if the server cannot be reached", async () => {
    const api = fakeApi({
      logout: vi.fn(async () => {
        throw new NetworkError(new TypeError("Failed to fetch"));
      }),
    });
    renderAt("/", api, true);
    await screen.findByText("Half Ironman");
    await userEvent.click(screen.getByRole("button", { name: "Log out" }));
    expect(await screen.findByRole("form", { name: "Log in" })).toBeInTheDocument();
  });

  describe("app shell", () => {
    afterEach(() => {
      window.localStorage.clear();
      document.documentElement.removeAttribute("data-theme");
    });

    it("marks the current section and offers a skip link to the content", async () => {
      renderAt("/food", fakeApi(), true);
      const nav = await screen.findByRole("navigation", { name: "Main" });
      expect(within(nav).getByRole("link", { name: "Food" })).toHaveAttribute("aria-current", "page");
      expect(within(nav).getByRole("link", { name: "Overview" })).not.toHaveAttribute("aria-current");
      expect(document.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
      expect(screen.getByRole("link", { name: "Skip to content" })).toHaveAttribute("href", "#content");
    });

    it("switches the theme and remembers it on this device", async () => {
      renderAt("/", fakeApi(), true);
      const themes = await screen.findByRole("group", { name: "Theme" });
      expect(within(themes).getByRole("radio", { name: "System" })).toBeChecked();

      await userEvent.click(within(themes).getByRole("radio", { name: "Dark" }));
      expect(document.documentElement).toHaveAttribute("data-theme", "dark");
      expect(window.localStorage.getItem("buddy-theme")).toBe("dark");

      await userEvent.click(within(themes).getByRole("radio", { name: "System" }));
      expect(document.documentElement).not.toHaveAttribute("data-theme");
      expect(window.localStorage.getItem("buddy-theme")).toBeNull();
    });

    it("names the page in the title, in the language shown", async () => {
      renderAt("/food", fakeApi(), true);
      const nav = await screen.findByRole("navigation", { name: "Main" });
      expect(document.title).toBe("Food · Buddy Coach");
      await userEvent.click(within(nav).getByRole("link", { name: "Training" }));
      expect(document.title).toBe("Training · Buddy Coach");
      await userEvent.click(screen.getAllByRole("radio", { name: "Македонски" })[0]!);
      expect(document.title).toBe("Тренинг · Buddy Coach");
    });

    it("starts another page at its top, with the focus on its content", async () => {
      const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
      renderAt("/training", fakeApi(), true);
      const nav = await screen.findByRole("navigation", { name: "Main" });
      expect(scrollTo).not.toHaveBeenCalled(); // the first page: the browser's own scroll and focus
      await userEvent.click(within(nav).getByRole("link", { name: "Food" }));
      expect(scrollTo).toHaveBeenCalledWith(0, 0);
      expect(document.getElementById("content")).toHaveFocus();
      scrollTo.mockRestore();
    });

    it("leaves the focus before the skip link when the first page redirects", async () => {
      const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
      renderAt("/food", fakeApi(), false);
      expect(await screen.findByRole("form", { name: "Log in" })).toBeInTheDocument();
      expect(window.location.pathname).toBe("/login");
      expect(document.body).toHaveFocus();
      await userEvent.tab();
      expect(screen.getByRole("link", { name: "Skip to content" })).toHaveFocus();
      scrollTo.mockRestore();
    });

    describe("on a phone", () => {
      beforeEach(() =>
        vi.stubGlobal("matchMedia", (query: string) => ({
          matches: query === "(max-width: 860px)",
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        })),
      );
      afterEach(() => vi.unstubAllGlobals());

      it("has four tabs and More, without the language and theme switches", async () => {
        renderAt("/progress", fakeApi(), true);
        const nav = await screen.findByRole("navigation", { name: "Main" });
        const tabs = within(nav).getAllByRole("link").map((l) => l.textContent);
        expect(tabs).toEqual(["Overview", "Food", "Progress", "Coach"]);
        expect(within(nav).getByRole("link", { name: "Progress" })).toHaveAttribute("aria-current", "page");
        expect(within(nav).getByRole("button", { name: "More" })).not.toHaveAttribute("aria-current");
        expect(screen.queryByRole("group", { name: "Theme" })).not.toBeInTheDocument();
        expect(screen.queryByRole("group", { name: "Language" })).not.toBeInTheDocument();
      });

      it("opens the other sections under More, closes them with Escape or a choice, and marks them", async () => {
        renderAt("/progress", fakeApi(), true);
        const nav = await screen.findByRole("navigation", { name: "Main" });
        const more = within(nav).getByRole("button", { name: "More" });
        await userEvent.click(more);
        expect(more).toHaveAttribute("aria-expanded", "true");
        for (const name of ["Training", "Connections", "Profile", "Settings"])
          expect(within(nav).getByRole("link", { name })).toBeVisible();
        expect(within(nav).getByRole("button", { name: "Log out" })).toBeVisible();

        await userEvent.keyboard("{Escape}");
        expect(more).toHaveAttribute("aria-expanded", "false");
        expect(more).toHaveFocus();

        await userEvent.click(more);
        await userEvent.click(within(nav).getByRole("link", { name: "Settings" }));
        expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
        expect(more).toHaveAttribute("aria-expanded", "false");
        expect(more).toHaveAttribute("aria-current", "true");

        // Settings again: the page stays, and the focus is not lost with the closed menu.
        await userEvent.click(more);
        await userEvent.click(within(nav).getByRole("link", { name: "Settings" }));
        expect(more).toHaveAttribute("aria-expanded", "false");
        expect(more).toHaveFocus();
      });
    });

    it("shows no navigation before logging in", () => {
      renderAt("/login", fakeApi(), false);
      expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();
    });
  });

  describe("a page that cannot be drawn", () => {
    // An answer the page cannot read, as an old tab gets after an update of the API.
    const unreadable = () => vi.fn(async () => ({ day: "2026-11-19", note: "my knee hurts" }) as unknown as MealDay);
    beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined)); // React's own report
    afterEach(() => {
      vi.restoreAllMocks();
      vi.mocked(reloadPage).mockClear();
      window.localStorage.clear(); // the language chosen
    });

    it("shows a message with Reload in its place and keeps the navigation", async () => {
      renderAt("/food", fakeApi({ getMealDay: unreadable() }), true);
      const title = await screen.findByRole("heading", { level: 1, name: "This page could not be shown" });
      const page = screen.getByRole("main");
      expect(page).toContainElement(title);
      await waitFor(() => expect(page).toHaveFocus());
      expect(within(page).getByRole("alert")).toHaveTextContent(/Reload the page/);
      expect(document.body).not.toHaveTextContent(/my knee|TypeError|undefined/);
      expect(reloadPage).not.toHaveBeenCalled(); // never by itself
      await userEvent.click(within(page).getByRole("button", { name: "Reload" }));
      expect(reloadPage).toHaveBeenCalledTimes(1);

      await userEvent.click(within(page).getByRole("link", { name: "To the overview" }));
      expect(await screen.findByRole("region", { name: "Your goals" })).toBeInTheDocument();
      expect(screen.queryByText("This page could not be shown")).not.toBeInTheDocument();
    });

    it("draws the page afresh when it is opened again", async () => {
      const good = fakeApi().getMealDay;
      const getMealDay = unreadable();
      renderAt("/food", fakeApi({ getMealDay }), true);
      await screen.findByText("This page could not be shown");
      getMealDay.mockImplementation(good as never);
      const nav = screen.getByRole("navigation", { name: "Main" });
      await userEvent.click(within(nav).getByRole("link", { name: "Food" }));
      expect(await screen.findByRole("heading", { name: "Add food" })).toBeInTheDocument();
    });

    it("still logs out, to the login page", async () => {
      renderAt("/food", fakeApi({ getMealDay: unreadable() }), true);
      await screen.findByText("This page could not be shown");
      await userEvent.click(screen.getByRole("button", { name: "Log out" }));
      expect(await screen.findByRole("form", { name: "Log in" })).toBeInTheDocument();
    });

    it("follows a language switch", async () => {
      renderAt("/food", fakeApi({ getMealDay: unreadable() }), true);
      await screen.findByText("This page could not be shown");
      await userEvent.click(screen.getAllByRole("radio", { name: "Македонски" })[0]!);
      expect(screen.getByRole("heading", { level: 1, name: "Оваа страница не може да се прикаже" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Вчитај повторно" })).toBeInTheDocument();
    });

    it("shows the message on its own when the app around the pages fails", () => {
      const Fails = () => {
        throw new Error("my knee hurts");
      };
      render(
        <I18nProvider locale="en">
          <AppBoundary>
            <Fails />
          </AppBoundary>
        </I18nProvider>,
      );
      expect(screen.getByRole("main")).toHaveFocus();
      expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "To the overview" })).toHaveAttribute("href", "/");
      expect(document.body).not.toHaveTextContent("my knee");
    });
  });

  describe("dashboard", () => {
    afterEach(() => window.localStorage.clear());

    it("greets by the time of day and shows the date", async () => {
      renderAt("/", fakeApi(), true);
      expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
        /^Good (morning|afternoon|evening)$/,
      );
    });

    it("shows the last week's check-ins, newest first, with words next to the colour", async () => {
      const api = fakeApi({
        listCheckins: vi.fn(async () => [
          checkinFor("2026-11-17", { sleep_quality: 2, soreness: 2, mood: 2 }, {
            score: 30,
            level: "red",
            limiting_factors: ["sleep"],
          }),
          checkinFor("2026-11-19", { sleep_quality: 4, soreness: 4, mood: 4 }),
        ]),
      });
      renderAt("/", api, true);
      const list = await screen.findByRole("list", { name: "Readiness of the last days" });
      const rows = within(list).getAllByRole("listitem");
      expect(rows.map((r) => r.textContent)).toEqual([
        expect.stringMatching(/^Thu 19 Nov.*81$/),
        expect.stringMatching(/^Tue 17 Nov.*30$/),
      ]);
      // The server's today (the training load's day), not the device's.
      expect(api.listCheckins).toHaveBeenCalledWith({ from: "2026-11-13", to: "2026-11-19" });
    });

    it("says the recent days are not available when the server's day could not be loaded", async () => {
      const api = fakeApi({ getTrainingLoad: vi.fn(async () => Promise.reject(new Error("offline"))) });
      renderAt("/", api, true);
      const card = await screen.findByRole("region", { name: "Recent days" });
      expect(await within(card).findByText("Recent days are not available right now.")).toBeInTheDocument();
      expect(within(card).queryByText("Loading…")).not.toBeInTheDocument();
      expect(api.listCheckins).not.toHaveBeenCalled();
    });

    it("loads the recent days only once the server's day is known", async () => {
      const api = fakeApi({ getTrainingLoad: vi.fn(() => new Promise<TrainingLoad>(() => undefined)) });
      renderAt("/", api, true);
      const card = await screen.findByRole("region", { name: "Recent days" });
      expect(within(card).getByText("Loading…")).toBeInTheDocument();
      await waitFor(() => expect(api.getTodayCheckin).toHaveBeenCalled());
      expect(api.listCheckins).not.toHaveBeenCalled();
    });

    it("says when there is no history yet", async () => {
      renderAt("/", fakeApi(), true);
      expect(await screen.findByText("No check-ins in the last 7 days yet.")).toBeInTheDocument();
    });

    it("opens the goal form on request and puts the cursor in the title", async () => {
      renderAt("/", fakeApi(), true);
      const toggle = await screen.findByRole("button", { name: "New goal" });
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("form", { name: "New goal" })).not.toBeInTheDocument();
      await userEvent.click(toggle);
      expect(screen.getByRole("button", { name: "Close" })).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByLabelText("Title")).toHaveFocus();
    });
  });

  describe("today", () => {
    afterEach(() => window.localStorage.clear());

    const actions = async () => screen.findByRole("group", { name: "Quick actions" });

    it("offers quick actions that lead to each flow", async () => {
      renderAt("/", fakeApi(), true);
      const group = await actions();
      expect(within(group).getByRole("link", { name: "Log a meal" })).toHaveAttribute("href", "/food");
      expect(within(group).getByRole("link", { name: "Log a workout" })).toHaveAttribute("href", "/training");
      expect(within(group).getByRole("link", { name: "Ask your coach" })).toHaveAttribute("href", "/coach");

      await userEvent.click(await within(group).findByRole("button", { name: "Log weight" }));
      expect(screen.getByLabelText("Weight now (kg)")).toHaveFocus();
      await userEvent.click(within(group).getByRole("button", { name: "Daily check-in" }));
      expect(within(screen.getByRole("form", { name: "Daily check-in" })).getAllByRole("radio")[0]).toHaveFocus();
    });

    it("puts check-in and weight after the fixed actions", async () => {
      renderAt("/", fakeApi(), true);
      const group = await actions();
      await within(group).findByRole("button", { name: "Log weight" });
      expect([...group.querySelectorAll("a, button")].map((e) => e.textContent)).toEqual([
        "Log a meal",
        "Log a workout",
        "Ask your coach",
        "Daily check-in",
        "Log weight",
      ]);
    });

    it("opens the check-in form after 'Not now' and focuses the first answer", async () => {
      skipCheckinOn("2026-11-19");
      renderAt("/", fakeApi(), true);
      expect(await screen.findByText(/Skipped for today/)).toBeInTheDocument();
      await userEvent.click(await within(await actions()).findByRole("button", { name: "Daily check-in" }));
      const form = await screen.findByRole("form", { name: "Daily check-in" });
      expect(within(form).getAllByRole("radio")[0]).toHaveFocus();
    });

    it("hides check-in and weight while the server's day is loading or could not be loaded", async () => {
      const { unmount } = renderAt("/", fakeApi({ getTrainingLoad: vi.fn(() => new Promise<TrainingLoad>(() => undefined)) }), true);
      expect(await screen.findByText(/connect a smart scale/)).toBeInTheDocument();
      expect(within(await actions()).queryAllByRole("button")).toHaveLength(0);
      unmount();

      renderAt("/", fakeApi({ getTrainingLoad: vi.fn(async () => Promise.reject(new Error("offline"))) }), true);
      expect(await within(await screen.findByRole("region", { name: "Today's training" })).findByRole("alert")).toBeInTheDocument();
      expect(within(await actions()).queryAllByRole("button")).toHaveLength(0);
      expect(await screen.findByRole("form", { name: "Daily check-in" })).toBeInTheDocument(); // still possible
    });

    it("waits for the server's day before showing the check-in form, so 'Not now' never flickers", async () => {
      skipCheckinOn("2026-11-19");
      let answer: (load: TrainingLoad) => void = () => undefined;
      const getTrainingLoad = vi.fn(() => new Promise<TrainingLoad>((resolve) => (answer = resolve)));
      const api = fakeApi({ getTrainingLoad });
      renderAt("/", api, true);
      await waitFor(() => expect(api.getTodayCheckin).toHaveBeenCalled());
      const card = screen.getByRole("region", { name: /How do you feel this morning|How is your day going|How was your day/ });
      await waitFor(() => expect(within(card).getByText("Loading…")).toBeInTheDocument());
      expect(within(card).queryByRole("form")).not.toBeInTheDocument();

      await act(async () => answer(LOAD));
      expect(await within(card).findByText(/Skipped for today/)).toBeInTheDocument();
      expect(within(card).queryByRole("form")).not.toBeInTheDocument();
    });

    it("remembers a 'Not now' chosen while the server's day was unknown once it is known", async () => {
      const getTrainingLoad = vi
        .fn<CoachApi["getTrainingLoad"]>()
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue(LOAD);
      renderAt("/", fakeApi({ getTrainingLoad }), true);
      await userEvent.click(await screen.findByRole("button", { name: "Not now" }));
      expect(screen.getByText(/Skipped for today/)).toBeInTheDocument();
      expect(window.localStorage.getItem("buddy-checkin-skipped")).toBeNull();

      await showTab();
      await waitFor(() => expect(window.localStorage.getItem("buddy-checkin-skipped")).toBe("2026-11-19"));
      expect(screen.getByText(/Skipped for today/)).toBeInTheDocument();
    });

    it("clears today's workouts when a refresh fails, instead of showing an old day", async () => {
      const getTrainingLoad = vi
        .fn<CoachApi["getTrainingLoad"]>()
        .mockResolvedValueOnce(LOAD)
        .mockRejectedValue(new Error("offline"));
      renderAt(
        "/",
        fakeApi({ getTrainingLoad, listWorkouts: vi.fn(async () => [workoutOf({ day: "2026-11-19" })]) }),
        true,
      );
      const card = await screen.findByRole("region", { name: "Today's training" });
      expect(await within(card).findByRole("list", { name: "Workouts logged today" })).toBeInTheDocument();
      expect(await within(await actions()).findByRole("button", { name: "Log weight" })).toBeInTheDocument();

      await showTab();
      expect(await within(card).findByRole("alert")).toHaveTextContent("offline");
      expect(within(card).queryByRole("list")).not.toBeInTheDocument();
      expect(within(await actions()).queryByRole("button", { name: "Log weight" })).not.toBeInTheDocument();
    });

    describe("left open overnight", () => {
      beforeEach(() => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date(2026, 10, 19, 23, 50));
      });
      afterEach(() => void vi.useRealTimers());
      const answers = { sleep_quality: 4, soreness: 4, mood: 5 };

      it("shows nothing of yesterday as today's when it cannot load", async () => {
        const offline = new Error("offline");
        const targets = { kcal: 2450, protein_g: 150, carbs_g: 300, fat_g: 80, goal: "maintain", reasons: [] } as never;
        const api = fakeApi({
          getTodayCheckin: vi.fn<CoachApi["getTodayCheckin"]>().mockResolvedValueOnce(checkinFor("2026-11-19", answers)).mockRejectedValue(offline),
          getTodayTargets: vi.fn<CoachApi["getTodayTargets"]>().mockResolvedValueOnce(targets).mockRejectedValue(offline),
          getTrainingLoad: vi.fn<CoachApi["getTrainingLoad"]>().mockResolvedValueOnce(LOAD).mockImplementation(() => new Promise(() => undefined)),
          listWorkouts: vi.fn(async () => [workoutOf({ day: "2026-11-19" })]),
        });
        renderAt("/", api, true);
        const change = { name: "Change today's answers" };
        expect(await screen.findByRole("button", change)).toBeInTheDocument();
        const card = screen.getByRole("region", { name: "Today's food targets" });
        expect(await within(card).findByText("0 of 2,450 kcal")).toBeInTheDocument();
        expect(await screen.findByRole("list", { name: "Workouts logged today" })).toBeInTheDocument();

        vi.setSystemTime(new Date(2026, 10, 20, 7, 30));
        await showTab();
        expect(await within(card).findByRole("button", { name: "Try again" })).toBeInTheDocument();
        expect(within(card).queryByText(/2,450/)).not.toBeInTheDocument();
        expect(screen.queryByRole("button", change)).not.toBeInTheDocument();
        expect(screen.getAllByRole("button", { name: "Try again" })).toHaveLength(2); // the check-in too
        expect(screen.queryByRole("list", { name: "Workouts logged today" })).not.toBeInTheDocument();
      });

      it.each([
        ["Zurich", -60, "Pacific/Auckland", "2026-11-19T10:50:00Z", "2026-11-19T11:05:00Z"],
        ["Auckland", -780, "Europe/Zurich", "2026-11-19T22:50:00Z", "2026-11-19T23:05:00Z"],
      ])("goes by the profile's midnight on a device in %s", async (_, offset, timezone, before, after) => {
        const zone = vi.spyOn(Date.prototype, "getTimezoneOffset").mockReturnValue(offset);
        try {
          vi.setSystemTime(new Date(before));
          const targets = { kcal: 2450, protein_g: 150, carbs_g: 300, fat_g: 80, goal: "maintain", reasons: [] } as never;
          const api = fakeApi({
            getProfile: vi.fn(async () => ({ ...PROFILE, timezone })),
            getTodayTargets: vi.fn<CoachApi["getTodayTargets"]>().mockResolvedValueOnce(targets).mockRejectedValue(new Error("offline")),
            saveCheckin: vi.fn(async (day: string, c: CheckinIn) => checkinFor(day, c)),
          });
          renderAt("/", api, true);
          expect(await screen.findByText("0 of 2,450 kcal")).toBeInTheDocument();
          const form = within(await screen.findByRole("form", { name: "Daily check-in" }));
          const [first, ...others] = form.getAllByRole("radio", { name: /^4 of 5/ });
          await userEvent.click(first!);
          vi.setSystemTime(new Date(after));
          await showTab();
          await waitFor(() => expect(screen.queryByText("0 of 2,450 kcal")).not.toBeInTheDocument());
          for (const radio of others) await userEvent.click(radio);
          expect(form.getByText("These answers are for 19 Nov 2026, the day you began.")).toBeInTheDocument();
          await userEvent.click(form.getByRole("button", { name: /^Save/ }));
          expect(api.saveCheckin).toHaveBeenCalledWith("2026-11-19", expect.objectContaining({ mood: 4 }));
        } finally {
          zone.mockRestore();
        }
      });

      it("saves a check-in finished past midnight for the day it was begun", async () => {
        const api = fakeApi({ saveCheckin: vi.fn(async (day: string, c: CheckinIn) => checkinFor(day, c)) });
        renderAt("/", api, true);
        const form = within(await screen.findByRole("form", { name: "Daily check-in" }));
        const [first, ...others] = form.getAllByRole("radio", { name: /^4 of 5/ });
        await userEvent.click(first!);
        vi.setSystemTime(new Date(2026, 10, 20, 0, 5));
        for (const radio of others) await userEvent.click(radio); // the first answer decides the day
        expect(form.getByText("These answers are for 19 Nov 2026, the day you began.")).toBeInTheDocument();
        const loads = vi.mocked(api.getTodayCheckin).mock.calls.length;
        await userEvent.click(form.getByRole("button", { name: /^Save/ }));
        expect(api.saveCheckin).toHaveBeenCalledWith("2026-11-19", expect.objectContaining({ mood: 4 }));
        expect(api.saveTodayCheckin).not.toHaveBeenCalled();
        await waitFor(() => expect(vi.mocked(api.getTodayCheckin).mock.calls.length).toBe(loads + 1));
      });

      const checkinForm = async () => within(await screen.findByRole("form", { name: "Daily check-in" }));
      const answerAll = async (form: Awaited<ReturnType<typeof checkinForm>>) => {
        for (const radio of form.getAllByRole("radio", { name: /^4 of 5/ })) await userEvent.click(radio);
      };

      it("saves morning answers as today's in a tab left visible overnight", async () => {
        const api = fakeApi({ saveCheckin: vi.fn(async (day: string, c: CheckinIn) => checkinFor(day, c)) });
        renderAt("/", api, true);
        const form = await checkinForm();
        vi.setSystemTime(new Date(2026, 10, 20, 7, 30));
        await answerAll(form);
        expect(form.queryByText(/^These answers are for/)).not.toBeInTheDocument();
        await userEvent.click(form.getByRole("button", { name: /^Save/ }));
        expect(api.saveTodayCheckin).toHaveBeenCalledOnce();
        expect(api.saveCheckin).not.toHaveBeenCalled();
      });

      it("keeps a half-typed check-in over the night, with its day, then asks for the new one", async () => {
        const api = fakeApi({
          getTrainingLoad: vi.fn<CoachApi["getTrainingLoad"]>().mockResolvedValueOnce(LOAD).mockResolvedValue({ ...LOAD, today: { ...LOAD.today, day: "2026-11-20" } }),
          saveCheckin: vi.fn(async (day: string, c: CheckinIn) => checkinFor(day, c)),
        });
        renderAt("/", api, true);
        const hours = () => screen.getByLabelText("Hours of sleep (optional)");
        const form = await checkinForm();
        await userEvent.type(hours(), "7.5");
        let answer: (c: null) => void = () => undefined;
        vi.mocked(api.getTodayCheckin).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
        vi.setSystemTime(new Date(2026, 10, 20, 7, 30));
        const loads = vi.mocked(api.getTodayCheckin).mock.calls.length;
        await showTab();
        await waitFor(() => expect(vi.mocked(api.getTodayCheckin).mock.calls.length).toBe(loads + 1));
        expect(hours()).toHaveValue("7.5"); // while loading, too
        await act(async () => answer(null));
        expect(hours()).toHaveValue("7.5");
        expect(form.getByText("These answers are for 19 Nov 2026, the day you began.")).toBeInTheDocument();
        await answerAll(form);
        await userEvent.click(form.getByRole("button", { name: /^Save/ }));
        expect(api.saveCheckin).toHaveBeenCalledWith("2026-11-19", expect.objectContaining({ sleep_hours: 7.5 }));
        await waitFor(() => expect(hours()).toHaveValue("")); // today's form
      });

      const night = (day: string, hours: number): DeviceValues => ({
        day, sleep_hours: { value: hours, source: "withings" }, hrv_ms: null, resting_hr: null,
      });
      const sleepField = (form: Awaited<ReturnType<typeof checkinForm>>) =>
        form.getByLabelText("Hours of sleep (optional)");
      const twoNights = () =>
        fakeApi({
          deviceValues: vi
            .fn<CoachApi["deviceValues"]>()
            .mockResolvedValueOnce(night("2026-11-19", 7.2))
            .mockResolvedValue(night("2026-11-20", 6.4)),
          saveCheckin: vi.fn(async (day: string, c: CheckinIn) => checkinFor(day, c)),
        });

      it.each(["visible", "hidden"])("replaces last night's untouched device values in a tab left %s", async (tab) => {
        const api = twoNights();
        renderAt("/", api, true);
        await waitFor(async () => expect(sleepField(await checkinForm())).toHaveValue("7.2"));
        vi.setSystemTime(new Date(2026, 10, 20, 7, 30));
        if (tab === "hidden") await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
        const form = await checkinForm();
        await answerAll(form);
        await waitFor(() => expect(sleepField(form)).toHaveValue("6.4"));
        await userEvent.click(form.getByRole("button", { name: /^Save/ }));
        expect(api.saveCheckin).toHaveBeenCalledExactlyOnceWith(
          "2026-11-20",
          expect.objectContaining({ sleep_hours: 6.4, sleep_hours_source: "withings" }),
        );
        expect(api.saveTodayCheckin).not.toHaveBeenCalled();
      });

      it("saves nothing of last night when today's device values cannot be loaded", async () => {
        const api = twoNights();
        renderAt("/", api, true);
        const form = await checkinForm();
        await waitFor(() => expect(sleepField(form)).toHaveValue("7.2"));
        vi.mocked(api.deviceValues).mockRejectedValue(new Error("down"));
        vi.setSystemTime(new Date(2026, 10, 20, 7, 30));
        await answerAll(form);
        await userEvent.click(form.getByRole("button", { name: /^Save/ }));
        expect(api.saveTodayCheckin).toHaveBeenCalledWith(expect.not.objectContaining({ sleep_hours: 7.2 }));
      });

      it("keeps the device values of a check-in begun before midnight, for its day", async () => {
        const api = twoNights();
        renderAt("/", api, true);
        const form = await checkinForm();
        await waitFor(() => expect(sleepField(form)).toHaveValue("7.2"));
        await userEvent.click(form.getAllByRole("radio", { name: /^4 of 5/ })[0]!);
        vi.setSystemTime(new Date(2026, 10, 20, 0, 5));
        await answerAll(form);
        expect(form.getByText("These answers are for 19 Nov 2026, the day you began.")).toBeInTheDocument();
        await userEvent.click(form.getByRole("button", { name: /^Save/ }));
        expect(api.saveCheckin).toHaveBeenCalledWith("2026-11-19", expect.objectContaining({ sleep_hours: 7.2 }));
      });

      it("does not put a night that arrives after midnight into the check-in of the day before", async () => {
        const api = twoNights();
        let arrive: (values: DeviceValues) => void = () => undefined;
        vi.mocked(api.deviceValues).mockReset().mockImplementation(() => new Promise((resolve) => (arrive = resolve)));
        renderAt("/", api, true);
        const form = await checkinForm();
        await userEvent.click(form.getAllByRole("radio", { name: /^4 of 5/ })[0]!);
        vi.setSystemTime(new Date(2026, 10, 20, 0, 5));
        await act(async () => arrive(night("2026-11-20", 6.4)));
        expect(sleepField(form)).toHaveValue("");
        await answerAll(form);
        await userEvent.click(form.getByRole("button", { name: /^Save/ }));
        expect(api.saveCheckin).toHaveBeenCalledWith("2026-11-19", expect.not.objectContaining({ sleep_hours: 6.4 }));
      });

      it("does not take the devices' values alone for an answer", async () => {
        const api = twoNights();
        renderAt("/", api, true);
        await waitFor(async () => expect(sleepField(await checkinForm())).toHaveValue("7.2"));
        vi.setSystemTime(new Date(2026, 10, 20, 7, 30));
        await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
        expect(screen.queryByText(/^These answers are for/)).not.toBeInTheDocument();
      });

      it("loads today's instead of changing yesterday's answers in a tab left visible overnight", async () => {
        const getTodayCheckin = vi.fn<CoachApi["getTodayCheckin"]>().mockResolvedValueOnce(checkinFor("2026-11-19", answers)).mockResolvedValue(null);
        const api = fakeApi({ getTodayCheckin });
        renderAt("/", api, true);
        const change = await screen.findByRole("button", { name: "Change today's answers" });
        vi.setSystemTime(new Date(2026, 10, 20, 7, 30));
        await userEvent.click(change);
        const form = await checkinForm();
        expect(form.queryAllByRole("radio", { checked: true })).toHaveLength(0); // empty: a new day
        await answerAll(form);
        await userEvent.click(form.getByRole("button", { name: /^Save/ }));
        expect(api.saveTodayCheckin).toHaveBeenCalledOnce();
      });

      it.each([
        ["moves the date of an untouched workout form", "", "2026-11-20"],
        ["keeps the date of a workout begun the evening before", "45", "2026-11-19"],
      ])("%s", async (_, minutes, expected) => {
        renderAt("/training", fakeApi(), true);
        const field = await screen.findByLabelText("Minutes");
        if (minutes) await userEvent.type(field, minutes);
        vi.setSystemTime(new Date(2026, 10, 20, 7, 30));
        await showTab();
        expect(screen.getByLabelText("Date")).toHaveValue(expected);
      });
    });

    it("does not reload today's training when the check-in is saved", async () => {
      const api = fakeApi();
      renderAt("/", api, true);
      const form = await screen.findByRole("form", { name: "Daily check-in" });
      await screen.findByText("No workout logged today yet.");
      for (const g of within(form).getAllByRole("group")) {
        await userEvent.click(within(g).getByRole("radio", { name: /^4 of 5/ }));
      }
      await userEvent.click(within(form).getByRole("button", { name: "Save check-in" }));
      expect(await screen.findByText(/Readiness 81\/100/)).toBeInTheDocument();
      expect(api.getTrainingLoad).toHaveBeenCalledTimes(1);
    });

    it("leaves out check-in and weight once done today (the server's day)", async () => {
      const today = checkinFor("2026-11-19", { sleep_quality: 4, soreness: 4, mood: 4 });
      renderAt(
        "/",
        fakeApi({
          getTodayCheckin: vi.fn(async () => today),
          listWeights: vi.fn(async () => ({ weights: [weightOf(77.6)], trend: [] })),
        }),
        true,
      );
      expect(await screen.findByText(/Readiness 81\/100/)).toBeInTheDocument();
      expect(await screen.findByText("77.6")).toBeInTheDocument();
      const group = await actions();
      await waitFor(() => expect(within(group).queryByRole("button", { name: "Log weight" })).not.toBeInTheDocument());
      expect(within(group).queryByRole("button", { name: "Daily check-in" })).not.toBeInTheDocument();
    });

    it("offers weight again when the last one is from an earlier day", async () => {
      renderAt(
        "/",
        fakeApi({ listWeights: vi.fn(async () => ({ weights: [weightOf(77.6, { day: "2026-11-18" })], trend: [] })) }),
        true,
      );
      expect(await screen.findByText("77.6")).toBeInTheDocument();
      expect(await within(await actions()).findByRole("button", { name: "Log weight" })).toBeInTheDocument();
    });

    it("hides the check-in action after the check-in is saved", async () => {
      renderAt("/", fakeApi(), true);
      const group = await actions();
      expect(await within(group).findByRole("button", { name: "Daily check-in" })).toBeInTheDocument();
      const form = await screen.findByRole("form", { name: "Daily check-in" });
      for (const g of within(form).getAllByRole("group")) {
        await userEvent.click(within(g).getByRole("radio", { name: /^4 of 5/ }));
      }
      await userEvent.click(within(form).getByRole("button", { name: "Save check-in" }));
      expect(await screen.findByText(/Readiness 81\/100/)).toBeInTheDocument();
      expect(within(group).queryByRole("button", { name: "Daily check-in" })).not.toBeInTheDocument();
    });

    it("shows only today's workouts and this week's ramp check", async () => {
      const api = fakeApi({
        listWorkouts: vi.fn(async () => [
          workoutOf({ id: "today", activity: "cycling", day: "2026-11-19", distance_km: 40, load: 180.4 }),
          workoutOf({ id: "yesterday", activity: "running", day: "2026-11-18" }),
        ]),
      });
      renderAt("/", api, true);
      const card = await screen.findByRole("region", { name: "Today's training" });
      const list = await within(card).findByRole("list", { name: "Workouts logged today" });
      expect(within(list).getAllByRole("listitem")).toHaveLength(1);
      expect(list).toHaveTextContent("Cycling 50 min · 40 km · load 180");
      expect(card).toHaveTextContent("This week's load is 1,700, within a safe step up from last week (up to 1,800).");
      expect(within(card).getByRole("link", { name: "Workouts and feedback" })).toHaveAttribute("href", "/training");
      expect(api.getTrainingLoad).toHaveBeenCalledWith(7);
    });

    it("says plainly that a new account has no load yet", async () => {
      const ramp = { last_week_load: 0, this_week_load: 0, max_allowed_load: 0, verdict: "ok" as const };
      renderAt("/", fakeApi({ getTrainingLoad: vi.fn(async () => ({ ...LOAD, ramp })) }), true);
      const card = await screen.findByRole("region", { name: "Today's training" });
      expect(await within(card).findByText("No training load this week yet.")).toHaveClass("muted");
      expect(card).not.toHaveTextContent("safe step up");
    });

    it("says when nothing is logged today and warns about a steep week", async () => {
      renderAt(
        "/",
        fakeApi({ getTrainingLoad: vi.fn(async () => ({ ...LOAD, ramp: { ...LOAD.ramp, verdict: "too_steep" as const } })) }),
        true,
      );
      const card = await screen.findByRole("region", { name: "Today's training" });
      expect(await within(card).findByText("No workout logged today yet.")).toBeInTheDocument();
      expect(card).toHaveTextContent("rising faster than is safe (up to 1,800). Plan an easier day.");
    });

    it("shows the error when the training cannot be loaded", async () => {
      renderAt("/", fakeApi({ getTrainingLoad: vi.fn(async () => Promise.reject(new Error("offline"))) }), true);
      const card = await screen.findByRole("region", { name: "Today's training" });
      expect(await within(card).findByRole("alert")).toHaveTextContent("offline");
    });
  });

  describe("optional check-in", () => {
    afterEach(() => window.localStorage.clear());

    it("folds away with 'Not now', stays folded today and opens again on request", async () => {
      const first = renderAt("/", fakeApi(), true);
      expect(await screen.findByText("Optional")).toBeInTheDocument();
      await userEvent.click(await screen.findByRole("button", { name: "Not now" }));

      expect(screen.queryByRole("form", { name: "Daily check-in" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Check in" })).toHaveFocus();
      first.unmount();

      renderAt("/", fakeApi(), true); // a reload the same day
      await userEvent.click(await screen.findByRole("button", { name: "Check in" }));
      expect(await screen.findByRole("form", { name: "Daily check-in" })).toBeInTheDocument();
    });

    it("remembers 'Not now' for the server's day, not the device's", async () => {
      const first = renderAt("/", fakeApi(), true);
      await userEvent.click(await screen.findByRole("button", { name: "Not now" }));
      expect(window.localStorage.getItem("buddy-checkin-skipped")).toBe("2026-11-19");
      first.unmount();

      skipCheckinOn("2026-11-18"); // chosen on an earlier server day
      renderAt("/", fakeApi(), true);
      expect(await screen.findByRole("form", { name: "Daily check-in" })).toBeInTheDocument();
      expect(screen.queryByText(/Skipped for today/)).not.toBeInTheDocument();
    });

    it("asks about the day so far in the afternoon", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 10, 20, 15, 0));
      try {
        renderAt("/", fakeApi(), true);
        expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("Good afternoon");
        expect(screen.getByRole("heading", { name: "How is your day going?" })).toBeInTheDocument();
        expect(await screen.findByRole("form", { name: "Daily check-in" })).toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it("shows today's readiness even after 'Not now' was chosen", async () => {
      skipCheckinOn("2026-11-19");
      const today = checkinFor("2026-11-20", { sleep_quality: 4, soreness: 4, mood: 4 });
      renderAt("/", fakeApi({ getTodayCheckin: vi.fn(async () => today) }), true);
      expect(await screen.findByText(/Readiness 81\/100/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Check in" })).not.toBeInTheDocument();
    });

    it("offers no 'Not now' while changing answers already given", async () => {
      const today = checkinFor("2026-11-20", { sleep_quality: 4, soreness: 4, mood: 4 });
      renderAt("/", fakeApi({ getTodayCheckin: vi.fn(async () => today) }), true);
      await userEvent.click(await screen.findByRole("button", { name: "Change today's answers" }));
      expect(screen.getByRole("form", { name: "Daily check-in" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Not now" })).not.toBeInTheDocument();
      expect(screen.queryByText("Optional")).not.toBeInTheDocument();
    });

    it("updates the recent days after saving", async () => {
      const api = fakeApi();
      renderAt("/", api, true);
      const form = await screen.findByRole("form", { name: "Daily check-in" });
      for (const group of within(form).getAllByRole("group")) {
        await userEvent.click(within(group).getByRole("radio", { name: /^4 of 5/ }));
      }
      const calls = vi.mocked(api.listCheckins).mock.calls.length;
      await userEvent.click(within(form).getByRole("button", { name: "Save check-in" }));
      await waitFor(() => expect(vi.mocked(api.listCheckins).mock.calls.length).toBe(calls + 1));
    });
  });

  describe("login page", () => {
    it("says fields' mistakes in the app's words, and clears them when corrected", async () => {
      renderAt("/login", fakeApi(), false);
      const email = (await screen.findByLabelText("Email")) as HTMLInputElement;
      const password = screen.getByLabelText("Password") as HTMLInputElement;
      const submit = () => userEvent.click(screen.getByRole("button", { name: "Log in" }));
      await submit();
      expect(email.validationMessage).toBe("Fill in this field.");
      await userEvent.type(email, "ana");
      await submit();
      expect(email.validationMessage).toBe("Enter a full e-mail address, e.g. name@example.com.");
      await userEvent.type(email, "@example.com");
      expect(email.validationMessage).toBe("");
      expect(password.validationMessage).toBe("Fill in this field.");
      fireEvent.change(password, { target: { value: "long-password-1" } });
      await submit();
      expect(await screen.findByText("Half Ironman")).toBeInTheDocument();
    });

    it("says that an address the server refuses is not one, and that a password is wrong", async () => {
      const login = vi
        .fn()
        .mockRejectedValueOnce(new ApiError(422, "invalid_request", "The request body or parameters are invalid."))
        .mockRejectedValueOnce(new ApiError(401, "unauthenticated", "Email or password is incorrect."));
      renderAt("/login", fakeApi({ login }), false);
      await userEvent.type(await screen.findByLabelText("Email"), "ana@home");
      await userEvent.type(screen.getByLabelText("Password"), "long-password-1");
      await userEvent.click(screen.getByRole("button", { name: "Log in" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Enter a full e-mail address");
      await userEvent.click(screen.getByRole("button", { name: "Log in" }));
      await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Email or password is incorrect."));
    });

    it("switches to sign-up with a password hint and can show the password", async () => {
      renderAt("/login", fakeApi(), false);
      const account = screen.getByRole("group", { name: "Account" });
      expect(within(account).getByRole("button", { name: "I have an account" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await userEvent.click(within(account).getByRole("button", { name: "Create an account" }));
      expect(screen.getByRole("form", { name: "Create account" })).toBeInTheDocument();
      const password = screen.getByLabelText("Password");
      expect(password).toHaveAccessibleDescription("At least 10 characters.");
      expect(password).toHaveAttribute("type", "password");
      await userEvent.click(screen.getByRole("button", { name: "Show password" }));
      expect(password).toHaveAttribute("type", "text");
      expect(password).toHaveAttribute("autocomplete", "new-password");
    });
  });

  describe("forgotten password", () => {
    async function openForgot(api: CoachApi) {
      renderAt("/login", api, false);
      await userEvent.type(screen.getByLabelText("Email"), "ana@example.com");
      await userEvent.click(screen.getByRole("button", { name: "Forgot password?" }));
      return screen.getByRole("form", { name: "Request a code" });
    }

    it("sets a new password with the e-mailed code and goes back to log in", async () => {
      const api = fakeApi();
      const request = await openForgot(api);
      expect(screen.getByRole("heading", { name: "Reset your password" })).toBeInTheDocument();
      expect(within(request).getByLabelText("Email")).toHaveValue("ana@example.com");
      await userEvent.click(within(request).getByRole("button", { name: "Send code" }));
      expect(api.forgotPassword).toHaveBeenCalledWith("ana@example.com", "en");

      expect(await screen.findByRole("heading", { name: "Check your inbox" })).toBeInTheDocument();
      expect(screen.getByText(/If ana@example.com has an account/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Send a new code in 1 minute" })).toBeDisabled();
      const form = screen.getByRole("form", { name: "Set a new password" });
      const password = within(form).getByLabelText("New password");
      expect(password).toHaveAccessibleDescription("At least 10 characters.");
      expect(password).toHaveAttribute("minLength", "10");
      expect(password).toHaveAttribute("maxLength", "128");
      expect(password).toHaveAttribute("autocomplete", "new-password");
      await userEvent.type(within(form).getByLabelText("Code from the e-mail"), "04 23-17");
      await userEvent.type(password, "new-long-password");
      await userEvent.click(within(form).getByRole("button", { name: "Set new password" }));

      expect(await screen.findByRole("status")).toHaveTextContent("Log in with the new password.");
      expect(api.resetPassword).toHaveBeenCalledWith("ana@example.com", "042317", "new-long-password");
      expect(api.login).not.toHaveBeenCalled();
      const login = screen.getByRole("form", { name: "Log in" });
      expect(within(login).getByLabelText("Email")).toHaveValue("ana@example.com");
      expect(within(login).getByLabelText("Password")).toHaveValue("");
      expect(window.location.search).toBe(""); // nothing typed ends up in the address
    });

    it("takes the long code of an earlier e-mail without asking for a new one", async () => {
      const api = fakeApi();
      await openForgot(api);
      await userEvent.click(screen.getByRole("button", { name: "I already have a code" }));
      const form = await screen.findByRole("form", { name: "Set a new password" });
      expect(screen.getByText(/Enter the code from the e-mail to ana@example.com/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Send a new code" })).toBeEnabled();
      const code = within(form).getByLabelText("Code from the e-mail");
      await userEvent.type(code, "abcde-fghi");
      expect(code).toBeInvalid();
      await userEvent.type(code, "j");
      expect(code).toBeValid();
      await userEvent.type(within(form).getByLabelText("New password"), "new-long-password");
      await userEvent.click(within(form).getByRole("button", { name: "Set new password" }));

      expect(api.resetPassword).toHaveBeenCalledWith("ana@example.com", "abcde-fghij", "new-long-password");
      expect(api.forgotPassword).not.toHaveBeenCalled();
    });

    it("asks for the app's code when the account has two-step login", async () => {
      const api = fakeApi({ resetPassword: vi.fn(async () => MFA_REQUIRED) });
      await userEvent.click(within(await openForgot(api)).getByRole("button", { name: "Send code" }));
      const form = await screen.findByRole("form", { name: "Set a new password" });
      await userEvent.type(within(form).getByLabelText("Code from the e-mail"), "042317");
      await userEvent.type(within(form).getByLabelText("New password"), "new-long-password");
      await userEvent.click(within(form).getByRole("button", { name: "Set new password" }));

      const second = await screen.findByRole("form", { name: "Second step" });
      expect(screen.getByText(/Enter the code from your authenticator app to set the new password/)).toBeInTheDocument();
      await userEvent.type(within(second).getByLabelText("Code from the app"), "654321");
      await userEvent.click(within(second).getByRole("button", { name: "Continue" }));

      expect(api.resetPasswordMfa).toHaveBeenCalledWith("mfa-token", "totp", "654321");
      expect(await screen.findByRole("status")).toHaveTextContent("Log in with the new password.");
    });

    it("shows a wrong code's error and stays on the code step", async () => {
      const api = fakeApi({
        resetPassword: vi.fn(async () => {
          throw new ApiError(400, "invalid_code", "The code is wrong or has expired. Ask for a new one.");
        }),
      });
      await userEvent.click(within(await openForgot(api)).getByRole("button", { name: "Send code" }));
      const form = await screen.findByRole("form", { name: "Set a new password" });
      await userEvent.type(within(form).getByLabelText("Code from the e-mail"), "111111");
      await userEvent.type(within(form).getByLabelText("New password"), "new-long-password");
      await userEvent.click(within(form).getByRole("button", { name: "Set new password" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("The code is wrong or has expired.");
      expect(within(form).getByRole("button", { name: "Set new password" })).toBeEnabled();
    });

    it("waits as long as the server says after too many attempts", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const api = fakeApi({
          forgotPassword: vi
            .fn()
            .mockRejectedValueOnce(new ApiError(429, "too_many_attempts", "Too many attempts.", undefined, 2))
            .mockResolvedValue(undefined),
        });
        const request = await openForgot(api);
        await userEvent.click(within(request).getByRole("button", { name: "Send code" }));

        expect(await screen.findByRole("alert")).toHaveTextContent("Too many attempts.");
        expect(within(request).getByRole("button", { name: "Try again in 2 seconds" })).toBeDisabled();
        await act(() => vi.advanceTimersByTimeAsync(2000));
        await userEvent.click(within(request).getByRole("button", { name: "Send code" }));
        expect(await screen.findByRole("heading", { name: "Check your inbox" })).toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it("asks for a new code once the minute is over", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const api = fakeApi();
        await userEvent.click(within(await openForgot(api)).getByRole("button", { name: "Send code" }));
        await screen.findByRole("form", { name: "Set a new password" });
        await act(() => vi.advanceTimersByTimeAsync(60_000));
        await userEvent.click(screen.getByRole("button", { name: "Send a new code" }));

        expect(api.forgotPassword).toHaveBeenCalledTimes(2);
        expect(await screen.findByRole("status")).toHaveTextContent("a new code is on its way");
        expect(screen.getByRole("button", { name: "Send a new code in 1 minute" })).toBeDisabled();
      } finally {
        vi.useRealTimers();
      }
    });

    it("goes back to log in from either step", async () => {
      const api = fakeApi();
      await openForgot(api);
      await userEvent.click(screen.getByRole("button", { name: "Back to log in" }));
      expect(screen.getByRole("heading", { name: "Welcome back" })).toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Forgot password?" }));
      await userEvent.click(screen.getByRole("button", { name: "Send code" }));
      await screen.findByRole("form", { name: "Set a new password" });
      await userEvent.click(screen.getByRole("button", { name: "Back to log in" }));
      expect(screen.getByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
      expect(api.resetPassword).not.toHaveBeenCalled();
    });

    it("is offered on the log-in form only", async () => {
      renderAt("/login", fakeApi(), false);
      expect(screen.getByRole("button", { name: "Forgot password?" })).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Create an account" }));
      expect(screen.queryByRole("button", { name: "Forgot password?" })).not.toBeInTheDocument();
    });
  });

  describe("morning check-in", () => {
    it("leaves the focus with someone typing elsewhere while it is saved", async () => {
      let saved: (c: Checkin) => void = () => undefined;
      const saveTodayCheckin = vi.fn(() => new Promise<Checkin>((resolve) => (saved = resolve)));
      renderAt("/", fakeApi({ saveTodayCheckin }), true);
      const form = await screen.findByRole("form", { name: "Daily check-in" });
      for (const group of within(form).getAllByRole("group")) {
        await userEvent.click(within(group).getByRole("radio", { name: /^3 of 5/ }));
      }
      await userEvent.click(within(form).getByRole("button", { name: "Save check-in" }));
      const weight = screen.getByLabelText("Weight now (kg)");
      await userEvent.type(weight, "7");
      await act(async () => saved(checkinFor("2026-11-19", { sleep_quality: 3, soreness: 3, mood: 3 })));
      expect(await screen.findByText(/^Readiness \d+\/100$/)).toBeInTheDocument();
      expect(weight).toHaveFocus();
    });

    async function answerAll(value: string) {
      const form = await screen.findByRole("form", { name: "Daily check-in" });
      for (const group of within(form).getAllByRole("group")) {
        await userEvent.click(within(group).getByRole("radio", { name: new RegExp(`^${value} of 5`) }));
      }
      return form;
    }

    it("takes three answers, lets the server pick today and shows readiness", async () => {
      const api = fakeApi();
      renderAt("/", api, true);
      const form = await screen.findByRole("form", { name: "Daily check-in" });
      const save = within(form).getByRole("button", { name: "Save check-in" });
      expect(save).toBeDisabled();

      const sleep = within(form).getByRole("group", { name: "How did you sleep?" });
      await userEvent.click(within(sleep).getByRole("radio", { name: "4 of 5" }));
      const sore = within(form).getByRole("group", { name: "How do your muscles feel?" });
      await userEvent.click(within(sore).getByRole("radio", { name: "2 of 5" }));
      const mood = within(form).getByRole("group", { name: "How do you feel?" });
      await userEvent.click(within(mood).getByRole("radio", { name: "5 of 5 (Great)" }));
      await userEvent.type(within(form).getByLabelText("Hours of sleep (optional)"), "7,5");
      await userEvent.click(save);

      expect(api.saveTodayCheckin).toHaveBeenCalledWith({
        sleep_quality: 4,
        soreness: 2,
        mood: 5,
        pain: false,
        sleep_hours: 7.5,
        sleep_hours_source: null,
      });
      expect(api.saveCheckin).not.toHaveBeenCalled();
      expect(await screen.findByRole("status")).toHaveTextContent("Readiness 81/100");
      expect(screen.getByText(/not medical advice/)).toBeInTheDocument();
      // The form is gone, then the button that opens it again: the focus stays in the card.
      expect(screen.getByRole("heading", { name: /^How/, level: 2 })).toHaveFocus();
      await userEvent.click(screen.getByRole("button", { name: "Change today's answers" }));
      expect(within(screen.getByRole("form", { name: "Daily check-in" })).getAllByRole("radio")[0]).toHaveFocus();
    });

    it("accepts a comma as decimal separator for sleep hours", async () => {
      const api = fakeApi();
      renderAt("/", api, true);
      const form = await answerAll("3");
      await userEvent.type(within(form).getByLabelText("Hours of sleep (optional)"), "6,5");
      await userEvent.click(within(form).getByRole("button", { name: "Save check-in" }));
      await waitFor(() =>
        expect(api.saveTodayCheckin).toHaveBeenCalledWith(expect.objectContaining({ sleep_hours: 6.5 })),
      );
    });

    const FROM_WHOOP: DeviceValues = {
      day: "2026-11-19",
      sleep_hours: { value: 7.3, source: "whoop" },
      hrv_ms: { value: 62, source: "whoop" },
      resting_hr: { value: 48, source: "polar" },
    };
    const SLEEP = "Hours of sleep (optional)";
    const HRV = "Heart rate variability (ms)";
    const RESTING = "Resting heart rate (beats per minute)";

    it("fills in the devices' values with their source, saves nothing itself, and keeps the athlete's change", async () => {
      const api = fakeApi({ deviceValues: vi.fn(async () => FROM_WHOOP) });
      renderAt("/", api, true);
      const form = await answerAll("4");
      const sleep = within(form).getByLabelText(SLEEP);
      await waitFor(() => expect(sleep).toHaveValue("7.3"));
      expect(sleep).toHaveAccessibleDescription("From WHOOP");
      expect(within(form).getByLabelText(RESTING)).toHaveAccessibleDescription("From Polar");
      expect(within(form).getByText(/nothing is saved until you do/)).toBeInTheDocument();
      expect(api.saveTodayCheckin).not.toHaveBeenCalled();

      await userEvent.clear(sleep);
      await userEvent.type(sleep, "6.5");
      expect(sleep).not.toHaveAccessibleDescription();
      await userEvent.clear(within(form).getByLabelText(HRV));
      await userEvent.click(within(form).getByRole("button", { name: "Save check-in" }));

      await waitFor(() =>
        expect(api.saveCheckin).toHaveBeenCalledWith(
          "2026-11-19", // the day the values belong to
          expect.objectContaining({
            sleep_hours: 6.5,
            sleep_hours_source: null, // the athlete's own
            hrv_ms: null,
            hrv_source: null,
            resting_hr: 48,
            resting_hr_source: "polar",
          }),
        ),
      );
      expect(api.saveTodayCheckin).not.toHaveBeenCalled();
    });

    it("never overwrites what was typed before the devices' values arrived, and offers them", async () => {
      let arrive: (values: DeviceValues) => void = () => undefined;
      const deviceValues = vi.fn(() => new Promise<DeviceValues>((resolve) => (arrive = resolve)));
      renderAt("/", fakeApi({ deviceValues }), true);
      const form = await answerAll("4");
      const sleep = within(form).getByLabelText(SLEEP);
      await userEvent.type(sleep, "8");
      await act(async () => arrive(FROM_WHOOP));

      expect(within(form).getByLabelText(HRV)).toHaveValue("62");
      expect(sleep).toHaveValue("8");
      await userEvent.click(within(form).getByRole("button", { name: "Use 7.3 from WHOOP" }));
      expect(sleep).toHaveValue("7.3");
      expect(within(form).queryByRole("button", { name: /^Use / })).not.toBeInTheDocument();
    });

    it("fills in a night that came by itself when the tab is shown again, never over the athlete's own", async () => {
      const NONE: DeviceValues = { day: "2026-11-19", sleep_hours: null, hrv_ms: null, resting_hr: null };
      const api = fakeApi({ deviceValues: vi.fn(async () => NONE) });
      renderAt("/", api, true);
      const form = await answerAll("4");
      expect(within(form).getByLabelText(SLEEP)).toHaveValue("");

      vi.mocked(api.deviceValues).mockResolvedValue(FROM_WHOOP);
      await showTab();
      await waitFor(() => expect(within(form).getByLabelText(SLEEP)).toHaveValue("7.3"));
      expect(within(form).getByLabelText(SLEEP)).toHaveAccessibleDescription("From WHOOP");

      const hrv = within(form).getByLabelText(HRV);
      await userEvent.clear(hrv);
      await userEvent.type(hrv, "60");
      vi.mocked(api.deviceValues).mockResolvedValue({ ...NONE, resting_hr: { value: 47, source: "polar" } });
      await showTab();
      await waitFor(() => expect(within(form).getByLabelText(RESTING)).toHaveValue("47"));
      // What the device no longer has goes with it, or it would be saved as typed in.
      expect(within(form).getByLabelText(SLEEP)).toHaveValue("");
      expect(within(form).getByLabelText(HRV)).toHaveValue("60");
    });

    it("still names the device for a value taken over before the device's changed", async () => {
      const api = fakeApi({ deviceValues: vi.fn(async () => FROM_WHOOP) });
      renderAt("/", api, true);
      const form = await answerAll("4");
      const hrv = within(form).getByLabelText(HRV);
      await waitFor(() => expect(hrv).toHaveValue("62"));
      await userEvent.clear(hrv);
      await userEvent.type(hrv, "60");
      await userEvent.click(within(form).getByRole("button", { name: "Use 62 from WHOOP" }));

      vi.mocked(api.deviceValues).mockResolvedValue({ ...FROM_WHOOP, hrv_ms: { value: 64, source: "whoop" } });
      await showTab();
      expect(await within(form).findByRole("button", { name: "Use 64 from WHOOP" })).toBeInTheDocument();
      expect(hrv).toHaveValue("62");
      await userEvent.click(within(form).getByRole("button", { name: "Save check-in" }));
      await waitFor(() =>
        expect(api.saveCheckin).toHaveBeenCalledWith(
          "2026-11-19",
          expect.objectContaining({ hrv_ms: 62, hrv_source: "whoop" }), // never the athlete's own
        ),
      );
    });

    it("works as before when no device has anything or the values cannot be loaded", async () => {
      const api = fakeApi({ deviceValues: vi.fn(async () => Promise.reject(new Error("down"))) });
      renderAt("/", api, true);
      const form = await answerAll("4");
      expect(within(form).queryByLabelText(HRV)).not.toBeInTheDocument();
      await userEvent.click(within(form).getByRole("button", { name: "Save check-in" }));
      await waitFor(() =>
        expect(api.saveTodayCheckin).toHaveBeenCalledWith({ sleep_quality: 4, soreness: 4, mood: 4, pain: false }),
      );
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("shows a saved check-in as it is and only offers the devices' values", async () => {
      const today = {
        ...checkinFor("2026-11-19", { sleep_quality: 4, soreness: 4, mood: 4, sleep_hours: 8, resting_hr: 51 }),
        resting_hr_source: "whoop" as const,
      };
      const api = fakeApi({ getTodayCheckin: vi.fn(async () => today), deviceValues: vi.fn(async () => FROM_WHOOP) });
      renderAt("/", api, true);
      await userEvent.click(await screen.findByRole("button", { name: "Change today's answers" }));
      const form = screen.getByRole("form", { name: "Daily check-in" });
      expect(await within(form).findByRole("button", { name: "Use 7.3 from WHOOP" })).toBeInTheDocument();
      expect(within(form).getByLabelText(SLEEP)).toHaveValue("8");
      expect(within(form).getByLabelText(HRV)).toHaveValue("");
      expect(within(form).getByLabelText(RESTING)).toHaveValue("51");
      expect(within(form).getByLabelText(RESTING)).toHaveAccessibleDescription("From WHOOP");
      expect(api.deviceValues).toHaveBeenCalledWith("2026-11-19");
    });

    it("says once that a heart value from another source starts a new comparison, and names no unknown device", async () => {
      const today = {
        ...checkinFor("2026-11-19", { sleep_quality: 4, soreness: 4, mood: 4, resting_hr: 51 }),
        resting_hr_source: "device" as const,
        new_baseline: true,
        new_baseline_values: ["resting_hr" as const],
      };
      const api = fakeApi({ getTodayCheckin: vi.fn(async () => today) });
      renderAt("/", api, true);
      expect(await screen.findByText(/^Your resting heart rate comes from another source now\./)).toBeInTheDocument();
      expect(screen.queryByText(/^Your heart rate variability comes from/)).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Change today's answers" }));
      expect(screen.getByLabelText(RESTING)).toHaveAccessibleDescription("From a device");
      await userEvent.click(screen.getByRole("button", { name: "Save check-in" }));
      await waitFor(() =>
        expect(api.saveCheckin).toHaveBeenCalledWith(
          "2026-11-19",
          expect.objectContaining({ resting_hr: 51, resting_hr_source: "device" }),
        ),
      );
    });

    it.each([
      [HRV, "0", "Enter 1 to 300 ms."],
      [RESTING, "200", "Enter 25 to 150 beats per minute."],
    ])("refuses an impossible value for %s", async (label, value, message) => {
      renderAt("/", fakeApi({ deviceValues: vi.fn(async () => FROM_WHOOP) }), true);
      const form = await answerAll("4");
      const field = await within(form).findByLabelText(label);
      await userEvent.clear(field);
      await userEvent.type(field, value);
      expect(field).toHaveAccessibleDescription(message);
      expect(within(form).getByRole("button", { name: "Save check-in" })).toBeDisabled();
    });

    it("refuses impossible sleep hours", async () => {
      renderAt("/", fakeApi(), true);
      const form = await answerAll("3");
      await userEvent.type(within(form).getByLabelText("Hours of sleep (optional)"), "20");
      expect(screen.getByText("Enter 0 to 16 hours.")).toBeInTheDocument();
      expect(within(form).getByRole("button", { name: "Save check-in" })).toBeDisabled();
    });

    it("shows what holds readiness back and saves changes to the same day", async () => {
      const loadedDay = "2026-11-17"; // e.g. the profile's day differs from the device's
      const today = checkinFor(
        loadedDay,
        { sleep_quality: 1, soreness: 2, mood: 3, pain: true },
        { score: 20, level: "red", limiting_factors: ["sleep", "pain"] },
      );
      const api = fakeApi({ getTodayCheckin: vi.fn(async () => today) });
      renderAt("/", api, true);

      expect(await screen.findByRole("status")).toHaveTextContent("Consider rest or light recovery");
      expect(screen.getByText("Held back by: sleep, pain.")).toBeInTheDocument();
      expect(screen.getByText(/get medical help now/)).toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Change today's answers" }));
      const sleep = screen.getByRole("group", { name: "How did you sleep?" });
      expect(within(sleep).getByRole("radio", { name: "1 of 5 (Very badly)" })).toBeChecked();
      await userEvent.click(within(sleep).getByRole("radio", { name: "3 of 5" }));
      await userEvent.click(screen.getByRole("button", { name: "Save check-in" }));

      await waitFor(() =>
        expect(api.saveCheckin).toHaveBeenCalledWith(loadedDay, expect.objectContaining({ sleep_quality: 3 })),
      );
      expect(api.saveTodayCheckin).not.toHaveBeenCalled();
    });

    it("never shows an empty form when loading fails, and can try again", async () => {
      const getTodayCheckin = vi
        .fn<CoachApi["getTodayCheckin"]>()
        .mockRejectedValueOnce(new Error("Network error"))
        .mockResolvedValueOnce(null);
      renderAt("/", fakeApi({ getTodayCheckin }), true);

      expect(await screen.findByRole("alert")).toHaveTextContent("Network error");
      expect(screen.queryByRole("form", { name: "Daily check-in" })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(await screen.findByRole("form", { name: "Daily check-in" })).toBeInTheDocument();
    });

    it("shows the error when saving fails and clears it on the next try", async () => {
      const saveTodayCheckin = vi
        .fn<CoachApi["saveTodayCheckin"]>()
        .mockRejectedValueOnce(new Error("Server down"))
        .mockImplementationOnce(async (c) => checkinFor("2026-11-19", c));
      renderAt("/", fakeApi({ saveTodayCheckin }), true);
      const form = await answerAll("3");
      await userEvent.click(within(form).getByRole("button", { name: "Save check-in" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Server down");

      await userEvent.click(within(form).getByRole("button", { name: "Save check-in" }));
      expect(await screen.findByRole("status")).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  describe("today's food targets", () => {
    const TARGETS: NutritionTargets = {
      day: "2026-11-19",
      goal: "lose",
      kcal: 2450,
      protein_g: 158,
      carbs_g: 290,
      fat_g: 70,
      maintenance_kcal: 2900,
      floor_applied: false,
      training_kcal_estimated: true,
      reasons: [{ code: "training_planned", kcal: 222, minutes: 43 }],
    };

    const eatenToday = (kcal: number) =>
      vi.fn(async (): Promise<MealDay> => ({
        day: "2026-11-19",
        entries: [],
        totals: { kcal, protein_g: 80.4, carbs_g: 100, fat_g: 20 },
      }));

    it("shows what was eaten of the calories and macros, and why these targets", async () => {
      const api = fakeApi({ getTodayTargets: vi.fn(async () => TARGETS), getMealDay: eatenToday(1200) });
      renderAt("/", api, true);
      const card = await screen.findByRole("region", { name: "Today's food targets" });
      expect(await within(card).findByText("1,200 of 2,450 kcal")).toBeInTheDocument();
      expect(within(card).getByText(/Losing weight/)).toBeInTheDocument();
      for (const text of ["80 of 158 g", "100 of 290 g", "20 of 70 g"]) {
        expect(within(card).getByText(text)).toBeInTheDocument();
      }
      expect(card.querySelector("progress")).toHaveProperty("value", 1200);
      expect(within(card).queryByText(/Above the target/)).not.toBeInTheDocument();
      expect(within(card).getByText(/about 222 kcal for it, estimated from your available time/)).toBeInTheDocument();
    });

    afterEach(() => window.localStorage.clear());

    it("gives the reasons in Macedonian, without a word of English", async () => {
      window.localStorage.setItem("buddy-locale", "mk");
      const reasons: NutritionTargets["reasons"] = [
        { code: "training_logged", kcal: 516, minutes: 60 },
        { code: "same_workout" },
        { code: "safe_minimum" },
      ];
      const api = fakeApi({ getTodayTargets: vi.fn(async () => ({ ...TARGETS, reasons })), getMealDay: eatenToday(0) });
      renderAt("/", api, true);
      const card = await screen.findByRole("region", { name: "Денешни цели за исхрана" });
      expect(await within(card).findByText(/околу 516 ккал за 60 мин тренинг внесен денес/)).toBeInTheDocument();
      expect(within(card).getAllByRole("listitem")).toHaveLength(3);
      expect(card.textContent).not.toMatch(/[A-Za-z]{2,}/);
    });

    it("says neutrally that the day is above the target", async () => {
      const api = fakeApi({ getTodayTargets: vi.fn(async () => TARGETS), getMealDay: eatenToday(2600) });
      renderAt("/", api, true);
      const card = await screen.findByRole("region", { name: "Today's food targets" });
      expect(await within(card).findByText("2,600 of 2,450 kcal")).toBeInTheDocument();
      expect(within(card).getByText("Above the target for the day. Days differ, and that is normal.")).toBeInTheDocument();
      expect(within(card).queryByRole("alert")).not.toBeInTheDocument();
      expect(card.querySelector("progress")).toHaveProperty("value", 2450); // a full bar, no other colour
      expect(card.querySelector("progress")).not.toHaveAttribute("class");
    });

    it("says nothing about a few kcal above the target", async () => {
      const api = fakeApi({ getTodayTargets: vi.fn(async () => TARGETS), getMealDay: eatenToday(2460) });
      renderAt("/", api, true);
      expect(await screen.findByText("2,460 of 2,450 kcal")).toBeInTheDocument();
      expect(screen.queryByText(/Above the target/)).not.toBeInTheDocument();
    });

    it("shows the targets alone when the diary cannot be loaded", async () => {
      const getMealDay = vi.fn(async () => Promise.reject(new Error("down")));
      renderAt("/", fakeApi({ getTodayTargets: vi.fn(async () => TARGETS), getMealDay }), true);
      const card = await screen.findByRole("region", { name: "Today's food targets" });
      expect(await within(card).findByText("2,450")).toBeInTheDocument();
      expect(card.querySelector("progress")).toBeNull();
      expect(within(card).queryByRole("alert")).not.toBeInTheDocument();
    });

    it("asks for the profile when there are no targets yet", async () => {
      renderAt("/", fakeApi(), true);
      const card = await screen.findByRole("region", { name: "Today's food targets" });
      expect(await within(card).findByText(/Complete your profile/)).toBeInTheDocument();
    });

    it("shows the error when loading fails, and can try again", async () => {
      const getTodayTargets = vi
        .fn<CoachApi["getTodayTargets"]>()
        .mockRejectedValueOnce(new Error("Network error"))
        .mockResolvedValueOnce(TARGETS);
      renderAt("/", fakeApi({ getTodayTargets }), true);
      const card = await screen.findByRole("region", { name: "Today's food targets" });
      expect(await within(card).findByRole("alert")).toHaveTextContent("Network error");
      await userEvent.click(within(card).getByRole("button", { name: "Try again" }));
      expect(await within(card).findByText("0 of 2,450 kcal")).toBeInTheDocument();
    });
  });

  describe("food targets after a change on the page", () => {
    const TARGETS: NutritionTargets = {
      day: "2026-11-19",
      goal: "maintain",
      kcal: 2900,
      protein_g: 130,
      carbs_g: 380,
      fat_g: 80,
      maintenance_kcal: 2900,
      floor_applied: false,
      training_kcal_estimated: false,
      reasons: [],
    };
    const AFTER = { ...TARGETS, goal: "lose" as const, kcal: 2400 };
    const ACHIEVED: Goal = { ...GOAL, id: "done", title: "First 10 km", priority: "secondary", status: "achieved" };
    const card = () => screen.findByRole("region", { name: "Today's food targets" });

    const changes: [string, () => Promise<void>][] = [
      [
        "a goal added",
        async () => {
          await userEvent.click(await screen.findByRole("button", { name: "New goal" }));
          await userEvent.type(screen.getByLabelText("Title"), "Feel fit");
          await userEvent.click(screen.getByRole("button", { name: "Add goal" }));
        },
      ],
      [
        "a goal edited",
        async () => {
          await userEvent.click(await screen.findByRole("button", { name: "Edit Half Ironman" }));
          await userEvent.type(screen.getByLabelText("Title"), " 2027");
          await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
        },
      ],
      ["a goal achieved", async () => userEvent.click(await screen.findByRole("button", { name: /^Mark Half Ironman/ }))],
      ["a goal abandoned", async () => userEvent.click(await screen.findByRole("button", { name: "Abandon Half Ironman" }))],
      [
        "a goal reactivated",
        async () => {
          await userEvent.click(await screen.findByRole("button", { name: "Done" }));
          await userEvent.click(await screen.findByRole("button", { name: "Reactivate First 10 km" }));
        },
      ],
      [
        "a weight saved",
        async () => {
          await userEvent.type(await screen.findByLabelText("Weight now (kg)"), "77");
          await userEvent.click(screen.getByRole("button", { name: "Save weight" }));
        },
      ],
      ["a weight deleted", async () => userEvent.click(await screen.findByRole("button", { name: /^Delete 80/ }))],
    ];

    it.each(changes)("shows the new targets after %s", async (_, change) => {
      const getTodayTargets = vi.fn().mockResolvedValueOnce(TARGETS).mockResolvedValue(AFTER);
      const api = fakeApi({
        getTodayTargets,
        listGoals: vi.fn(async () => [GOAL, ACHIEVED]),
        listWeights: vi.fn(async () => ({ weights: [weightOf(80)], trend: [] })),
      });
      renderAt("/", api, true);
      await within(await card()).findAllByText(/2,900/);
      await change();
      await within(await card()).findAllByText(/2,400/);
      expect(getTodayTargets).toHaveBeenCalledTimes(2);
    });

    it("does not let a late older answer replace the newer one", async () => {
      let answerFirst: (targets: NutritionTargets) => void = () => undefined;
      const getTodayTargets = vi
        .fn()
        .mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
        .mockResolvedValue(AFTER);
      renderAt("/", fakeApi({ getTodayTargets, listGoals: vi.fn(async () => [GOAL]) }), true);
      await userEvent.click(await screen.findByRole("button", { name: "Abandon Half Ironman" }));
      await within(await card()).findAllByText(/2,400/);
      await act(async () => answerFirst(TARGETS));
      expect(within(await card()).getAllByText(/2,400/)).not.toHaveLength(0);
      expect(within(await card()).queryByText(/2,900/)).not.toBeInTheDocument();
    });

    it("keeps the targets as they are when the change was refused", async () => {
      const getTodayTargets = vi.fn(async () => TARGETS);
      const updateGoalStatus = vi.fn(async () => Promise.reject(new ApiError(500, "internal_error", "No.")));
      renderAt("/", fakeApi({ getTodayTargets, updateGoalStatus, listGoals: vi.fn(async () => [GOAL]) }), true);
      await userEvent.click(await screen.findByRole("button", { name: "Abandon Half Ironman" }));
      expect(await screen.findByText("No.")).toBeInTheDocument();
      expect(getTodayTargets).toHaveBeenCalledTimes(1);
    });
  });

  describe("weight", () => {
    const HISTORY: WeightHistory = {
      weights: [
        weightOf(77.6, { id: "w2", day: "2026-11-19", source: "health_connect" }),
        weightOf(79.2, { id: "w1", day: "2026-08-21" }),
      ],
      trend: [
        { day: "2026-08-21", weight_kg: 79.2 },
        { day: "2026-11-19", weight_kg: 78.0 },
      ],
    };

    it("shows the latest weight, the trend chart and where readings came from", async () => {
      renderAt("/", fakeApi({ listWeights: vi.fn(async () => HISTORY) }), true);
      const card = await screen.findByRole("region", { name: "Weight" });
      expect(await within(card).findByText("77.6")).toBeInTheDocument();
      expect(within(card).getByText(/−1.2 kg since 21 Aug/)).toBeInTheDocument();
      expect(within(card).getByRole("img", { name: /from 79.2 to 78.0 kg/ })).toBeInTheDocument();
      expect(within(card).getByText(/Health Connect/)).toBeInTheDocument();
    });

    it("logs a weight with a comma and reloads", async () => {
      const listWeights = vi
        .fn<CoachApi["listWeights"]>()
        .mockResolvedValueOnce({ weights: [], trend: [] })
        .mockResolvedValue({ weights: [weightOf(77.5)], trend: [] });
      const api = fakeApi({ listWeights });
      renderAt("/", api, true);
      const card = await screen.findByRole("region", { name: "Weight" });
      expect(await within(card).findByText(/connect a smart scale: .* account under Connections/)).toBeInTheDocument();
      await userEvent.type(within(card).getByLabelText("Weight now (kg)"), "77,5");
      await userEvent.click(within(card).getByRole("button", { name: "Save weight" }));
      expect(api.logWeight).toHaveBeenCalledWith({ weight_kg: 77.5 });
      expect(await within(card).findByText("77.5")).toBeInTheDocument();
      expect(within(card).getByLabelText("Weight now (kg)")).toHaveValue("");
    });

    it("refuses an implausible weight without calling the server", async () => {
      const api = fakeApi();
      renderAt("/", api, true);
      const card = await screen.findByRole("region", { name: "Weight" });
      await userEvent.type(within(card).getByLabelText("Weight now (kg)"), "7");
      await userEvent.click(within(card).getByRole("button", { name: "Save weight" }));
      expect(within(card).getByRole("alert")).toHaveTextContent("between 30 and 300 kg");
      expect(api.logWeight).not.toHaveBeenCalled();
    });

    it("deletes a wrong reading", async () => {
      const api = fakeApi({ listWeights: vi.fn(async () => HISTORY) });
      renderAt("/", api, true);
      const card = await screen.findByRole("region", { name: "Weight" });
      await userEvent.click(
        await within(card).findByRole("button", { name: "Delete 77.6 kg from 19 Nov 2026" }),
      );
      expect(api.deleteWeight).toHaveBeenCalledWith("w2");
    });
  });

  describe("food diary", () => {
    const TARGETS: NutritionTargets = {
      day: "2026-11-19",
      goal: "maintain",
      kcal: 2500,
      protein_g: 150,
      carbs_g: 300,
      fat_g: 80,
      maintenance_kcal: 2500,
      floor_applied: false,
      training_kcal_estimated: true,
      reasons: [],
    };
    const OATS = {
      code: "7610000000017",
      product_name: "Oat flakes",
      brands: "Coop",
      nutriments: { "energy-kcal_100g": 375, proteins_100g: 13, carbohydrates_100g: 59, fat_100g: 7 },
    };

    afterEach(() => vi.unstubAllGlobals());

    it("shows the day against today's targets, grouped by meal, and deletes an entry", async () => {
      const day: MealDay = {
        day: "2026-11-19",
        entries: [mealOf("Oat flakes"), mealOf("Rice", { id: "m2", meal: "lunch", kcal: 195 })],
        totals: { kcal: 495, protein_g: 14.4, carbs_g: 89.2, fat_g: 6.1 },
      };
      const api = fakeApi({ getMealDay: vi.fn(async () => day), getTodayTargets: vi.fn(async () => TARGETS) });
      renderAt("/food", api, true);
      expect(await screen.findByText("495 of 2,500 kcal")).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Breakfast" })).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Lunch" })).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Delete Rice" }));
      expect(api.deleteMeal).toHaveBeenCalledWith("m2");
      expect(await screen.findByText("Rice deleted.")).toBeInTheDocument();
      expect(screen.getByRole("heading", { level: 1, name: "Food" })).toHaveFocus(); // its button is gone
    });

    describe("editing an entry", () => {
      const dayWith = (...entries: MealEntry[]) =>
        vi.fn(async (): Promise<MealDay> => ({ day: "2026-11-19", entries, totals: ZERO }));
      const open = async (api: CoachApi, name: string) => {
        renderAt("/food", api, true);
        await userEvent.click(await screen.findByRole("button", { name: `Edit ${name}` }));
        return within(screen.getByRole("form", { name: `Edit ${name}` }));
      };
      const type = async (field: HTMLElement, text: string) => {
        await userEvent.clear(field);
        await userEvent.type(field, text);
      };

      it("changes the grams and the meal of a product, showing the values that follow", async () => {
        const skyr = mealOf("Skyr", { source: "open_food_facts", barcode: "7613404147010" });
        const api = fakeApi({ getMealDay: dayWith(skyr) });
        const form = await open(api, "Skyr");
        expect(form.getByLabelText("Grams eaten")).toHaveFocus();
        expect(form.queryByLabelText("Food")).not.toBeInTheDocument();
        expect(form.queryByLabelText("Calories (kcal)")).not.toBeInTheDocument();
        await type(form.getByLabelText("Grams eaten"), "120");
        expect(form.getByText(/^450 kcal · protein 15.6 g/)).toBeInTheDocument();
        await userEvent.selectOptions(form.getByLabelText("Meal"), "snack");
        await userEvent.click(form.getByRole("button", { name: "Save changes" }));
        expect(api.editMeal).toHaveBeenCalledWith("m-Skyr", { meal: "snack", grams: 120 });
        await waitFor(() => expect(screen.getByRole("button", { name: "Edit Skyr" })).toHaveFocus());
        expect(screen.getByText("Entry saved.")).toBeInTheDocument();
      });

      it("corrects a typed-in food's name and values; those not typed over follow the grams", async () => {
        const api = fakeApi({ getMealDay: dayWith(mealOf("Oats")) });
        const form = await open(api, "Oats");
        await type(form.getByLabelText("Food"), "Porridge");
        await type(form.getByLabelText("Grams eaten"), "160");
        expect(form.getByLabelText("Calories (kcal)")).toHaveValue("600");
        expect(form.getByLabelText("Protein (g)")).toHaveValue("20.8");
        await type(form.getByLabelText("Calories (kcal)"), "250,5");
        await userEvent.click(form.getByRole("button", { name: "Save changes" }));
        expect(api.editMeal).toHaveBeenCalledWith("m-Oats", { name: "Porridge", grams: 160, kcal: 250.5 });
      });

      it("sends nothing when nothing changed, cancelled or not valid", async () => {
        const api = fakeApi({ getMealDay: dayWith(mealOf("Oats", { grams: 33.333 })) });
        let form = await open(api, "Oats");
        await userEvent.click(form.getByRole("button", { name: "Save changes" }));
        expect(screen.getByRole("button", { name: "Edit Oats" })).toHaveFocus();
        for (const [label, value] of [["Grams eaten", "0"], ["Food", " "], ["Fat (g)", "x"]] as const) {
          await userEvent.click(screen.getByRole("button", { name: "Edit Oats" }));
          form = within(screen.getByRole("form", { name: "Edit Oats" }));
          await type(form.getByLabelText(label), value);
          await userEvent.click(form.getByRole("button", { name: "Save changes" }));
          expect(form.getByRole("alert")).toHaveTextContent(/^Enter/);
          await userEvent.click(form.getByRole("button", { name: "Cancel" }));
        }
        expect(api.editMeal).not.toHaveBeenCalled();
      });

      it("leaves another entry's form open when a save ends late", async () => {
        let save: (e: MealEntry) => void = () => undefined;
        const editMeal = vi.fn(() => new Promise<MealEntry>((resolve) => (save = resolve)));
        const api = fakeApi({ getMealDay: dayWith(mealOf("Oats"), mealOf("Rice")), editMeal });
        const form = await open(api, "Oats");
        await type(form.getByLabelText("Grams eaten"), "100");
        await userEvent.click(form.getByRole("button", { name: "Save changes" }));
        await userEvent.click(screen.getByRole("button", { name: "Edit Rice" }));
        const rice = within(screen.getByRole("form", { name: "Edit Rice" }));
        await type(rice.getByLabelText("Grams eaten"), "55");
        await act(async () => save(mealOf("Oats")));
        expect(await screen.findByText("Entry saved.")).toBeInTheDocument();
        expect(rice.getByLabelText("Grams eaten")).toHaveValue("55");
        expect(rice.getByLabelText("Grams eaten")).toHaveFocus();
      });

      it("keeps the form and says why when the server refuses", async () => {
        const editMeal = vi.fn(async () => Promise.reject(new ApiError(404, "not_found", "Diary entry not found.")));
        const form = await open(fakeApi({ getMealDay: dayWith(mealOf("Oats")), editMeal }), "Oats");
        await type(form.getByLabelText("Grams eaten"), "100");
        await userEvent.click(form.getByRole("button", { name: "Save changes" }));
        expect(await form.findByRole("alert")).toHaveTextContent("Diary entry not found.");
        expect(form.getByRole("button", { name: "Save changes" })).toBeEnabled();
      });
    });

    describe("copying a meal", () => {
      const YESTERDAY = "2026-11-18";
      const RICE = mealOf("Rice", { id: "y1", meal: "lunch", grams: 150, kcal: 195.4, day: YESTERDAY });
      const TOFU = mealOf("Tofu", { id: "y2", meal: "lunch", grams: 120.5, kcal: 150.2, day: YESTERDAY });
      const EGGS = mealOf("Eggs", { id: "y3", meal: "breakfast", grams: 100, kcal: 155, day: YESTERDAY });
      /** A diary that behaves like the server's: copies are stored and found again. */
      function diary(entries: MealEntry[], overrides: Partial<CoachApi> = {}) {
        const stored = [...entries];
        const dayOf = async (day: string): Promise<MealDay> => ({
          day, entries: stored.filter((e) => e.day === day), totals: ZERO,
        });
        const dayBefore = (day: string) => new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10);
        const api = fakeApi({
          getMealDay: vi.fn((day?: string) => dayOf(day ?? "2026-11-19")),
          getMealDayBefore: vi.fn((day: string) => dayOf(dayBefore(day))),
          copyMeal: vi.fn(async ({ id, entries: ids, day }: MealCopyIn) => {
            const copies = ids.map((source) => ({
              ...stored.find((e) => e.id === source)!, id: `${id}:${source}`, day: day ?? "2026-11-19",
            }));
            for (const copy of copies) if (!stored.some((e) => e.id === copy.id)) stored.push(copy);
            return copies;
          }),
          deleteMeals: vi.fn(async (ids: string[]) => {
            for (const id of ids) stored.splice(stored.findIndex((e) => e.id === id), 1);
          }),
          ...overrides,
        });
        return { api, stored };
      }
      const same = "Same as yesterday: add 2 foods to lunch";
      const offer = () => screen.findByRole("button", { name: same });

      it("offers yesterday's meals for the empty ones, adds one with a tap and takes it back", async () => {
        const { api } = diary([RICE, TOFU, EGGS, mealOf("Skyr", { id: "t1" })]);
        renderAt("/food", api, true);
        const button = await offer();
        // What will be added is on the page before; breakfast has food already.
        expect(button).toHaveAccessibleDescription("Rice 150 g · Tofu 120.5 g – 346 kcal");
        expect(screen.getAllByRole("button", { name: /^Same as/ })).toHaveLength(1);
        expect(screen.queryByRole("button", { name: /^Copy to today/ })).not.toBeInTheDocument();

        await userEvent.click(button);
        expect(api.copyMeal).toHaveBeenCalledExactlyOnceWith({
          id: expect.any(String), entries: ["y1", "y2"], day: "2026-11-19", only_if_empty: true,
        });
        expect(await screen.findByRole("button", { name: "Edit Tofu" })).toBeInTheDocument();
        expect(screen.getByText("2 foods added.")).toHaveAttribute("role", "status");
        expect(screen.getByRole("heading", { level: 1, name: "Food" })).toHaveFocus(); // the offer is gone
        expect(screen.queryByRole("button", { name: /^Same as/ })).not.toBeInTheDocument();

        const { id } = vi.mocked(api.copyMeal).mock.calls[0]![0];
        await userEvent.click(screen.getByRole("button", { name: "Undo: remove the 2 foods just added" }));
        expect(api.deleteMeals).toHaveBeenCalledExactlyOnceWith([`${id}:y1`, `${id}:y2`]);
        expect(await offer()).toBeInTheDocument();
        expect(screen.getByText("The 2 foods just added are removed.")).toHaveAttribute("role", "status");
        expect(screen.getByRole("button", { name: "Edit Skyr" })).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /^Undo/ })).not.toBeInTheDocument();
        expect(screen.getByRole("heading", { level: 1, name: "Food" })).toHaveFocus();
      });

      it("sends one request for two taps", async () => {
        let answer: (e: MealEntry[]) => void = () => undefined;
        const { api } = diary([RICE, TOFU], {
          copyMeal: vi.fn(() => new Promise<MealEntry[]>((resolve) => (answer = resolve))),
        });
        renderAt("/food", api, true);
        await userEvent.dblClick(await offer());
        await act(async () => answer([RICE]));
        expect(api.copyMeal).toHaveBeenCalledOnce();
      });

      it("sends the same request again under the same id after a lost answer", async () => {
        const { api } = diary([RICE, TOFU]);
        const store = vi.mocked(api.copyMeal).getMockImplementation()!;
        vi.mocked(api.copyMeal).mockRejectedValueOnce(new NetworkError(null));
        renderAt("/food", api, true);
        await userEvent.click(await offer());
        expect(await screen.findByRole("alert")).toHaveTextContent(/cannot be reached/);
        expect(screen.queryByRole("button", { name: /^Undo/ })).not.toBeInTheDocument();
        vi.mocked(api.copyMeal).mockImplementation(store);
        await userEvent.click(await offer());
        expect(await screen.findByText("2 foods added.")).toBeInTheDocument();
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        const [first, second] = vi.mocked(api.copyMeal).mock.calls.map(([copy]) => copy);
        expect(second).toEqual(first);
      });

      it("says that the foods were added, with Undo, when only the answer was lost", async () => {
        const { api, stored } = diary([RICE, TOFU]);
        const store = vi.mocked(api.copyMeal).getMockImplementation()!;
        vi.mocked(api.copyMeal).mockImplementationOnce(async (copy) => {
          await store(copy);
          throw new NetworkError(null);
        });
        renderAt("/food", api, true);
        await userEvent.click(await offer());
        expect(await screen.findByText("2 foods added.")).toHaveAttribute("role", "status");
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        expect(stored).toHaveLength(4); // stored once
        await userEvent.click(screen.getByRole("button", { name: "Undo: remove the 2 foods just added" }));
        expect(await offer()).toBeInTheDocument();
        expect(stored).toHaveLength(2);
      });

      it("shows the meal as it is by now when another tab filled it", async () => {
        const { api, stored } = diary([RICE, TOFU]);
        vi.mocked(api.copyMeal).mockImplementation(async () => {
          stored.push(mealOf("Soup", { id: "t2", meal: "lunch" }));
          throw new ApiError(422, "validation_failed", "There is already food in this meal.", undefined, undefined, "meal_not_empty");
        });
        renderAt("/food", api, true);
        await userEvent.click(await offer());
        expect(await screen.findByRole("alert")).toHaveTextContent("There is already food in this meal.");
        expect(screen.getByRole("button", { name: "Edit Soup" })).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /^Same as/ })).not.toBeInTheDocument();
      });

      it("copies a meal of an earlier day to today, and says to which day", async () => {
        const { api } = diary([RICE, TOFU, mealOf("Tea", { id: "b1", day: "2026-11-17" })]);
        renderAt(`/food?day=${YESTERDAY}`, api, true);
        // The empty breakfast has the offer of the day before that one.
        expect(await screen.findByRole("button", { name: "Same as the day before: add 1 food to breakfast" })).toBeInTheDocument();
        await userEvent.click(screen.getByRole("button", { name: "Copy to today: lunch" }));
        // No day: the server's today. What is there already stays.
        expect(api.copyMeal).toHaveBeenCalledExactlyOnceWith({ id: expect.any(String), entries: ["y1", "y2"] });
        expect(await screen.findByText("2 foods added on 19 Nov 2026.")).toBeInTheDocument();
        expect(screen.getByLabelText("Day")).toHaveValue(YESTERDAY);
        await userEvent.click(screen.getByRole("button", { name: /^Undo/ }));
        expect(await screen.findByText("The 2 foods just added are removed.")).toBeInTheDocument();
        expect(api.deleteMeals).toHaveBeenCalledOnce();
      });

      it("takes a tap on Undo while the diary is still loading again", async () => {
        const { api } = diary([RICE, TOFU]);
        renderAt("/food", api, true);
        const button = await offer();
        vi.mocked(api.getMealDay).mockImplementation(() => new Promise<MealDay>(() => undefined));
        await userEvent.click(button);
        await userEvent.click(await screen.findByRole("button", { name: /^Undo/ }));
        expect(api.deleteMeals).toHaveBeenCalledOnce();
        expect(await screen.findByText("The 2 foods just added are removed.")).toBeInTheDocument();
      });

      const SOUP = mealOf("Soup", { id: "y4", meal: "dinner", day: YESTERDAY });
      /** A diary whose copies wait until the test lets each of them go. */
      function slowCopies(entries: MealEntry[]) {
        const { api } = diary(entries);
        const store = vi.mocked(api.copyMeal).getMockImplementation()!;
        const answers: (() => void)[] = [];
        vi.mocked(api.copyMeal).mockImplementation(async (copy: MealCopyIn) => {
          await new Promise<void>((resolve) => answers.push(resolve));
          return store(copy);
        });
        return { api, answers };
      }

      it("copies several meals tapped one after the other, each shown as busy", async () => {
        const { api, answers } = slowCopies([EGGS, RICE, TOFU, SOUP]);
        renderAt("/food", api, true);
        await userEvent.click(await screen.findByRole("button", { name: / to breakfast$/ }));
        await userEvent.click(await screen.findByRole("button", { name: / to lunch$/ }));
        await userEvent.click(await screen.findByRole("button", { name: / to dinner$/ }));
        expect(api.copyMeal).toHaveBeenCalledTimes(3);
        for (const meal of ["breakfast", "lunch", "dinner"]) {
          const button = screen.getByRole("button", { name: new RegExp(`^Same as yesterday.* to ${meal}$`) });
          expect(button).toBeDisabled();
        }
        await act(async () => answers.forEach((answer) => answer()));
        for (const name of ["Edit Eggs", "Edit Rice", "Edit Tofu", "Edit Soup"]) {
          expect(await screen.findByRole("button", { name })).toBeInTheDocument();
        }
        expect(screen.queryByRole("button", { name: /^Same as/ })).not.toBeInTheDocument();
      });

      it("keeps the Undo of a meal copied while another one was being undone", async () => {
        const { api, answers } = slowCopies([EGGS, RICE, TOFU]);
        let undone: () => void = () => undefined;
        vi.mocked(api.deleteMeals).mockImplementationOnce(() => new Promise<undefined>((resolve) => (undone = () => resolve(undefined))));
        renderAt("/food", api, true);
        await userEvent.click(await screen.findByRole("button", { name: / to breakfast$/ }));
        await act(async () => answers[0]!());
        await userEvent.click(await screen.findByRole("button", { name: "Undo: remove the food just added" }));
        await userEvent.click(await screen.findByRole("button", { name: / to lunch$/ }));
        await act(async () => answers[1]!());
        await act(async () => undone());
        expect(screen.getByText("2 foods added.")).toBeInTheDocument();
        await userEvent.click(await screen.findByRole("button", { name: "Undo: remove the 2 foods just added" }));
        const lunch = vi.mocked(api.copyMeal).mock.calls[1]![0];
        expect(api.deleteMeals).toHaveBeenLastCalledWith([`${lunch.id}:y1`, `${lunch.id}:y2`]);
      });

      it("shows the diary without waiting for the day before", async () => {
        const never = vi.fn(() => new Promise<MealDay>(() => undefined));
        renderAt("/food", diary([RICE, mealOf("Skyr", { id: "t1" })], { getMealDayBefore: never }).api, true);
        expect(await screen.findByRole("button", { name: "Edit Skyr" })).toBeInTheDocument();
      });

      it("is a new wish when the same meal is copied to another today", async () => {
        let today = "2026-11-19";
        const { api, stored } = diary([RICE], { getMealDay: vi.fn() });
        vi.mocked(api.getMealDay).mockImplementation(async (day) => ({
          day: day ?? today, entries: stored.filter((e) => e.day === (day ?? today)), totals: ZERO,
        }));
        const store = vi.mocked(api.copyMeal).getMockImplementation()!;
        vi.mocked(api.copyMeal).mockRejectedValue(new NetworkError(null));
        renderAt(`/food?day=${YESTERDAY}`, api, true);
        await userEvent.click(await screen.findByRole("button", { name: "Copy to today: lunch" }));
        await screen.findByRole("alert");
        today = "2026-11-20";
        document.dispatchEvent(new Event("visibilitychange")); // the tab is shown again the next day
        await waitFor(() => expect(api.getMealDay).toHaveBeenLastCalledWith());
        vi.mocked(api.copyMeal).mockImplementation(store);
        await userEvent.click(await screen.findByRole("button", { name: "Copy to today: lunch" }));
        const [first, second] = vi.mocked(api.copyMeal).mock.calls.map(([copy]) => copy.id);
        expect(second).not.toBe(first);
      });

      it("keeps Undo after it failed, and ends it with the next thing done", async () => {
        const { api } = diary([RICE, TOFU, mealOf("Skyr", { id: "t1" })]);
        renderAt("/food", api, true);
        await userEvent.click(await offer());
        const undo = await screen.findByRole("button", { name: /^Undo/ });
        vi.mocked(api.deleteMeals).mockRejectedValueOnce(new NetworkError(null));
        await userEvent.click(undo);
        expect(await screen.findByRole("alert")).toHaveTextContent(/cannot be reached/);
        expect(screen.getByRole("button", { name: /^Undo/ })).toBeInTheDocument();
        await userEvent.click(screen.getByRole("button", { name: "Edit Rice" }));
        expect(screen.queryByRole("button", { name: /^Undo/ })).not.toBeInTheDocument();
      });

      it("shows the diary without offers when the day before cannot be loaded", async () => {
        const { api } = diary([RICE, mealOf("Skyr", { id: "t1" })], {
          getMealDayBefore: vi.fn(async () => Promise.reject(new NetworkError(null))),
        });
        renderAt("/food", api, true);
        expect(await screen.findByRole("button", { name: "Edit Skyr" })).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /^Same as/ })).not.toBeInTheDocument();
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      });

      it("offers nothing on a day too long ago to add food, but copies it to today", async () => {
        const { api } = diary([{ ...RICE, day: "2025-11-10" }, { ...EGGS, day: "2025-11-09" }]);
        renderAt("/food?day=2025-11-10", api, true);
        expect(await screen.findByRole("button", { name: "Copy to today: lunch" })).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /^Same as/ })).not.toBeInTheDocument();
      });
    });

    it("has one entry when a food is tried again after a lost answer, also with the diary loaded in between", async () => {
      const stored = new Map<string, MealEntry>(); // by the request's id, like the server
      const logMeal = vi.fn(async (e: MealEntryIn): Promise<MealEntry> => {
        const lost = stored.size === 0;
        if (!stored.has(e.id!)) stored.set(e.id!, mealOf(e.name, { id: `stored-${stored.size}`, meal: e.meal, grams: e.grams }));
        if (lost) throw new NetworkError(null);
        return stored.get(e.id!)!;
      });
      const getMealDay = vi.fn(async (): Promise<MealDay> => ({ day: "2026-11-19", entries: [...stored.values()], totals: ZERO }));
      renderAt("/food", fakeApi({ logMeal, getMealDay, recentFoods: vi.fn(async () => [mealOf("Coffee")]) }), true);
      await userEvent.click(await screen.findByRole("button", { name: /^Add Coffee/ }));
      await screen.findByRole("button", { name: "Edit Coffee" }); // stored, and loaded again
      expect(await screen.findByRole("alert")).toHaveTextContent(/try again/);
      await userEvent.click(await screen.findByRole("button", { name: /^Add Coffee/ }));
      expect(await screen.findByText("1 food added.")).toBeInTheDocument();
      expect(logMeal).toHaveBeenCalledTimes(2);
      expect(screen.getAllByRole("button", { name: "Edit Coffee" })).toHaveLength(1);
    });

    it("sends a single food again under its id after a lost answer, and a changed one as a new one", async () => {
      const logMeal = vi.fn(async (e: MealEntryIn): Promise<MealEntry> => mealOf(e.name));
      logMeal.mockRejectedValueOnce(new NetworkError(null)).mockRejectedValueOnce(new NetworkError(null));
      renderAt("/food", fakeApi({ logMeal, recentFoods: vi.fn(async () => [mealOf("Skyr")]) }), true);
      const add = () => screen.findByRole("button", { name: /^Add Skyr/ });
      await userEvent.click(await add());
      await screen.findByRole("alert");
      await userEvent.click(await add());
      await waitFor(() => expect(logMeal).toHaveBeenCalledTimes(2));
      await screen.findByRole("alert");
      const meal = screen.getByLabelText("Meal") as HTMLSelectElement;
      // Default meal depends on the hour (snack from 15:00-17:59 and 22:00-23:59), so pick another.
      await userEvent.selectOptions(meal, meal.value === "snack" ? "breakfast" : "snack");
      await userEvent.click(await add());
      await screen.findByText("1 food added.");
      await userEvent.click(await add());
      await waitFor(() => expect(logMeal).toHaveBeenCalledTimes(4));
      const ids = logMeal.mock.calls.map(([e]) => e.id);
      expect(ids[1]).toBe(ids[0]);
      expect(new Set(ids).size).toBe(3); // changed, then deliberately once more
    });

    it("adds a food used lately again with one tap, to the meal chosen", async () => {
      const skyr = mealOf("Skyr", { source: "open_food_facts", barcode: "7613404147010", grams: 150 });
      const api = fakeApi({ recentFoods: vi.fn(async () => [skyr]) });
      renderAt("/food", api, true);
      await userEvent.selectOptions(await screen.findByLabelText("Meal"), "snack");
      await userEvent.click(screen.getByRole("button", { name: "Add Skyr, 150 g, to snacks" }));
      expect(api.logMeal).toHaveBeenCalledExactlyOnceWith({
        id: expect.any(String), day: "2026-11-19", meal: "snack",
        name: "Skyr",
        grams: 150,
        kcal: 300,
        protein_g: 10.4,
        carbs_g: 47.2,
        fat_g: 5.6,
        source: "open_food_facts",
        barcode: "7613404147010",
      });
      expect(await screen.findByText("1 food added.")).toBeInTheDocument();
    });

    it("says in Add food, once and in view, that a food was added", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ products: [] }) })));
      renderAt("/food", fakeApi({ recentFoods: vi.fn(async () => [mealOf("Skyr")]) }), true);
      const add = within(await screen.findByRole("region", { name: "Add food" }));
      const status = add.getByRole("status");
      expect(status).toBeEmptyDOMElement(); // there before the text, so that it is announced
      const expectSaid = async () => {
        await waitFor(() => expect(status).toHaveTextContent("1 food added."));
        expect(screen.getAllByText("1 food added.")).toHaveLength(1);
        expect(add.getByRole("heading", { name: "Add food" })).toHaveFocus(); // brings it into view
      };
      await userEvent.type(add.getByRole("textbox", { name: "Search food" }), "rice{Enter}");
      await userEvent.click(await add.findByRole("button", { name: "Choose Rice" }));
      expect(add.getByLabelText("Grams eaten")).toHaveFocus(); // "Choose" is gone
      await userEvent.keyboard("{Enter}");
      await expectSaid();

      await userEvent.click(add.getByRole("button", { name: "Type in a food instead" }));
      expect(add.getByLabelText("Food")).toHaveFocus();
      await userEvent.click(add.getByRole("button", { name: "Back to search" }));
      expect(add.getByRole("button", { name: "Type in a food instead" })).toHaveFocus();
      await userEvent.click(add.getByRole("button", { name: "Type in a food instead" }));
      await userEvent.keyboard("Soup");
      await userEvent.type(add.getByLabelText("Grams eaten"), "300");
      await userEvent.type(add.getByLabelText("Calories (kcal)"), "90{Enter}");
      await expectSaid();

      await userEvent.click(add.getByRole("button", { name: /^Add Skyr/ }));
      await expectSaid();
    });

    it("deletes an entry without taking the focus from someone typing elsewhere", async () => {
      let deleted: () => void = () => undefined;
      const api = fakeApi({
        getMealDay: vi.fn(async (): Promise<MealDay> => ({ day: "2026-11-19", entries: [mealOf("Rice")], totals: ZERO })),
        deleteMeal: vi.fn(() => new Promise<undefined>((resolve) => (deleted = () => resolve(undefined)))),
      });
      renderAt("/food", api, true);
      await userEvent.click(await screen.findByRole("button", { name: "Delete Rice" }));
      const search = screen.getByRole("textbox", { name: "Search food" });
      await userEvent.type(search, "ri");
      await act(async () => deleted());
      expect(await screen.findByText("Rice deleted.")).toBeInTheDocument();
      expect(search).toHaveFocus();
    });

    it.each(["/food", "/food?day=2026-11-18"])("logs on the day shown when %s is left open over midnight", async (path) => {
      let serverDay = "2026-11-18";
      const api = fakeApi({
        getMealDay: vi.fn(async (day?: string): Promise<MealDay> => ({ day: day ?? serverDay, entries: [], totals: ZERO })),
        recentFoods: vi.fn(async () => [mealOf("Skyr")]),
      });
      renderAt(path, api, true);
      await screen.findByRole("heading", { name: "Add food" });
      await waitFor(() => expect(screen.getByLabelText("Day")).toHaveValue("2026-11-18"));
      serverDay = "2026-11-19";
      await userEvent.click(await screen.findByRole("button", { name: /^Add Skyr/ }));
      expect(api.logMeal).toHaveBeenCalledWith(expect.objectContaining({ name: "Skyr", day: "2026-11-18" }));
      // Without a day in the address the page has moved on: it says where the food is.
      const pinned = path.includes("day=");
      expect(await screen.findByText(pinned ? "1 food added." : "1 food added on 18 Nov 2026.")).toBeInTheDocument();
      expect(screen.getByLabelText("Day")).toHaveValue(pinned ? "2026-11-18" : "2026-11-19");
    });

    it.each([
      ["/food", "2026-11-19"],
      ["/food?day=2026-11-17", "2026-11-17"],
    ])("loads again when an old tab is shown, and food added before that goes to the right day: %s", async (path, expected) => {
      let serverDay = "2026-11-18";
      let answer: () => void = () => undefined;
      let hold: Promise<void> | null = null;
      const api = fakeApi({
        getMealDay: vi.fn(async (day?: string): Promise<MealDay> => {
          const result = { day: day ?? serverDay, entries: [], totals: ZERO };
          if (hold) await hold;
          return result;
        }),
        recentFoods: vi.fn(async () => [mealOf("Skyr")]),
      });
      renderAt(path, api, true);
      const add = await screen.findByRole("button", { name: /^Add Skyr/ });
      const loads = vi.mocked(api.getMealDay).mock.calls.length;
      serverDay = "2026-11-19";
      hold = new Promise((resolve) => (answer = resolve));
      await showTab();
      expect(vi.mocked(api.getMealDay).mock.calls.length).toBeGreaterThan(loads);
      await userEvent.click(add); // the page still shows the day before
      await act(async () => answer());
      await waitFor(() => expect(api.logMeal).toHaveBeenCalledWith(expect.objectContaining({ day: expected })));
      expect(await screen.findByText("1 food added.")).toBeInTheDocument();
      expect(screen.getByLabelText("Day")).toHaveValue(expected);
    });

    it("adds a food handed over from yesterday's photo to that day, and says so first", async () => {
      let serverDay = "2026-11-18";
      URL.createObjectURL = vi.fn(() => "blob:photo");
      URL.revokeObjectURL = vi.fn();
      const api = fakeApi({
        getMealDay: vi.fn(async (day?: string): Promise<MealDay> => ({ day: day ?? serverDay, entries: [], totals: ZERO })),
        listPhotos: vi.fn(async () => [photoOf("p1")]),
        recognitionStatus: vi.fn(async () => ({ enabled: true, provider_label: null })),
        getConsents: vi.fn(async () => consents(GIVEN, GIVEN, "Anthropic (USA)", GIVEN)),
      });
      renderAt("/food", api, true);
      await userEvent.click(await screen.findByRole("button", { name: "Recognise the food on meal photo 1" }));
      await userEvent.click(await screen.findByRole("button", { name: "Type in values for Tomato sauce" }));
      await userEvent.type(screen.getByLabelText("Calories (kcal)"), "60");
      expect(screen.queryByText("Add food on 18 Nov 2026")).not.toBeInTheDocument(); // it is the day shown
      serverDay = "2026-11-19";
      await showTab();
      expect(await screen.findByText("Add food on 18 Nov 2026")).toBeInTheDocument();
      expect(screen.getByLabelText("Calories (kcal)")).toHaveValue("60");
      await userEvent.click(within(screen.getByRole("form", { name: "Type in a food" })).getByRole("button", { name: /^Add to/ }));
      expect(api.logMeal).toHaveBeenCalledWith(expect.objectContaining({ name: "Tomato sauce", day: "2026-11-18" }));
      expect(await screen.findByText("1 food added on 18 Nov 2026.")).toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Find Pasta in Open Food Facts" }));
      await userEvent.click(await screen.findByRole("button", { name: "Choose Pasta" }));
      await userEvent.click(within(screen.getByRole("form", { name: "Portion" })).getByRole("button", { name: /^Add to/ }));
      expect(api.logMeal).toHaveBeenLastCalledWith(expect.objectContaining({ name: "Pasta", day: "2026-11-18" }));
    });

    it("names no day when food is added before the diary has loaded", async () => {
      const api = fakeApi({
        getMealDay: vi.fn(() => new Promise<MealDay>(() => undefined)),
      });
      renderAt("/food", api, true);
      const add = within(await screen.findByRole("region", { name: "Add food" }));
      await userEvent.click(add.getByRole("button", { name: "Type in a food instead" }));
      await userEvent.type(add.getByLabelText("Food"), "Soup");
      await userEvent.type(add.getByLabelText("Grams eaten"), "300");
      await userEvent.type(add.getByLabelText("Calories (kcal)"), "90{Enter}");
      expect(await screen.findByText("1 food added.")).toBeInTheDocument();
      expect(screen.queryByText(/NaN|undefined/)).not.toBeInTheDocument();
    });

    it("says of a day to come that it is, not that it is too long ago", async () => {
      const getMealDay = vi.fn(async (day?: string): Promise<MealDay> => ({ day: day ?? "2026-11-19", entries: [], totals: ZERO }));
      renderAt("/food?day=2026-11-25", fakeApi({ getMealDay }), true);
      expect(await screen.findByText(/^This day is still to come\./)).toBeInTheDocument();
      expect(screen.queryByText(/up to a year back/)).not.toBeInTheDocument();
    });

    it("leaves the focus with someone who types on while a food is saved", async () => {
      let saved: (e: MealEntry) => void = () => undefined;
      const api = fakeApi({
        recentFoods: vi.fn(async () => [mealOf("Skyr")]),
        logMeal: vi.fn(() => new Promise<MealEntry>((resolve) => (saved = resolve))),
      });
      renderAt("/food", api, true);
      await userEvent.click(await screen.findByRole("button", { name: /^Add Skyr/ }));
      const search = screen.getByRole("textbox", { name: "Search food" });
      await userEvent.type(search, "ri");
      await act(async () => saved(mealOf("Skyr")));
      expect(await screen.findByText("1 food added.")).toBeInTheDocument();
      expect(search).toHaveFocus();
    });

    it("keeps the day in the address: a reload shows it, today and what is no date show today", async () => {
      const getMealDay = vi.fn(async (day?: string): Promise<MealDay> => ({ day: day ?? "2026-11-19", entries: [], totals: ZERO }));
      const { unmount } = renderAt("/food", fakeApi({ getMealDay }), true);
      await screen.findByRole("heading", { name: "Add food" });
      await userEvent.click(screen.getByRole("button", { name: "Previous day" }));
      expect(window.location.search).toBe("?day=2026-11-18");
      unmount();

      render(<App api={fakeApi({ getMealDay })} initiallyLoggedIn />);
      expect(await screen.findByRole("heading", { name: "Add food on 18 Nov 2026" })).toBeInTheDocument();
      expect(screen.getByLabelText("Day")).toHaveAttribute("max", "2026-11-19"); // today is known too
      await userEvent.click(screen.getByRole("button", { name: "Next day" }));
      expect(await screen.findByRole("heading", { name: "Add food" })).toBeInTheDocument();
      expect(window.location.search).toBe("");
    });

    it.each(["2026-02-31", "yesterday", "//evil.example", ""])("shows today for ?day=%s", async (day) => {
      const api = fakeApi();
      renderAt(`/food?day=${day}`, api, true);
      expect(await screen.findByRole("heading", { name: "Add food" })).toBeInTheDocument();
      await waitFor(() => expect(screen.getByLabelText("Day")).toHaveValue("2026-11-19")); // the diary has loaded
      expect(api.getMealDay).toHaveBeenCalledExactlyOnceWith(undefined);
    });

    it("goes back to today with the menu's link to the page, closing what was open", async () => {
      const getMealDay = vi.fn(async (day?: string): Promise<MealDay> => ({
        day: day ?? "2026-11-19",
        entries: [mealOf("Oats", { id: day ?? "today" })],
        totals: ZERO,
      }));
      renderAt("/food?day=2026-11-18", fakeApi({ getMealDay }), true);
      await userEvent.click(await screen.findByRole("button", { name: "Edit Oats" }));
      await userEvent.click(screen.getByRole("link", { name: "Food" }));
      expect(await screen.findByRole("heading", { name: "Add food" })).toBeInTheDocument();
      expect(await screen.findByRole("button", { name: "Edit Oats" })).toBeInTheDocument();
      expect(screen.queryByRole("form", { name: "Edit Oats" })).not.toBeInTheDocument();
    });

    it("announces that another day is loading, and says when it has no photos", async () => {
      let answer: (day: MealDay) => void = () => undefined;
      const getMealDay = vi.fn((day?: string) =>
        day
          ? new Promise<MealDay>((resolve) => (answer = resolve))
          : Promise.resolve<MealDay>({ day: "2026-11-19", entries: [], totals: ZERO }),
      );
      renderAt("/food", fakeApi({ getMealDay }), true);
      const diary = within(await screen.findByRole("region", { name: "Food" }));
      await screen.findByRole("heading", { name: "Add food" });
      const status = diary.getByRole("status");
      await waitFor(() => expect(status).toBeEmptyDOMElement()); // today has loaded
      expect(screen.queryByText("No photos from this day.")).not.toBeInTheDocument(); // today has "Add a photo"
      await userEvent.click(screen.getByRole("button", { name: "Previous day" }));
      expect(status).toHaveTextContent("Loading…"); // the same element, so it is announced
      await act(async () => answer({ day: "2026-11-18", entries: [], totals: ZERO }));
      await waitFor(() => expect(status).toBeEmptyDOMElement());
      expect(await screen.findByText("No photos from this day.")).toBeInTheDocument();
    });

    it("finds a common food in the built-in table, also when Open Food Facts is down", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
      const api = fakeApi();
      renderAt("/food", api, true);
      await userEvent.selectOptions(await screen.findByLabelText("Meal"), "lunch");
      await userEvent.type(screen.getByRole("textbox", { name: "Search food" }), "rice");
      await userEvent.click(screen.getByRole("button", { name: "Search" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Food search is not available right now.");
      await userEvent.click(screen.getByRole("button", { name: "Choose Rice" }));
      await userEvent.click(screen.getByRole("button", { name: "Add to lunch" }));
      expect(api.logMeal).toHaveBeenCalledWith({
        id: expect.any(String), day: "2026-11-19", meal: "lunch", name: "Rice", grams: 100, kcal: 130, protein_g: 2.5, carbs_g: 28.5, fat_g: 0, source: "food_table",
      });
    });

    it("searches Open Food Facts and adds the portion eaten", async () => {
      const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ products: [OATS] }) }));
      vi.stubGlobal("fetch", fetchMock);
      const api = fakeApi({ getTodayTargets: vi.fn(async () => TARGETS) });
      renderAt("/food", api, true);
      await userEvent.selectOptions(await screen.findByLabelText("Meal"), "breakfast");
      await userEvent.type(screen.getByRole("textbox", { name: "Search food" }), "oats");
      await userEvent.click(screen.getByRole("button", { name: "Search" }));
      await userEvent.click(await screen.findByRole("button", { name: "Choose Oat flakes" }));
      await userEvent.clear(screen.getByLabelText("Grams eaten"));
      await userEvent.type(screen.getByLabelText("Grams eaten"), "80");
      expect(screen.getByText(/300 kcal · protein 10.4 g/)).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Add to breakfast" }));
      expect(api.logMeal).toHaveBeenCalledWith({
        id: expect.any(String), day: "2026-11-19", meal: "breakfast",
        name: "Oat flakes",
        grams: 80,
        kcal: 300,
        protein_g: 10.4,
        carbs_g: 47.2,
        fat_g: 5.6,
        source: "open_food_facts",
        barcode: "7610000000017",
      });
      expect(screen.getByText(/Open Food Facts \(ODbL\)/)).toBeInTheDocument();
    });

    it("takes over the grams typed with the food", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ products: [] }) })));
      const api = fakeApi();
      renderAt("/food", api, true);
      await userEvent.type(await screen.findByRole("textbox", { name: "Search food" }), "150 g rice");
      await userEvent.click(screen.getByRole("button", { name: "Search" }));
      await userEvent.click(await screen.findByRole("button", { name: "Choose Rice" }));
      await userEvent.click(screen.getByRole("button", { name: /^Add to / }));
      expect(api.logMeal).toHaveBeenCalledWith(expect.objectContaining({ name: "Rice", grams: 150, kcal: 195 }));
    });

    it("adds a common food while Open Food Facts is still searching, and drops its late answer", async () => {
      let answer: (r: unknown) => void = () => undefined;
      vi.stubGlobal("fetch", vi.fn(() => new Promise((resolve) => (answer = resolve))));
      const api = fakeApi();
      renderAt("/food", api, true);
      await userEvent.type(await screen.findByRole("textbox", { name: "Search food" }), "rice");
      await userEvent.click(screen.getByRole("button", { name: "Search" }));
      await userEvent.click(screen.getByRole("button", { name: "Choose Rice" }));
      await userEvent.click(screen.getByRole("button", { name: /^Add to / }));
      expect(api.logMeal).toHaveBeenCalledWith(expect.objectContaining({ name: "Rice", source: "food_table" }));
      await act(async () => answer({ ok: true, status: 200, json: async () => ({ products: [OATS] }) }));
      expect(screen.queryByRole("list", { name: "Search results" })).not.toBeInTheDocument();
    });

    it("adds food on an earlier day, against today's targets, and goes back to today", async () => {
      const getMealDay = vi.fn(async (day?: string): Promise<MealDay> => ({
        day: day ?? "2026-11-19",
        entries: [],
        totals: { ...ZERO, kcal: day ? 1800 : 0 },
      }));
      const api = fakeApi({ getMealDay, getTodayTargets: vi.fn(async () => TARGETS) });
      renderAt("/food", api, true);
      expect(await screen.findByText("0 of 2,500 kcal")).toBeInTheDocument();
      const picker = screen.getByLabelText("Day");
      expect(picker).toHaveAttribute("max", "2026-11-19");
      expect(picker).toHaveAttribute("min", "2025-11-19");
      expect(picker).toHaveAccessibleDescription("19 November 2026");
      expect(screen.getByRole("button", { name: "Next day" })).toBeDisabled();
      expect(screen.getByRole("heading", { name: "Add food" })).toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Previous day" }));
      expect(await screen.findByText("1,800 of 2,500 kcal")).toBeInTheDocument();
      expect(getMealDay).toHaveBeenLastCalledWith("2026-11-18");
      expect(screen.getByText(/Compared with today's targets/)).toBeInTheDocument();
      const add = within(screen.getByRole("region", { name: "Add food on 18 Nov 2026" }));
      await userEvent.click(add.getByRole("button", { name: "Type in a food instead" }));
      await userEvent.type(add.getByLabelText("Food"), "Soup");
      await userEvent.type(add.getByLabelText("Grams eaten"), "300");
      await userEvent.type(add.getByLabelText("Calories (kcal)"), "150");
      await userEvent.click(add.getByRole("button", { name: /^Add to/ }));
      expect(api.logMeal).toHaveBeenCalledWith(expect.objectContaining({ name: "Soup", day: "2026-11-18" }));

      await userEvent.click(screen.getByRole("button", { name: "Next day" }));
      expect(await screen.findByText("0 of 2,500 kcal")).toBeInTheDocument();
      expect(getMealDay).toHaveBeenLastCalledWith(undefined); // today is the server's, never a fixed day
    });

    it("stays on the day shown when a food added on another day is saved late", async () => {
      const getMealDay = vi.fn(async (day?: string): Promise<MealDay> => ({
        day: day ?? "2026-11-19",
        entries: [],
        totals: { ...ZERO, kcal: day ? 1800 : 100 },
      }));
      let saved: (e: MealEntry) => void = () => undefined;
      const logMeal = vi.fn(() => new Promise<MealEntry>((resolve) => (saved = resolve)));
      const api = fakeApi({ getMealDay, logMeal, recentFoods: vi.fn(async () => [mealOf("Rice")]) });
      renderAt("/food", api, true);
      await userEvent.click(await screen.findByRole("button", { name: /^Add Rice/ }));
      await userEvent.click(screen.getByRole("button", { name: "Previous day" }));
      expect(await screen.findByText("1,800")).toBeInTheDocument();
      await act(async () => saved(mealOf("Rice")));
      expect(getMealDay).toHaveBeenLastCalledWith("2026-11-18");
      expect(screen.getByText("1,800")).toBeInTheDocument();
      // Not "1 food added." above a day that did not get it.
      expect(screen.getByText("1 food added on 19 Nov 2026.")).toBeInTheDocument();
    });

    it("never shows one day's food under another day that could not be loaded", async () => {
      const getMealDay = vi.fn(async (day?: string): Promise<MealDay> => {
        if (day === "2026-11-18") throw new NetworkError(null);
        return { day: day ?? "2026-11-19", entries: [mealOf("Rice")], totals: { ...ZERO, kcal: 300 } };
      });
      renderAt("/food", fakeApi({ getMealDay }), true);
      expect(await screen.findByRole("button", { name: "Edit Rice" })).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Previous day" }));
      expect(await screen.findByRole("alert")).toBeInTheDocument();
      expect(screen.getByLabelText("Day")).toHaveValue("2026-11-18");
      expect(screen.queryByRole("button", { name: "Edit Rice" })).not.toBeInTheDocument();
      expect(screen.queryByText("300")).not.toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Next day" }));
      expect(await screen.findByRole("button", { name: "Edit Rice" })).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it.each([
      ["a food used lately", async () => userEvent.click(await screen.findByRole("button", { name: /^Add Skyr/ }))],
      [
        "a searched food",
        async () => {
          await userEvent.type(await screen.findByRole("textbox", { name: "Search food" }), "rice");
          await userEvent.click(screen.getByRole("button", { name: "Search" }));
          await userEvent.click(await screen.findByRole("button", { name: "Choose Rice" }));
          await userEvent.click(screen.getByRole("button", { name: /^Add to / }));
        },
      ],
      [
        "a typed-in food",
        async () => {
          await userEvent.click(await screen.findByRole("button", { name: "Type in a food instead" }));
          const form = within(screen.getByRole("form", { name: "Type in a food" }));
          for (const [label, value] of [["Food", "Soup"], ["Grams eaten", "300"], ["Calories (kcal)", "90"]] as const) {
            await userEvent.type(form.getByLabelText(label), value);
          }
          await userEvent.click(form.getByRole("button", { name: /^Add to / }));
        },
      ],
    ])("shows what the server stored although the answer was lost: %s", async (_, add) => {
      vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ products: [] }) })));
      const stored: MealEntry[] = [];
      const api = fakeApi({
        recentFoods: vi.fn(async () => [mealOf("Skyr")]),
        getMealDay: vi.fn(async (): Promise<MealDay> => ({ day: "2026-11-19", entries: [...stored], totals: ZERO })),
        logMeal: vi.fn(async (e: MealEntryIn) => {
          stored.push(mealOf(e.name));
          throw new NetworkError(null);
        }),
      });
      renderAt("/food", api, true);
      await add();
      expect(await screen.findByRole("button", { name: /^Edit / })).toBeInTheDocument();
      expect(screen.getByRole("alert")).toBeInTheDocument(); // and the failure is still said
    });

    it("says on the day shown by then that a food could not be added", async () => {
      let fail: (e: Error) => void = () => undefined;
      const api = fakeApi({
        getMealDay: vi.fn(async (day?: string): Promise<MealDay> => ({ day: day ?? "2026-11-19", entries: [], totals: ZERO })),
        recentFoods: vi.fn(async () => [mealOf("Skyr")]),
        logMeal: vi.fn(() => new Promise<MealEntry>((_, reject) => (fail = reject))),
      });
      renderAt("/food", api, true);
      await userEvent.click(await screen.findByRole("button", { name: /^Add Skyr/ }));
      await userEvent.click(screen.getByRole("button", { name: "Previous day" }));
      await act(async () => fail(new ApiError(422, "validation_failed", "Refused.")));
      expect(await screen.findByRole("alert")).toHaveTextContent("Refused.");
    });

    it("adds nothing in the future or more than a year back", async () => {
      const getMealDay = vi.fn(async (day?: string): Promise<MealDay> => ({ day: day ?? "2026-11-19", entries: [], totals: ZERO }));
      renderAt("/food", fakeApi({ getMealDay }), true);
      const picker = await screen.findByLabelText("Day");
      await screen.findByRole("heading", { name: "Add food" });
      for (const [day, refusal] of [
        ["2026-11-20", "This day is still to come. Food can be added today and on earlier days."],
        ["2025-11-18", "Food can be added on days up to a year back."],
        ["2025-11-19", null],
      ] as const) {
        fireEvent.change(picker, { target: { value: day } });
        await waitFor(() =>
          expect(screen.queryAllByRole("heading", { name: /^Add food/ })).toHaveLength(refusal ? 0 : 1),
        );
        expect(screen.queryAllByText(/^(This day is still|Food can be added on days)/).map((p) => p.textContent)).toEqual(
          refusal ? [refusal] : [],
        );
      }
    });

    it("says what a barcode looks like, and never shows the browser's network error", async () => {
      const fetchMock = vi.fn(async () => Promise.reject(new TypeError("Failed to fetch")));
      vi.stubGlobal("fetch", fetchMock);
      renderAt("/food", fakeApi(), true);
      await userEvent.type(await screen.findByLabelText("Barcode"), "123");
      await userEvent.click(screen.getByRole("button", { name: "Find" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("A barcode has 6 to 32 digits.");
      expect(fetchMock).not.toHaveBeenCalled();
      await userEvent.type(screen.getByLabelText("Barcode"), "4567");
      await userEvent.click(screen.getByRole("button", { name: "Find" }));
      await waitFor(() =>
        expect(screen.getByRole("alert")).toHaveTextContent("Food search is not available right now."),
      );
    });

    it("goes to the grams when a barcode is found with Enter", async () => {
      const product = { product_name: "Skyr", nutriments: { "energy-kcal_100g": 63, proteins_100g: 11 } };
      vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ status: 1, product }) })));
      renderAt("/food", fakeApi(), true);
      await userEvent.type(await screen.findByLabelText("Barcode"), "7613404147010{Enter}");
      await waitFor(() => expect(screen.getByLabelText("Grams eaten")).toHaveFocus());
    });

    it("says when a barcode is unknown", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ status: 0 }) })));
      renderAt("/food", fakeApi(), true);
      await userEvent.type(await screen.findByLabelText("Barcode"), "7610000000017");
      await userEvent.click(screen.getByRole("button", { name: "Find" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(/No food with this barcode/);
    });

    describe("food recognition on meal photos", () => {
      // jsdom has no object URLs (for the photo thumbnails).
      beforeEach(() => {
        URL.createObjectURL = vi.fn(() => "blob:photo");
        URL.revokeObjectURL = vi.fn();
      });

      const ON = { enabled: true, provider_label: "none: a model on this server" };
      const withPhoto = (overrides: Partial<CoachApi> = {}) =>
        fakeApi({
          getTodayTargets: vi.fn(async () => TARGETS),
          listPhotos: vi.fn(async () => [photoOf("p1")]),
          recognitionStatus: vi.fn(async () => ON),
          getConsents: vi.fn(async () => consents(GIVEN, GIVEN, "Anthropic (USA)", GIVEN)),
          ...overrides,
        });

      it("offers no Recognise button when the server has it off", async () => {
        const api = withPhoto({ recognitionStatus: vi.fn(async () => ({ enabled: false, provider_label: null })) });
        renderAt("/food", api, true);
        expect(await screen.findByRole("button", { name: /Open meal photos/ })).toBeInTheDocument();
        await waitFor(() => expect(api.recognitionStatus).toHaveBeenCalled());
        expect(screen.queryByRole("button", { name: /Recognise/ })).not.toBeInTheDocument();
      });

      const recognised = async (api: CoachApi) => {
        renderAt("/food", api, true);
        await userEvent.click(await screen.findByRole("button", { name: "Recognise the food on meal photo 1" }));
        return within(await screen.findByRole("region", { name: "Pasta with tomato sauce" }));
      };

      it("closes the panel on another day, and adds an earlier day's photo to that day", async () => {
        const api = withPhoto({
          getMealDay: vi.fn(async (day?: string): Promise<MealDay> => ({ day: day ?? "2026-11-19", entries: [], totals: ZERO })),
        });
        await recognised(api);
        await userEvent.click(screen.getByRole("button", { name: "Previous day" }));
        expect(screen.queryByRole("region", { name: "Pasta with tomato sauce" })).not.toBeInTheDocument();
        expect(screen.queryByText("Recognise food from a photo")).not.toBeInTheDocument(); // new photos are today's
        await userEvent.click(await screen.findByRole("button", { name: "Recognise the food on meal photo 1" }));
        await userEvent.click(await screen.findByRole("button", { name: /^Add Pasta to/ }));
        expect(api.logMeal).toHaveBeenCalledWith(expect.objectContaining({ name: "Pasta", day: "2026-11-18" }));
      });

      it("recognises a photo right after it is chosen at the top of the page", async () => {
        const api = withPhoto({ listPhotos: vi.fn(async () => []) });
        renderAt("/food", api, true);
        const file = new File(["jpeg"], "meal.jpg", { type: "image/jpeg" });
        await userEvent.upload(await screen.findByLabelText("Recognise food from a photo"), file);
        expect(await screen.findByRole("region", { name: "Pasta with tomato sauce" })).toHaveFocus();
        expect(api.uploadPhoto).toHaveBeenCalledWith("meal", file);
        expect(api.recognisePhoto).toHaveBeenCalledWith("new", expect.any(AbortSignal));
        expect(api.listPhotos).toHaveBeenCalledTimes(2); // the new photo is in the list below
        expect(api.logMeal).not.toHaveBeenCalled();
      });

      it("keeps a photo uploaded until after a change of day, but opens nothing on the other day", async () => {
        let uploaded: (p: Photo) => void = () => undefined;
        const api = withPhoto({
          getMealDay: vi.fn(async (day?: string): Promise<MealDay> => ({ day: day ?? "2026-11-19", entries: [], totals: ZERO })),
          uploadPhoto: vi.fn(() => new Promise<Photo>((resolve) => (uploaded = resolve))),
        });
        renderAt("/food", api, true);
        await userEvent.upload(
          await screen.findByLabelText("Recognise food from a photo"),
          new File(["jpeg"], "meal.jpg", { type: "image/jpeg" }),
        );
        await userEvent.click(screen.getByRole("button", { name: "Previous day" }));
        await screen.findByRole("button", { name: "Recognise the food on meal photo 1" });
        const lists = vi.mocked(api.listPhotos).mock.calls.length;
        await act(async () => uploaded(photoOf("new")));
        await waitFor(() => expect(api.listPhotos).toHaveBeenCalledTimes(lists + 1));
        expect(api.recognisePhoto).not.toHaveBeenCalled();
        expect(document.querySelector(".recognition")).toBeNull();
      });

      it("names the food whose values are used when another name is typed, and logs it under that name", async () => {
        const api = withPhoto();
        const panel = await recognised(api);
        const [name] = panel.getAllByRole("textbox", { name: "Food" });
        await userEvent.clear(name!);
        await userEvent.type(name!, "pasta");
        expect(panel.getByText(/^About 254 kcal/)).toBeInTheDocument(); // the same name
        await userEvent.clear(name!);
        await userEvent.type(name!, "chicken");
        expect(panel.getByText(/^As Chicken breast: about 297 kcal/)).toBeInTheDocument();
        await userEvent.click(panel.getByRole("button", { name: /^Add Chicken breast to/ }));
        expect(api.logMeal).toHaveBeenCalledWith(expect.objectContaining({ name: "Chicken breast", grams: 180 }));
        expect(await panel.findByText("Chicken breast")).toBeInTheDocument();
      });

      it("stops adding all when the panel is closed, and marks nothing in a panel opened later", async () => {
        let save: (e: MealEntry) => void = () => undefined;
        const api = withPhoto({ logMeal: vi.fn(() => new Promise<MealEntry>((resolve) => (save = resolve))) });
        const panel = await recognised(api);
        await userEvent.click(panel.getByRole("button", { name: /^Add all 2 to/ }));
        await userEvent.click(panel.getByRole("button", { name: "Close" }));
        await userEvent.click(screen.getByRole("button", { name: "Recognise the food on meal photo 1" })); // the same photo
        const again = within(await screen.findByRole("region", { name: "Pasta with tomato sauce" }));
        await act(async () => save(mealOf("Pasta")));
        expect(await screen.findByText("1 food added.")).toBeInTheDocument();
        expect(api.logMeal).toHaveBeenCalledOnce();
        expect(again.queryByText("✓ Added")).not.toBeInTheDocument();
      });

      it("says on the page that a food could not be added after the panel was closed", async () => {
        let fail: (e: Error) => void = () => undefined;
        const api = withPhoto({ logMeal: vi.fn(() => new Promise<MealEntry>((_, reject) => (fail = reject))) });
        const panel = await recognised(api);
        await userEvent.click(panel.getByRole("button", { name: /^Add all 2 to/ }));
        await userEvent.click(panel.getByRole("button", { name: "Close" }));
        const loads = vi.mocked(api.getMealDay).mock.calls.length;
        await act(async () => fail(new ApiError(422, "validation_failed", "Refused.")));
        expect(await screen.findByRole("alert")).toHaveTextContent("Refused.");
        expect(vi.mocked(api.getMealDay).mock.calls.length).toBeGreaterThan(loads);
        expect(api.logMeal).toHaveBeenCalledOnce();
      });

      it("estimates each food's values from the table, following its grams and name", async () => {
        const panel = await recognised(withPhoto());
        expect(panel.getByText("About 254 kcal · protein 9 g · carbs 51.5 g · fat 1.3 g")).toBeInTheDocument();
        const [grams] = panel.getAllByLabelText("Grams (estimate)");
        await userEvent.clear(grams!);
        expect(panel.getByText("Enter the grams eaten (1-5000).")).toBeInTheDocument();
        expect(panel.getByRole("button", { name: /^Add Pasta to/ })).toBeDisabled();
        await userEvent.type(grams!, "100");
        expect(panel.getByText(/^About 141 kcal · protein 5 g/)).toBeInTheDocument();
        expect(panel.getByText(/^All of it: about 171 kcal/)).toBeInTheDocument();

        const [name] = panel.getAllByRole("textbox", { name: "Food" });
        await userEvent.clear(name!);
        await userEvent.type(name!, "gnocchi"); // not in the table: no invented number
        expect(panel.getByText(/^No average values for this food/)).toBeInTheDocument();
        expect(panel.queryByRole("button", { name: /^Add gnocchi to/ })).not.toBeInTheDocument();
        expect(panel.getByRole("button", { name: /^Add 1 food to/ })).toBeInTheDocument();
        expect(panel.getByText(/1 food without values is left out/)).toBeInTheDocument();
      });

      it("adds one food, then all the others, to the meal chosen", async () => {
        const api = withPhoto();
        const panel = await recognised(api);
        await userEvent.selectOptions(panel.getByLabelText("Meal"), "dinner");
        await userEvent.click(panel.getByRole("button", { name: "Add Tomato sauce to dinner" }));
        expect(api.logMeal).toHaveBeenCalledExactlyOnceWith({
          id: expect.any(String), day: "2026-11-19", meal: "dinner", name: "Tomato sauce", grams: 100, kcal: 30, protein_g: 1.2, carbs_g: 7.3, fat_g: 0, source: "food_table",
        });
        expect(await panel.findByText("✓ Added")).toBeInTheDocument();
        await userEvent.click(panel.getByRole("button", { name: "Add 1 food to dinner" }));
        await waitFor(() => expect(panel.getAllByText("✓ Added")).toHaveLength(2));
        expect(api.logMeal).toHaveBeenCalledTimes(2); // the one added before is not added again
        expect(api.logMeal).toHaveBeenLastCalledWith(expect.objectContaining({ name: "Pasta", grams: 180, meal: "dinner" }));
        expect(panel.queryByRole("button", { name: /^Add/ })).not.toBeInTheDocument();
      });

      it("keeps what could not be added, so trying again adds nothing twice", async () => {
        const logMeal = vi
          .fn<CoachApi["logMeal"]>()
          .mockResolvedValueOnce(mealOf("Pasta"))
          .mockRejectedValueOnce(new NetworkError(null))
          .mockResolvedValueOnce(mealOf("Tomato sauce"));
        const panel = await recognised(withPhoto({ logMeal }));
        await userEvent.click(panel.getByRole("button", { name: /^Add all 2 to/ }));
        expect(await panel.findByRole("alert")).toBeInTheDocument();
        expect(panel.getAllByText("✓ Added")).toHaveLength(1);
        await userEvent.click(panel.getByRole("button", { name: /^Add 1 food to/ }));
        await waitFor(() => expect(panel.getAllByText("✓ Added")).toHaveLength(2));
        expect(logMeal.mock.calls.map(([e]) => e.name)).toEqual(["Pasta", "Tomato sauce", "Tomato sauce"]);
      });

      it("asks for the consent naming the recipient, then shows editable estimates", async () => {
        const api = withPhoto({ getConsents: vi.fn(async () => consents()) });
        renderAt("/food", api, true);
        await userEvent.click(await screen.findByRole("button", { name: "Recognise the food on meal photo 1" }));
        const card = await screen.findByRole("region", { name: "Allow food recognition on photos?" });
        expect(card).toHaveTextContent("to: no one: a model on this server");
        expect(api.recognisePhoto).not.toHaveBeenCalled();

        await userEvent.click(within(card).getByRole("button", { name: "Allow" }));
        expect(api.setConsent).toHaveBeenCalledWith("food_photos_ai", true);
        expect(await screen.findByRole("heading", { name: "Pasta with tomato sauce" })).toBeInTheDocument();
        expect(screen.getByRole("region", { name: "Pasta with tomato sauce" })).toHaveFocus(); // "Allow" is gone
        expect(api.recognisePhoto).toHaveBeenCalledWith("p1", expect.any(AbortSignal));
        expect(screen.getByText(/Development recogniser/)).toBeInTheDocument();
        const grams = screen.getAllByLabelText("Grams (estimate)");
        expect(grams.map((g) => (g as HTMLInputElement).value)).toEqual(["180", "100"]);
        expect(api.logMeal).not.toHaveBeenCalled(); // nothing is logged until the user adds it
      });

      it("opens the panel after an upload without taking the focus from someone typing elsewhere", async () => {
        let uploaded: (p: Photo) => void = () => undefined;
        const api = withPhoto({ uploadPhoto: vi.fn(() => new Promise<Photo>((resolve) => (uploaded = resolve))) });
        renderAt("/food", api, true);
        const file = new File(["jpeg"], "meal.jpg", { type: "image/jpeg" });
        await userEvent.upload(await screen.findByLabelText("Recognise food from a photo"), file);
        const search = screen.getByRole("textbox", { name: "Search food" });
        await userEvent.type(search, "ri");
        await act(async () => uploaded(photoOf("new")));
        expect(await screen.findByRole("region", { name: "Pasta with tomato sauce" })).toBeInTheDocument();
        expect(search).toHaveFocus();
      });

      it("keeps the focus near the button pressed: the food added, the panel, the page's title", async () => {
        const panel = await recognised(withPhoto());
        await userEvent.click(panel.getByRole("button", { name: /^Add Pasta to/ }));
        const row = (await panel.findByText("✓ Added")).closest("li");
        await waitFor(() => expect(row).toHaveFocus());
        expect(row).toHaveTextContent("Pasta");
        await userEvent.click(panel.getByRole("button", { name: /^Add 1 food to/ }));
        await waitFor(() => expect(row?.nextElementSibling).toHaveFocus());
        await userEvent.click(panel.getByRole("button", { name: "Close" }));
        expect(screen.getByRole("heading", { level: 1, name: "Food" })).toHaveFocus();

        await userEvent.click(screen.getByRole("button", { name: "Recognise the food on meal photo 1" }));
        const again = await screen.findByRole("region", { name: "Pasta with tomato sauce" });
        const all = within(again).getByRole("button", { name: /^Add all 2 to/ });
        all.focus();
        await userEvent.click(all);
        await waitFor(() => expect(within(again).getAllByText("✓ Added")).toHaveLength(2));
        expect(again).toHaveFocus();
      });

      it("says to which day the foods went when another day is shown by then", async () => {
        const saves: ((e: MealEntry) => void)[] = [];
        const api = withPhoto({
          getMealDay: vi.fn(async (day?: string): Promise<MealDay> => ({ day: day ?? "2026-11-19", entries: [], totals: ZERO })),
          logMeal: vi.fn(() => new Promise<MealEntry>((resolve) => saves.push(resolve))),
        });
        const panel = await recognised(api);
        await userEvent.click(panel.getByRole("button", { name: /^Add all 2 to/ }));
        await userEvent.click(screen.getByRole("button", { name: "Previous day" }));
        await act(async () => saves[0]!(mealOf("Pasta")));
        expect(await screen.findByText("1 food added on 19 Nov 2026.")).toBeInTheDocument();
        expect(screen.queryByText("1 food added.")).not.toBeInTheDocument();
      });

      it("hands a row to the food search with its name and grams", async () => {
        const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ products: [OATS] }) }));
        vi.stubGlobal("fetch", fetchMock);
        const api = withPhoto();
        renderAt("/food", api, true);
        await userEvent.click(await screen.findByRole("button", { name: "Recognise the food on meal photo 1" }));
        const name = (await screen.findAllByRole("textbox", { name: "Food" }))[0]!;
        await userEvent.clear(name);
        await userEvent.type(name, "spaghetti");
        await userEvent.clear(screen.getAllByLabelText("Grams (estimate)")[0]!);
        await userEvent.type(screen.getAllByLabelText("Grams (estimate)")[0]!, "200");
        await userEvent.click(screen.getByRole("button", { name: "Find spaghetti in Open Food Facts" }));

        expect(screen.getByRole("textbox", { name: "Search food" })).toHaveValue("spaghetti");
        await waitFor(() => expect(fetchMock).toHaveBeenCalled());
        expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain("search_terms=spaghetti");
        await userEvent.click(await screen.findByRole("button", { name: "Choose Oat flakes" }));
        expect(screen.getByLabelText("Grams eaten")).toHaveValue("200");
        expect(api.logMeal).not.toHaveBeenCalled();
      });

      it("hands a row to the typed-in form", async () => {
        const api = withPhoto();
        renderAt("/food", api, true);
        await userEvent.click(await screen.findByRole("button", { name: "Recognise the food on meal photo 1" }));
        await userEvent.click(await screen.findByRole("button", { name: "Type in values for Tomato sauce" }));
        const form = screen.getByRole("form", { name: "Type in a food" });
        expect(within(form).getByLabelText("Food")).toHaveValue("Tomato sauce");
        expect(within(form).getByLabelText("Grams eaten")).toHaveValue("100");
        await userEvent.type(within(form).getByLabelText("Calories (kcal)"), "60");
        await userEvent.click(within(form).getByRole("button", { name: /Add to/ }));
        expect(api.logMeal).toHaveBeenCalledWith(
          expect.objectContaining({ name: "Tomato sauce", grams: 100, kcal: 60 }),
        );
        // The row it came from is marked, the other is not.
        const list = () => within(document.querySelector<HTMLElement>(".recognised")!).getAllByRole("listitem");
        const row = (name: string) => list()[name === "Pasta" ? 0 : 1]!;
        await waitFor(() => expect(row("Tomato sauce")).toHaveTextContent("Added"));
        expect(row("Pasta")).not.toHaveTextContent("Added");

        // Recognised again: nothing is marked, and a row can be handed over like the first time.
        await userEvent.click(within(row("Pasta").closest("section")!).getByRole("button", { name: "Close" }));
        await userEvent.click(screen.getByRole("button", { name: "Recognise the food on meal photo 1" }));
        await userEvent.click(await screen.findByRole("button", { name: "Type in values for Pasta" }));
        expect(row("Tomato sauce")).not.toHaveTextContent("Added");
        expect(within(screen.getByRole("form", { name: "Type in a food" })).getByLabelText("Food")).toHaveValue("Pasta");
      });

      it("marks the food that was saved, and leaves the next one's form open, when a save ends late", async () => {
        let save: (e: MealEntry) => void = () => undefined;
        const api = withPhoto({ logMeal: vi.fn(() => new Promise<MealEntry>((resolve) => (save = resolve))) });
        const panel = await recognised(api);
        const form = () => within(screen.getByRole("form", { name: "Type in a food" }));
        await userEvent.click(panel.getByRole("button", { name: "Type in values for Tomato sauce" }));
        await userEvent.type(form().getByLabelText("Calories (kcal)"), "60");
        await userEvent.click(form().getByRole("button", { name: /^Add to/ }));
        await userEvent.click(panel.getByRole("button", { name: "Type in values for Pasta" }));
        await userEvent.type(form().getByLabelText("Calories (kcal)"), "250");
        await act(async () => save(mealOf("Tomato sauce")));
        expect((await panel.findByText("✓ Added")).closest("li")).toHaveTextContent("Tomato sauce");
        expect(panel.getAllByText("✓ Added")).toHaveLength(1);
        expect(form().getByLabelText("Calories (kcal)")).toHaveValue("250");
      });

      it("marks no recognised food when another one was logged instead", async () => {
        vi.stubGlobal(
          "fetch",
          vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ status: 1, product: OATS, products: [OATS] }) })),
        );
        const api = withPhoto();
        renderAt("/food", api, true);
        await userEvent.click(await screen.findByRole("button", { name: "Recognise the food on meal photo 1" }));
        const type = await screen.findByRole("button", { name: "Type in values for Tomato sauce" });
        const add = async () => {
          const before = vi.mocked(api.logMeal).mock.calls.length;
          await userEvent.click(screen.getByRole("button", { name: /^Add to / }));
          await waitFor(() => expect(api.logMeal).toHaveBeenCalledTimes(before + 1));
          await waitFor(() => expect(screen.queryByRole("button", { name: /^Add to / })).not.toBeInTheDocument());
          expect(screen.queryByText(/^✓ Added$/)).not.toBeInTheDocument();
        };

        // Cancelled, then another food typed in.
        await userEvent.click(type);
        await userEvent.click(screen.getByRole("button", { name: "Back to search" }));
        await userEvent.click(screen.getByRole("button", { name: "Type in a food instead" }));
        const form = within(screen.getByRole("form", { name: "Type in a food" }));
        for (const [label, value] of [["Food", "Apple"], ["Grams eaten", "150"], ["Calories (kcal)", "78"]] as const) {
          await userEvent.clear(form.getByLabelText(label));
          await userEvent.type(form.getByLabelText(label), value);
        }
        await add();

        // Handed over to the search, then a barcode scanned.
        const find = screen.getByRole("button", { name: "Find Tomato sauce in Open Food Facts" });
        await userEvent.click(find);
        await userEvent.type(screen.getByLabelText("Barcode"), "7610000000017");
        await userEvent.click(screen.getByRole("button", { name: "Find" }));
        await screen.findByLabelText("Grams eaten");
        await add();

        // Handed over to the search, then something else searched.
        await userEvent.click(find);
        const search = screen.getByRole("textbox", { name: "Search food" });
        await userEvent.clear(search);
        await userEvent.type(search, "oat");
        await userEvent.click(screen.getByRole("button", { name: "Search" }));
        await userEvent.click(await screen.findByRole("button", { name: "Choose Oat flakes" }));
        await add();

        // Handed over to the search, then another food typed in instead: the form starts with the
        // recognised one, and only under its name is it that food.
        await userEvent.click(find);
        await userEvent.click(screen.getByRole("button", { name: "Type in a food instead" }));
        const instead = within(screen.getByRole("form", { name: "Type in a food" }));
        expect(instead.getByLabelText("Food")).toHaveValue("Tomato sauce");
        expect(instead.getByLabelText("Grams eaten")).toHaveValue("100");
        await userEvent.clear(instead.getByLabelText("Food"));
        await userEvent.type(instead.getByLabelText("Food"), "Yoghurt");
        await userEvent.type(instead.getByLabelText("Calories (kcal)"), "60");
        await add();
      });

      it("marks the recognised food typed in under its name after a search without a match", async () => {
        vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ products: [] }) })));
        const panel = await recognised(withPhoto());
        await userEvent.click(panel.getByRole("button", { name: "Find Tomato sauce in Open Food Facts" }));
        await userEvent.click(screen.getByRole("button", { name: "Type in a food instead" }));
        await userEvent.type(screen.getByLabelText("Calories (kcal)"), "35");
        await userEvent.click(within(screen.getByRole("form", { name: "Type in a food" })).getByRole("button", { name: /^Add to/ }));
        expect(await panel.findByText("✓ Added")).toBeInTheDocument();
      });

      it("waits with a note on slow models and can be cancelled", async () => {
        let signal: AbortSignal | undefined;
        const api = withPhoto({
          recognisePhoto: vi.fn((_: string, s?: AbortSignal) => {
            signal = s;
            return new Promise<Recognition>(() => undefined);
          }),
        });
        renderAt("/food", api, true);
        await userEvent.click(await screen.findByRole("button", { name: "Recognise the food on meal photo 1" }));
        const panel = await screen.findByRole("region", { name: "Food on the photo" });
        expect(await within(panel).findByRole("status")).toHaveTextContent(/up to a minute on a local model/);
        await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
        expect(signal?.aborted).toBe(true);
        expect(panel).not.toBeInTheDocument();
      });

      it("sends no photo when the panel is closed while the consent is being saved", async () => {
        let save: (c: Consent) => void = () => undefined;
        const api = withPhoto({
          getConsents: vi.fn(async () => consents()),
          setConsent: vi.fn(() => new Promise<Consent>((resolve) => (save = resolve))),
        });
        renderAt("/food", api, true);
        await userEvent.click(await screen.findByRole("button", { name: "Recognise the food on meal photo 1" }));
        const card = await screen.findByRole("region", { name: "Allow food recognition on photos?" });
        await userEvent.click(within(card).getByRole("button", { name: "Allow" }));
        await userEvent.click(screen.getByRole("button", { name: "Close" }));
        expect(screen.queryByRole("region", { name: /Allow food recognition/ })).not.toBeInTheDocument();

        await act(async () =>
          save({ purpose: "food_photos_ai", granted: true, current: true, changed_at: "2026-11-24T09:00:00Z" }),
        );
        expect(api.setConsent).toHaveBeenCalledWith("food_photos_ai", true);
        expect(api.recognisePhoto).not.toHaveBeenCalled();
      });

      it("asks only for the food-photo consent, never for another purpose", async () => {
        const recognisePhoto = vi.fn(async (): Promise<Recognition> => {
          throw new ApiError(403, "consent_required", "This needs your consent for 'ai_coach'.", "ai_coach");
        });
        const api = withPhoto({ recognisePhoto });
        renderAt("/food", api, true);
        await userEvent.click(await screen.findByRole("button", { name: "Recognise the food on meal photo 1" }));
        expect(await screen.findByRole("alert")).toHaveTextContent("ai_coach");
        expect(screen.queryByRole("region", { name: /Allow food recognition/ })).not.toBeInTheDocument();
      });

      it("keeps food names to 60 characters", async () => {
        renderAt("/food", withPhoto(), true);
        await userEvent.click(await screen.findByRole("button", { name: "Recognise the food on meal photo 1" }));
        const [name] = await screen.findAllByRole("textbox", { name: "Food" });
        expect(name).toHaveAttribute("maxLength", "60");
      });

      it("says when the photo could not be recognised, and can try again", async () => {
        const recognisePhoto = vi
          .fn()
          .mockRejectedValueOnce(new ApiError(502, "provider_error", "Could not recognise the photo."))
          .mockResolvedValueOnce({ ...PASTA, provider: "openai_compatible" });
        renderAt("/food", withPhoto({ recognisePhoto }), true);
        await userEvent.click(await screen.findByRole("button", { name: "Recognise the food on meal photo 1" }));
        expect(await screen.findByRole("alert")).toHaveTextContent("Could not recognise the photo. Try again");
        await userEvent.click(screen.getByRole("button", { name: "Try again" }));
        expect(await screen.findByRole("heading", { name: "Pasta with tomato sauce" })).toBeInTheDocument();
        expect(screen.queryByText(/Development recogniser/)).not.toBeInTheDocument();
      });
    });

    it("adds a typed-in food and checks the input first", async () => {
      const api = fakeApi();
      renderAt("/food", api, true);
      await userEvent.click(await screen.findByRole("button", { name: "Type in a food instead" }));
      const form = screen.getByRole("form", { name: "Type in a food" });
      await userEvent.type(within(form).getByLabelText("Food"), "Homemade soup");
      await userEvent.click(within(form).getByRole("button", { name: /Add to/ }));
      expect(within(form).getByRole("alert")).toHaveTextContent(/grams/);
      await userEvent.type(within(form).getByLabelText("Grams eaten"), "350");
      await userEvent.type(within(form).getByLabelText("Calories (kcal)"), "210");
      await userEvent.click(within(form).getByRole("button", { name: /Add to/ }));
      expect(api.logMeal).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Homemade soup", grams: 350, kcal: 210, protein_g: 0 }),
      );
    });
  });

  describe("progress", () => {
    it("shows weight, food, training and readiness over the chosen period", async () => {
      const api = fakeApi({
        getTodayTargets: vi.fn(async () => ({
          day: "2026-11-19",
          goal: "maintain" as const,
          kcal: 2500,
          protein_g: 150,
          carbs_g: 300,
          fat_g: 80,
          maintenance_kcal: 2500,
          floor_applied: false,
          training_kcal_estimated: true,
          reasons: [],
        })),
        listWeights: vi.fn(async () => ({
          weights: [weightOf(78, { day: "2026-11-19" }), weightOf(79.5, { id: "w0", day: "2026-11-01" })],
          trend: [
            { day: "2026-11-01", weight_kg: 79.5 },
            { day: "2026-11-19", weight_kg: 78.4 },
          ],
        })),
        listDailyTotals: vi.fn(async () => [
          { day: "2026-11-18", kcal: 2400, protein_g: 140, carbs_g: 280, fat_g: 70 },
          { day: "2026-11-19", kcal: 2601, protein_g: 150, carbs_g: 300, fat_g: 80 },
        ]),
        listCheckins: vi.fn(async () => [
          checkinFor("2026-11-19", { sleep_quality: 4, soreness: 4, mood: 4 }, { score: 80, level: "green", limiting_factors: [] }),
          checkinFor("2026-11-18", { sleep_quality: 2, soreness: 3, mood: 3 }, { score: 60, level: "amber", limiting_factors: ["sleep"] }),
        ]),
      });
      renderAt("/progress", api, true);
      expect(await screen.findByText(/−1.1 kg since 1 Nov/)).toBeInTheDocument();
      expect(screen.getByRole("img", { name: /Weight over 28 days/ })).toBeInTheDocument();
      expect(screen.getByText(/2 days logged · on average 2,501 kcal and 145 g protein/)).toBeInTheDocument();
      expect(screen.getByText("Target 2,500 kcal")).toBeInTheDocument();
      expect(screen.getByText(/Fitness 31.2 · fatigue 40.5 · form −9.3 · load ratio 1.3/)).toBeInTheDocument();
      expect(screen.getByText(/2 check-ins · on average 70 of 100/)).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Weekly review" })).toBeInTheDocument();
      expect(screen.queryByText("Last 30 days")).not.toBeInTheDocument();
      expect(api.getTrainingLoad).toHaveBeenLastCalledWith(28);

      await userEvent.click(screen.getByRole("button", { name: "1 year" }));
      await waitFor(() => expect(api.getTrainingLoad).toHaveBeenLastCalledWith(365));
      expect(await screen.findByRole("img", { name: /Weight over 365 days/ })).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Weekly & monthly review" })).toBeInTheDocument();
      expect(screen.getByText(/Last 30 days/)).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Consistency & milestones" })).toBeInTheDocument();
      const consistency = screen.getByRole("region", { name: "Consistency & milestones" });
      expect(within(consistency).getByText(/last 92 days/)).toBeInTheDocument();
      const checkinRange = vi.mocked(api.listCheckins).mock.lastCall?.[0];
      const weightRange = vi.mocked(api.listWeights).mock.lastCall?.[0];
      expect(checkinRange?.from && weightRange?.from && checkinRange.from > weightRange.from).toBe(true);
    });

    it("names each day once when only two are shown", async () => {
      const api = fakeApi({
        listWeights: vi.fn(async () => ({
          weights: [weightOf(78.4, { id: "w2", day: "2026-11-19" }), weightOf(79, { id: "w1", day: "2026-11-18" })],
          trend: [
            { day: "2026-11-18", weight_kg: 79 },
            { day: "2026-11-19", weight_kg: 78.6 },
          ],
        })),
      });
      renderAt("/", api, true);
      const chart = await screen.findByRole("img", { name: /^Weight trend/ });
      const days = [...chart.querySelectorAll("text")].map((text) => text.textContent).filter((text) => /Nov/.test(text ?? ""));
      expect(days).toEqual(["18 Nov", "19 Nov"]);
    });

    it("shows a day's values with the arrow keys and under the pointer", async () => {
      const api = fakeApi({
        listWeights: vi.fn(async () => ({
          weights: [weightOf(78.4, { id: "w2", day: "2026-11-19" }), weightOf(79, { id: "w1", day: "2026-11-01" })],
          trend: [
            { day: "2026-11-01", weight_kg: 79 },
            { day: "2026-11-19", weight_kg: 78.6 },
          ],
        })),
      });
      renderAt("/progress", api, true);
      const days = await screen.findByRole("slider", { name: /^Weight over 28 days/ });
      expect(days).toHaveAttribute("aria-valuetext", "19 Nov 2026: Measured 78.4 kg, 7-day trend 78.6 kg");
      fireEvent.change(days, { target: { value: "0" } });
      expect(days).toHaveAttribute("aria-valuetext", "1 Nov 2026: Measured 79.0 kg, 7-day trend 79.0 kg");
      const plot = days.closest<HTMLElement>(".chart-plot")!;
      expect(plot.querySelector(".chart-tip")).toHaveTextContent("1 Nov 2026Measured 79.0 kg7-day trend 79.0 kg");
      fireEvent.pointerMove(plot, { clientX: 9999 });
      expect(plot.querySelector(".chart-tip")).toHaveTextContent("19 Nov 2026");
    });

    it("says what is missing in an empty period", async () => {
      renderAt("/progress", fakeApi(), true);
      expect(await screen.findByText("No weights in this period yet.")).toBeInTheDocument();
      expect(screen.getByText("No food logged in this period yet.")).toBeInTheDocument();
      expect(screen.getByText("No check-ins in this period yet.")).toBeInTheDocument();
      expect(screen.queryByText("No workouts in this period yet.")).not.toBeInTheDocument(); // LOAD has one
    });
  });

  describe("goals", () => {
    const OLD: Goal = {
      ...GOAL,
      id: "00000000-0000-0000-0000-000000000003",
      title: "Spring marathon",
      goal_type: "endurance_event",
      priority: "primary",
      status: "achieved",
    };
    const TEN_K: Goal = { ...OLD, id: "00000000-0000-0000-0000-000000000004", title: "10 km", priority: "secondary", status: "abandoned" };

    it("marks an active goal achieved or abandoned and reloads", async () => {
      const api = fakeApi();
      renderAt("/", api, true);
      await userEvent.click(await screen.findByRole("button", { name: "Mark Half Ironman as achieved" }));
      expect(api.updateGoalStatus).toHaveBeenCalledWith(GOAL.id, "achieved");
      await waitFor(() => expect(api.listGoals).toHaveBeenCalledTimes(2));
      await userEvent.click(screen.getByRole("button", { name: "Abandon Half Ironman" }));
      expect(api.updateGoalStatus).toHaveBeenLastCalledWith(GOAL.id, "abandoned");
    });

    it("lists done goals and asks before a reactivated main goal replaces the current one", async () => {
      const api = fakeApi({ listGoals: vi.fn(async () => [GOAL, OLD, TEN_K]) });
      renderAt("/", api, true);
      const card = await screen.findByRole("region", { name: "Your goals" });
      expect(await within(card).findByText("Half Ironman")).toBeInTheDocument();
      expect(within(card).queryByText("Spring marathon")).not.toBeInTheDocument();

      await userEvent.click(within(card).getByRole("button", { name: "Done" }));
      expect(within(card).getByText(/· achieved/)).toBeInTheDocument();
      expect(within(card).queryByText("Half Ironman")).not.toBeInTheDocument();

      await userEvent.click(within(card).getByRole("button", { name: "Reactivate Spring marathon" }));
      expect(within(card).getByText(/Your current main goal becomes secondary/)).toBeInTheDocument();
      expect(api.updateGoalStatus).not.toHaveBeenCalled();
      await userEvent.click(within(card).getByRole("button", { name: "Cancel" }));
      expect(api.updateGoalStatus).not.toHaveBeenCalled();

      await userEvent.click(within(card).getByRole("button", { name: "Reactivate Spring marathon" }));
      await userEvent.click(within(card).getByRole("button", { name: "Make it the main goal" }));
      expect(api.updateGoalStatus).toHaveBeenCalledWith(OLD.id, "active");
    });

    it("reactivates a secondary goal without asking", async () => {
      const api = fakeApi({ listGoals: vi.fn(async () => [GOAL, TEN_K]) });
      renderAt("/", api, true);
      const card = await screen.findByRole("region", { name: "Your goals" });
      await userEvent.click(await within(card).findByRole("button", { name: "Done" }));
      await userEvent.click(within(card).getByRole("button", { name: "Reactivate 10 km" }));
      expect(api.updateGoalStatus).toHaveBeenCalledWith(TEN_K.id, "active");
    });

    it("edits an active goal, sending only what changed", async () => {
      const api = fakeApi();
      renderAt("/", api, true);
      const card = await screen.findByRole("region", { name: "Your goals" });
      await userEvent.click(await within(card).findByRole("button", { name: "Edit Half Ironman" }));
      const form = within(card).getByRole("form", { name: "Edit Half Ironman" });
      expect(within(form).getByLabelText("Type")).toBeDisabled();
      expect(within(form).getByLabelText("Title")).toHaveFocus();
      expect(within(form).getByLabelText("Distance (km)")).toHaveValue("113");
      expect(within(form).getByLabelText("Target date")).toHaveValue("2027-06-20");
      expect(within(form).getByLabelText("Target date")).toHaveAccessibleDescription("20 June 2027");
      expect(within(form).queryByRole("checkbox")).not.toBeInTheDocument(); // the priority stays

      await userEvent.clear(within(form).getByLabelText("Title"));
      await userEvent.type(within(form).getByLabelText("Title"), "Ironman 70.3");
      await userEvent.clear(within(form).getByLabelText("Distance (km)"));
      await userEvent.click(within(form).getByRole("button", { name: "Save changes" }));

      expect(api.updateGoal).toHaveBeenCalledWith(GOAL.id, { title: "Ironman 70.3", event_distance_km: null });
      await waitFor(() => expect(within(card).queryByRole("form")).not.toBeInTheDocument());
      expect(api.listGoals).toHaveBeenCalledTimes(2);
      expect(within(card).getByRole("button", { name: "Edit Half Ironman" })).toHaveFocus();
    });

    it("closes an unchanged or cancelled edit without a request, and offers no edit of done goals", async () => {
      const api = fakeApi({ listGoals: vi.fn(async () => [GOAL, OLD]) });
      renderAt("/", api, true);
      const card = await screen.findByRole("region", { name: "Your goals" });
      await userEvent.click(await within(card).findByRole("button", { name: "Edit Half Ironman" }));
      await userEvent.click(within(card).getByRole("button", { name: "Save changes" }));
      await waitFor(() => expect(within(card).queryByRole("form")).not.toBeInTheDocument());
      await userEvent.click(within(card).getByRole("button", { name: "Edit Half Ironman" }));
      await userEvent.type(within(card).getByLabelText("Title"), " 2027");
      await userEvent.click(within(card).getByRole("button", { name: "Cancel" }));
      expect(within(card).queryByRole("form")).not.toBeInTheDocument();
      expect(within(card).getByRole("button", { name: "Edit Half Ironman" })).toHaveFocus();
      expect(api.updateGoal).not.toHaveBeenCalled();

      await userEvent.click(within(card).getByRole("button", { name: "Done" }));
      expect(within(card).getByText("Spring marathon")).toBeInTheDocument();
      expect(within(card).queryByRole("button", { name: /^Edit/ })).not.toBeInTheDocument();
    });

    it("edits a goal with a precise distance and target weight", async () => {
      const marathon: Goal = { ...GOAL, title: "Marathon", sport: "running", event_distance_km: 42.195 };
      const api = fakeApi({ listGoals: vi.fn(async () => [marathon]) });
      renderAt("/", api, true);
      const card = await screen.findByRole("region", { name: "Your goals" });
      await userEvent.click(await within(card).findByRole("button", { name: "Edit Marathon" }));
      const form = within(card).getByRole("form", { name: "Edit Marathon" });
      const distance = within(form).getByLabelText("Distance (km)");
      expect(distance).toHaveValue("42.195");
      await userEvent.clear(within(form).getByLabelText("Title"));
      await userEvent.type(within(form).getByLabelText("Title"), "Berlin Marathon");
      await userEvent.click(within(form).getByRole("button", { name: "Save changes" }));
      expect(api.updateGoal).toHaveBeenCalledWith(GOAL.id, { title: "Berlin Marathon" });
    });

    it("keeps a precise target weight valid in the edit", async () => {
      const lighter: Goal = {
        ...GOAL,
        title: "Race weight",
        goal_type: "lose_weight",
        sport: null,
        event_distance_km: null,
        target_date: null,
        target_weight_kg: 72.25,
      };
      const api = fakeApi({ listGoals: vi.fn(async () => [lighter]) });
      renderAt("/", api, true);
      const card = await screen.findByRole("region", { name: "Your goals" });
      await userEvent.click(await within(card).findByRole("button", { name: "Edit Race weight" }));
      const weight = within(card).getByLabelText("Target weight (kg)");
      expect(weight).toHaveValue("72.25");
      await userEvent.clear(within(card).getByLabelText("Title"));
      await userEvent.type(within(card).getByLabelText("Title"), "Lighter");
      await userEvent.click(within(card).getByRole("button", { name: "Save changes" }));
      expect(api.updateGoal).toHaveBeenCalledWith(GOAL.id, { title: "Lighter" });
    });

    it("reads a decimal comma in a distance and refuses what is not one number", async () => {
      const api = fakeApi();
      renderAt("/", api, true);
      const card = await screen.findByRole("region", { name: "Your goals" });
      await userEvent.click(within(card).getByRole("button", { name: "New goal" }));
      const form = within(within(card).getByRole("form", { name: "New goal" }));
      await userEvent.selectOptions(form.getByLabelText("Type"), "endurance_event");
      await userEvent.type(form.getByLabelText("Title"), "Half marathon");
      fireEvent.change(form.getByLabelText("Target date"), { target: { value: "2027-06-20" } });
      const distance = form.getByLabelText("Distance (km)");
      for (const text of ["1,234.5", "1.000,5", "21,1 km", "21,,1", "-5", "0", "10001"]) {
        await userEvent.clear(distance);
        await userEvent.type(distance, text);
        await userEvent.click(form.getByRole("button", { name: "Add goal" }));
        expect(form.getByRole("alert"), text).toHaveTextContent("Distance (km): enter 0.1 to 10000.");
      }
      expect(api.createGoal).not.toHaveBeenCalled();
      await userEvent.clear(distance);
      await userEvent.type(distance, "21,1");
      await userEvent.click(form.getByRole("button", { name: "Add goal" }));
      expect(api.createGoal).toHaveBeenCalledWith(expect.objectContaining({ event_distance_km: 21.1 }));
    });

    it("means by a limit in its hint what typing it back means", async () => {
      const api = fakeApi();
      renderAt("/", api, true);
      const card = await screen.findByRole("region", { name: "Your goals" });
      await userEvent.click(await within(card).findByRole("button", { name: "Edit Half Ironman" }));
      const form = within(within(card).getByRole("form", { name: "Edit Half Ironman" }));
      const distance = form.getByLabelText("Distance (km)");
      await userEvent.clear(distance);
      await userEvent.type(distance, "99999");
      await userEvent.click(form.getByRole("button", { name: "Save changes" }));
      const limit = /to (.+)\.$/.exec(form.getByRole("alert").textContent ?? "")![1]!;
      await userEvent.clear(distance);
      await userEvent.type(distance, limit);
      await userEvent.click(form.getByRole("button", { name: "Save changes" }));
      expect(api.updateGoal).toHaveBeenCalledWith(GOAL.id, { event_distance_km: 10000 });
    });

    it("clears an error of the form as soon as something is changed", async () => {
      renderAt("/", fakeApi(), true);
      const card = await screen.findByRole("region", { name: "Your goals" });
      await userEvent.click(await within(card).findByRole("button", { name: "Edit Half Ironman" }));
      const form = within(within(card).getByRole("form", { name: "Edit Half Ironman" }));
      await userEvent.clear(form.getByLabelText("Distance (km)"));
      await userEvent.type(form.getByLabelText("Distance (km)"), "99999");
      await userEvent.click(form.getByRole("button", { name: "Save changes" }));
      expect(form.getByRole("alert")).toHaveTextContent("Distance (km)");
      fireEvent.change(form.getByLabelText(/^Target date/), { target: { value: "" } });
      expect(form.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("leaves the focus with someone typing elsewhere while an edit is saved", async () => {
      let saved: (goal: Goal) => void = () => undefined;
      const api = fakeApi({ updateGoal: vi.fn(() => new Promise<Goal>((resolve) => (saved = resolve))) });
      renderAt("/", api, true);
      const card = within(await screen.findByRole("region", { name: "Your goals" }));
      await userEvent.click(await card.findByRole("button", { name: "Edit Half Ironman" }));
      await userEvent.type(card.getByLabelText("Title"), "!{Enter}");
      const weight = screen.getByLabelText("Weight now (kg)");
      await userEvent.type(weight, "7");
      await act(async () => saved(GOAL));
      await waitFor(() => expect(card.queryByRole("form")).not.toBeInTheDocument());
      expect(weight).toHaveFocus();
    });

    it("keeps the edit open with the server's refusal", async () => {
      const api = fakeApi({
        updateGoal: vi.fn(async () => {
          throw new ApiError(422, "validation_failed", "The target date must be in the future.");
        }),
      });
      renderAt("/", api, true);
      const card = await screen.findByRole("region", { name: "Your goals" });
      await userEvent.click(await within(card).findByRole("button", { name: "Edit Half Ironman" }));
      const form = within(card).getByRole("form", { name: "Edit Half Ironman" });
      fireEvent.change(within(form).getByLabelText("Target date"), { target: { value: "2027-09-01" } });
      await userEvent.click(within(form).getByRole("button", { name: "Save changes" }));
      expect(api.updateGoal).toHaveBeenCalledWith(GOAL.id, { target_date: "2027-09-01" });
      expect(await within(form).findByRole("alert")).toHaveTextContent("must be in the future");
    });

    it("says when nothing is done yet", async () => {
      renderAt("/", fakeApi(), true);
      const card = await screen.findByRole("region", { name: "Your goals" });
      await within(card).findByText("Half Ironman");
      await userEvent.click(within(card).getByRole("button", { name: "Done" }));
      expect(within(card).getByText("No achieved or abandoned goals yet.")).toBeInTheDocument();
    });
  });

  describe("training", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 10, 19, 9, 30));
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("is in the navigation and shows this week's ramp with a link to the chart", async () => {
      renderAt("/training", fakeApi(), true);
      const nav = await screen.findByRole("navigation", { name: "Main" });
      expect(within(nav).getByRole("link", { name: "Training" })).toHaveAttribute("aria-current", "page");
      expect(await screen.findByText(/This week's load is 1,700, within a safe step up/)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Fitness and fatigue chart on Progress" })).toHaveAttribute(
        "href",
        "/progress",
      );
    });

    it("compares a first week with nothing", async () => {
      const ramp = { last_week_load: 0, this_week_load: 300, max_allowed_load: 660, verdict: "ok" as const };
      renderAt("/training", fakeApi({ getTrainingLoad: vi.fn(async () => ({ ...LOAD, ramp })) }), true);
      expect(await screen.findByText(/^This week's load is 300\. There is no load last week/)).toBeInTheDocument();
      expect(screen.queryByText(/step up from last week/)).not.toBeInTheDocument();
    });

    it("logs a workout in a few taps, with feeling and pain folded away", async () => {
      const api = fakeApi();
      renderAt("/training", api, true);
      const form = await screen.findByRole("form", { name: "Log a workout" });
      const activities = within(form).getByRole("group", { name: "Activity" });
      expect(within(activities).getAllByRole("radio")).toHaveLength(17);
      await userEvent.click(within(activities).getByRole("radio", { name: "Cycling" }));
      await userEvent.type(within(form).getByLabelText("Minutes"), "45");
      await userEvent.click(within(form).getByRole("radio", { name: "Effort 7 of 10" }));
      await userEvent.type(within(form).getByLabelText("Distance (km) – optional"), "20.5");
      expect(within(form).getByLabelText("Date")).toHaveValue("2026-11-19");
      expect(within(form).getByLabelText("Date")).toHaveAccessibleDescription("19 November 2026");
      expect(within(form).getByLabelText("Time")).toHaveValue("09:30");

      const feeling = within(form).getByRole("group", { name: "How did it feel?" });
      expect(feeling).not.toBeVisible();
      await userEvent.click(within(form).getByText("Feeling and pain"));
      expect(feeling).toBeVisible();
      await userEvent.click(within(feeling).getByRole("radio", { name: "4 of 5" }));
      await userEvent.click(within(form).getByRole("checkbox", { name: /Pain during or after it/ }));

      await userEvent.click(within(form).getByRole("button", { name: "Save workout" }));

      await waitFor(() => expect(api.logWorkout).toHaveBeenCalled());
      const sent = vi.mocked(api.logWorkout).mock.calls[0]![0];
      expect(sent).toEqual({
        activity: "cycling",
        started_at: expect.stringMatching(/^2026-11-19T09:30:00[+-]\d\d:\d\d$/),
        duration_min: 45,
        rpe: 7,
        distance_km: 20.5,
        feeling: 4,
        pain: true,
      });
      expect(Date.parse(sent.started_at)).toBe(new Date(2026, 10, 19, 9, 30).getTime());
      expect(await screen.findByText("Workout saved.")).toBeInTheDocument();
      expect(within(form).getByLabelText("Minutes")).toHaveValue("");
      await waitFor(() => expect(api.listWorkouts).toHaveBeenCalledTimes(2));
    });

    it("refuses a start in the future and missing minutes without calling the server", async () => {
      const api = fakeApi();
      renderAt("/training", api, true);
      const form = await screen.findByRole("form", { name: "Log a workout" });
      await userEvent.type(within(form).getByLabelText("Minutes"), "0");
      await userEvent.click(within(form).getByRole("button", { name: "Save workout" }));
      expect(within(form).getByRole("alert")).toHaveTextContent("Enter the minutes (1–1440).");

      await userEvent.clear(within(form).getByLabelText("Minutes"));
      expect(within(form).queryByRole("alert")).not.toBeInTheDocument(); // it may be right now
      await userEvent.type(within(form).getByLabelText("Minutes"), "0.5");
      await userEvent.click(within(form).getByRole("button", { name: "Save workout" }));
      expect(within(form).getByRole("alert")).toHaveTextContent("Enter the minutes (1–1440).");

      await userEvent.clear(within(form).getByLabelText("Minutes"));
      await userEvent.type(within(form).getByLabelText("Minutes"), "30");
      fireEvent.change(within(form).getByLabelText("Time"), { target: { value: "10:15" } });
      await userEvent.click(within(form).getByRole("button", { name: "Save workout" }));
      expect(within(form).getByRole("alert")).toHaveTextContent("A workout cannot start in the future.");
      expect(api.logWorkout).not.toHaveBeenCalled();
    });

    it("reads a decimal comma and refuses a distance or heart rate out of range", async () => {
      const api = fakeApi();
      renderAt("/training", api, true);
      const form = await screen.findByRole("form", { name: "Log a workout" });
      await userEvent.type(within(form).getByLabelText("Minutes"), "30");
      await userEvent.type(within(form).getByLabelText("Distance (km) – optional"), "1001");
      await userEvent.click(within(form).getByRole("button", { name: "Save workout" }));
      expect(within(form).getByRole("alert")).toHaveTextContent("Enter the distance in km (0–1000).");

      await userEvent.clear(within(form).getByLabelText("Distance (km) – optional"));
      await userEvent.type(within(form).getByLabelText("Distance (km) – optional"), "12,5");
      await userEvent.type(within(form).getByLabelText("Average heart rate – optional"), "231");
      await userEvent.click(within(form).getByRole("button", { name: "Save workout" }));
      expect(within(form).getByRole("alert")).toHaveTextContent("Enter the average heart rate (30–230).");
      expect(api.logWorkout).not.toHaveBeenCalled();

      await userEvent.clear(within(form).getByLabelText("Average heart rate – optional"));
      await userEvent.type(within(form).getByLabelText("Average heart rate – optional"), "150");
      await userEvent.click(within(form).getByRole("button", { name: "Save workout" }));
      await waitFor(() => expect(api.logWorkout).toHaveBeenCalled());
      expect(vi.mocked(api.logWorkout).mock.calls[0]![0]).toMatchObject({ distance_km: 12.5, avg_hr: 150 });
    });

    it("shows the server's refusal", async () => {
      const api = fakeApi({
        logWorkout: vi.fn(async () => {
          throw new ApiError(422, "validation_error", "A workout cannot start in the future.");
        }),
      });
      renderAt("/training", api, true);
      const form = await screen.findByRole("form", { name: "Log a workout" });
      await userEvent.type(within(form).getByLabelText("Minutes"), "30");
      await userEvent.click(within(form).getByRole("button", { name: "Save workout" }));
      expect(await within(form).findByRole("alert")).toHaveTextContent("cannot start in the future");
    });

    it("lists workouts by calendar month and pages back and forward", async () => {
      const api = fakeApi({ listWorkouts: vi.fn(async () => [workoutOf()]) });
      renderAt("/training", api, true);
      const list = await screen.findByRole("list", { name: "Workouts in November 2026" });
      expect(within(list).getByText("Running")).toBeInTheDocument();
      expect(within(list).getByText("Garmin · 50 min · 10.2 km · load 312")).toBeInTheDocument();
      expect(api.listWorkouts).toHaveBeenLastCalledWith({ from: "2026-11-01", to: "2026-11-30" });
      const month = screen.getByRole("group", { name: "Month" });
      expect(within(month).getByRole("button", { name: "Next month" })).toBeDisabled();

      await userEvent.click(within(month).getByRole("button", { name: "Previous month" }));
      expect(api.listWorkouts).toHaveBeenLastCalledWith({ from: "2026-10-01", to: "2026-10-31" });
      expect(await screen.findByRole("list", { name: "Workouts in October 2026" })).toBeInTheDocument();
      await userEvent.click(within(month).getByRole("button", { name: "Next month" }));
      expect(api.listWorkouts).toHaveBeenLastCalledWith({ from: "2026-11-01", to: "2026-11-30" });
    });

    it("says when a month has no workouts", async () => {
      renderAt("/training", fakeApi(), true);
      expect(await screen.findByText("No workouts in this month.")).toBeInTheDocument();
    });

    it("saves feedback with only the answers changed", async () => {
      const api = fakeApi({ listWorkouts: vi.fn(async () => [workoutOf({ rpe: 6.5 })]) });
      renderAt("/training", api, true);
      await userEvent.click(await screen.findByRole("button", { name: "Feedback for Running on Wed 18 Nov" }));
      const form = screen.getByRole("form", { name: "Feedback for Running on Wed 18 Nov" });
      expect(within(form).getByRole("radio", { name: "3 of 5" })).toBeChecked();
      await userEvent.click(within(form).getByRole("radio", { name: "4 of 5" }));
      await userEvent.click(within(form).getByRole("checkbox", { name: /Pain during or after it/ }));
      await userEvent.click(within(form).getByRole("button", { name: "Save feedback" }));
      // The device's 6.5 shows as 7 but is not sent back rounded.
      expect(api.workoutFeedback).toHaveBeenCalledWith("r1", { feeling: 4, pain: true });
      await waitFor(() => expect(api.listWorkouts).toHaveBeenCalledTimes(2));
      expect(screen.queryByRole("form", { name: /Feedback for/ })).not.toBeInTheDocument();

      await userEvent.click(await screen.findByRole("button", { name: "Feedback for Running on Wed 18 Nov" }));
      const again = screen.getByRole("form", { name: "Feedback for Running on Wed 18 Nov" });
      await userEvent.click(within(again).getByRole("radio", { name: "Effort 8 of 10" }));
      await userEvent.click(within(again).getByRole("button", { name: "Save feedback" }));
      expect(api.workoutFeedback).toHaveBeenLastCalledWith("r1", { rpe: 8 });
    });

    describe("editing a typed-in workout", () => {
      const typed = () =>
        workoutOf({
          id: "m1",
          source: "manual",
          started_at: new Date(2026, 10, 18, 7, 0).toISOString(),
          duration_min: 40,
          distance_km: 8,
          avg_hr: null,
          max_hr: null,
        });

      it("prefills the log form and sends only what changed", async () => {
        const api = fakeApi({ listWorkouts: vi.fn(async () => [typed()]) });
        renderAt("/training", api, true);
        await userEvent.click(await screen.findByRole("button", { name: "Edit Running on Wed 18 Nov" }));
        const form = screen.getByRole("form", { name: "Edit Running on Wed 18 Nov" });
        expect(within(form).getByRole("radio", { name: "Running" })).toHaveFocus();
        expect(within(form).getByLabelText("Minutes")).toHaveValue("40");
        expect(within(form).getByLabelText("Date")).toHaveValue("2026-11-18");
        expect(within(form).getByLabelText("Time")).toHaveValue("07:00");
        expect(within(form).getByLabelText("Distance (km) – optional")).toHaveValue("8");
        expect(within(form).queryByRole("group", { name: "Effort" })).not.toBeInTheDocument(); // feedback stays

        await userEvent.click(within(form).getByRole("radio", { name: "Cycling" }));
        await userEvent.clear(within(form).getByLabelText("Minutes"));
        await userEvent.type(within(form).getByLabelText("Minutes"), "45,5");
        await userEvent.clear(within(form).getByLabelText("Distance (km) – optional"));
        await userEvent.type(within(form).getByLabelText("Average heart rate – optional"), "142");
        await userEvent.click(within(form).getByRole("button", { name: "Save changes" }));

        expect(api.editWorkout).toHaveBeenCalledWith("m1", {
          activity: "cycling",
          duration_min: 45.5,
          distance_km: null,
          avg_hr: 142,
        });
        await waitFor(() => expect(api.listWorkouts).toHaveBeenCalledTimes(2));
        expect(screen.queryByRole("form", { name: /^Edit/ })).not.toBeInTheDocument();
        // The workout may have left the month: focus goes to the list's heading.
        expect(screen.getByRole("heading", { name: "Workouts in November 2026" })).toHaveFocus();
      });

      it("accepts a duration under a minute the API accepts", async () => {
        const api = fakeApi({ listWorkouts: vi.fn(async () => [typed()]) });
        renderAt("/training", api, true);
        await userEvent.click(await screen.findByRole("button", { name: "Edit Running on Wed 18 Nov" }));
        const form = screen.getByRole("form", { name: "Edit Running on Wed 18 Nov" });
        await userEvent.clear(within(form).getByLabelText("Minutes"));
        await userEvent.type(within(form).getByLabelText("Minutes"), "0,5");
        await userEvent.click(within(form).getByRole("button", { name: "Save changes" }));
        expect(api.editWorkout).toHaveBeenCalledWith("m1", { duration_min: 0.5 });
      });

      it("sends a moved start with this device's offset", async () => {
        const api = fakeApi({ listWorkouts: vi.fn(async () => [typed()]) });
        renderAt("/training", api, true);
        await userEvent.click(await screen.findByRole("button", { name: "Edit Running on Wed 18 Nov" }));
        const form = screen.getByRole("form", { name: "Edit Running on Wed 18 Nov" });
        fireEvent.change(within(form).getByLabelText("Date"), { target: { value: "2026-11-17" } });
        fireEvent.change(within(form).getByLabelText("Time"), { target: { value: "18:15" } });
        await userEvent.click(within(form).getByRole("button", { name: "Save changes" }));
        const [, sent] = vi.mocked(api.editWorkout).mock.calls[0]!;
        expect(Object.keys(sent)).toEqual(["started_at"]);
        expect(Date.parse(sent.started_at!)).toBe(new Date(2026, 10, 17, 18, 15).getTime());
      });

      it("refuses bad values before sending, and closes an unchanged edit without a request", async () => {
        const api = fakeApi({ listWorkouts: vi.fn(async () => [typed()]) });
        renderAt("/training", api, true);
        await userEvent.click(await screen.findByRole("button", { name: "Edit Running on Wed 18 Nov" }));
        const form = screen.getByRole("form", { name: "Edit Running on Wed 18 Nov" });
        await userEvent.clear(within(form).getByLabelText("Minutes"));
        await userEvent.type(within(form).getByLabelText("Minutes"), "1441");
        await userEvent.click(within(form).getByRole("button", { name: "Save changes" }));
        expect(within(form).getByRole("alert")).toHaveTextContent("Enter the minutes (more than 0, at most 1440).");
        await userEvent.clear(within(form).getByLabelText("Minutes"));
        await userEvent.type(within(form).getByLabelText("Minutes"), "0");
        await userEvent.click(within(form).getByRole("button", { name: "Save changes" }));
        expect(within(form).getByRole("alert")).toHaveTextContent("Enter the minutes (more than 0, at most 1440).");

        await userEvent.clear(within(form).getByLabelText("Minutes"));
        await userEvent.type(within(form).getByLabelText("Minutes"), "40");
        fireEvent.change(within(form).getByLabelText("Date"), { target: { value: "2026-11-19" } });
        fireEvent.change(within(form).getByLabelText("Time"), { target: { value: "10:00" } });
        await userEvent.click(within(form).getByRole("button", { name: "Save changes" }));
        expect(within(form).getByRole("alert")).toHaveTextContent("A workout cannot start in the future.");

        await userEvent.type(within(form).getByLabelText("Average heart rate – optional"), "20");
        fireEvent.change(within(form).getByLabelText("Date"), { target: { value: "2026-11-18" } });
        fireEvent.change(within(form).getByLabelText("Time"), { target: { value: "07:00" } });
        await userEvent.click(within(form).getByRole("button", { name: "Save changes" }));
        expect(within(form).getByRole("alert")).toHaveTextContent("Enter the average heart rate (30–230).");
        expect(api.editWorkout).not.toHaveBeenCalled();

        await userEvent.clear(within(form).getByLabelText("Average heart rate – optional"));
        await userEvent.click(within(form).getByRole("button", { name: "Save changes" }));
        expect(screen.queryByRole("form", { name: /^Edit/ })).not.toBeInTheDocument();
        expect(api.editWorkout).not.toHaveBeenCalled();
        expect(screen.getByRole("button", { name: "Edit Running on Wed 18 Nov" })).toHaveFocus();
      });

      it("shows the server's refusal and keeps the form", async () => {
        const api = fakeApi({
          listWorkouts: vi.fn(async () => [typed()]),
          editWorkout: vi.fn(async () => {
            throw new ApiError(409, "workout_synced", "Only workouts logged by hand can be edited.");
          }),
        });
        renderAt("/training", api, true);
        await userEvent.click(await screen.findByRole("button", { name: "Edit Running on Wed 18 Nov" }));
        const form = screen.getByRole("form", { name: "Edit Running on Wed 18 Nov" });
        await userEvent.clear(within(form).getByLabelText("Minutes"));
        await userEvent.type(within(form).getByLabelText("Minutes"), "41");
        await userEvent.click(within(form).getByRole("button", { name: "Save changes" }));
        expect(await within(form).findByRole("alert")).toHaveTextContent("logged by hand");
      });

      it("offers no edit of a synced workout (its next sync would undo it)", async () => {
        renderAt("/training", fakeApi({ listWorkouts: vi.fn(async () => [workoutOf()]) }), true);
        expect(await screen.findByRole("button", { name: "Feedback for Running on Wed 18 Nov" })).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /^Edit/ })).not.toBeInTheDocument();
      });
    });

    it("closes feedback without a request when nothing changed", async () => {
      const api = fakeApi({ listWorkouts: vi.fn(async () => [workoutOf()]) });
      renderAt("/training", api, true);
      await userEvent.click(await screen.findByRole("button", { name: "Feedback for Running on Wed 18 Nov" }));
      await userEvent.click(screen.getByRole("button", { name: "Save feedback" }));
      expect(screen.queryByRole("form", { name: /Feedback for/ })).not.toBeInTheDocument();
      expect(api.workoutFeedback).not.toHaveBeenCalled();
    });

    it("keeps the list when only the weekly load fails, and says which part failed", async () => {
      const api = fakeApi({
        listWorkouts: vi.fn(async () => [workoutOf()]),
        getTrainingLoad: vi.fn(async () => {
          throw new ApiError(500, "internal_error", "Load is down.");
        }),
      });
      renderAt("/training", api, true);
      const week = await screen.findByRole("region", { name: "This week" });
      expect(await within(week).findByRole("alert")).toHaveTextContent("Load is down.");
      const list = await screen.findByRole("list", { name: "Workouts in November 2026" });
      expect(within(list).getByText("Running")).toBeInTheDocument();
      expect(screen.getAllByRole("alert")).toHaveLength(1);
    });

    it("deletes a workout only after confirming", async () => {
      const api = fakeApi({ listWorkouts: vi.fn(async () => [workoutOf()]) });
      renderAt("/training", api, true);
      await userEvent.click(await screen.findByRole("button", { name: "Delete Running on Wed 18 Nov" }));
      const confirm = screen.getByRole("group", { name: "Delete Running on Wed 18 Nov" });
      expect(confirm).toHaveTextContent("will not bring it back");
      await userEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
      expect(api.deleteWorkout).not.toHaveBeenCalled();

      await userEvent.click(screen.getByRole("button", { name: "Delete Running on Wed 18 Nov" }));
      await userEvent.click(
        within(screen.getByRole("group", { name: "Delete Running on Wed 18 Nov" })).getByRole("button", {
          name: "Delete",
        }),
      );
      expect(api.deleteWorkout).toHaveBeenCalledWith("r1");
      await waitFor(() => expect(api.listWorkouts).toHaveBeenCalledTimes(2));
    });
  });

  describe("check-in history", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 10, 20, 10, 0));
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    const DAYS = [
      checkinFor("2026-11-20", { sleep_quality: 4, soreness: 4, mood: 5, sleep_hours: 7.5 }),
      checkinFor(
        "2026-11-13",
        { sleep_quality: 2, soreness: 3, mood: 3 },
        { score: 55, level: "amber", limiting_factors: ["sleep"] },
      ),
      checkinFor("2026-11-12", { sleep_quality: 3, soreness: 3, mood: 3 }),
    ];

    it("names the device a value was taken from, and nothing next to the athlete's own", async () => {
      const day = {
        ...checkinFor("2026-11-20", {
          sleep_quality: 4, soreness: 4, mood: 5, sleep_hours: 7.3, hrv_ms: 62, resting_hr: 48,
        }),
        sleep_hours_source: "whoop" as const,
        hrv_source: "whoop" as const,
        hrv_method: "rmssd" as const,
      };
      renderAt("/progress", fakeApi({ listCheckins: vi.fn(async () => [day]) }), true);
      expect(
        await screen.findByText(
          "Sleep 4/5, 7.3 h (WHOOP) · Muscles 4/5 · Mood 5/5 · HRV 62 ms (WHOOP) · Resting heart rate 48",
        ),
      ).toBeInTheDocument();
    });

    it("lists each day with its answers and lets only the last 8 days be edited", async () => {
      renderAt("/progress", fakeApi({ listCheckins: vi.fn(async () => DAYS) }), true);
      const history = await screen.findByRole("region", { name: "Check-in history" });
      const list = await within(history).findByRole("list", {
        name: "Check-ins from Fri 21 Aug to Fri 20 Nov, newest first",
      });
      expect(within(list).getByText("Sleep 4/5, 7.5 h · Muscles 4/5 · Mood 5/5")).toBeInTheDocument();
      expect(within(list).getByText(/Held back by: sleep/)).toBeInTheDocument();
      expect(within(list).getByRole("button", { name: "Edit the check-in of Fri 20 Nov" })).toBeInTheDocument();
      expect(within(list).getByRole("button", { name: "Edit the check-in of Fri 13 Nov" })).toBeInTheDocument();
      expect(within(list).queryByRole("button", { name: "Edit the check-in of Thu 12 Nov" })).not.toBeInTheDocument();
    });

    it("shows two weeks first and the rest with Show more", async () => {
      const many = Array.from({ length: 20 }, (_, i) =>
        checkinFor(new Date(Date.UTC(2026, 10, 20 - i)).toISOString().slice(0, 10), { sleep_quality: 4, soreness: 4, mood: 4 }),
      );
      renderAt("/progress", fakeApi({ listCheckins: vi.fn(async () => many) }), true);
      const history = await screen.findByRole("region", { name: "Check-in history" });
      const more = await within(history).findByRole("button", { name: "Show more" });
      expect(within(history).getAllByRole("listitem")).toHaveLength(14);
      await userEvent.click(more);
      const rows = within(history).getAllByRole("listitem");
      expect(rows).toHaveLength(20);
      expect(rows[14]).toHaveFocus();
      expect(within(history).queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
    });

    it("edits a late check-in with the dashboard's form and refreshes the chart", async () => {
      const api = fakeApi({ listCheckins: vi.fn(async () => DAYS) });
      renderAt("/progress", api, true);
      const history = await screen.findByRole("region", { name: "Check-in history" });
      await userEvent.click(await within(history).findByRole("button", { name: "Edit the check-in of Fri 13 Nov" }));
      const form = within(history).getByRole("form", { name: "Daily check-in" });
      const sleep = within(form).getByRole("group", { name: "How did you sleep?" });
      expect(within(sleep).getByRole("radio", { name: "2 of 5" })).toBeChecked();
      await userEvent.click(within(sleep).getByRole("radio", { name: "4 of 5" }));
      const calls = vi.mocked(api.listCheckins).mock.calls.length;
      await userEvent.click(within(form).getByRole("button", { name: "Save check-in" }));
      expect(api.saveCheckin).toHaveBeenCalledWith("2026-11-13", expect.objectContaining({ sleep_quality: 4 }));
      await waitFor(() => expect(vi.mocked(api.listCheckins).mock.calls.length).toBe(calls + 2)); // list and chart
      expect(within(history).queryByRole("form")).not.toBeInTheDocument();
      expect(within(history).getByRole("button", { name: "Edit the check-in of Fri 13 Nov" })).toHaveFocus();
    });

    it("leaves the focus, and another day's form, alone when a check-in is saved late", async () => {
      let saved: (c: Checkin) => void = () => undefined;
      const saveCheckin = vi.fn(() => new Promise<Checkin>((resolve) => (saved = resolve)));
      renderAt("/progress", fakeApi({ listCheckins: vi.fn(async () => DAYS), saveCheckin }), true);
      const history = within(await screen.findByRole("region", { name: "Check-in history" }));
      const edit = async (day: string) =>
        userEvent.click(await history.findByRole("button", { name: `Edit the check-in of ${day}` }));
      await edit("Fri 13 Nov");
      await userEvent.click(history.getByRole("button", { name: "Save check-in" }));
      const older = history.getByRole("button", { name: "Older check-ins" });
      older.focus();
      await act(async () => saved(DAYS[1]!));
      expect(history.queryByRole("form")).not.toBeInTheDocument();
      expect(older).toHaveFocus();

      await edit("Fri 13 Nov");
      await userEvent.click(history.getByRole("button", { name: "Save check-in" }));
      await edit("Fri 20 Nov");
      const sleep = history.getByLabelText("Hours of sleep (optional)");
      await userEvent.type(sleep, "5");
      await act(async () => saved(DAYS[1]!));
      expect(sleep).toHaveFocus();
    });

    it("fills in a missed day within the last 8 days, not before", async () => {
      const api = fakeApi({ listCheckins: vi.fn(async () => DAYS) });
      renderAt("/progress", api, true);
      const history = await screen.findByRole("region", { name: "Check-in history" });
      expect(await within(history).findByRole("button", { name: "Add a check-in for Sat 14 Nov" })).toBeInTheDocument();
      expect(within(history).queryByRole("button", { name: "Add a check-in for Wed 11 Nov" })).not.toBeInTheDocument();
      expect(within(history).queryByText("Wed 11 Nov")).not.toBeInTheDocument();

      await userEvent.click(within(history).getByRole("button", { name: "Add a check-in for Wed 18 Nov" }));
      const form = within(history).getByRole("form", { name: "Daily check-in" });
      expect(within(form).getAllByRole("radio")[0]).toHaveFocus(); // the button pressed is gone
      for (const group of within(form).getAllByRole("group")) {
        await userEvent.click(within(group).getByRole("radio", { name: /^3 of 5/ }));
      }
      await userEvent.click(within(form).getByRole("button", { name: "Save check-in" }));
      expect(api.saveCheckin).toHaveBeenCalledWith("2026-11-18", expect.objectContaining({ sleep_quality: 3 }));
      expect(api.saveTodayCheckin).not.toHaveBeenCalled();
    });

    it("counts today in the profile's time zone", async () => {
      vi.setSystemTime(new Date("2026-11-20T23:30:00Z")); // already 21 Nov in Zurich
      const api = fakeApi();
      renderAt("/progress", api, true);
      const history = await screen.findByRole("region", { name: "Check-in history" });
      expect(await within(history).findByRole("button", { name: "Add a check-in for Sat 21 Nov" })).toBeInTheDocument();
      expect(api.listCheckins).toHaveBeenCalledWith({ from: "2026-08-22", to: "2026-11-21" });
    });

    it("shows the server's refusal when the 8-day edge is missed", async () => {
      const api = fakeApi({
        listCheckins: vi.fn(async () => DAYS),
        saveCheckin: vi.fn(async () => {
          throw new ApiError(422, "validation_error", "A check-in can be entered at most 7 days late.");
        }),
      });
      renderAt("/progress", api, true);
      const history = await screen.findByRole("region", { name: "Check-in history" });
      await userEvent.click(await within(history).findByRole("button", { name: "Edit the check-in of Fri 13 Nov" }));
      await userEvent.click(within(history).getByRole("button", { name: "Save check-in" }));
      expect(await within(history).findByRole("alert")).toHaveTextContent("at most 7 days late");
    });

    it("pages back 92 days at a time", async () => {
      const api = fakeApi();
      renderAt("/progress", api, true);
      const history = await screen.findByRole("region", { name: "Check-in history" });
      expect(await within(history).findAllByRole("button", { name: /^Add a check-in for/ })).toHaveLength(8);
      expect(within(history).getByRole("button", { name: "Newer check-ins" })).toBeDisabled();
      expect(api.listCheckins).toHaveBeenCalledWith({ from: "2026-08-21", to: "2026-11-20" });

      await userEvent.click(within(history).getByRole("button", { name: "Older check-ins" }));
      await waitFor(() => expect(api.listCheckins).toHaveBeenLastCalledWith({ from: "2026-05-21", to: "2026-08-20" }));
      expect(await within(history).findByText("No check-ins in these days.")).toBeInTheDocument();
      await userEvent.click(within(history).getByRole("button", { name: "Newer check-ins" }));
      await waitFor(() => expect(api.listCheckins).toHaveBeenLastCalledWith({ from: "2026-08-21", to: "2026-11-20" }));
    });
  });

  describe("photos", () => {
    // jsdom has no object URLs; the mocks stay for later tests, which unmount these photos.
    beforeEach(() => {
      URL.createObjectURL = vi.fn(() => "blob:photo");
      URL.revokeObjectURL = vi.fn();
    });

    const jpeg = () => new File(["jpeg"], "lunch.jpg", { type: "image/jpeg" });

    it("adds a meal photo for today and refuses other files", async () => {
      const api = fakeApi();
      renderAt("/food", api, true);
      const strip = await screen.findByRole("group", { name: "Meal photos" });
      const input = within(strip).getByLabelText("Add a photo");
      await userEvent.upload(input, jpeg());
      expect(api.uploadPhoto).toHaveBeenCalledWith("meal", expect.any(File));

      await userEvent.upload(input, new File(["gif"], "a.gif", { type: "image/gif" }), { applyAccept: false });
      expect(within(strip).getByRole("alert")).toHaveTextContent("JPEG, PNG or WebP");
      expect(api.uploadPhoto).toHaveBeenCalledTimes(1);
    });

    it("shows thumbnails, opens one and deletes it", async () => {
      const api = fakeApi({ listPhotos: vi.fn(async () => [photoOf("p1", "progress")]) });
      renderAt("/progress", api, true);
      const strip = await screen.findByRole("group", { name: "Progress photos" });
      await userEvent.click(await within(strip).findByRole("button", { name: "Open progress photos from 19 Nov 2026" }));
      expect(await within(strip).findAllByRole("img", { name: "Progress photos from 19 Nov 2026" })).toHaveLength(2);
      expect(api.photoImage).toHaveBeenCalledWith("p1", "full");
      await userEvent.click(within(strip).getByRole("button", { name: "Delete photo" }));
      expect(api.deletePhoto).toHaveBeenCalledWith("p1");
    });

    it("closes or deletes a photo without taking the focus from someone typing elsewhere", async () => {
      let deleted: () => void = () => undefined;
      const api = fakeApi({
        listPhotos: vi.fn(async () => [photoOf("p1")]),
        deletePhoto: vi.fn(() => new Promise<undefined>((resolve) => (deleted = () => resolve(undefined)))),
      });
      renderAt("/food", api, true);
      const strip = within(await screen.findByRole("group", { name: "Meal photos" }));
      const search = screen.getByRole("textbox", { name: "Search food" });
      const thumb = await strip.findByRole("button", { name: /^Open meal photos/ });
      await userEvent.click(thumb);
      await userEvent.type(search, "ri{Escape}");
      expect(strip.queryByRole("figure")).not.toBeInTheDocument();
      expect(search).toHaveFocus();

      await userEvent.click(thumb);
      await userEvent.click(strip.getByRole("button", { name: "Delete photo" }));
      await userEvent.type(search, "c");
      await act(async () => deleted());
      await waitFor(() => expect(strip.queryByRole("figure")).not.toBeInTheDocument());
      expect(search).toHaveFocus();
    });

    it("closes an open photo with Escape or Close, back at its thumbnail", async () => {
      renderAt("/progress", fakeApi({ listPhotos: vi.fn(async () => [photoOf("p1", "progress")]) }), true);
      const strip = within(await screen.findByRole("group", { name: "Progress photos" }));
      const thumb = await strip.findByRole("button", { name: /^Open progress photos/ });
      await userEvent.click(thumb);
      expect(strip.getByRole("figure")).toBeInTheDocument();
      await userEvent.keyboard("{Escape}");
      expect(strip.queryByRole("figure")).not.toBeInTheDocument();
      await userEvent.click(thumb);
      await userEvent.click(strip.getByRole("button", { name: "Close" }));
      expect(strip.queryByRole("figure")).not.toBeInTheDocument();
      expect(thumb).toHaveFocus();
    });

    it("sets a profile picture on the profile page", async () => {
      const api = fakeApi();
      renderAt("/onboarding", api, true);
      const strip = await screen.findByRole("group", { name: "Profile picture" });
      await userEvent.upload(within(strip).getByLabelText("Choose a profile picture"), jpeg());
      expect(api.uploadPhoto).toHaveBeenCalledWith("avatar", expect.any(File));
      expect(api.listPhotos).toHaveBeenCalledWith({ kind: "avatar" });
    });
  });

  describe("connections", () => {
    it("shows where data comes from and imports a watch file", async () => {
      const api = fakeApi({
        workoutSources: vi.fn(async () => [
          { source: "health_connect" as const, workouts: 12, last_at: "2026-11-18T07:00:00Z" },
        ]),
        weightSources: vi.fn(async () => [
          { source: "health_connect" as const, weights: 30, last_at: "2026-11-19T06:00:00Z" },
        ]),
      });
      renderAt("/connections", api, true);
      expect(await screen.findByText(/12 workouts, latest .* · 30 weights, latest/)).toBeInTheDocument();

      const fit = screen.getByRole("region", { name: "Watch files (FIT, GPX, TCX)" });
      await userEvent.upload(within(fit).getByLabelText("Upload a .fit, .gpx or .tcx file"), new File(["fit"], "run.fit"));
      expect(api.uploadFit).toHaveBeenCalledWith(expect.any(File));
      expect(await within(fit).findByText("1 new workout.")).toBeInTheDocument();
      vi.mocked(api.uploadFit).mockResolvedValueOnce({ created: 0, updated: 1, skipped: 1 });
      await userEvent.upload(within(fit).getByLabelText("Upload a .fit, .gpx or .tcx file"), new File(["fit"], "two.fit"));
      expect(await within(fit).findByText("0 new workouts, 1 updated, 1 skipped (deleted earlier).")).toBeInTheDocument();

      const rejected = [0, 1].map((index) => ({ index, reason: "too short" }));
      vi.mocked(api.uploadFit).mockResolvedValueOnce({ created: 1, updated: 0, skipped: 0, rejected });
      await userEvent.upload(within(fit).getByLabelText("Upload a .fit, .gpx or .tcx file"), new File(["fit"], "three.fit"));
      expect(
        await within(fit).findByText(
          "1 new workout. 2 activities were left out: they have no start time or last only a few seconds.",
        ),
      ).toBeInTheDocument();

      vi.mocked(api.uploadFit).mockRejectedValueOnce(new Error("The FIT file is damaged."));
      await userEvent.upload(within(fit).getByLabelText("Upload a .fit, .gpx or .tcx file"), new File(["x"], "bad.FIT"));
      expect(await screen.findByRole("alert")).toHaveTextContent("damaged");
    });

    it("sends the browser to the provider to connect", async () => {
      const assign = vi.fn();
      vi.stubGlobal("location", { ...window.location, assign });
      const api = fakeApi();
      renderAt("/connections", api, true);
      const accounts = await screen.findByRole("region", { name: "Accounts" });
      await userEvent.click(await within(accounts).findByRole("button", { name: "Connect Withings" }));
      expect(api.connectIntegration).toHaveBeenCalledWith("withings", false);
      expect(assign).toHaveBeenCalledWith("https://account.withings.com/oauth2_user/authorize2?state=s");
      expect(sessionStorage.getItem("buddy.connecting")).toBe("withings");
      vi.unstubAllGlobals();
    });

    it.each([
      ["the hub", "/connections", {}],
      ["the guided start", "/", { setup_open: true, daily_movement: "mostly_sitting" as const }],
    ])("asks for sleep in the first sign-in when it was chosen before, in %s", async (_, path, profile) => {
      vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
      const api = fakeApi({
        getProfile: vi.fn(async () => ({ ...PROFILE, ...profile })),
        listGoals: vi.fn(async () => [GOAL]),
        integrations: vi.fn(async () => [
          account({ kinds: ["weights", "recovery"] }),
          account({ provider: "whoop", kinds: ["workouts", "recovery"], imports: ["workouts"] }),
        ]),
      });
      renderAt(path, api, true);
      const whoop = await screen.findByRole("checkbox", { name: "Also bring in sleep and recovery from WHOOP" });
      const withings = screen.getByRole("checkbox", { name: "Also bring in sleep and recovery from Withings" });
      expect(whoop).not.toBeChecked(); // off until chosen
      expect(whoop).toHaveAccessibleDescription(/heart rate variability .*Kept for 30 days/);
      await userEvent.click(whoop);
      expect(withings).not.toBeChecked(); // a choice for one account only
      expect(api.setIntegrationImports).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole("button", { name: "Connect WHOOP" }));
      expect(api.connectIntegration).toHaveBeenCalledWith("whoop", true);
      vi.unstubAllGlobals();
    });

    it("offers no choice of sleep where the account cannot be connected or already is", async () => {
      const kinds: ProviderStatus["kinds"] = ["workouts", "recovery"];
      const api = fakeApi({
        integrations: vi.fn(async () => [
          account({ available: false, kinds }),
          account({ provider: "whoop", status: "connected", connected: true, kinds }),
          account({ provider: "polar", kinds: ["workouts"] }),
        ]),
      });
      renderAt("/connections", api, true);
      expect(await screen.findByRole("button", { name: "Connect Polar" })).toBeEnabled();
      expect(screen.queryByRole("checkbox", { name: /^Also bring in sleep/ })).not.toBeInTheDocument();
      expect(screen.getByRole("checkbox", { name: "Sleep and recovery" })).toBeInTheDocument(); // connected: the hub's own
    });

    it("syncs and disconnects a connected account", async () => {
      const api = fakeApi({
        integrations: vi.fn(async () => [
          account({ status: "connected", connected: true, last_sync_at: "2026-11-19T06:00:00Z" }),
        ]),
      });
      renderAt("/connections", api, true);
      const accounts = await screen.findByRole("region", { name: "Accounts" });
      expect(await within(accounts).findByText(/last sync/)).toBeInTheDocument();
      expect(within(accounts).getByText("Connected")).toBeInTheDocument();
      await userEvent.click(within(accounts).getByRole("button", { name: "Sync Withings now" }));
      expect(await screen.findByText(/less than 10 minutes ago/)).toBeInTheDocument();
      await userEvent.click(within(accounts).getByRole("button", { name: "Disconnect Withings" }));
      expect(api.disconnectIntegration).toHaveBeenCalledWith("withings");
      expect(api.integrations).toHaveBeenCalledTimes(3); // reloaded after each action
    });

    it("keeps the focus on the account after disconnecting it", async () => {
      const integrations = vi
        .fn(async () => [account()])
        .mockResolvedValueOnce([account({ status: "connected", connected: true })]);
      renderAt("/connections", fakeApi({ integrations }), true);
      await userEvent.click(await screen.findByRole("button", { name: "Disconnect Withings" }));
      await waitFor(() => expect(document.activeElement).toHaveClass("account-head"));
      expect(document.activeElement).toHaveTextContent("WithingsNot connected");
    });

    it("counts workouts after a WHOOP sync", async () => {
      const api = fakeApi({
        integrations: vi.fn(async () => [
          account({ provider: "whoop", status: "connected", connected: true, kinds: ["workouts"], imports: ["workouts"] }),
        ]),
        syncIntegration: vi.fn(async () => ({ synced: true, last_sync_at: null, created: 1, updated: 0, skipped: 0 })),
      });
      renderAt("/connections", api, true);
      const accounts = await screen.findByRole("region", { name: "Accounts" });
      await userEvent.click(await within(accounts).findByRole("button", { name: "Sync WHOOP now" }));
      expect(api.syncIntegration).toHaveBeenCalledWith("whoop");
      expect(await screen.findByText("1 new workout.")).toBeInTheDocument();
    });

    it("says when a provider is not set up on the server", async () => {
      const api = fakeApi({
        integrations: vi.fn(async () => [account({ available: false })]),
      });
      renderAt("/connections", api, true);
      const accounts = await screen.findByRole("region", { name: "Accounts" });
      expect(await within(accounts).findByText("Not set up on this server yet")).toBeInTheDocument();
      expect(within(accounts).queryByRole("button")).toBeNull();
    });

    it("finishes connecting on the callback page and removes the code from the address", async () => {
      sessionStorage.setItem("buddy.connecting", "withings");
      const api = fakeApi();
      renderAt("/connections/callback?code=abc&state=xyz", api, true);
      const status = await screen.findByRole("status");
      await waitFor(() => expect(status).toHaveTextContent("Withings is connected: 2 new weights."));
      expect(api.finishIntegration).toHaveBeenCalledTimes(1);
      expect(api.finishIntegration).toHaveBeenCalledWith("withings", "abc", "xyz");
      expect(window.location.search).toBe("");
      expect(window.location.pathname).toBe("/connections"); // a reload shows the page, not an error
      expect(sessionStorage.getItem("buddy.connecting")).toBeNull();
    });

    it("shows just the page when the callback address has no answer in it", async () => {
      const api = fakeApi();
      renderAt("/connections/callback", api, true);
      expect(await screen.findByRole("heading", { level: 1, name: "Connections" })).toBeInTheDocument();
      expect(window.location.pathname).toBe("/connections");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(api.finishIntegration).not.toHaveBeenCalled();
    });

    it("announces the connecting, and an upload clears its result", async () => {
      sessionStorage.setItem("buddy.connecting", "withings");
      let finish: (r: SyncResult) => void = () => undefined;
      const api = fakeApi({ finishIntegration: vi.fn(() => new Promise<SyncResult>((resolve) => (finish = resolve))) });
      renderAt("/connections/callback?code=abc&state=xyz", api, true);
      const status = await screen.findByRole("status");
      await waitFor(() => expect(status).toHaveTextContent("Connecting Withings and bringing in your data…"));
      await act(async () => finish({ synced: true, last_sync_at: null, created: 2, updated: 0, skipped: 0 }));
      expect(status).toHaveTextContent(/^Withings is connected: 2 new weights\.$/);

      await userEvent.upload(screen.getByLabelText("Upload a .fit, .gpx or .tcx file"), new File(["x"], "run.fit"));
      expect(status).toBeEmptyDOMElement();
    });

    it("says when the account is connected but the first sync failed", async () => {
      sessionStorage.setItem("buddy.connecting", "withings");
      const api = fakeApi({
        finishIntegration: vi.fn(async () => ({ synced: false, last_sync_at: null, created: 0, updated: 0, skipped: 0 })),
      });
      renderAt("/connections/callback?code=abc&state=xyz", api, true);
      const status = await screen.findByRole("status");
      await waitFor(() => expect(status).toHaveTextContent("Withings is connected. Bringing in the data failed"));
    });

    it("explains a cancelled sign-in", async () => {
      const api = fakeApi();
      renderAt("/connections/callback?error=access_denied", api, true);
      expect(await screen.findByRole("alert")).toHaveTextContent("not connected");
      expect(api.finishIntegration).not.toHaveBeenCalled();
    });

    it("saves what to import and says when syncing is paused", async () => {
      const api = fakeApi({ integrations: vi.fn(async () => [account({ status: "connected", connected: true })]) });
      renderAt("/connections", api, true);
      const accounts = await screen.findByRole("region", { name: "Accounts" });
      const imports = await within(accounts).findByRole("group", { name: "What to import from Withings" });
      const weights = within(imports).getByRole("checkbox", { name: "Weights" });
      expect(weights).toBeChecked();

      await userEvent.click(weights);
      expect(api.setIntegrationImports).toHaveBeenCalledWith("withings", []);
      expect(await within(accounts).findByText("Nothing chosen: syncing is paused.")).toBeInTheDocument();
      expect(within(imports).getByRole("checkbox", { name: "Weights" })).not.toBeChecked();

      await userEvent.click(within(imports).getByRole("checkbox", { name: "Weights" }));
      expect(api.setIntegrationImports).toHaveBeenLastCalledWith("withings", ["weights"]);
      expect(await within(accounts).findByText(/Saved\. The next sync/)).toBeInTheDocument();
    });

    it("says that an account syncs by itself only when it does", async () => {
      const auto_sync = { every_hours: 6, active_days: 3 };
      const connected = { status: "connected", connected: true, auto_sync } as const;
      const api = fakeApi({
        integrations: vi.fn(async () => [
          account(connected),
          account({ ...connected, provider: "whoop", imports: [] }), // paused
          account({ provider: "polar", status: "needs_reauth", auto_sync }),
          account({ ...connected, provider: "whoop", imports: ["recovery"], needs_permission: ["recovery"] }),
        ]),
      });
      renderAt("/connections", api, true);
      const said = await screen.findAllByText(/^Syncs by itself about every 6 hours/);
      expect(said).toHaveLength(1);
      expect(said[0]!.closest("li")).toHaveTextContent("Withings");
    });

    it("shows the sync history with counts and failures, newest first", async () => {
      const run = { trigger: "manual" as const, outcome: "ok" as const, created: 3, updated: 1, skipped: 0, error_code: null };
      const api = fakeApi({
        integrations: vi.fn(async () => [account({ status: "error", connected: true, last_error: "provider_error" })]),
        integrationRuns: vi.fn(async () => [
          { ...run, started_at: "2026-11-19T07:00:00Z", outcome: "failed" as const, created: 0, updated: 0, error_code: "provider_error" },
          { ...run, started_at: "2026-11-19T06:00:00Z", trigger: "connect" as const },
        ]),
      });
      renderAt("/connections", api, true);
      const accounts = await screen.findByRole("region", { name: "Accounts" });
      expect(await within(accounts).findByText("Last sync failed")).toBeInTheDocument();
      expect(api.integrationRuns).not.toHaveBeenCalled(); // loaded when opened

      await userEvent.click(within(accounts).getByText("Sync history"));
      const items = await within(accounts).findAllByRole("listitem", { name: "" });
      const runs = items.filter((li) => li.closest("ol.runs"));
      expect(runs.map((li) => li.textContent)).toEqual([
        expect.stringMatching(/Sync now · failed: the service did not answer as expected$/),
        expect.stringMatching(/On connecting · 3 new, 1 updated, 0 skipped$/),
      ]);
      expect(api.integrationRuns).toHaveBeenCalledWith("withings");
    });

    it("offers sleep and recovery as an own choice and says when the account must allow it", async () => {
      const kinds: DataKind[] = ["workouts", "recovery"];
      const whoop = { provider: "whoop", status: "connected", connected: true, kinds } as const;
      const chosen = account({ ...whoop, kinds, imports: kinds, needs_permission: ["recovery"] });
      const api = fakeApi({
        integrations: vi.fn(async () => [account({ ...whoop, kinds, imports: ["workouts"] })]),
        setIntegrationImports: vi.fn(async () => chosen),
        syncIntegration: vi.fn(async () => ({ synced: true, last_sync_at: null, created: 3, updated: 0, skipped: 0 })),
      });
      renderAt("/connections", api, true);
      const recovery = await screen.findByRole("checkbox", { name: "Sleep and recovery" });
      expect(recovery).not.toBeChecked();
      expect(screen.queryByRole("button", { name: "Sign in to WHOOP again" })).not.toBeInTheDocument();

      await userEvent.click(recovery);

      expect(api.setIntegrationImports).toHaveBeenCalledWith("whoop", kinds);
      expect(await screen.findByText(/WHOOP has to allow this too/)).toBeInTheDocument();
      expect(screen.getByText("Saved. Sign in to WHOOP once more, then sleep and recovery come in.")).toBeInTheDocument();
      expect(screen.queryByText(/The next sync brings in/)).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Sign in to WHOOP again" })).toBeEnabled();
      // Nights and workouts are counted together.
      await userEvent.click(screen.getByRole("button", { name: "Sync WHOOP now" }));
      expect(api.syncIntegration).toHaveBeenCalledWith("whoop");
    });

    it("asks to sign in again when the provider refused the connection", async () => {
      const assign = vi.fn();
      vi.stubGlobal("location", { ...window.location, assign });
      const api = fakeApi({ integrations: vi.fn(async () => [account({ status: "needs_reauth" })]) });
      renderAt("/connections", api, true);
      const accounts = await screen.findByRole("region", { name: "Accounts" });
      expect(await within(accounts).findByText(/refused the connection/)).toBeInTheDocument();
      expect(within(accounts).queryByRole("button", { name: "Sync Withings now" })).toBeNull();
      expect(within(accounts).getByRole("button", { name: "Disconnect Withings" })).toBeEnabled();

      await userEvent.click(within(accounts).getByRole("button", { name: "Sign in to Withings again" }));
      expect(api.connectIntegration).toHaveBeenCalledWith("withings", false);
      vi.unstubAllGlobals();
    });

    it("explains why Garmin, Strava and Oura are not available and links the phone app", async () => {
      renderAt("/connections", fakeApi(), true);
      const unavailable = await screen.findByRole("region", { name: "Not available" });
      expect(within(unavailable).getByText(/Strava's API terms forbid using its data with AI/)).toBeInTheDocument();
      expect(within(unavailable).getByText(/Garmin has to approve this app/)).toBeInTheDocument();
      expect(within(unavailable).getByText(/Oura's own AI server/)).toBeInTheDocument();
      expect(within(unavailable).queryByRole("button")).toBeNull();

      const phone = screen.getByRole("region", { name: /Phone health app/ });
      expect(within(phone).getByRole("img", { name: /QR code that opens the Buddy Coach app/ })).toBeInTheDocument();
      expect(within(phone).getByRole("link", { name: "Open the Buddy Coach app" })).toHaveAttribute("href", "buddycoach://");
    });

    it("accepts gpx and tcx files and refuses other files", async () => {
      const api = fakeApi();
      renderAt("/connections", api, true);
      const fit = await screen.findByRole("region", { name: "Watch files (FIT, GPX, TCX)" });
      await userEvent.upload(within(fit).getByLabelText("Upload a .fit, .gpx or .tcx file"), new File(["x"], "run.txt"), {
        applyAccept: false,
      });
      expect(await screen.findByRole("alert")).toHaveTextContent(".fit, .gpx or .tcx file");
      expect(api.uploadFit).not.toHaveBeenCalled();

      await userEvent.upload(within(fit).getByLabelText("Upload a .fit, .gpx or .tcx file"), new File(["<gpx/>"], "run.gpx"));
      await userEvent.upload(
        within(fit).getByLabelText("Upload a .fit, .gpx or .tcx file"),
        new File(["<TrainingCenterDatabase/>"], "ride.tcx"),
      );
      expect(api.uploadFit).toHaveBeenCalledTimes(2);
    });
  });

  describe("settings", () => {
    afterEach(() => {
      window.localStorage.clear();
      document.documentElement.removeAttribute("data-theme");
      vi.restoreAllMocks();
    });

    async function openSettings(api: CoachApi) {
      renderAt("/", api, true);
      const nav = await screen.findByRole("navigation", { name: "Main" });
      await userEvent.click(within(nav).getByRole("link", { name: "Settings" }));
      return screen.findByRole("heading", { level: 1, name: "Settings" });
    }

    function settingsCard(name: string) {
      return within(screen.getByRole("region", { name }));
    }

    it("switches the language and saves it in the profile", async () => {
      const api = fakeApi();
      await openSettings(api);
      await userEvent.click(settingsCard("Language and theme").getByRole("radio", { name: "Македонски" }));

      expect(await screen.findByRole("heading", { level: 1, name: "Поставки" })).toBeInTheDocument();
      await waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(1));
      expect(api.updateProfile).toHaveBeenCalledWith({ locale: "mk" });
      // The menu's switcher follows.
      const nav = screen.getByRole("navigation", { name: "Главно мени" }).parentElement!;
      expect(within(nav).getByRole("radio", { name: "Македонски" })).toBeChecked();
    });

    it("saves a language chosen in the menu in the profile as well", async () => {
      const api = fakeApi();
      renderAt("/", api, true);
      const menu = (await screen.findByRole("navigation", { name: "Main" })).parentElement!;
      await userEvent.click(within(menu).getByRole("radio", { name: "Македонски" }));

      await waitFor(() => expect(api.updateProfile).toHaveBeenCalledWith({ locale: "mk" }));
    });

    it("does not touch a profile when the language is chosen before logging in", async () => {
      const api = fakeApi();
      renderAt("/login", api, false);
      await userEvent.click(await screen.findByRole("radio", { name: "Македонски" }));
      expect(await screen.findByRole("button", { name: "Најави се" })).toBeInTheDocument();
      expect(api.getProfile).not.toHaveBeenCalled();
      expect(api.updateProfile).not.toHaveBeenCalled();
    });

    it("works before onboarding and keeps the language on the device only", async () => {
      const api = fakeApi({ getProfile: vi.fn(async () => null) });
      renderAt("/settings", api, true);
      await screen.findByRole("heading", { level: 1, name: "Settings" });
      await userEvent.click(settingsCard("Language and theme").getByRole("radio", { name: "Македонски" }));

      expect(await screen.findByRole("heading", { level: 1, name: "Поставки" })).toBeInTheDocument();
      expect(window.localStorage.getItem("buddy-locale")).toBe("mk");
      expect(api.saveProfile).not.toHaveBeenCalled();
    });

    it("switches the theme here and in the menu", async () => {
      await openSettings(fakeApi());
      await userEvent.click(settingsCard("Language and theme").getByRole("radio", { name: "Dark" }));

      expect(document.documentElement).toHaveAttribute("data-theme", "dark");
      const groups = screen.getAllByRole("group", { name: "Theme" });
      expect(groups).toHaveLength(2);
      for (const group of groups) expect(within(group).getByRole("radio", { name: "Dark" })).toBeChecked();
    });

    it("nudges to turn two-step login on and sets it up with a QR code and recovery codes", async () => {
      const api = fakeApi();
      const saved: string[] = [];
      Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:codes") });
      Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
        saved.push(this.download);
      });
      await openSettings(api);
      const card = within(await screen.findByRole("region", { name: "Protect your account" }));
      expect(card.getByText(/a stolen password alone is not enough/)).toBeInTheDocument();
      await userEvent.click(card.getByRole("button", { name: "Turn on two-step login" }));

      const passwordForm = card.getByRole("form", { name: "Set up two-step login" });
      await userEvent.type(within(passwordForm).getByLabelText("Password"), "long-password-1");
      await userEvent.click(within(passwordForm).getByRole("button", { name: "Continue" }));
      expect(api.startTotp).toHaveBeenCalledWith("long-password-1");

      const qr = await card.findByRole("img", { name: "QR code for your authenticator app" });
      expect(qr.tagName.toLowerCase()).toBe("svg");
      expect(qr.querySelector("path")?.getAttribute("d")).toMatch(/^M\d/);
      expect(card.getByText("JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP")).toBeInTheDocument();
      const turnOn = card.getByRole("button", { name: "Turn on" });
      expect(turnOn).toBeDisabled();
      vi.mocked(api.confirmTotp).mockRejectedValueOnce(new ApiError(400, "invalid_code", "Ask for a new one."));
      await userEvent.type(card.getByLabelText("Code from the app"), "123456");
      await userEvent.click(turnOn);
      expect(await card.findByRole("alert")).toHaveTextContent("enter the code shown now"); // none is sent
      await userEvent.click(turnOn);
      expect(api.confirmTotp).toHaveBeenLastCalledWith("123456");

      const codes = await card.findByRole("list", { name: "Your recovery codes" });
      expect(within(codes).getAllByRole("listitem")).toHaveLength(10);
      expect(card.getByText(/For the next 7 days a password reset by e-mail still turns two-step login off/)).toBeInTheDocument();
      const done = card.getByRole("button", { name: "Done" });
      expect(done).toBeDisabled();
      await userEvent.click(card.getByRole("button", { name: "Download as .txt" }));
      expect(saved).toEqual(["buddy-coach-recovery-codes.txt"]);
      await userEvent.click(card.getByRole("checkbox", { name: "I have saved my recovery codes" }));
      await userEvent.click(done);

      // Turning it on ended every session: log in again, now with the app's code.
      expect(await screen.findByRole("form", { name: "Log in" })).toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveTextContent("every device was logged out. Log in again.");
      expect(api.logout).toHaveBeenCalledTimes(1);
    });

    it("turns two-step login off with the password and a code", async () => {
      const api = fakeApi({ mfaStatus: vi.fn(async () => ({ totp: true, recovery_codes_left: 1 })) });
      await openSettings(api);
      const card = within(await screen.findByRole("region", { name: "Two-step login" }));
      expect(await card.findByText(/1 recovery code left\./)).toBeInTheDocument();
      await userEvent.click(card.getByRole("button", { name: "Turn off two-step login" }));
      const form = card.getByRole("form", { name: "Turn off two-step login" });
      await userEvent.type(within(form).getByLabelText("Password"), "long-password-1");
      await userEvent.type(within(form).getByLabelText("Code from the app or a recovery code"), "abcde-fghij");
      await userEvent.click(within(form).getByRole("button", { name: "Turn off" }));

      expect(api.disableTotp).toHaveBeenCalledWith("long-password-1", "abcde-fghij");
      expect(await screen.findByRole("form", { name: "Log in" })).toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveTextContent("Two-step login was changed");
    });

    it("adds a backup e-mail with the password and a code, then confirms it with the mailed code", async () => {
      const mfaStatus = vi
        .fn()
        .mockResolvedValueOnce({ totp: true, recovery_codes_left: 5, backup_email: null })
        .mockResolvedValueOnce({ totp: true, recovery_codes_left: 5, backup_email: { address: "b***@example.org", verified: false } })
        .mockResolvedValue({ totp: true, recovery_codes_left: 5, backup_email: { address: "b***@example.org", verified: true } });
      const api = fakeApi({ mfaStatus });
      await openSettings(api);
      const card = within(await screen.findByRole("region", { name: "Two-step login" }));
      expect(await card.findByText("No backup address yet.")).toBeInTheDocument();
      expect(card.getByText(/never used to log in and never replaces two-step login/)).toBeInTheDocument();
      await userEvent.click(card.getByRole("button", { name: "Add a backup e-mail" }));
      expect(card.getByRole("heading", { name: "Backup e-mail" })).toBeInTheDocument();
      expect(card.queryByRole("heading", { name: "Two-step login" })).not.toBeInTheDocument();
      const form = card.getByRole("form", { name: "Backup e-mail" });
      await userEvent.type(within(form).getByLabelText("Backup e-mail address"), "backup@example.org");
      await userEvent.type(within(form).getByLabelText("Password"), "long-password-1");
      await userEvent.type(within(form).getByLabelText("Code from the app or a recovery code"), "123456");
      await userEvent.click(within(form).getByRole("button", { name: "Send the code" }));
      expect(api.setBackupEmail).toHaveBeenCalledWith("backup@example.org", "long-password-1", "123456");

      const codeForm = await card.findByRole("form", { name: "Backup e-mail" });
      expect(within(codeForm).getByText(/code we sent to the backup address/)).toBeInTheDocument();
      await userEvent.type(within(codeForm).getByLabelText("Code from the e-mail"), "654321");
      await userEvent.click(within(codeForm).getByRole("button", { name: "Confirm" }));

      expect(api.verifyBackupEmail).toHaveBeenCalledWith("654321");
      expect(await card.findByText("b***@example.org: confirmed.")).toBeInTheDocument();
      expect(card.getByRole("status")).toHaveTextContent("The backup address is confirmed.");
    });

    it("changes the e-mail address with the password and a code, then the code mailed to the new one", async () => {
      const me = { id: "u1", email: "old@example.com", is_active: true, created_at: "2026-01-01T00:00:00Z" };
      const api = fakeApi({
        mfaStatus: vi.fn(async () => ({ totp: true, recovery_codes_left: 5 })),
        me: vi
          .fn()
          .mockResolvedValueOnce(me)
          .mockResolvedValueOnce({ ...me, email_change: { new_address: "n***@example.org" } })
          .mockResolvedValue({
            ...me,
            email: "new@example.org",
            email_change: { new_address: "n***@example.org", undo_until: "2099-12-21T09:30:00Z" },
          }),
        confirmEmailChange: vi
          .fn()
          .mockRejectedValueOnce(new ApiError(400, "invalid_code", "x"))
          .mockResolvedValue(undefined),
      });
      await openSettings(api);
      const card = within(await screen.findByRole("region", { name: "Two-step login" }));
      expect(await card.findByText("old@example.com")).toBeInTheDocument();
      await userEvent.click(card.getByRole("button", { name: "Change the e-mail address" }));
      const form = card.getByRole("form", { name: "E-mail address" });
      await userEvent.type(within(form).getByLabelText("New e-mail address"), "new@example.org");
      await userEvent.type(within(form).getByLabelText("Password"), "long-password-1");
      await userEvent.type(within(form).getByLabelText("Code from the app or a recovery code"), "123456");
      await userEvent.click(within(form).getByRole("button", { name: "Send the code" }));
      expect(api.requestEmailChange).toHaveBeenCalledWith("new@example.org", "long-password-1", "123456");

      // Left and opened again: the change still waits for its code.
      await userEvent.click(await card.findByRole("button", { name: "Cancel" }));
      expect(await card.findByText("n***@example.org: waiting for the code we sent there.")).toBeInTheDocument();
      await userEvent.click(card.getByRole("button", { name: "Enter the code for the new address" }));
      const codeForm = card.getByRole("form", { name: "E-mail address" });
      await userEvent.type(within(codeForm).getByLabelText("Code from the e-mail"), "654321");
      await userEvent.click(within(codeForm).getByRole("button", { name: "Confirm" }));
      expect(await card.findByRole("alert")).toBeInTheDocument();
      await userEvent.click(within(codeForm).getByRole("button", { name: "Confirm" }));

      expect(api.confirmEmailChange).toHaveBeenCalledWith("654321");
      expect(await card.findByText("new@example.org")).toBeInTheDocument();
      expect(card.getByRole("status")).toHaveTextContent("Your e-mail address was changed.");
      expect(card.getByText(/the code we sent to the previous address undoes it/)).toBeInTheDocument();
      expect(card.queryByRole("button", { name: "Change the e-mail address" })).not.toBeInTheDocument();
    });

    it("removes the backup e-mail with the password alone while two-step login is off", async () => {
      const api = fakeApi({
        mfaStatus: vi
          .fn()
          .mockResolvedValueOnce({ totp: false, recovery_codes_left: 0, backup_email: { address: "b***@example.org", verified: true } })
          .mockResolvedValue({ totp: false, recovery_codes_left: 0, backup_email: null }),
      });
      await openSettings(api);
      const card = within(await screen.findByRole("region", { name: "Protect your account" }));
      await userEvent.click(await card.findByRole("button", { name: "Remove" }));
      const form = card.getByRole("form", { name: "Remove the backup e-mail" });
      expect(within(form).queryByLabelText("Code from the app or a recovery code")).not.toBeInTheDocument();
      await userEvent.type(within(form).getByLabelText("Password"), "long-password-1");
      await userEvent.click(within(form).getByRole("button", { name: "Remove the backup e-mail" }));

      expect(api.removeBackupEmail).toHaveBeenCalledWith("long-password-1", undefined);
      expect(await card.findByText("No backup address yet.")).toBeInTheDocument();
    });

    it("shows an open recovery with its date and cancels it", async () => {
      const recovery = { requested_at: "2099-12-14T09:30:00Z", eligible_at: "2099-12-21T09:30:00Z" };
      const api = fakeApi({
        mfaStatus: vi
          .fn()
          .mockResolvedValueOnce({ totp: true, recovery_codes_left: 2, recovery })
          .mockResolvedValue({ totp: true, recovery_codes_left: 2, recovery: null }),
      });
      await openSettings(api);
      const card = within(await screen.findByRole("region", { name: "Two-step login" }));
      const request = await card.findByRole("group", { name: "Request to remove two-step login" });
      expect(request).toHaveTextContent(/From 21 December 2099 at \d\d:30 a password reset by e-mail removes/);
      await userEvent.click(within(request).getByRole("button", { name: "Cancel the request" }));

      expect(api.cancelMfaRecovery).toHaveBeenCalledTimes(1);
      expect(await card.findByRole("status")).toHaveTextContent("The request was cancelled.");
      expect(card.queryByRole("group", { name: "Request to remove two-step login" })).not.toBeInTheDocument();
    });

    it("lists active sessions and logs out one other device", async () => {
      const current = {
        id: "sess-1",
        client_kind: "web" as const,
        created_at: "2099-12-14T09:30:00Z",
        expires_at: "2100-01-13T09:30:00Z",
        is_current: true,
      };
      const phone = {
        id: "sess-2",
        client_kind: "mobile" as const,
        created_at: "2099-12-15T10:00:00Z",
        expires_at: "2100-01-14T10:00:00Z",
        is_current: false,
      };
      const listSessions = vi
        .fn()
        .mockResolvedValueOnce([phone, current])
        .mockResolvedValueOnce([current]);
      const api = fakeApi({ listSessions });
      await openSettings(api);
      const group = within(await screen.findByRole("group", { name: "Logged-in devices" }));
      expect(await group.findByText("Web browser")).toBeInTheDocument();
      expect(group.getByText(/This device/)).toBeInTheDocument();
      expect(group.getByText("Phone app")).toBeInTheDocument();

      await userEvent.click(group.getByRole("button", { name: "Log out" }));
      expect(api.revokeSession).toHaveBeenCalledWith("sess-2");
      expect(await group.findByText("That device was logged out.")).toBeInTheDocument();
      expect(group.queryByText("Phone app")).not.toBeInTheDocument();
      expect(group.queryByRole("button", { name: "Log out other devices" })).not.toBeInTheDocument();
    });

    it("says that the device of an older login is not known", async () => {
      const old = {
        id: "sess-1",
        client_kind: "app" as const,
        created_at: "2099-12-14T09:30:00Z",
        expires_at: "2100-01-13T09:30:00Z",
        is_current: false,
      };
      await openSettings(fakeApi({ listSessions: vi.fn(async () => [old]) }));
      const group = within(await screen.findByRole("group", { name: "Logged-in devices" }));
      expect(await group.findByText("Unknown device (older login)")).toBeInTheDocument();
    });

    it("no longer asks for the code of an address change that a logout ended", async () => {
      const session = (id: string, is_current: boolean) => ({
        id,
        client_kind: "web" as const,
        created_at: "2099-12-14T09:30:00Z",
        expires_at: "2100-01-13T09:30:00Z",
        is_current,
      });
      const account = await fakeApi().me();
      const me = vi
        .fn()
        .mockResolvedValue({ ...account, email_change: { new_address: "n***@example.org" } });
      const api = fakeApi({ me, listSessions: vi.fn(async () => [session("a", true), session("b", false)]) });
      await openSettings(api);
      const waiting = "n***@example.org: waiting for the code we sent there.";
      expect(await screen.findByText(waiting)).toBeInTheDocument();
      me.mockResolvedValue(account);
      await userEvent.click(await screen.findByRole("button", { name: "Log out other devices" }));
      await waitFor(() => expect(screen.queryByText(waiting)).not.toBeInTheDocument());
    });

    it("logs out all other devices and omits success notice if reloading fails", async () => {
      const current = {
        id: "sess-1",
        client_kind: "web" as const,
        created_at: "2099-12-14T09:30:00Z",
        expires_at: "2100-01-13T09:30:00Z",
        is_current: true,
      };
      const phone = {
        id: "sess-2",
        client_kind: "mobile" as const,
        created_at: "2099-12-15T10:00:00Z",
        expires_at: "2100-01-14T10:00:00Z",
        is_current: false,
      };
      const listSessions = vi
        .fn()
        .mockResolvedValueOnce([phone, current])
        .mockRejectedValueOnce(new ApiError(500, "internal_error", "Could not reload sessions."));
      const api = fakeApi({ listSessions });
      await openSettings(api);
      const group = within(await screen.findByRole("group", { name: "Logged-in devices" }));
      await userEvent.click(await group.findByRole("button", { name: "Log out other devices" }));

      expect(api.revokeOtherSessions).toHaveBeenCalledTimes(1);
      expect(await group.findByRole("alert")).toHaveTextContent("Could not reload sessions.");
      expect(group.queryByText("All other devices were logged out.")).not.toBeInTheDocument();
      expect(group.queryByText("Phone app")).not.toBeInTheDocument();
    });

    it("makes new recovery codes and shows a wrong password", async () => {
      const api = fakeApi({
        mfaStatus: vi.fn(async () => ({ totp: true, recovery_codes_left: 3 })),
        renewRecoveryCodes: vi
          .fn()
          .mockRejectedValueOnce(new ApiError(403, "invalid_password", "The password is incorrect."))
          .mockResolvedValueOnce(RECOVERY_CODES),
      });
      await openSettings(api);
      const card = within(await screen.findByRole("region", { name: "Two-step login" }));
      await userEvent.click(await card.findByRole("button", { name: "New recovery codes" }));
      const form = card.getByRole("form", { name: "New recovery codes" });
      await userEvent.type(within(form).getByLabelText("Password"), "wrong");
      await userEvent.type(within(form).getByLabelText("Code from the app or a recovery code"), "123456");
      await userEvent.click(within(form).getByRole("button", { name: "Make new codes" }));
      expect(await card.findByRole("alert")).toHaveTextContent("The password is incorrect.");
      await userEvent.click(within(form).getByRole("button", { name: "Make new codes" }));

      expect(await card.findByRole("list", { name: "Your recovery codes" })).toBeInTheDocument();
      // New codes keep the session.
      await userEvent.click(card.getByRole("checkbox", { name: "I have saved my recovery codes" }));
      await userEvent.click(card.getByRole("button", { name: "Done" }));
      expect(await screen.findByText(/3 recovery codes left\./)).toBeInTheDocument();
      expect(api.logout).not.toHaveBeenCalled();
    });

    it("lets the browser download the ZIP file, with nothing secret in the address", async () => {
      const api = fakeApi();
      const opened: { href: string; download: boolean }[] = [];
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
        opened.push({ href: this.href, download: this.hasAttribute("download") });
      });
      await openSettings(api);
      await userEvent.click(screen.getByRole("button", { name: "Download my data" }));

      expect(await screen.findByText(/^The download has started\./)).toHaveAttribute("aria-live", "polite");
      expect(api.exportDownload).toHaveBeenCalledTimes(1);
      expect(opened).toEqual([{ href: "http://localhost:8000/api/v1/privacy/export/download", download: true }]);
    });

    it("turns the AI coach off and on in the privacy section", async () => {
      const api = fakeApi();
      await openSettings(api);
      const card = settingsCard("Privacy");
      const toggle = await card.findByRole("switch", { name: "Allow the AI coach" });
      expect(toggle).toBeChecked();
      expect(card.getAllByText(/Allowed on 18 Nov 2026\./)).toHaveLength(2); // health data and AI coach
      expect(card.getByRole("link", { name: "Read the privacy notice" })).toHaveAttribute("href", "/privacy");

      await userEvent.click(toggle);
      expect(api.setConsent).toHaveBeenCalledWith("ai_coach", false);
      await waitFor(() => expect(toggle).not.toBeChecked());
      expect(card.getByText(/Off: the coach does not answer\./)).toBeInTheDocument();
    });

    it("turns food recognition on photos on and off where the server offers it", async () => {
      const api = fakeApi({
        recognitionStatus: vi.fn(async () => ({ enabled: true, provider_label: "vision.example.com" })),
      });
      await openSettings(api);
      const card = settingsCard("Privacy");
      const toggle = await card.findByRole("switch", { name: "Allow food recognition on meal photos" });
      expect(toggle).not.toBeChecked();
      expect(card.getByText(/Off: no meal photo is sent for recognition\. Meal photos you choose go to: vision\.example\.com\./)).toBeInTheDocument();

      await userEvent.click(toggle);
      expect(api.setConsent).toHaveBeenCalledWith("food_photos_ai", true);
      await waitFor(() => expect(toggle).toBeChecked());
    });

    it("has no food-photo switch where the server does not recognise food", async () => {
      const api = fakeApi();
      await openSettings(api);
      const card = settingsCard("Privacy");
      await card.findByRole("switch", { name: "Allow the AI coach" });
      await waitFor(() => expect(api.recognitionStatus).toHaveBeenCalled());
      expect(card.queryByRole("switch", { name: /food recognition/ })).not.toBeInTheDocument();
    });

    it("shows why the download failed", async () => {
      const api = fakeApi({
        exportDownload: vi.fn(async () => {
          throw new ApiError(500, "internal_error", "Something went wrong on our side.");
        }),
      });
      await openSettings(api);
      await userEvent.click(screen.getByRole("button", { name: "Download my data" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong");
      expect(screen.queryByText(/^The download has started/)).not.toBeInTheDocument();
    });

    it("says to wait after three downloads in an hour", async () => {
      const api = fakeApi({
        exportDownload: vi.fn(async () => {
          throw new ApiError(429, "too_many_attempts", "Too many attempts. Please wait a few minutes and try again.");
        }),
      });
      await openSettings(api);
      const button = screen.getByRole("button", { name: "Download my data" });
      await userEvent.click(button);
      expect(await screen.findByRole("alert")).toHaveTextContent("Too many attempts");
      expect(button).toBeEnabled();
    });

    it("deletes the account only with the password and the confirmation, then clears the device", async () => {
      window.localStorage.setItem("buddy-coach.tokens", "{}");
      window.localStorage.setItem("buddy-checkin-skipped", "2026-11-19");
      window.localStorage.setItem("other-app", "keep");
      window.localStorage.setItem("buddy-locale", "en");
      window.localStorage.setItem("buddy-theme", "dark");
      const api = fakeApi();
      await openSettings(api);
      const card = settingsCard("Delete account");
      expect(card.getByText("all photos")).toBeInTheDocument();
      const button = card.getByRole("button", { name: "Delete my account" });
      expect(button).toBeDisabled();

      await userEvent.type(card.getByLabelText("Password"), "long-password-1");
      expect(button).toBeDisabled();
      await userEvent.click(card.getByRole("checkbox", { name: /deleted for good/ }));
      await userEvent.click(button);

      expect(await screen.findByRole("status")).toHaveTextContent("Your account and all its data have been deleted.");
      expect(screen.getByRole("form", { name: "Log in" })).toBeInTheDocument();
      expect(api.deleteAccount).toHaveBeenCalledWith("long-password-1");
      expect(window.localStorage.getItem("buddy-coach.tokens")).toBeNull();
      expect(window.localStorage.getItem("buddy-checkin-skipped")).toBeNull();
      expect(window.localStorage.getItem("other-app")).toBe("keep");
      // Device choices are not account data.
      expect(window.localStorage.getItem("buddy-locale")).toBe("en");
      expect(window.localStorage.getItem("buddy-theme")).toBe("dark");
      expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();
    });

    it("stays logged in when the password is wrong", async () => {
      window.localStorage.setItem("buddy-coach.tokens", "{}");
      const api = fakeApi({
        deleteAccount: vi.fn(async () => {
          throw new ApiError(403, "invalid_password", "The password is incorrect.");
        }),
      });
      await openSettings(api);
      const card = settingsCard("Delete account");
      await userEvent.type(card.getByLabelText("Password"), "wrong");
      await userEvent.click(card.getByRole("checkbox", { name: /deleted for good/ }));
      await userEvent.click(card.getByRole("button", { name: "Delete my account" }));

      expect(await card.findByRole("alert")).toHaveTextContent("The password is incorrect.");
      expect(card.getByRole("button", { name: "Delete my account" })).toBeEnabled();
      expect(window.localStorage.getItem("buddy-coach.tokens")).toBe("{}");
      expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
    });
  });

  it("loads Progress ranges in the profile time zone", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-11-19T12:00:00Z"));
    try {
      const api = fakeApi({
        getProfile: vi.fn(async () => ({ ...PROFILE, timezone: "Pacific/Auckland" })),
      });
      renderAt("/progress", api, true);
      await screen.findByRole("heading", { name: "Progress" });
      // 2026-11-19T12:00:00Z is 2026-11-20 in Auckland (UTC+13), still 2026-11-19 in UTC and Zurich.
      await waitFor(() =>
        expect(api.listWeights).toHaveBeenCalledWith({ from: "2026-10-24", to: "2026-11-20" }),
      );
      expect(api.listDailyTotals).toHaveBeenCalledWith({ from: "2026-10-24", to: "2026-11-20" });
      expect(api.listCheckins).toHaveBeenCalledWith({ from: "2026-10-24", to: "2026-11-20" });
    } finally {
      setAthleteZone(null);
      vi.useRealTimers();
    }
  });

  it("shows today's planned session on Overview and refreshes after saving a check-in", async () => {
    const plan = (pain: boolean) => ({
      week_start: "2026-11-16",
      today: "2026-11-19",
      goal: "endurance_event" as const,
      phase: "build" as const,
      target_load: pain ? 300 : 480,
      max_allowed_load: 520,
      ramp_verdict: "ok" as const,
      adapted_for_readiness: pain ? ("red" as const) : null,
      pain_reported: pain,
      today_session: pain
        ? { day: "2026-11-19", kind: "rest" as const, duration_min: 0, target_rpe: null, estimated_load: 0 }
        : { day: "2026-11-19", kind: "tempo" as const, duration_min: 45, target_rpe: 6, estimated_load: 270 },
      sessions: [],
    });
    const getPlannedWeek = vi.fn().mockResolvedValueOnce(plan(false)).mockResolvedValue(plan(true));
    const api = fakeApi({ getPlannedWeek });
    renderAt("/", api, true);

    expect(await screen.findByRole("heading", { name: "Today's planned session" })).toBeInTheDocument();
    expect(screen.getByText("Tempo session · 45 min · effort 6/10")).toBeInTheDocument();
    expect(screen.getByText("Build · week load 480")).toBeInTheDocument();

    // Saving a pain check-in refreshes the planned session card to rest day.
    const form = await screen.findByRole("form", { name: "Daily check-in" });
    for (const g of within(form).getAllByRole("group")) {
      await userEvent.click(within(g).getByRole("radio", { name: /^4 of 5/ }));
    }
    await userEvent.click(within(form).getByRole("checkbox", { name: /pain/i }));
    await userEvent.click(within(form).getByRole("button", { name: "Save check-in" }));

    expect(await screen.findByText("Rest day")).toBeInTheDocument();
    expect(screen.getByText("Build · week load 300 · rested due to pain")).toBeInTheDocument();
  });

  describe("while the app hides food numbers", () => {
    const QUIET = "Some numbers are not shown for now. Everything you log is kept.";
    const day: MealDay = {
      day: "2026-11-19",
      entries: [mealOf("Oat flakes"), mealOf("Rice", { id: "m2", source: "food_table" })],
      totals: { kcal: 495, protein_g: 14.4, carbs_g: 89.2, fat_g: 6.1 },
      numbers_paused: true,
    };
    const weightGoal = { ...GOAL, goal_type: "lose_weight" as const, title: "Lose 5 kg", target_weight_kg: null, target_date: null, numbers_paused: true };
    /** As the server answers: it has no targets, daily totals or target weight to give. */
    const pausedApi = (overrides: Partial<CoachApi> = {}) =>
      fakeApi({
        getTodayTargets: vi.fn(async () => "paused" as const),
        getMealDay: vi.fn(async () => day),
        getMealDayBefore: vi.fn(async (): Promise<MealDay> => ({
          day: "2026-11-18", entries: [mealOf("Soup", { meal: "dinner", kcal: 210 })], totals: ZERO,
        })),
        listWeights: vi.fn(async () => ({
          weights: [weightOf(78.4)],
          trend: [{ day: "2026-11-01", weight_kg: 79.5 }, { day: "2026-11-19", weight_kg: 78.4 }],
          numbers_paused: true,
        })),
        listGoals: vi.fn(async () => [
          weightGoal,
          { ...weightGoal, id: "g-r", goal_type: "recomposition" as const, title: "Down to 68 kg" },
        ]),
        ...overrides,
      });
    const nothingToSee = () => expect(document.body.textContent).not.toMatch(/kcal|78[.,]4|79[.,]5|\d kg|\b495\b/);

    afterEach(() => vi.unstubAllGlobals());

    it("shows none on the overview, only one quiet sentence and the way to help", async () => {
      renderAt("/", pausedApi(), true);
      expect(await screen.findByText(QUIET)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Help and contacts" })).toHaveAttribute("href", "/coach");
      const goals = screen.getByRole("region", { name: "Your goals" });
      expect(await within(goals).findByText("Lose weight")).toBeInTheDocument();
      expect(within(goals).getByText("Recomposition")).toBeInTheDocument();
      expect(within(goals).queryByRole("button", { name: /^Edit/ })).not.toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "Weight" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Log weight" })).not.toBeInTheDocument();
      expect(screen.queryByText(/eating|disorder|because/i)).not.toBeInTheDocument();
      nothingToSee();
    });

    it("takes them off an overview left open", async () => {
      const api = pausedApi();
      vi.mocked(api.getTodayTargets).mockResolvedValueOnce({
        day: "2026-11-19", goal: "maintain", kcal: 2450, protein_g: 158, carbs_g: 290, fat_g: 70,
        maintenance_kcal: 2450, floor_applied: false, training_kcal_estimated: true, reasons: [],
      });
      renderAt("/", api, true);
      expect(await screen.findByText("495 of 2,450 kcal")).toBeInTheDocument();
      document.dispatchEvent(new Event("visibilitychange"));
      expect(await screen.findByText(QUIET)).toBeInTheDocument();
      nothingToSee();
    });

    it("logs and corrects food without a number of it, also when only the diary says so", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("offline"))));
      const getTodayTargets = vi.fn(async () => Promise.reject(new Error("down")));
      const api = pausedApi({ getTodayTargets });
      renderAt("/food", api, true);
      expect(await screen.findByText(QUIET)).toBeInTheDocument();
      expect(await screen.findByText(/Soup/)).toBeInTheDocument(); // "same as yesterday"
      expect(screen.queryByText("Type in a food instead")).not.toBeInTheDocument();
      nothingToSee();

      await userEvent.click(screen.getByRole("button", { name: "Edit Oat flakes" })); // a typed-in food
      const form = screen.getByRole("form", { name: "Edit Oat flakes" });
      expect(within(form).queryByLabelText("Calories (kcal)")).not.toBeInTheDocument();
      await userEvent.clear(within(form).getByLabelText("Grams eaten"));
      await userEvent.type(within(form).getByLabelText("Grams eaten"), "100");
      await userEvent.click(within(form).getByRole("button", { name: "Save changes" }));
      expect(api.editMeal).toHaveBeenCalledWith("m-Oat flakes", { grams: 100 });

      await userEvent.type(screen.getByLabelText("Search food"), "rice");
      await userEvent.click(screen.getByRole("button", { name: "Search" }));
      await userEvent.click((await screen.findAllByRole("button", { name: /^Choose / }))[0]!);
      nothingToSee();
      await userEvent.click(screen.getByRole("button", { name: /^Add to / }));
      await waitFor(() => expect(api.logMeal).toHaveBeenCalledWith(expect.objectContaining({ kcal: expect.any(Number) })));
    });

    it.each([
      ["typing a food in", "Type in a food instead", "Calories (kcal)"],
      ["correcting an entry", "Edit Oat flakes", "Calories (kcal)"],
    ])("takes them off a food page left open while %s", async (_, button, field) => {
      const api = pausedApi();
      vi.mocked(api.getTodayTargets).mockResolvedValueOnce(null);
      vi.mocked(api.getMealDay).mockResolvedValueOnce({ ...day, numbers_paused: false });
      renderAt("/food", api, true);
      await userEvent.click(await screen.findByRole("button", { name: button }));
      expect(screen.getByLabelText(field)).toBeInTheDocument();
      document.dispatchEvent(new Event("visibilitychange"));
      expect(await screen.findByText(QUIET)).toBeInTheDocument();
      expect(screen.queryByLabelText(field)).not.toBeInTheDocument();
      nothingToSee();
    });

    it("recognises food on a photo without its numbers", async () => {
      const api = pausedApi({
        recognitionStatus: vi.fn(async () => ({ enabled: true, provider_label: "dev" })),
        listPhotos: vi.fn(async () => [photoOf("p1")]),
        getConsents: vi.fn(async () => consents(GIVEN, GIVEN, "x", GIVEN)),
      });
      renderAt("/food", api, true);
      await userEvent.click(await screen.findByRole("button", { name: "Recognise the food on meal photo 1" }));
      expect(await screen.findByRole("heading", { name: "Pasta with tomato sauce" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^Add all|^Add 2/ })).toBeEnabled();
      nothingToSee();
    });

    it("leaves food and weight out of the progress page, and keeps the training", async () => {
      // Even if the server still sent them.
      const listDailyTotals = vi.fn(async () => [{ day: "2026-11-18", kcal: 495, protein_g: 140, carbs_g: 280, fat_g: 70 }]);
      renderAt("/progress", pausedApi({ listDailyTotals }), true);
      expect(await screen.findByText(QUIET)).toBeInTheDocument();
      expect(screen.getByText(/Fitness 31.2/)).toBeInTheDocument();
      for (const title of ["Weight", "Food"]) {
        expect(screen.queryByRole("heading", { name: title })).not.toBeInTheDocument();
      }
      expect(screen.queryByText(/Food diary|Food logg/)).not.toBeInTheDocument();
      expect(document.querySelectorAll('[aria-labelledby="p-consistency"] strong')).toHaveLength(2);
      nothingToSee();
    });

    it("takes them off a progress page left open", async () => {
      const api = pausedApi({
        listWeights: vi.fn<CoachApi["listWeights"]>()
          .mockResolvedValueOnce({ weights: [weightOf(78.4)], trend: [{ day: "2026-11-19", weight_kg: 78.4 }] })
          .mockResolvedValue({ weights: [], trend: [], numbers_paused: true }),
      });
      vi.mocked(api.getTodayTargets).mockResolvedValueOnce(null);
      renderAt("/progress", api, true);
      expect(await screen.findByRole("heading", { name: "Weight" })).toBeInTheDocument();
      document.dispatchEvent(new Event("visibilitychange"));
      expect(await screen.findByText(QUIET)).toBeInTheDocument();
      nothingToSee();
    });
  });
});
