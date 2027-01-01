/**
 * Typed client for the Buddy Coach API, shared by the web and mobile apps.
 *
 * Types come from `src/generated/schema.ts`, which is generated from the backend's OpenAPI
 * contract (`pnpm api:generate`), so a backend change that breaks a client fails `tsc`.
 */
import createClient, { type Client, type Middleware } from "openapi-fetch";

import type { components, paths } from "./generated/schema";

export type { components, paths };

type Schemas = components["schemas"];
export type TokenPair = Schemas["TokenPair"];
export type AccessToken = Schemas["AccessTokenOut"];
export type User = Schemas["UserOut"];
export type Session = Schemas["SessionOut"];
export type ClientKind = Session["client_kind"];
export type ProfileIn = Schemas["ProfileIn"];
export type ProfileUpdate = Schemas["ProfileUpdate"];
export type Profile = Schemas["ProfileOut"];
export type GoalIn = Schemas["GoalIn"];
export type GoalUpdate = Schemas["GoalUpdate"];
export type Goal = Schemas["GoalOut"];
export type ChatReply = Schemas["ChatReply"];
/** One stored exchange with the coach; `reply` is null when the coach could not answer. */
export type CoachTurn = Schemas["CoachTurnOut"];
export type Conversation = Schemas["ConversationOut"];
/** A red flag in force: the coach pauses until `releaseRedFlag` or for a day. */
export type RedFlag = Schemas["RedFlagOut"];
export type CheckinIn = Schemas["CheckinIn"];
export type Checkin = Schemas["CheckinOut"];
/** What the athlete's devices say about a day, to prefill the check-in. */
export type DeviceValues = Schemas["DeviceValuesOut"];
/** The device a check-in value was taken from; "device": one whose name is not known. */
export type ValueSource = Schemas["ValueSource"];
export type Readiness = Schemas["ReadinessOut"];
export type NutritionTargets = Schemas["TargetsOut"];
export type PlannedWeek = Schemas["PlannedWeekOut"];
export type PlannedSession = Schemas["PlannedSessionOut"];
export type Micronutrients = Schemas["MicronutrientsOut"];
export type MicronutrientReference = Schemas["MicronutrientReferenceOut"];
export type UpperLimitScope = NonNullable<MicronutrientReference["upper_limit_scope"]>;
export type ImportedWorkout = Schemas["ImportedWorkout"];
export type ImportResult = Schemas["ImportResult"];
export type WorkoutIn = Schemas["WorkoutData"];
export type Workout = Schemas["WorkoutOut"];
export type WorkoutFeedback = Schemas["FeedbackIn"];
export type WorkoutEdit = Schemas["WorkoutEdit"];
export type ActivityType = Schemas["ActivityType"];
export type WorkoutSource = Schemas["WorkoutSource"];
export type WeightIn = Schemas["WeightIn"];
export type Weight = Schemas["WeightOut"];
export type WeightHistory = Schemas["WeightHistoryOut"];
export type ImportedWeight = Schemas["ImportedWeight"];
export type WeightImportResult = Schemas["WeightImportResult"];
/** A night (or a measurement without one) from the phone's health store. */
export type RecoveryNight = Schemas["NightIn"];
export type PhoneHealthStore = "apple_health" | "health_connect";
export type RecoveryImportResult = Schemas["RecoveryImportResult"];
export type MealEntryIn = Schemas["MealEntryIn"];
export type MealEntry = Schemas["MealEntryOut"];
export type MealEntryEdit = Schemas["MealEntryEdit"];
export type MealCopyIn = Schemas["MealCopyIn"];
export type MealDay = Schemas["MealDayOut"];
export type DailyTotals = Schemas["DailyTotalsOut"];
export type TrainingLoad = Schemas["LoadOut"];
export type Photo = Schemas["PhotoOut"];
export type PhotoKind = Schemas["PhotoKind"];
export type WorkoutSourceSummary = Schemas["WorkoutSourceOut"];
export type WeightSourceSummary = Schemas["WeightSourceOut"];
export type IntegrationProvider = Schemas["Provider"];
export type ProviderStatus = Schemas["ProviderOut"];
export type SyncResult = Schemas["SyncOut"];
export type SyncRun = Schemas["SyncRunOut"];
export type DataKind = Schemas["DataKind"];
export type ConnectionStatus = Schemas["ConnectionStatus"];
export type DataExport = Schemas["DataExport"];
export type ConsentPurpose = Schemas["ConsentPurpose"];
export type Consent = Schemas["ConsentOut"];
export type Consents = Schemas["ConsentsOut"];
export type RecognitionStatus = Schemas["RecognitionStatusOut"];
export type Recognition = Schemas["RecognitionOut"];
export type RecognisedItem = Schemas["RecognisedItemOut"];
export type CheckEmail = Schemas["CheckEmailOut"];
export type MfaMethod = Schemas["MfaMethod"];
/** The password (or reset code) was right; the second factor finishes the step with `mfa_token`
 * (keep it in memory only; it expires after `expires_in` seconds). */
export type MfaRequired = Schemas["MfaRequiredOut"];
/** A login or password reset is done (`ok`), or waits for the second factor. */
export type AuthStep = { status: "ok" } | MfaRequired;
export type MfaStatus = Schemas["MfaStatusOut"];
/** The backup address (masked) and whether it is confirmed. */
export type BackupEmailStatus = Schemas["BackupEmailStatus"];
/** An open recovery after a lost phone: from `eligible_at` a password reset removes two-step login. */
export type RecoveryStatus = Schemas["RecoveryStatus"];
export type TotpSetup = Schemas["TotpSetupOut"];
/** The language of the e-mails the server sends (codes). */
export type MailLocale = "en" | "de" | "mk";

/** Where the phone app keeps its tokens (the OS keychain/keystore). The web app keeps none: see
 * `transport: "cookie"`. */
export interface TokenStore {
  get(): Promise<TokenPair | null>;
  set(tokens: TokenPair | null): Promise<void>;
}

