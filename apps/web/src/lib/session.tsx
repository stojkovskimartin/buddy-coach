/**
 * Session state for the web app: the API client, whether the user is logged in, and actions.
 * Components get everything through `useSession()`, so tests can inject a fake client.
 */
import {
  BuddyClient,
  type AuthStep,
  type ChatReply,
  type Checkin,
  type Consent,
  type ConsentPurpose,
  type Consents,
  type Conversation,
  type DailyTotals,
  type DataKind,
  type DeviceValues,
  type CheckinIn,
  type Goal,
  type GoalIn,
  type GoalUpdate,
  type ImportResult,
  type IntegrationProvider,
  type MailLocale,
  type MealCopyIn,
  type MealDay,
  type MfaMethod,
  type MfaStatus,
  type MealEntry,
  type MealEntryEdit,
  type MealEntryIn,
  type Micronutrients,
  type NutritionTargets,
  type Photo,
  type PlannedWeek,
  type PhotoKind,
  type Profile,
  type ProfileIn,
  type ProfileUpdate,
  type ProviderStatus,
  type Recognition,
  type Session,
  type SessionRestore,
  type RecognitionStatus,
  type RedFlag,
  type SyncResult,
  type SyncRun,
  type TotpSetup,
  type TrainingLoad,
  type User,
  type Weight,
  type WeightSourceSummary,
  type WorkoutSourceSummary,
  type WeightHistory,
  type WeightIn,
  type Workout,
  type WorkoutEdit,
  type WorkoutFeedback,
  type WorkoutIn,
  watchHealthConsent,
} from "@buddy/api-client";
import { setAthleteZone } from "@buddy/shared";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

/** The API calls the screens use (a subset of BuddyClient, easy to fake in tests). */
export interface CoachApi {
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
  /** Whether the browser has a session (a silent refresh with the httpOnly cookie). */
  restoreSession(): Promise<SessionRestore>;
  /** Drop the in-memory access token (another tab logged out). */
  forgetAccessToken(): void;
  logout(): Promise<void>;
  getProfile(): Promise<Profile | null>;
  saveProfile(profile: ProfileIn): Promise<Profile>;
  updateProfile(changes: ProfileUpdate): Promise<Profile | null>;
  listGoals(status?: Goal["status"]): Promise<Goal[]>;
  createGoal(goal: GoalIn): Promise<Goal>;
  updateGoalStatus(id: string, status: Goal["status"]): Promise<Goal>;
  updateGoal(id: string, changes: GoalUpdate): Promise<Goal>;
  chat(message: string, id?: string): Promise<ChatReply>;
  coachConversation(page?: { limit?: number; before?: string }): Promise<Conversation>;
  releaseRedFlag(shown: RedFlag): Promise<RedFlag | null>;
  clearCoachConversation(): Promise<void>;
  getTodayCheckin(): Promise<Checkin | null>;
  deviceValues(day?: string): Promise<DeviceValues>;
  getTodayTargets(): Promise<NutritionTargets | "paused" | null>;
  getPlannedWeek(): Promise<PlannedWeek | null>;
  exportPlannedWeek(): Promise<Blob>;
  exportPlannedWorkout(day: string): Promise<Blob>;
  getMicronutrients(): Promise<Micronutrients | null>;
  logWeight(weight: WeightIn): Promise<Weight>;
  listWeights(range?: { from?: string; to?: string }): Promise<WeightHistory>;
  deleteWeight(id: string): Promise<void>;
  logMeal(entry: MealEntryIn): Promise<MealEntry>;
  getMealDayBefore(day: string): Promise<MealDay>;
  copyMeal(copy: MealCopyIn): Promise<MealEntry[]>;
  deleteMeals(ids: string[]): Promise<void>;
  getMealDay(day?: string): Promise<MealDay>;
  editMeal(id: string, changes: MealEntryEdit): Promise<MealEntry>;
  recentFoods(): Promise<MealEntry[]>;
  deleteMeal(id: string): Promise<void>;
  listDailyTotals(range?: { from?: string; to?: string }): Promise<DailyTotals[]>;
  getTrainingLoad(days?: number): Promise<TrainingLoad>;
  logWorkout(workout: WorkoutIn): Promise<Workout>;
  listWorkouts(range?: { from?: string; to?: string }): Promise<Workout[]>;
  workoutFeedback(id: string, feedback: WorkoutFeedback): Promise<Workout>;
  editWorkout(id: string, changes: WorkoutEdit): Promise<Workout>;
  deleteWorkout(id: string): Promise<void>;
  listCheckins(range?: { from?: string; to?: string }): Promise<Checkin[]>;
  uploadPhoto(kind: PhotoKind, image: Blob): Promise<Photo>;
  listPhotos(query?: { kind?: PhotoKind; from?: string; to?: string }): Promise<Photo[]>;
  photoImage(id: string, size?: "full" | "thumb"): Promise<Blob>;
  deletePhoto(id: string): Promise<void>;
  recognitionStatus(): Promise<RecognitionStatus>;
  recognisePhoto(id: string, signal?: AbortSignal): Promise<Recognition>;
  uploadFit(file: Blob): Promise<ImportResult>;
  workoutSources(): Promise<WorkoutSourceSummary[]>;
  weightSources(): Promise<WeightSourceSummary[]>;
  integrations(): Promise<ProviderStatus[]>;
  connectIntegration(provider: IntegrationProvider, recovery?: boolean): Promise<string>;
  finishIntegration(provider: IntegrationProvider, code: string, state: string): Promise<SyncResult>;
  syncIntegration(provider: IntegrationProvider): Promise<SyncResult>;
  disconnectIntegration(provider: IntegrationProvider): Promise<void>;
  setIntegrationImports(provider: IntegrationProvider, imports: DataKind[]): Promise<ProviderStatus>;
  integrationRuns(provider: IntegrationProvider): Promise<SyncRun[]>;
  saveTodayCheckin(checkin: CheckinIn): Promise<Checkin>;
  saveCheckin(day: string, checkin: CheckinIn): Promise<Checkin>;
  exportDownload(): Promise<string>;
  deleteAccount(password: string): Promise<void>;
  getConsents(): Promise<Consents>;
  setConsent(purpose: ConsentPurpose, granted: boolean): Promise<Consent>;
}

