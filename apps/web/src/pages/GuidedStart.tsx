import type { Goal, Profile, ProfileUpdate, ProviderStatus } from "@buddy/api-client";
import {
  DAILY_MOVEMENTS,
  LAST_STEP,
  SOURCE_NAME,
  START_STEPS,
  firstOpenStep,
  athleteDay,
  setAthleteZone,
  type DailyMovement,
  type StartStep,
} from "@buddy/shared";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { failure, useI18n, useMessage, type TextPick } from "../i18n";
import { Loading } from "../lib/Loading";
import { useSession } from "../lib/session";
import { PhoneApp, RecoveryChoice, signIn } from "./ConnectionsPage";
import { GoalForm } from "./DashboardPage";
import { FoodHabitsForm, HealthCheckForm } from "./HealthAndFood";
import { ProfileForm } from "./OnboardingPage";

/**
 * After sign-up: about you, the ordinary day, the health check, how you eat, the main goal, a connection. Open (`setup_open` in
 * the profile) from the first saved step until the overview is reached; coming back starts at the
 * first step whose answer is not saved.
 */
export function GuidedStart({ profile }: { profile: Profile | null }) {
  const i18n = useI18n();
  const { api } = useSession();
  const [goal, setGoal] = useState<Goal | null | undefined>(profile ? undefined : null);
  const [error, setError] = useMessage();

  const load = useCallback(async () => {
    try {
      const active = await api.listGoals("active");
      setGoal(active.find((g) => g.priority === "primary") ?? null);
      setError(null);
    } catch (e) {
      setError(failure(e));
    }
  }, [api, setError]);

  useEffect(() => {
    if (profile) void load();
  }, [load, profile]);

  if (error)
    return (
      <main className="card">
        <p role="alert" className="error">
          {error}
        </p>
        <button type="button" className="secondary" onClick={() => void load()}>
          {i18n.t.tryAgain}
        </button>
      </main>
    );
  if (goal === undefined) return <Loading />;
  return <Steps profile={profile} goal={goal} />;
}