/** Simple in-memory store, used in tests and as a safe default. */
export function memoryTokenStore(initial: TokenPair | null = null): TokenStore {
  let tokens = initial;
  return {
    get: async () => tokens,
    set: async (next) => {
      tokens = next;
    },
  };
}

/** Error with the server's problem details (RFC 9457). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    detail: string,
    /** For `consent_required`: the purpose that needs consent. */
    readonly purpose?: string,
    /** For `too_many_attempts` (429): seconds until the next try is accepted. */
    readonly retryAfter?: number,
    /** For `validation_failed`: which rule refused it, when the server names it. */
    readonly reason?: string,
  ) {
    super(detail);
    this.name = "ApiError";
  }
}

/** The request reached no server, or no answer came back (offline, wrong address, CORS). Its own
 * type, because `fetch` throws the same `TypeError` as a programming mistake. */
export class NetworkError extends Error {
  constructor(cause: unknown) {
    super("The server cannot be reached.", { cause });
    this.name = "NetworkError";
  }
}

/** `fetch` whose failures are `NetworkError`s, also when the connection is lost while the answer's
 * body is read; a request the app cancelled stays an abort. */
function reportingNetworkErrors(send: typeof globalThis.fetch): typeof globalThis.fetch {
  return async (input, init) => {
    const failed = (error: unknown): never => {
      const aborted = init?.signal?.aborted || (input instanceof Request && input.signal.aborted);
      if (aborted || (error as Error | null)?.name === "AbortError") throw error;
      throw new NetworkError(error);
    };
    const response = await send(input, init).catch(failed);
    // The text and blob readers fail only when the connection does (parsing is up to the caller).
    const text = response.text.bind(response);
    const blob = response.blob.bind(response);
    response.text = () => text().catch(failed);
    response.blob = () => blob().catch(failed);
    response.json = async () => JSON.parse(await response.text()) as unknown;
    return response;
  };
}

/** A refusal for want of consent (403 `consent_required`); `purpose` names the consent. */
export class ConsentRequiredError extends ApiError {
  constructor(
    detail: string,
    override readonly purpose: string,
  ) {
    super(403, "consent_required", detail, purpose);
    this.name = "ConsentRequiredError";
  }
}

/** True when the server refused because the health-data consent is missing or withdrawn: the
 * app then shows its consent screen instead of an error. */
export function isHealthConsentRequired(error: unknown): boolean {
  return error instanceof ApiError && error.code === "consent_required" && error.purpose === "health_data";
}

/**
 * Wraps an API object (the client or a test fake) so that every call refused with 403
 * `consent_required` for `health_data` also calls `onRequired` before the error reaches the
 * caller. The apps use it to show one consent screen whatever screen made the call.
 */
export function watchHealthConsent<T extends object>(api: T, onRequired: () => void): T {
  return new Proxy(api, {
    get(target, key, receiver) {
      const value: unknown = Reflect.get(target, key, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        const result: unknown = value.apply(target, args);
        if (!(result instanceof Promise)) return result;
        return result.catch((error: unknown) => {
          if (isHealthConsentRequired(error)) onRequired();
          throw error;
        });
      };
    },
  });
}

interface CommonOptions {
  baseUrl: string;
  /** Called when the session cannot be refreshed; the app should show the login screen. */
  onSessionExpired?: () => void;
  fetch?: typeof globalThis.fetch;
}

/**
 * How the session travels (ADR-0014):
 * - `bearer` (phone app, the default): both tokens in the body, kept in `tokens`.
 * - `cookie` (web app): the refresh token stays in an httpOnly cookie the page cannot read; the
 *   access token is kept in memory only, so a reload starts with `restoreSession()`.
 */
export type BuddyClientOptions =
  | (CommonOptions & { transport?: "bearer"; tokens: TokenStore })
  | (CommonOptions & { transport: "cookie" });

const AUTH_FREE = [
  "/api/v1/auth/login",
  "/api/v1/auth/web/login",
  "/api/v1/auth/web/verify",
  "/api/v1/auth/web/session/refresh",
  "/api/v1/auth/web/session/logout",
  "/api/v1/auth/register",
  "/api/v1/auth/refresh",
  "/api/v1/auth/verify",
  "/api/v1/auth/verify/resend",
  "/api/v1/auth/password/forgot",
  "/api/v1/auth/password/reset",
  "/api/v1/auth/password/reset/mfa",
  "/api/v1/auth/mfa",
  "/api/v1/auth/mfa/recovery",
  "/api/v1/auth/web/mfa",
];

/** Sends and receives the session cookie, also when the API is on another origin (development). */
const WITH_COOKIE = { credentials: "include" } as const;

/** One refresh at a time across the browser's tabs, so two tabs never rotate the cookie at once. */
async function oneTabAtATime<T>(task: () => Promise<T>): Promise<T> {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  return locks ? locks.request("buddy-coach-session", task) : task();
}

type RefreshOutcome = "refreshed" | "expired" | "unavailable";

/** The refresh now running, per token store (the web app: per client). Two clients of one store (the
 * phone's screens and its background sync) must never send the same refresh token twice: the server
 * takes a late second use for theft and ends every session. */
const refreshes = new WeakMap<object, Promise<RefreshOutcome>>();

/** The answer of `restoreSession`: signed in, signed out, or not known (the server could not be
 * reached or failed). */
export type SessionRestore = "active" | "none" | "unavailable";

/** An id for a new message to the coach or a request to add food (a version 4 UUID). It only has to
 * be unique among those of one user, so where `crypto.randomUUID` is missing (React Native, plain http)
 * `Math.random` is enough. */
export function newMessageId(): string {
  const web = globalThis.crypto as Crypto | undefined;
  if (typeof web?.randomUUID === "function") return web.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));
}

/**
 * The version of each consent text the web and the phone app show. It is sent when the user agrees,
 * as proof of what was agreed to; the server refuses any other than its own current version (409
 * `consent_text_outdated`). Change it together with the texts in both apps, and with
 * `CURRENT_VERSIONS` in services/api/src/buddy_coach/consent/domain.py.
 */
export const CONSENT_TEXT_VERSIONS: Record<ConsentPurpose, number> = {
  health_data: 3,
  ai_coach: 2,
  food_photos_ai: 1,
};

