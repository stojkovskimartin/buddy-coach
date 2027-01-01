/**
 * Session state for the mobile app: the API client, whether the user is logged in, and actions.
 * Screens get everything through `useSession()`; tests inject the client, the token store and
 * the startup check.
 */
import {
  ApiError,
  NetworkError,
  BuddyClient,
  type AuthStep,
  type ChatReply,
  type Conversation,
  type RedFlag,
  type Checkin,
  type Consent,
  type ConsentPurpose,
  type Recognition,
  type RecognitionStatus,
  type Consents,
  type CheckinIn,
  type DailyTotals,
  type DataKind,
  type Goal,
  type GoalIn,
  type ImportedWeight,
  type ImportedWorkout,
  type ImportResult,
  type DeviceValues,
  type PhoneHealthStore,
  type RecoveryImportResult,
  type RecoveryNight,
  type IntegrationProvider,
  type MailLocale,
  type MealCopyIn,
  type MealDay,
  type Micronutrients,
  type MealEntry,
  type MealEntryEdit,
  type MealEntryIn,
  type MfaMethod,
  type MfaStatus,
  type NutritionTargets,
  type Photo,
  type PlannedWeek,
  type PhotoKind,
  type Profile,
  type ProfileIn,
  type ProfileUpdate,
  type ProviderStatus,
  type Session,
  type SyncResult,
  type SyncRun,
  type TokenStore,
  type TotpSetup,
  type TrainingLoad,
  type User,
  type Weight,
  type WeightHistory,
  type WeightImportResult,
  type WeightIn,
  type WeightSourceSummary,
  type Workout,
  type WorkoutEdit,
  type WorkoutFeedback,
  type WorkoutIn,
  type WorkoutSourceSummary,
  watchHealthConsent,
} from "@buddy/api-client";
import { REFUSAL_DE, REFUSAL_MK, setAthleteZone } from "@buddy/shared";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { AppState } from "react-native";

import { endBackground, forgetConnection } from "../health/sync";
import { LocalizedError, currentLocale, type Locale } from "../i18n";
import { MESSAGES, type Messages } from "../i18n/messages";
import { cleanupStaleExports } from "./exportFile";
import { forgetReminders } from "./reminders";
import { phoneTokenStore, restoreSession } from "./tokenStore";