function Steps({ profile, goal: savedGoal }: { profile: Profile | null; goal: Goal | null }) {
  const { api } = useSession();
  const { t, s } = useI18n();
  const navigate = useNavigate();
  const { state } = useLocation();
  const [first] = useState(() => firstOpenStep(profile, savedGoal !== null));
  const [hasProfile, setHasProfile] = useState(profile !== null);
  const [goal, setGoal] = useState(savedGoal);
  const [movement, setMovement] = useState<DailyMovement | null>(profile?.daily_movement ?? null);
  const [savedMovement, setSavedMovement] = useState(movement);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useMessage();
  const heading = useRef<HTMLHeadingElement>(null);

  // The step lives in the browser's history, so its Back button goes one step back too.
  const entry = state as { step?: unknown; forward?: boolean } | null;
  const asked = START_STEPS.find((n) => n === entry?.step);
  const step = hasProfile ? (asked ?? first) : 1;
  const shown = useRef(step);
  /** The step on screen, null once the page is left: a late answer never moves anyone elsewhere. */
  const here = useRef<StartStep | null>(null);

  useEffect(() => {
    here.current = step;
    return () => {
      here.current = null;
    };
  }, [step]);

  useEffect(() => {
    // The entry names its step, so coming back to it does not depend on what is stored by then.
    if (asked === undefined) void navigate("/onboarding", { replace: true, state: { step } });
  }, [asked, navigate, step]);

  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    setError(null);
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [step, setError]);

  function forward(from: StartStep) {
    if (here.current === from) void navigate("/onboarding", { state: { step: from + 1, forward: true } });
  }

  /** The entry before is the step before when a step led here; else this entry becomes it. */
  function goBack() {
    if (entry?.forward) void navigate(-1);
    else void navigate("/onboarding", { replace: true, state: { step: step - 1 } });
  }

  async function change(changes: ProfileUpdate): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const saved = await api.updateProfile(changes);
      if (saved) setAthleteZone(saved.timezone);
      else setHasProfile(false);
      return saved !== null;
    } catch (e) {
      setError(failure(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function saveMovement(event: FormEvent) {
    event.preventDefault();
    if (!movement) return;
    if (movement !== savedMovement) {
      setSavedMovement(null); // until the answer is there: it may be stored although that is lost
      if (!(await change({ daily_movement: movement }))) return;
      setSavedMovement(movement);
    }
    forward(2);
  }

  async function finish() {
    if ((await change({ setup_open: false })) && here.current === LAST_STEP)
      void navigate("/", { state: { started: athleteDay() } });
  }

  const title = {
    1: t.profile.about,
    2: s.start.movementTitle,
    3: s.health.title,
    4: s.health.foodTitle,
    5: s.start.goalTitle,
    6: t.start.connectTitle,
  }[step];
  const text = {
    1: t.profile.intro,
    2: s.start.movementText,
    3: s.health.text,
    4: s.health.foodText,
    5: s.start.goalText,
    6: t.start.connectText,
  }[step];
  const back = (
    <button type="button" className="ghost" disabled={busy} onClick={goBack}>
      {s.start.back}
    </button>
  );
  const skip = (
    <button type="button" className="secondary" disabled={busy} onClick={() => forward(step)}>
      {s.start.skip}
    </button>
  );

  return (
    <main className="stack">
      <header>
        <p id="start-step" className="muted small start-step">
          {s.start.step(step, START_STEPS.length)}
        </p>
        <div className="start-bar" aria-hidden="true">
          {START_STEPS.map((n) => (
            <span key={n} className={n <= step ? "done" : undefined} />
          ))}
        </div>
        <h1 ref={heading} tabIndex={-1} aria-describedby="start-step">
          {title}
        </h1>
        <p className="muted">{text}</p>
      </header>

      {/* The forms stay on the page while another step shows, so going back loses nothing typed. */}
      <section className="card" hidden={step !== 1}>
        <ProfileForm
          guided
          initial={profile}
          onSaved={() => {
            setHasProfile(true);
            forward(1);
          }}
        />
      </section>

      <section className="card" hidden={step !== 2}>
        <form onSubmit={(e) => void saveMovement(e)} aria-label={s.start.movementTitle}>
          <fieldset className="day-choices">
            <legend>{s.start.movementQuestion}</legend>
            {DAILY_MOVEMENTS.map((choice) => (
              <label key={choice}>
                <input
                  type="radio"
                  name="daily-movement"
                  required
                  value={choice}
                  checked={movement === choice}
                  onChange={() => setMovement(choice)}
                />
                <span>
                  <strong>{s.dailyMovement[choice].label}</strong>
                  <span className="muted small">{s.dailyMovement[choice].example}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <p className="muted small">{s.start.movementSkip}</p>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <div className="actions">
            <button type="submit" disabled={busy}>
              {t.profile.saveContinue}
            </button>
            {skip}
            {back}
          </div>
        </form>
      </section>

      {([3, 4] as const).map((n) => {
        const Form = n === 3 ? HealthCheckForm : FoodHabitsForm;
        return (
          <section key={n} className="card" hidden={step !== n}>
            <Form
              profile={profile}
              guided={
                <>
                  {skip}
                  {back}
                </>
              }
              onSaved={(saved) => (saved ? forward(n) : setHasProfile(false))}
            />
          </section>
        );
      })}

      <section className="card" hidden={step !== 5}>
        {goal ? (
          <>
            <p>{t.start.goalSaved(goal.title)}</p>
            <div className="actions">
              <button type="button" onClick={() => forward(5)}>
                {s.start.goOn}
              </button>
              {back}
            </div>
          </>
        ) : (
          <GoalForm
            hasPrimary={false}
            guided={
              <>
                {skip}
                {back}
              </>
            }
            onSaved={(created) => {
              if (created) setGoal(created);
              forward(5);
            }}
          />
        )}
      </section>

      {step === LAST_STEP && (
        <>
          <Accounts onError={setError} />
          <section className="card" aria-labelledby="start-phone">
            <h2 id="start-phone">{t.start.phoneTitle}</h2>
            <PhoneApp />
          </section>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <div className="actions">
            <button type="button" disabled={busy} onClick={() => void finish()}>
              {t.start.toOverview}
            </button>
            {back}
          </div>
        </>
      )}
    </main>
  );
}

/** The accounts this server can connect, nothing when there are none. Sleep and recovery can be
 * chosen here, because the sign-in has to ask for them; the rest in the hub. Errors go to the step, which shows one at a time. */
function Accounts({ onError }: { onError: (error: TextPick | null) => void }) {
  const { api } = useSession();
  const { t, s } = useI18n();
  const [accounts, setAccounts] = useState<ProviderStatus[]>([]);
  const [recovery, setRecovery] = useState<Partial<Record<ProviderStatus["provider"], boolean>>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    api.integrations().then(
      (all) => active && setAccounts(all.filter((a) => a.available || a.status !== "not_connected")),
      (e: unknown) => active && onError(failure(e)),
    );
    return () => {
      active = false;
    };
  }, [api, onError]);

  async function connect(provider: ProviderStatus["provider"]) {
    setBusy(true);
    onError(null);
    try {
      await signIn(api, provider, recovery[provider] ?? false, LAST_STEP); // the browser leaves for the provider
    } catch (e) {
      onError(failure(e));
      setBusy(false);
    }
  }

  if (accounts.length === 0) return null;
  return (
    <section className="card" aria-labelledby="start-accounts">
      <h2 id="start-accounts">{t.connections.accountsTitle}</h2>
      <ul className="accounts">
        {accounts.map((a) => (
          <li key={a.provider} className="account">
            <div className="account-head">
              <strong>{SOURCE_NAME[a.provider]}</strong>
              {a.status === "not_connected" ? (
                <button
                  type="button"
                  className="secondary small-button"
                  disabled={busy}
                  onClick={() => void connect(a.provider)}
                >
                  {t.connections.connect(SOURCE_NAME[a.provider])}
                </button>
              ) : (
                <span className={`badge ${a.status}`}>{s.connectionStatusLabel[a.status]}</span>
              )}
            </div>
            <p className="muted small">{t.connections.what[a.provider]}</p>
            {a.status === "not_connected" && a.kinds.includes("recovery") && (
              <RecoveryChoice
                provider={a.provider}
                checked={recovery[a.provider] ?? false}
                disabled={busy}
                onChange={(checked) => setRecovery((all) => ({ ...all, [a.provider]: checked }))}
              />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