/** The raw typed client plus convenience methods for the main flows. */
export class BuddyClient {
  readonly raw: Client<paths>;
  /** The access token of a cookie session; never written to any storage. */
  private accessToken: string | null = null;
  /** Unread copies of outgoing requests, so a request with a body can be retried after 401. */
  private readonly retryCopies = new WeakMap<Request, Request>();

  private readonly send: typeof globalThis.fetch;

  constructor(private readonly options: BuddyClientOptions) {
    this.send = reportingNetworkErrors(options.fetch ?? ((input, init) => globalThis.fetch(input, init)));
    this.raw = createClient<paths>({ baseUrl: options.baseUrl, fetch: this.send });
    this.raw.use(this.authMiddleware());
  }

  /**
   * Start a sign-up; the user must have agreed to the processing of health data. The answer is
   * the same whether or not the address has an account: a 6-digit code goes to the inbox, which
   * `verify` takes.
   */
  async register(
    email: string,
    password: string,
    healthDataConsent: boolean,
    locale?: MailLocale,
  ): Promise<CheckEmail> {
    return unwrap(
      await this.raw.POST("/api/v1/auth/register", {
        body: {
          email,
          password,
          health_data_consent: healthDataConsent,
          health_data_consent_version: CONSENT_TEXT_VERSIONS.health_data,
          ...(locale ? { locale } : {}),
        },
      }),
    );
  }

  /** Log in; fails with `email_not_verified` (403) after a correct password while the address
   * is unconfirmed, and with `too_many_attempts` (429) after too many tries. With two-step login
   * the answer is `mfa_required` and nothing is stored until `completeMfa`. */
  async login(email: string, password: string): Promise<AuthStep> {
    if (this.options.transport === "cookie") {
      const answer = unwrap(
        await this.raw.POST("/api/v1/auth/web/login", { body: { email, password }, ...WITH_COOKIE }),
      );
      if (answer.status === "mfa_required") return answer;
      this.accessToken = answer.access_token;
      return { status: "ok" };
    }
    const answer = unwrap(await this.raw.POST("/api/v1/auth/login", { body: { email, password } }));
    if (answer.status === "mfa_required") return answer;
    const { status: _status, ...tokens } = answer;
    await this.options.tokens.set(tokens);
    return { status: "ok" };
  }

  /** Finish a login with a code from the authenticator app or a recovery code. A wrong code
   * fails with `invalid_code` (400; after 5 the step is burned), an old step with `mfa_expired`
   * (401: log in again). */
  async completeMfa(mfaToken: string, method: MfaMethod, code: string): Promise<void> {
    const body = { mfa_token: mfaToken, method, code };
    if (this.options.transport === "cookie") {
      this.accessToken = unwrap(await this.raw.POST("/api/v1/auth/web/mfa", { body, ...WITH_COOKIE })).access_token;
      return;
    }
    await this.options.tokens.set(unwrap(await this.raw.POST("/api/v1/auth/mfa", { body })));
  }

  /** Confirm the address with the e-mailed code and the password chosen at sign-up; logs in
   * (stores the tokens). A wrong or expired code, or another password, fails with `invalid_code`. */
  async verify(email: string, code: string, password: string): Promise<void> {
    if (this.options.transport === "cookie") {
      this.accessToken = unwrap(
        await this.raw.POST("/api/v1/auth/web/verify", { body: { email, code, password }, ...WITH_COOKIE }),
      ).access_token;
      return;
    }
    const tokens = unwrap(await this.raw.POST("/api/v1/auth/verify", { body: { email, code, password } }));
    await this.options.tokens.set(tokens);
  }

  /** Ask for a new verification code (at most one a minute; always accepted). */
  async resendVerification(email: string, locale?: MailLocale): Promise<void> {
    unwrap(
      await this.raw.POST("/api/v1/auth/verify/resend", {
        body: { email, ...(locale ? { locale } : {}) },
      }),
    );
  }

  /** E-mail a code for a new password, if the address has an account (always accepted). */
  async forgotPassword(email: string, locale?: MailLocale): Promise<void> {
    unwrap(
      await this.raw.POST("/api/v1/auth/password/forgot", {
        body: { email, ...(locale ? { locale } : {}) },
      }),
    );
  }

  /** Set a new password with the e-mailed code; every device is logged out, so log in again.
   * With two-step login the answer is `mfa_required` and `resetPasswordMfa` finishes it. */
  async resetPassword(email: string, code: string, newPassword: string): Promise<AuthStep> {
    const answer = unwrap(
      await this.raw.POST("/api/v1/auth/password/reset", {
        body: { email, code, new_password: newPassword },
        ...WITH_COOKIE, // the answer clears this browser's session cookie
      }),
    );
    return answer.status === "mfa_required" ? answer : { status: "ok" };
  }

  /** Finish a password reset with the second factor; every device is logged out. */
  async resetPasswordMfa(mfaToken: string, method: MfaMethod, code: string): Promise<void> {
    unwrap(
      await this.raw.POST("/api/v1/auth/password/reset/mfa", {
        body: { mfa_token: mfaToken, method, code },
        ...WITH_COOKIE,
      }),
    );
  }

  /** Whether two-step login is on and how many recovery codes are left. */
  async mfaStatus(): Promise<MfaStatus> {
    return unwrap(await this.raw.GET("/api/v1/users/me/mfa"));
  }

  /** Start setting up an authenticator app (needs the password; `invalid_password` is 403). */
  async startTotp(password: string): Promise<TotpSetup> {
    return unwrap(await this.raw.POST("/api/v1/users/me/mfa/totp", { body: { password } }));
  }

  /** Turn two-step login on with the app's first code; the ten recovery codes, shown once. */
  async confirmTotp(code: string): Promise<string[]> {
    return unwrap(await this.raw.POST("/api/v1/users/me/mfa/totp/confirm", { body: { code } })).recovery_codes;
  }