/** Where tokens were kept before sessions moved to an httpOnly cookie (ADR-0014); removed on load. */
const LEGACY_TOKENS_KEY = "buddy-coach.tokens";

/** Tells the other tabs of this browser that the session ended (logout, account deleted). */
const SESSION_CHANNEL = "buddy-coach-session";

/** Non-sensitive tab flag set on logout so Back + reload of /login starts afresh. */
const LEAVING_KEY = "buddy-leaving";

function readLeaving(): boolean {
  try {
    return window.sessionStorage.getItem(LEAVING_KEY) === "1";
  } catch {
    return false;
  }
}

function writeLeaving(value: boolean): void {
  try {
    if (value) window.sessionStorage.setItem(LEAVING_KEY, "1");
    else window.sessionStorage.removeItem(LEAVING_KEY);
  } catch {
    // Storage blocked: the in-memory flag still protects this page load.
  }
}

function announceLogout(): void {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(SESSION_CHANNEL);
  channel.postMessage("logout");
  channel.close();
}

/** Device choices (language, theme) that are not account data and stay after a deletion. */
const DEVICE_KEYS = new Set(["buddy-locale", "buddy-theme"]);

/** Remove the account data this app keeps on the device (its keys start with "buddy"); the
 * language and theme of the device stay. */
export function clearAppStorage(storage: Storage = window.localStorage): void {
  try {
    const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i));
    for (const key of keys) if (key?.startsWith("buddy") && !DEVICE_KEYS.has(key)) storage.removeItem(key);
  } catch {
    // Storage blocked: there is nothing stored to remove.
  }
}

/** Shown on the login page after the session ended for a reason the user should know. */
export type SessionNotice = "accountDeleted" | "mfaChanged" | "sessionExpired";