/** The API calls the screens use (a subset of BuddyClient, easy to fake in tests). */
export interface CoachApi {
  recognitionStatus(): Promise<RecognitionStatus>;
  recognisePhoto(id: string, signal?: AbortSignal): Promise<Recognition>;
  register(email: string, password: string, healthDataConsent: boolean, locale?: MailLocale): Promise<unknown>;
  login(email: string, password: string): Promise<AuthStep>;
  completeMfa(mfaToken: string, method: MfaMethod, code: string): Promise<void>;
  verify(email: string, code: string, password: string): Promise<void>;
  resendVerification(email: string, locale?: MailLocale): Promise<void>;
  forgotPassword(email: string, locale?: MailLocale): Promise<void>;
  resetPassword(email: string, code: string, newPassword: string): Promise<AuthStep>;
  resetPasswordMfa(mfaToken: string, method: MfaMethod, code: string): Promise<void>;
  mfaStatus(): Promise<MfaStatus>;
  me(): Promise<User>;
  requestEmailChange(email: string, password: string, code?: string): Promise<void>;
  confirmEmailChange(code: string): Promise<void>;
  startTotp(password: string): Promise<TotpSetup>;
  confirmTotp(code: string): Promise<string[]>;
  disableTotp(password: string, code: string): Promise<void>;
  renewRecoveryCodes(password: string, code: string): Promise<string[]>;
  startMfaRecovery(mfaToken: string): Promise<string>;
  cancelMfaRecovery(): Promise<void>;
  setBackupEmail(email: string, password: string, code?: string): Promise<void>;
  verifyBackupEmail(code: string): Promise<void>;
  removeBackupEmail(password: string, code?: string): Promise<void>;
  listSessions(): Promise<Session[]>;
  revokeSession(id: string): Promise<void>;
  revokeOtherSessions(): Promise<void>;
  logout(): Promise<void>;
  getProfile(): Promise<Profile | null>;
  saveProfile(profile: ProfileIn): Promise<Profile>;
  updateProfile(changes: ProfileUpdate): Promise<Profile | null>;
  listGoals(status?: Goal["status"]): Promise<Goal[]>;
  createGoal(goal: GoalIn): Promise<Goal>;
  updateGoalStatus(id: string, status: Goal["status"]): Promise<Goal>;
  chat(message: string, id?: string): Promise<ChatReply>;
  coachConversation(page?: { limit?: number; before?: string }): Promise<Conversation>;
  clearCoachConversation(): Promise<void>;
  releaseRedFlag(shown: RedFlag): Promise<RedFlag | null>;
  getTodayCheckin(): Promise<Checkin | null>;
  getTodayTargets(): Promise<NutritionTargets | "paused" | null>;
  getPlannedWeek(): Promise<PlannedWeek | null>;
  exportPlannedWeek(): Promise<Blob>;
  exportPlannedWorkout(day: string): Promise<Blob>;
  getMicronutrients(): Promise<Micronutrients | null>;
  logWeight(weight: WeightIn): Promise<Weight>;
  listWeights(range?: { from?: string; to?: string }): Promise<WeightHistory>;
  deleteWeight(id: string): Promise<void>;
  saveTodayCheckin(checkin: CheckinIn): Promise<Checkin>;
  saveCheckin(day: string, checkin: CheckinIn): Promise<Checkin>;
  importWorkouts(workouts: ImportedWorkout[]): Promise<ImportResult>;
  importWeights(weights: ImportedWeight[]): Promise<WeightImportResult>;
  importNights(source: PhoneHealthStore, nights: RecoveryNight[]): Promise<RecoveryImportResult>;
  deleteNights(source: PhoneHealthStore): Promise<void>;
  deviceValues(day?: string): Promise<DeviceValues>;
  getMealDay(day?: string): Promise<MealDay>;
  logMeal(entry: MealEntryIn): Promise<MealEntry>;
  getMealDayBefore(day: string): Promise<MealDay>;
  copyMeal(copy: MealCopyIn): Promise<MealEntry[]>;
  deleteMeals(ids: string[]): Promise<void>;
  editMeal(id: string, changes: MealEntryEdit): Promise<MealEntry>;
  recentFoods(): Promise<MealEntry[]>;
  deleteMeal(id: string): Promise<void>;
  listDailyTotals(range?: { from?: string; to?: string }): Promise<DailyTotals[]>;
  getTrainingLoad(days?: number): Promise<TrainingLoad>;
  listWorkouts(range?: { from?: string; to?: string }): Promise<Workout[]>;
  logWorkout(workout: WorkoutIn): Promise<Workout>;
  editWorkout(id: string, changes: WorkoutEdit): Promise<Workout>;
  workoutFeedback(id: string, feedback: WorkoutFeedback): Promise<Workout>;
  deleteWorkout(id: string): Promise<void>;
  listCheckins(range?: { from?: string; to?: string }): Promise<Checkin[]>;
  uploadPhoto(kind: PhotoKind, image: Blob, id?: string): Promise<Photo>;
  listPhotos(query?: { kind?: PhotoKind; from?: string; to?: string }): Promise<Photo[]>;
  photoImage(id: string, size?: "full" | "thumb"): Promise<Blob>;
  deletePhoto(id: string): Promise<void>;
  workoutSources(): Promise<WorkoutSourceSummary[]>;
  weightSources(): Promise<WeightSourceSummary[]>;
  integrations(): Promise<ProviderStatus[]>;
  syncIntegration(provider: IntegrationProvider): Promise<SyncResult>;
  disconnectIntegration(provider: IntegrationProvider): Promise<void>;
  setIntegrationImports(provider: IntegrationProvider, imports: DataKind[]): Promise<ProviderStatus>;
  integrationRuns(provider: IntegrationProvider): Promise<SyncRun[]>;
  getConsents(): Promise<Consents>;
  setConsent(purpose: ConsentPurpose, granted: boolean): Promise<Consent>;
  exportArchive(): Promise<Blob>;
  deleteAccount(password: string): Promise<void>;
}

/** "loading" while the stored session is checked on start. */
export type SessionStatus = "loading" | "loggedIn" | "loggedOut";

export type CreateApi = (
  tokens: TokenStore,
  onSessionExpired: () => void,
  fetchImpl?: typeof fetch,
) => CoachApi;