  /** Turn two-step login off with the password and a code from the app or a recovery code. */
  async disableTotp(password: string, code: string): Promise<void> {
    const result = await this.raw.POST("/api/v1/users/me/mfa/totp/disable", { body: { password, code } });
    if (!result.response.ok) unwrap(result);
  }

  /** Ten new recovery codes (the old ones stop working); needs the password and a code. */
  async renewRecoveryCodes(password: string, code: string): Promise<string[]> {
    return unwrap(await this.raw.POST("/api/v1/users/me/mfa/recovery-codes", { body: { password, code } }))
      .recovery_codes;
  }

  /** The phone and the recovery codes are lost: start a recovery from a waiting login or reset
   * step. Returns `eligible_at` (ISO): from then a password reset with the e-mailed code alone
   * removes two-step login. An open recovery answers its own date; an old step is `mfa_expired`. */
  async startMfaRecovery(mfaToken: string): Promise<string> {
    return unwrap(await this.raw.POST("/api/v1/auth/mfa/recovery", { body: { mfa_token: mfaToken } })).eligible_at;
  }

  /** Cancel an open recovery (both addresses get a notice). */
  async cancelMfaRecovery(): Promise<void> {
    const result = await this.raw.POST("/api/v1/users/me/mfa/recovery/cancel");
    if (!result.response.ok) unwrap(result);
  }

  /** Add or replace the backup address (the password, and a code while two-step login is on); a
   * code goes to the new address for `verifyBackupEmail`. */
  async setBackupEmail(email: string, password: string, code?: string): Promise<void> {
    unwrap(
      await this.raw.PUT("/api/v1/users/me/backup-email", {
        body: { email, password, ...(code ? { code } : {}) },
      }),
    );
  }

  /** Confirm the backup address with the code sent to it (`invalid_code` when wrong). */
  async verifyBackupEmail(code: string): Promise<void> {
    const result = await this.raw.POST("/api/v1/users/me/backup-email/verify", { body: { code } });
    if (!result.response.ok) unwrap(result);
  }

  /** Remove the backup address (the password, and a code while two-step login is on). */
  async removeBackupEmail(password: string, code?: string): Promise<void> {
    const result = await this.raw.POST("/api/v1/users/me/backup-email/remove", {
      body: { password, ...(code ? { code } : {}) },
    });
    if (!result.response.ok) unwrap(result);
  }

  /** Ask for another address of the account (the password, and a code while two-step login is on).
   * The answer is the same for an address in use; the code sent there goes to `confirmEmailChange`. */
  async requestEmailChange(email: string, password: string, code?: string): Promise<void> {
    unwrap(
      await this.raw.PUT("/api/v1/users/me/email", {
        body: { email, password, ...(code ? { code } : {}) },
      }),
    );
  }

  /** Change the address with the code sent to the new one; every other session ends. */
  async confirmEmailChange(code: string): Promise<void> {
    const result = await this.raw.POST("/api/v1/users/me/email/verify", { body: { code } });
    if (!result.response.ok) unwrap(result);
  }

  /** Whether a session exists: for the web app, a silent refresh with the session cookie (on
   * load); for the phone app, a refresh with the stored tokens. `unavailable` when the server
   * could not answer (offline, a server error): the session may still exist, so try again. */
  async restoreSession(): Promise<SessionRestore> {
    const outcome = await this.refreshOnce();
    return outcome === "refreshed" ? "active" : outcome === "expired" ? "none" : "unavailable";
  }

  /** Drop the in-memory access token of a cookie session without calling the server, e.g. when
   * another tab has logged out (the cookie is already gone). The phone app keeps its tokens. */
  forgetAccessToken(): void {
    this.accessToken = null;
  }

  async logout(): Promise<void> {
    if (this.options.transport === "cookie") {
      this.accessToken = null;
      await this.raw.POST("/api/v1/auth/web/session/logout", WITH_COOKIE);
      return;
    }
    const tokens = await this.options.tokens.get();
    await this.options.tokens.set(null);
    if (tokens) {
      await this.raw.POST("/api/v1/auth/logout", { body: { refresh_token: tokens.refresh_token } });
    }
  }

  async me(): Promise<User> {
    return unwrap(await this.raw.GET("/api/v1/users/me"));
  }

  /** Active, unexpired login sessions for this account, newest first. */
  async listSessions(): Promise<Session[]> {
    return unwrap(await this.raw.GET("/api/v1/users/me/sessions"));
  }

  /** Remotely log out one active session without ending other sessions. */
  async revokeSession(id: string): Promise<void> {
    const result = await this.raw.DELETE("/api/v1/users/me/sessions/{session_id}", {
      params: { path: { session_id: id } },
    });
    if (!result.response.ok) unwrap(result);
  }

  /** Remotely log out every other active session. */
  async revokeOtherSessions(): Promise<void> {
    const result = await this.raw.DELETE("/api/v1/users/me/sessions");
    if (!result.response.ok) unwrap(result);
  }

  /** The profile, or null before onboarding. */
  async getProfile(): Promise<Profile | null> {
    const result = await this.raw.GET("/api/v1/profile");
    if (result.response.status === 404) return null;
    return unwrap(result);
  }

  /** Create the profile. A stored one is changed with `updateProfile`. */
  async saveProfile(profile: ProfileIn): Promise<Profile> {
    return unwrap(await this.raw.PUT("/api/v1/profile", { body: profile }));
  }

  /** Change only the given fields, so nothing saved elsewhere is overwritten; null before
   * onboarding (nothing is saved then). */
  async updateProfile(changes: ProfileUpdate): Promise<Profile | null> {
    const result = await this.raw.PATCH("/api/v1/profile", { body: changes });
    if (result.response.status === 404) return null;
    return unwrap(result);
  }

  async listGoals(status?: Goal["status"]): Promise<Goal[]> {
    return unwrap(
      await this.raw.GET("/api/v1/goals", { params: { query: status ? { status } : {} } }),
    );
  }

  async createGoal(goal: GoalIn): Promise<Goal> {
    return unwrap(await this.raw.POST("/api/v1/goals", { body: goal }));
  }