interface SessionValue {
  api: CoachApi;
  loggedIn: boolean;
  /** Log in; with two-step login the answer is `mfa_required` and `completeMfa` finishes it. */
  login(email: string, password: string): Promise<AuthStep>;
  /** The second step of a login (a code from the app or a recovery code). */
  completeMfa(mfaToken: string, method: MfaMethod, code: string): Promise<void>;
  /** Start a sign-up; the e-mailed code then goes to `verify`. */
  register(email: string, password: string, healthDataConsent: boolean, locale: MailLocale): Promise<void>;
  /** Confirm the address with the e-mailed code and the sign-up password, and log in. */
  verify(email: string, code: string, password: string): Promise<void>;
  /** End the session; `notice` explains why on the login page (e.g. two-step login changed). */
  logout(notice?: SessionNotice): Promise<void>;
  /** Delete the account; on success the session ends and the device is cleared. */
  deleteAccount(password: string): Promise<void>;
  notice: SessionNotice | null;
  /** The user ended the session (here or in another tab), so the next login starts afresh
   * instead of going back to the page that was open. */
  leaving: boolean;
  /** The silent refresh on load could not reach the server (offline, a server error), so whether
   * a session exists is not known: "failed", or "retrying" while `retrySession` asks again. Only a
   * rejected session (401) means logged out. */
  restoreFailed: "failed" | "retrying" | null;
  retrySession(): void;
  /** The health-data consent as this tab last learnt it: false after a call was refused for
   * want of it (403 `consent_required`) or after a withdrawal, true after it was given, null
   * when only the consents loaded from the server know (`ConsentGate`). */
  healthConsent: boolean | null;
  /** Changes when the consent is given again, so the screens remount and load again. */
  consentEpoch: number;
  /** Record a health-data decision made in the app (consent screen or Settings). */
  healthConsentChanged(granted: boolean): void;
}

const SessionContext = createContext<SessionValue | null>(null);

/** A silent refresh on load that has not answered by then counts as an unreachable server. */
export const RESTORE_TIMEOUT_MS = 15_000;

/** `restoreSession`, with a failure or no answer in time counting as "unavailable". */
function restoreWithin(client: CoachApi, ms: number): Promise<SessionRestore> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<SessionRestore>((resolve) => {
    timer = setTimeout(() => resolve("unavailable"), ms);
  });
  const answer = client.restoreSession().catch((): SessionRestore => "unavailable");
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}

/**
 * The web session: the refresh token is in an httpOnly cookie that scripts cannot read, and the
 * access token only in this client's memory. Nothing of the session is in localStorage or
 * sessionStorage (only a non-sensitive "logged out" flag in sessionStorage, so Back and a reload
 * after logout never reopen the last page for the next login); a reload restores it with a silent
 * refresh.
 */
export function createDefaultApi(onSessionExpired: () => void): CoachApi {
  try {
    window.localStorage.removeItem(LEGACY_TOKENS_KEY);
  } catch {
    // Storage blocked: nothing stored to remove.
  }
  const baseUrl = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000";
  return new BuddyClient({ baseUrl, transport: "cookie", onSessionExpired });
}