interface SessionValue {
  api: CoachApi;
  status: SessionStatus;
  /** True after the server ended the session (refresh token expired or revoked). */
  expired: boolean;
  /** Log in; with two-step login the answer is `mfa_required` and `completeMfa` finishes it. */
  login(email: string, password: string): Promise<AuthStep>;
  /** The second step of a login (a code from the app or a recovery code). */
  completeMfa(mfaToken: string, method: MfaMethod, code: string): Promise<void>;
  /** Start a sign-up; the e-mailed code then goes to `verify`. */
  register(email: string, password: string, healthDataConsent: boolean, locale: MailLocale): Promise<void>;
  /** Confirm the address with the e-mailed code and the sign-up password, and log in. */
  verify(email: string, code: string, password: string): Promise<void>;
  /** End the session; `notice` explains why on the login screen. */
  logout(notice?: SessionNotice): Promise<void>;
  /** Delete the account for good with the password; a wrong one fails and keeps the session.
   * On success the stored tokens are gone and the login screen says the account was deleted. */
  deleteAccount(password: string): Promise<void>;
  /** Why the last session ended, when the user should know (two-step login changed). */
  notice: SessionNotice | null;
  /** False after a call was refused for want of the health-data consent (403
   * `consent_required`): the consent screen takes over until it is given. */
  healthConsent: boolean | null;
  /** Changes when the consent is given again, so the tabs remount and load again. */
  consentEpoch: number;
  /** Record that the health-data consent was given or withdrawn in the app. */
  healthConsentChanged(granted: boolean): void;
}

/** Shown on the login screen after the session ended for a reason the user should know. */
export type SessionNotice = "accountDeleted" | "deleteFailed" | "mfaChanged";

const SessionContext = createContext<SessionValue | null>(null);

const DEV_API_BASE_URL = "http://localhost:8000";

/**
 * The API base URL from EXPO_PUBLIC_API_BASE_URL. Development falls back to localhost; release
 * builds must use https, so tokens never travel in clear text.
 */
export function apiBaseUrl(
  configured: string | undefined = process.env.EXPO_PUBLIC_API_BASE_URL,
  dev: boolean = __DEV__,
): string {
  const url = configured?.trim() || (dev ? DEV_API_BASE_URL : "");
  if (!dev && !url.startsWith("https://")) {
    throw new Error("EXPO_PUBLIC_API_BASE_URL must be an https:// URL in release builds.");
  }
  return url;
}

/**
 * The web app's address, for pages the phone links to (the privacy notice, the web export):
 * EXPO_PUBLIC_WEB_URL, else the API's address, because in production the web app and the API
 * share one domain (infra/production/Caddyfile). Release builds must use https.
 */
export function webBaseUrl(
  configured: string | undefined = process.env.EXPO_PUBLIC_WEB_URL,
  dev: boolean = __DEV__,
): string {
  const url = (configured?.trim() || apiBaseUrl(undefined, dev)).replace(/\/+$/, "");
  if (!dev && !url.startsWith("https://")) {
    throw new Error("EXPO_PUBLIC_WEB_URL must be an https:// URL in release builds.");
  }
  return url;
}

/** The real client. Both addresses are checked here, on start, so a bad release configuration
 * fails at once rather than on the first link to the web app. */
export const createDefaultApi: CreateApi = (tokens, onSessionExpired, fetchImpl) => {
  const baseUrl = apiBaseUrl();
  webBaseUrl();
  if (__DEV__ && !process.env.EXPO_PUBLIC_WEB_URL?.trim()) {
    console.warn("EXPO_PUBLIC_WEB_URL is not set: links to the web app use the API's address.");
  }
  return new BuddyClient({ baseUrl, tokens, onSessionExpired, fetch: fetchImpl });
};