  /** Mark a goal achieved or abandoned, or make it active again. */
  async updateGoalStatus(id: string, status: Goal["status"]): Promise<Goal> {
    return unwrap(
      await this.raw.PATCH("/api/v1/goals/{goal_id}", {
        params: { path: { goal_id: id } },
        body: { status },
      }),
    );
  }

  /**
   * Correct an active goal's title, sport, targets or date; only the fields sent change (null
   * clears an optional target). A goal that is not active answers 409 `goal_not_active`.
   */
  async updateGoal(id: string, changes: GoalUpdate): Promise<Goal> {
    return unwrap(
      await this.raw.PATCH("/api/v1/goals/{goal_id}", {
        params: { path: { goal_id: id } },
        body: changes,
      }),
    );
  }

  /** Today's check-in in the athlete's time zone, or null when it has not been entered yet. */
  async getTodayCheckin(): Promise<Checkin | null> {
    const result = await this.raw.GET("/api/v1/checkins/today");
    if (result.response.status === 404) return null;
    return unwrap(result);
  }

  /** Sleep, HRV and resting heart rate the athlete's devices have for a day (default today). */
  async deviceValues(day?: string): Promise<DeviceValues> {
    const query = day === undefined ? {} : { day };
    return unwrap(await this.raw.GET("/api/v1/checkins/device-values", { params: { query } }));
  }

  /** Create or replace today's check-in; the server picks the day in the athlete's time zone. */
  async saveTodayCheckin(checkin: CheckinIn): Promise<Checkin> {
    return unwrap(await this.raw.PUT("/api/v1/checkins/today", { body: checkin }));
  }

  /** Create or replace the check-in of a given day (ISO date, today or up to 7 days late). */
  async saveCheckin(day: string, checkin: CheckinIn): Promise<Checkin> {
    return unwrap(
      await this.raw.PUT("/api/v1/checkins/{day}", { params: { path: { day } }, body: checkin }),
    );
  }

  /** Check-ins between two ISO dates (default: the last 14 days), newest first. */
  async listCheckins(range: { from?: string; to?: string } = {}): Promise<Checkin[]> {
    return unwrap(await this.raw.GET("/api/v1/checkins", { params: { query: range } }));
  }

  /** Today's calories and macros; null before onboarding (no profile yet), "paused" while the app
   * hides food numbers (ADR-0021). */
  async getTodayTargets(): Promise<NutritionTargets | "paused" | null> {
    const result = await this.raw.GET("/api/v1/nutrition/targets/today");
    if (result.response.status === 404) {
      return (result.error as { code?: string } | undefined)?.code === "targets_paused" ? "paused" : null;
    }
    return unwrap(result);
  }

  /** This week's periodised training plan; null before onboarding (no profile yet). */
  async getPlannedWeek(): Promise<PlannedWeek | null> {
    const result = await this.raw.GET("/api/v1/planning/week");
    if (result.response.status === 404) return null;
    return unwrap(result);
  }

  /** This week's planned sessions as a calendar file (`.ics`). */
  async exportPlannedWeek(): Promise<Blob> {
    const result = await this.raw.GET("/api/v1/planning/week/export.ics", { parseAs: "blob" });
    return unwrap(result as Result<Blob>);
  }

  /** One planned day of this week as a cycling workout file (`.zwo`); a rest day is refused with
   * the reason `rest_day` (422), a day outside this week with 404. */
  async exportPlannedWorkout(day: string): Promise<Blob> {
    const result = await this.raw.GET("/api/v1/planning/days/{day}/export.zwo", {
      params: { path: { day } },
      parseAs: "blob",
    });
    return unwrap(result as Result<Blob>);
  }

  /** Adult (19–65) D-A-CH micronutrient reference intakes; null before onboarding. */
  async getMicronutrients(): Promise<Micronutrients | null> {
    const result = await this.raw.GET("/api/v1/nutrition/micronutrients");
    if (result.response.status === 404) return null;
    return unwrap(result);
  }

  /** Sync workouts from a device or app (max 500); known (source, external_id) pairs are updated. */
  async importWorkouts(workouts: ImportedWorkout[]): Promise<ImportResult> {
    return unwrap(await this.raw.POST("/api/v1/workouts/import", { body: { workouts } }));
  }

  /** Log a session by hand; `started_at` carries its UTC offset. */
  async logWorkout(workout: WorkoutIn): Promise<Workout> {
    return unwrap(await this.raw.POST("/api/v1/workouts", { body: workout }));
  }

  /** Workouts between two ISO dates (default: the last 28 days, max 366), newest first. */
  async listWorkouts(range: { from?: string; to?: string } = {}): Promise<Workout[]> {
    return unwrap(await this.raw.GET("/api/v1/workouts", { params: { query: range } }));
  }

  /**
   * Correct a workout logged by hand (activity, start, minutes, distance, average heart rate);
   * only the fields sent change and null clears distance or heart rate. A synced workout answers
   * 409 `workout_synced`.
   */
  async editWorkout(id: string, changes: WorkoutEdit): Promise<Workout> {
    return unwrap(
      await this.raw.PATCH("/api/v1/workouts/{workout_id}", {
        params: { path: { workout_id: id } },
        body: changes,
      }),
    );
  }

  /** How a session felt; only the fields sent change, and the load follows a new RPE. */
  async workoutFeedback(id: string, feedback: WorkoutFeedback): Promise<Workout> {
    return unwrap(
      await this.raw.PATCH("/api/v1/workouts/{workout_id}/feedback", {
        params: { path: { workout_id: id } },
        body: feedback,
      }),
    );
  }

  /** Delete a workout; a later sync of the same device record does not bring it back. */
  async deleteWorkout(id: string): Promise<void> {
    const result = await this.raw.DELETE("/api/v1/workouts/{workout_id}", {
      params: { path: { workout_id: id } },
    });
    if (!result.response.ok) unwrap(result);
  }

  /** Log a weight by hand; the newest weight also becomes the profile's weight. */
  async logWeight(weight: WeightIn): Promise<Weight> {
    return unwrap(await this.raw.POST("/api/v1/body/weights", { body: weight }));
  }