export function SessionProvider({
  children,
  fallback = null,
  api,
  initiallyLoggedIn,
}: {
  children: ReactNode;
  /** Shown until it is known whether there is a session. */
  fallback?: ReactNode;
  api?: CoachApi;
  initiallyLoggedIn?: boolean;
}) {
  /** null until the silent refresh on load has answered. */
  const [loggedIn, setLoggedIn] = useState<boolean | null>(initiallyLoggedIn ?? null);
  const [notice, setNotice] = useState<SessionNotice | null>(null);
  const [leaving, setLeaving] = useState(() => readLeaving());
  const [restoreFailed, setRestoreFailed] = useState<"failed" | "retrying" | null>(null);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [healthConsent, setHealthConsent] = useState<boolean | null>(null);
  const [consentEpoch, setConsentEpoch] = useState(0);
  const signedIn = useRef(false);
  /** The server ended the session. A late answer after a logout is not that. */
  const expired = useCallback(() => {
    if (!signedIn.current) return;
    signedIn.current = false;
    writeLeaving(false);
    setLeaving(false);
    setNotice("sessionExpired");
    setLoggedIn(false);
  }, []);
  const client = useMemo(
    () => watchHealthConsent(api ?? createDefaultApi(expired), () => setHealthConsent(false)),
    [api, expired],
  );
  useEffect(() => {
    signedIn.current = loggedIn === true;
  }, [loggedIn]);
  /** The user's own end of the session. */
  const leave = useCallback((reason: SessionNotice | null) => {
    signedIn.current = false;
    writeLeaving(true);
    setLeaving(true);
    setNotice(reason);
    setLoggedIn(false);
  }, []);
  const enter = useCallback(() => {
    setNotice(null);
    writeLeaving(false);
    setLeaving(false);
    setLoggedIn(true);
  }, []);
  useEffect(() => {
    if (!loggedIn) {
      setHealthConsent(null); // never carry a decision to another account
      setAthleteZone(null);
    }
  }, [loggedIn]);
  const healthConsentChanged = useCallback(
    (granted: boolean) => {
      if (granted && healthConsent === false) setConsentEpoch((epoch) => epoch + 1); // retry what was refused
      setHealthConsent(granted);
    },
    [healthConsent],
  );

  useEffect(() => {
    if (initiallyLoggedIn !== undefined) return;
    let current = true;
    void restoreWithin(client, RESTORE_TIMEOUT_MS).then((outcome) => {
      if (!current) return;
      if (outcome === "unavailable") {
        setRestoreFailed("failed"); // never the login page: the session may still exist
        return;
      }
      setRestoreFailed(null);
      setLoggedIn((known) => known ?? outcome === "active");
    });
    return () => {
      current = false;
    };
  }, [client, initiallyLoggedIn, restoreAttempt]);

  const retrySession = useCallback(() => {
    setRestoreFailed("retrying");
    setRestoreAttempt((attempt) => attempt + 1);
  }, []);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(SESSION_CHANNEL);
    channel.onmessage = (event) => {
      if (event.data !== "logout") return;
      client.forgetAccessToken();
      if (signedIn.current) leave(null); // else this tab's own logout, heard here too: its notice stays
      else {
        writeLeaving(true);
        setLeaving(true);
        setLoggedIn(false);
      }
    };
    return () => channel.close();
  }, [client, leave]);

  const login = useCallback(
    async (email: string, password: string) => {
      const step = await client.login(email, password);
      if (step.status === "ok") enter();
      return step;
    },
    [client, enter],
  );
  const completeMfa = useCallback(
    async (mfaToken: string, method: MfaMethod, code: string) => {
      await client.completeMfa(mfaToken, method, code);
      enter();
    },
    [client, enter],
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
      enter();
    },
    [client, enter],
  );
  const logout = useCallback(
    async (reason?: SessionNotice) => {
      signedIn.current = false; // what fails from here on is no expired session
      try {
        await client.logout();
      } catch {
        // The access token is already forgotten; a failed server-side revoke must not keep the user in.
      } finally {
        announceLogout();
        leave(reason ?? null);
      }
    },
    [client, leave],
  );

  const deleteAccount = useCallback(
    async (password: string) => {
      await client.deleteAccount(password);
      clearAppStorage();
      announceLogout();
      leave("accountDeleted");
    },
    [client, leave],
  );

  const value = useMemo(
    () => ({
      api: client,
      loggedIn: loggedIn ?? false,
      login,
      completeMfa,
      register,
      verify,
      logout,
      deleteAccount,
      notice,
      leaving,
      restoreFailed: loggedIn === null ? restoreFailed : null,
      retrySession,
      healthConsent,
      consentEpoch,
      healthConsentChanged,
    }),
    [
      client,
      loggedIn,
      login,
      completeMfa,
      register,
      verify,
      logout,
      deleteAccount,
      notice,
      leaving,
      restoreFailed,
      retrySession,
      healthConsent,
      consentEpoch,
      healthConsentChanged,
    ],
  );
  // No page is shown until the session is known, so a signed-in reload never flashes the login
  // page; when the server could not be reached, the app shows that instead (`restoreFailed`).
  if (loggedIn === null && restoreFailed === null) return <>{fallback}</>;
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used inside <SessionProvider>");
  return value;
}