export function SessionProvider({
  children,
  createApi = createDefaultApi,
  tokens: tokenStore,
  restore = restoreSession,
}: {
  children: ReactNode;
  createApi?: CreateApi;
  tokens?: TokenStore;
  restore?: () => Promise<boolean>;
}) {
  const [status, setStatus] = useState<SessionStatus>("loading");
  const [expired, setExpired] = useState(false);
  const [notice, setNotice] = useState<SessionNotice | null>(null);
  const tokens = useMemo(() => tokenStore ?? phoneTokenStore(), [tokenStore]);
  const [healthConsent, setHealthConsent] = useState<boolean | null>(null);
  const [consentEpoch, setConsentEpoch] = useState(0);
  const client = useMemo(
    () =>
      watchHealthConsent(
        createApi(tokens, () => {
          setExpired(true);
          setNotice(null); // the login screen says the session expired, not an older reason
          setStatus("loggedOut");
        }),
        () => setHealthConsent(false),
      ),
    [createApi, tokens],
  );
  useEffect(() => {
    void cleanupStaleExports().catch(() => undefined);
  }, []);
  useEffect(() => {
    if (status !== "loggedIn") setHealthConsent(null); // never carry a refusal to another account
    if (status === "loggedOut") {
      setAthleteZone(null);
      void forgetConnection().catch(() => undefined);
      void forgetReminders().catch(() => undefined);
      void cleanupStaleExports().catch(() => undefined);
    }
  }, [status]);
  useEffect(() => {
    if (healthConsent !== false) return;
    void endBackground().catch(() => undefined);
    void forgetReminders().catch(() => undefined); // there is nothing to check in to
  }, [healthConsent]);
  const healthConsentChanged = useCallback(
    (granted: boolean) => {
      if (granted && healthConsent === false) setConsentEpoch((epoch) => epoch + 1); // retry what was refused
      setHealthConsent(granted);
    },
    [healthConsent],
  );

  useEffect(() => {
    let active = true;
    const check = () =>
      restore()
        .then((stored) => active && setStatus(stored ? "loggedIn" : "loggedOut"))
        .catch(() => active && setStatus("loggedOut"));
    if (AppState.currentState !== "background") {
      void check();
      return () => {
        active = false;
      };
    }
    // An iPhone started the closed app for a health sync (ADR-0030), maybe while locked: the tokens
    // are unreadable then, which is no logout. The screens wait until somebody opens the app.
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active") return;
      subscription.remove();
      void check();
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, [restore]);

  const login = useCallback(
    async (email: string, password: string) => {
      const step = await client.login(email, password);
      if (step.status === "ok") {
        setExpired(false);
        setNotice(null);
        setStatus("loggedIn");
      }
      return step;
    },
    [client],
  );
  const completeMfa = useCallback(
    async (mfaToken: string, method: MfaMethod, code: string) => {
      await client.completeMfa(mfaToken, method, code);
      setExpired(false);
      setNotice(null);
      setStatus("loggedIn");
    },
    [client],
  );
  const register = useCallback(
    async (email: string, password: string, healthDataConsent: boolean, locale: MailLocale) => {
      await client.register(email, password, healthDataConsent, locale);
    },
    [client],
  );
  const verify = useCallback(
    async (email: string, code: string, password: string) => {
      await client.verify(email, code, password);
      setExpired(false);
      setNotice(null);
      setStatus("loggedIn");
    },
    [client],
  );
  const logout = useCallback(
    async (reason?: SessionNotice) => {
      try {
        await client.logout();
      } catch {
        // The server could not revoke the token; still make sure nothing stays on the device.
        await tokens.set(null).catch(() => undefined);
      } finally {
        setExpired(false);
        setNotice(reason ?? null);
        setStatus("loggedOut");
      }
    },
    [client, tokens],
  );
  const deleteAccount = useCallback(
    async (password: string) => {
      await client.deleteAccount(password); // a wrong password throws here: the session stays
      // The client cleared the tokens already; make sure nothing stays in secure storage.
      await tokens.set(null).catch(() => undefined);
      setExpired(false);
      setNotice("accountDeleted");
      setStatus("loggedOut");
    },
    [client, tokens],
  );

  const value = useMemo(
    () => ({
      api: client,
      status,
      expired,
      notice,
      login,
      completeMfa,
      register,
      verify,
      logout,
      deleteAccount,
      healthConsent,
      consentEpoch,
      healthConsentChanged,
    }),
    [
      client,
      status,
      expired,
      notice,
      login,
      completeMfa,
      register,
      verify,
      logout,
      deleteAccount,
      healthConsent,
      consentEpoch,
      healthConsentChanged,
    ],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used inside <SessionProvider>");
  return value;
}

type ErrorCode = keyof Messages["errors"];

/** Server codes that mean the same to the user as one of the translated codes. */
const SAME_AS: Record<string, ErrorCode> = { invalid_request: "validation_failed" };
const REFUSALS: Record<Exclude<Locale, "en">, Readonly<Record<string, string>>> = {
  de: REFUSAL_DE,
  mk: REFUSAL_MK,
};

/**
 * The text to show for a failure. English shows the server's own message. Other languages
 * translate by the problem's code and never show the English text. A limit says how long to wait.
 */
export function errorMessage(error: unknown, locale: Locale = currentLocale()): string {
  const errors = MESSAGES[locale].errors;
  if (error instanceof LocalizedError) return error.message;
  if (error instanceof NetworkError) return errors.network;
  if (error instanceof TypeError) return errors.unknown; // a mistake in the code: never its text
  if (error instanceof ApiError && error.code === "too_many_attempts" && error.retryAfter) {
    return MESSAGES[locale].tooManyAttempts(error.retryAfter);
  }
  if (locale === "en") return error instanceof Error ? error.message : errors.unknown;
  if (error instanceof ApiError) {
    const refusals = REFUSALS[locale];
    if (error.reason && Object.hasOwn(refusals, error.reason)) return refusals[error.reason]!;
    const code = SAME_AS[error.code] ?? error.code;
    return Object.hasOwn(errors, code) && errors[code as ErrorCode] ? errors[code as ErrorCode] : errors.unknown;
  }
  return errors.unknown;
}