  /** Weights (newest first) and their 7-day trend between two ISO dates (default: 90 days). */
  async listWeights(range: { from?: string; to?: string } = {}): Promise<WeightHistory> {
    return unwrap(await this.raw.GET("/api/v1/body/weights", { params: { query: range } }));
  }

  async deleteWeight(id: string): Promise<void> {
    const result = await this.raw.DELETE("/api/v1/body/weights/{weight_id}", {
      params: { path: { weight_id: id } },
    });
    if (!result.response.ok) unwrap(result);
  }

  /** Sync smart-scale weights (max 500); implausible readings are skipped and counted. */
  async importWeights(weights: ImportedWeight[]): Promise<WeightImportResult> {
    return unwrap(await this.raw.POST("/api/v1/body/weights/import", { body: { weights } }));
  }

  /** Send nights from the phone's health store (at most 100, every part of a day together); safe
   * to repeat. They only prefill the check-in. */
  async importNights(source: PhoneHealthStore, nights: RecoveryNight[]): Promise<RecoveryImportResult> {
    return unwrap(await this.raw.POST("/api/v1/recovery/import", { body: { source, nights } }));
  }

  /** Delete the nights a phone's health store brought; saved check-ins stay. */
  async deleteNights(source: PhoneHealthStore): Promise<void> {
    const result = await this.raw.DELETE("/api/v1/recovery/{source}", { params: { path: { source } } });
    if (!result.response.ok) unwrap(result);
  }

  /** Add a food with the nutrients of the portion eaten, now or on an earlier `day`. With an `id`
   * the same request can be sent again after a lost answer: the food is added once. */
  async logMeal(entry: MealEntryIn): Promise<MealEntry> {
    return unwrap(await this.raw.POST("/api/v1/meals/entries", { body: entry }));
  }

  /** One day of the food diary (ISO date; default today) with its totals. */
  async getMealDay(day?: string): Promise<MealDay> {
    return unwrap(
      await this.raw.GET("/api/v1/meals/entries", { params: { query: day ? { day } : {} } }),
    );
  }

