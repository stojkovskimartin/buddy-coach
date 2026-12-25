import type { Goal, Profile, ProfileIn, ProviderStatus } from "@buddy/api-client";
import { DAILY_MOVEMENTS, SOURCE_NAME, localToday, type DailyMovement } from "@buddy/shared";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { failure, useI18n, useMessage } from "../i18n";
import { Loading } from "../lib/Loading";
import { useSession } from "../lib/session";
import { PhoneApp, signIn } from "./ConnectionsPage";
import { GoalForm } from "./DashboardPage";
import { ProfileForm } from "./OnboardingPage";

const STEPS = [1, 2, 3, 4] as const;
type Step = (typeof STEPS)[number];

/**
 * After sign-up: about you, the ordinary day, the main goal, a connection. Open (`setup_open` in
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

function firstOpen(profile: Profile | null, goal: Goal | null): Step {
  if (!profile) return 1;
  if (!profile.daily_movement) return 2;
  return goal ? 4 : 3;
}

function Steps({ profile, goal: savedGoal }: { profile: Profile | null; goal: Goal | null }) {
  const { api } = useSession();
  const { t, s } = useI18n();
  const navigate = useNavigate();
  const { state } = useLocation();
  const [first] = useState(() => firstOpen(profile, savedGoal));
  const [hasProfile, setHasProfile] = useState(profile !== null);
  const [goal, setGoal] = useState(savedGoal);
  const [movement, setMovement] = useState<DailyMovement | null>(profile?.daily_movement ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useMessage();
  const heading = useRef<HTMLHeadingElement>(null);

  // The step lives in the browser's history, so its Back button goes one step back too.
  const entry = state as { step?: unknown; forward?: boolean } | null;
  const asked = STEPS.find((n) => n === entry?.step);
  const step = hasProfile ? (asked ?? first) : 1;
  const shown = useRef(step);
  /** The step on screen, null once the page is left: a late answer never moves anyone elsewhere. */
  const here = useRef<Step | null>(null);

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

  function forward(from: Step) {
    if (here.current === from) void navigate("/onboarding", { state: { step: from + 1, forward: true } });
  }

  /** The entry before is the step before when a step led here; else this entry becomes it. */
  function goBack() {
    if (entry?.forward) void navigate(-1);
    else void navigate("/onboarding", { replace: true, state: { step: step - 1 } });
  }

  /** Changes fields of the profile as it is stored now (the language may have been switched). */
  async function change(changes: Partial<ProfileIn>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const current = await api.getProfile();
      if (!current) {
        setHasProfile(false);
        return false;
      }
      const { user_id, updated_at, ...fields } = current;
      await api.saveProfile({ ...fields, ...changes });
      return true;
    } catch (e) {
      setError(failure(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function saveMovement(event: FormEvent) {
    event.preventDefault();
    if (movement && (await change({ daily_movement: movement }))) forward(2);
  }

  async function finish() {
    if ((await change({ setup_open: false })) && here.current === 4)
      void navigate("/", { state: { started: localToday() } });
  }

  const title = {
    1: t.profile.about,
    2: t.start.movementTitle,
    3: t.start.goalTitle,
    4: t.start.connectTitle,
  }[step];
  const text = { 1: t.profile.intro, 2: t.start.movementText, 3: t.start.goalText, 4: t.start.connectText }[step];
  const back = (
    <button type="button" className="ghost" disabled={busy} onClick={goBack}>
      {t.start.back}
    </button>
  );
  const skip = (
    <button type="button" className="secondary" disabled={busy} onClick={() => forward(step)}>
      {t.start.skip}
    </button>
  );

  return (
    <main className="stack">
      <header>
        <p id="start-step" className="muted small start-step">
          {t.start.step(step, STEPS.length)}
        </p>
        <div className="start-bar" aria-hidden="true">
          {STEPS.map((n) => (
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
        <form onSubmit={(e) => void saveMovement(e)} aria-label={t.start.movementTitle}>
          <fieldset className="day-choices">
            <legend>{t.start.movementQuestion}</legend>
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
          <p className="muted small">{t.start.movementSkip}</p>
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

      <section className="card" hidden={step !== 3}>
        {goal ? (
          <>
            <p>{t.start.goalSaved(goal.title)}</p>
            <div className="actions">
              <button type="button" onClick={() => forward(3)}>
                {t.start.goOn}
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
              forward(3);
            }}
          />
        )}
      </section>

      {step === 4 && (
        <>
          <Accounts />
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

/** The accounts this server can connect, nothing when there are none. What to import is chosen in
 * the hub. */
function Accounts() {
  const { api } = useSession();
  const { t, s } = useI18n();
  const [accounts, setAccounts] = useState<ProviderStatus[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useMessage();

  useEffect(() => {
    let active = true;
    api.integrations().then(
      (all) => active && setAccounts(all.filter((a) => a.available || a.status !== "not_connected")),
      (e: unknown) => active && setError(failure(e)),
    );
    return () => {
      active = false;
    };
  }, [api, setError]);

  async function connect(provider: ProviderStatus["provider"]) {
    setBusy(true);
    setError(null);
    try {
      await signIn(api, provider); // the browser leaves for the provider
    } catch (e) {
      setError(failure(e));
      setBusy(false);
    }
  }

  if (accounts.length === 0 && !error) return null;
  return (
    <section className="card" aria-labelledby="start-accounts">
      <h2 id="start-accounts">{t.connections.accountsTitle}</h2>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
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
          </li>
        ))}
      </ul>
    </section>
  );
}