  /** The diary of the day before `day` (ISO date), for "same as yesterday". */
  async getMealDayBefore(day: string): Promise<MealDay> {
    return this.getMealDay(new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10));
  }

  /**
   * Add foods of one meal to the same meal of today or `day`, all or none, with the values stored
   * for them; answers the new entries. The same `id` sent again adds nothing twice.
   */
  async copyMeal(copy: MealCopyIn): Promise<MealEntry[]> {
    return unwrap(await this.raw.POST("/api/v1/meals/copies", { body: copy }));
  }

  /** Delete several diary entries together (undo a copied meal); those already gone are fine. */
  async deleteMeals(ids: string[]): Promise<void> {
    const result = await this.raw.DELETE("/api/v1/meals/entries", { params: { query: { id: ids } } });
    if (!result.response.ok) unwrap(result);
  }

  /**
   * Correct a diary entry; only the fields sent change. New grams change the nutrients in
   * proportion; name and nutrients can be sent for a typed-in food only.
   */
  async editMeal(id: string, changes: MealEntryEdit): Promise<MealEntry> {
    return unwrap(
      await this.raw.PATCH("/api/v1/meals/entries/{entry_id}", {
        params: { path: { entry_id: id } },
        body: changes,
      }),
    );
  }

  /** The last different foods of the diary (at most 8), each as it was last added. */
  async recentFoods(): Promise<MealEntry[]> {
    return unwrap(await this.raw.GET("/api/v1/meals/recent"));
  }

  async deleteMeal(id: string): Promise<void> {
    const result = await this.raw.DELETE("/api/v1/meals/entries/{entry_id}", {
      params: { path: { entry_id: id } },
    });
    if (!result.response.ok) unwrap(result);
  }

  /** Calories and macros per day with diary entries, oldest first (default: 28 days). */
  async listDailyTotals(range: { from?: string; to?: string } = {}): Promise<DailyTotals[]> {
    return unwrap(await this.raw.GET("/api/v1/meals/daily", { params: { query: range } }));
  }

  /** Fitness, fatigue and form for the last `days` days (7-366) and this week's ramp. */
  async getTrainingLoad(days = 42): Promise<TrainingLoad> {
    return unwrap(await this.raw.GET("/api/v1/training/load", { params: { query: { days } } }));
  }

  /** Upload a JPEG, PNG or WebP photo (max 10 MB) as the raw body. Passing a client-generated
   * `id` (UUID) lets a retried upload return the already stored photo instead of duplicating it. */
  async uploadPhoto(kind: PhotoKind, image: Blob, id?: string): Promise<Photo> {
    return unwrap(
      await this.raw.POST("/api/v1/photos", {
        params: { query: { kind, ...(id ? { id } : {}) } },
        body: image as unknown as string, // sent as is, not as JSON
        bodySerializer: (body) => body,
        headers: { "Content-Type": image.type || "image/jpeg" },
      }),
    );
  }

  /** Photos between two ISO dates (default: 90 days), newest first. */
  async listPhotos(query: { kind?: PhotoKind; from?: string; to?: string } = {}): Promise<Photo[]> {
    return unwrap(await this.raw.GET("/api/v1/photos", { params: { query } }));
  }

  /** The JPEG of a photo; private, so it is fetched with the session, never by URL. */
  async photoImage(id: string, size: "full" | "thumb" = "thumb"): Promise<Blob> {
    const result = await this.raw.GET("/api/v1/photos/{photo_id}/image", {
      params: { path: { photo_id: id }, query: { size } },
      parseAs: "blob",
    });
    return unwrap(result as Result<Blob>);
  }

  async deletePhoto(id: string): Promise<void> {
    const result = await this.raw.DELETE("/api/v1/photos/{photo_id}", {
      params: { path: { photo_id: id } },
    });
    if (!result.response.ok) unwrap(result);
  }

  /** Whether this server recognises food on meal photos, and who receives the photos. */
  async recognitionStatus(): Promise<RecognitionStatus> {
    return unwrap(await this.raw.GET("/api/v1/food-recognition/status"));
  }

  /** The dish and foods on a meal photo, as estimates to check (needs the `food_photos_ai`
   * consent). Can take up to a minute on a local model; `signal` cancels the wait. */
  async recognisePhoto(id: string, signal?: AbortSignal): Promise<Recognition> {
    return unwrap(
      await this.raw.POST("/api/v1/photos/{photo_id}/recognition", {
        params: { path: { photo_id: id } },
        ...(signal ? { signal } : {}),
      }),
    );
  }

  /** Import a FIT activity file from a watch (max 10 MB) as the raw body. */
  async uploadFit(file: Blob): Promise<ImportResult> {
    return unwrap(
      await this.raw.POST("/api/v1/workouts/fit", {
        body: file as unknown as string, // sent as is, not as JSON
        bodySerializer: (body) => body,
        headers: { "Content-Type": "application/octet-stream" },
      }),
    );
  }

  /** Where workouts come from, latest first. */
  async workoutSources(): Promise<WorkoutSourceSummary[]> {
    return unwrap(await this.raw.GET("/api/v1/workouts/sources"));
  }

  /** Where weights come from, latest first. */
  async weightSources(): Promise<WeightSourceSummary[]> {
    return unwrap(await this.raw.GET("/api/v1/body/weights/sources"));
  }

  /** Accounts that can be connected directly: status, last sync, data kinds and import choices. */
  async integrations(): Promise<ProviderStatus[]> {
    return unwrap(await this.raw.GET("/api/v1/integrations"));
  }

  /** The provider's sign-in page to send the browser to. `recovery`: the athlete chose sleep and
   * recovery for an account not connected yet (a connected one keeps its own choice). */
  async connectIntegration(provider: IntegrationProvider, recovery = false): Promise<string> {
    const result = unwrap(
      await this.raw.POST("/api/v1/integrations/{provider}/connect", {
        params: { path: { provider } },
        body: { recovery },
      }),
    );
    return result.authorize_url;
  }

  /** Finish connecting with what the provider sent back to the callback page; runs the first sync. */
  async finishIntegration(provider: IntegrationProvider, code: string, state: string): Promise<SyncResult> {
    return unwrap(
      await this.raw.POST("/api/v1/integrations/{provider}/callback", {
        params: { path: { provider } },
        body: { code, state },
      }),
    );
  }

  /** Bring in new data; at most once every 10 minutes (else `synced` is false). */
  async syncIntegration(provider: IntegrationProvider): Promise<SyncResult> {
    return unwrap(
      await this.raw.POST("/api/v1/integrations/{provider}/sync", { params: { path: { provider } } }),
    );
  }

  /** Choose what the next syncs bring in (an empty list pauses the account). */
  async setIntegrationImports(provider: IntegrationProvider, imports: DataKind[]): Promise<ProviderStatus> {
    return unwrap(
      await this.raw.PUT("/api/v1/integrations/{provider}/imports", {
        params: { path: { provider } },
        body: { imports },
      }),
    );
  }

  /** Recent syncs of an account, newest first: counts and error codes only. */
  async integrationRuns(provider: IntegrationProvider): Promise<SyncRun[]> {
    return unwrap(await this.raw.GET("/api/v1/integrations/{provider}/runs", { params: { path: { provider } } }));
  }

  /** Disconnect; data already brought in stays. */
  async disconnectIntegration(provider: IntegrationProvider): Promise<void> {
    const result = await this.raw.DELETE("/api/v1/integrations/{provider}", { params: { path: { provider } } });
    if (!result.response.ok) unwrap(result);
  }

  /** Everything stored about the account as one JSON file (photos as metadata only). */
  async exportData(): Promise<Blob> {
    const result = await this.raw.GET("/api/v1/privacy/export", { parseAs: "blob" });
    return unwrap(result as Result<Blob>);
  }

  /** The same export with every photo at its original size as one ZIP file (`data.json` and
   * `photos/<kind>/<id>.jpg`); at most 3 an hour, then `too_many_attempts` (429). */
  async exportArchive(): Promise<Blob> {
    const result = await this.raw.GET("/api/v1/privacy/export.zip", { parseAs: "blob" });
    return unwrap(result as Result<Blob>);
  }

  /** Prepares the ZIP export for the browser to save straight to disk: returns the address to open
   * at once, which works a single time within 30 seconds. The right to it is an httpOnly cookie,
   * never part of the address. Fails like `exportArchive`, before any download starts. */
  async exportDownload(): Promise<string> {
    const result = await this.raw.POST("/api/v1/privacy/export/ticket", WITH_COOKIE);
    if (!result.response.ok) unwrap(result);
    return `${this.options.baseUrl.replace(/\/+$/, "")}/api/v1/privacy/export/download`;
  }

  /** Every consent and who receives the AI coach's task context. */
  async getConsents(): Promise<Consents> {
    return unwrap(await this.raw.GET("/api/v1/privacy/consents"));
  }

  /** Give or withdraw consent for one purpose. Without the health-data consent every call that
   * processes health data is refused with `ConsentRequiredError` (purpose `health_data`). */
  async setConsent(purpose: ConsentPurpose, granted: boolean): Promise<Consent> {
    return unwrap(
      await this.raw.PUT("/api/v1/privacy/consents/{purpose}", {
        params: { path: { purpose } },
        body: granted ? { granted, version: CONSENT_TEXT_VERSIONS[purpose] } : { granted },
      }),
    );
  }

  /** Delete the account and all its data for good; a wrong password fails with
   * `invalid_password` (403). Clears the stored tokens on success. */
  async deleteAccount(password: string): Promise<void> {
    const result = await this.raw.POST("/api/v1/account/delete", { body: { password }, ...WITH_COOKIE });
    if (!result.response.ok) unwrap(result);
    await this.forgetSession();
  }

  /**
   * Ask the coach. With an `id` (a UUID the caller chooses) the same message can be sent again
   * after a failure without appearing twice: an answered one gives its answer.
   */
  async chat(message: string, id?: string): Promise<ChatReply> {
    return unwrap(await this.raw.POST("/api/v1/coach/chat", { body: id ? { message, id } : { message } }));
  }

  /** A page of the stored conversation, newest last; `before` a turn's id gives older ones. */
  async coachConversation(page: { limit?: number; before?: string } = {}): Promise<Conversation> {
    return unwrap(await this.raw.GET("/api/v1/coach/conversation", { params: { query: page } }));
  }

  /** The user says the red flag they were shown is dealt with; answers the next one in force. One
   * raised after it stays in force. */
  async releaseRedFlag(shown: RedFlag): Promise<RedFlag | null> {
    const released = await this.raw.POST("/api/v1/coach/turns/{turn_id}/release", {
      params: { path: { turn_id: shown.turn_id } },
      body: { safety_category: shown.safety_category },
    });
    return unwrap(released).flag;
  }

  /** Delete the whole conversation; needs no consent. */
  async clearCoachConversation(): Promise<void> {
    const result = await this.raw.DELETE("/api/v1/coach/conversation");
    if (!result.response.ok) unwrap(result);
  }

  /** Adds the bearer token and, on a 401, refreshes once and retries the request. */
  private authMiddleware(): Middleware {
    return {
      onRequest: async ({ request, schemaPath }) => {
        if (AUTH_FREE.includes(schemaPath)) return request;
        const access = await this.currentAccessToken();
        if (access) request.headers.set("Authorization", `Bearer ${access}`);
        this.retryCopies.set(request, request.clone());
        return request;
      },
      onResponse: async ({ request, response, schemaPath }) => {
        if (response.status !== 401 || AUTH_FREE.includes(schemaPath)) return response;
        const copy = this.retryCopies.get(request);
        this.retryCopies.delete(request);
        const outcome = await this.refreshOnce();
        if (outcome === "expired") this.options.onSessionExpired?.();
        if (outcome !== "refreshed" || !copy) return response;
        copy.headers.set("Authorization", `Bearer ${(await this.currentAccessToken()) ?? ""}`);
        // Sent directly, not through this middleware: a second 401 is returned, never looped.
        return this.send(copy);
      },
    };
  }

  private async currentAccessToken(): Promise<string | null> {
    if (this.options.transport === "cookie") return this.accessToken;
    return (await this.options.tokens.get())?.access_token ?? null;
  }

  private async forgetSession(): Promise<void> {
    if (this.options.transport === "cookie") this.accessToken = null;
    else await this.options.tokens.set(null);
  }

  /** Parallel 401s share one refresh call. */
  private refreshOnce(): Promise<RefreshOutcome> {
    const session = this.options.transport === "cookie" ? this : this.options.tokens;
    let running = refreshes.get(session);
    if (!running) {
      running = this.refresh().finally(() => refreshes.delete(session));
      refreshes.set(session, running);
    }
    return running;
  }

  /**
   * Only a rejected refresh token ends the session. Network errors, rate limits and server
   * errors keep the tokens, so a short outage never logs the user out.
   */
  private refresh(): Promise<RefreshOutcome> {
    const options = this.options;
    return options.transport === "cookie"
      ? oneTabAtATime(() => this.refreshCookie())
      : this.refreshBearer(options.tokens);
  }

  private async refreshBearer(store: TokenStore): Promise<RefreshOutcome> {
    const tokens = await store.get();
    if (!tokens) return "expired";
    let result;
    try {
      result = await this.raw.POST("/api/v1/auth/refresh", {
        body: { refresh_token: tokens.refresh_token },
      });
    } catch {
      return "unavailable";
    }
    // Logged out (or in again) meanwhile: the store belongs to that now. Unreadable is no logout.
    const current = await store.get().catch(() => tokens);
    if (current?.refresh_token !== tokens.refresh_token) {
      if (result.data) {
        const body = { refresh_token: result.data.refresh_token };
        void this.raw.POST("/api/v1/auth/logout", { body }).catch(() => undefined); // best effort
      }
      return "unavailable";
    }
    if (result.data) {
      await store.set(result.data);
      return "refreshed";
    }
    if (result.response.status === 400 || result.response.status === 401) {
      await store.set(null);
      return "expired";
    }
    return "unavailable";
  }

  /** `refresh` for the web app: the browser sends the httpOnly cookie, the page never sees it. */
  private async refreshCookie(): Promise<RefreshOutcome> {
    let result;
    try {
      result = await this.raw.POST("/api/v1/auth/web/session/refresh", WITH_COOKIE);
    } catch {
      return "unavailable";
    }
    if (result.data) {
      this.accessToken = result.data.access_token;
      return "refreshed";
    }
    // Only 401 means the session is gone; a 403 (e.g. origin_not_allowed, a misconfigured
    // deployment) or a server error is no reason to log the user out.
    if (result.response.status === 401) {
      this.accessToken = null;
      return "expired";
    }
    return "unavailable";
  }
}

interface Result<T> {
  data?: T;
  error?: unknown;
  response: Response;
}

/** Shown when the server has no such endpoint at all (its 404 carries no problem code): the
 * app is newer than the server that runs. */
export const SERVER_OUTDATED =
  "This needs a newer server. Restart the API with the latest code (docs/running.md, \"Update after git pull\").";

function unwrap<T>(result: Result<T>): T {
  if (result.data !== undefined) return result.data;
  const problem = (result.error ?? {}) as {
    code?: string;
    detail?: string;
    purpose?: string;
    retry_after?: unknown;
    reason?: unknown;
  };
  if (result.response.status === 404 && !problem.code) {
    throw new ApiError(404, "server_outdated", SERVER_OUTDATED);
  }
  if (result.response.status === 403 && problem.code === "consent_required" && typeof problem.purpose === "string") {
    throw new ConsentRequiredError(problem.detail ?? "Consent required", problem.purpose);
  }
  throw new ApiError(
    result.response.status,
    problem.code ?? "unknown",
    problem.detail ?? `Request failed with ${result.response.status}`,
    typeof problem.purpose === "string" ? problem.purpose : undefined,
    typeof problem.retry_after === "number" ? problem.retry_after : undefined,
    typeof problem.reason === "string" ? problem.reason : undefined,
  );
}
