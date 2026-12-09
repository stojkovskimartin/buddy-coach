import type { ActivityType, TrainingLoad, Workout, WorkoutFeedback, WorkoutIn } from "@buddy/api-client";
import { SCALE_VALUES, localToday, mkNumber } from "@buddy/shared";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { useI18n, type Locale } from "../i18n";
import type { Messages } from "../i18n/messages";
import { shortDay } from "../lib/greeting";
import { errorMessage, useSession } from "../lib/session";
import { localStartedAt, localTime, monthOf, monthRange, shiftMonth } from "../lib/training";

const EFFORT_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
const MAX_MINUTES = 1440;

/**
 * Log a session in a few taps and look back month by month: feedback and delete per workout.
 * The weekly ramp check is shown here; the fitness and fatigue chart stays on Progress.
 */
export function TrainingPage() {
  const { api } = useSession();
  const { t, s } = useI18n();
  const [month, setMonth] = useState(() => monthOf(new Date()));
  const [workouts, setWorkouts] = useState<Workout[] | null>(null);
  const [load, setLoad] = useState<TrainingLoad | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const request = useRef(0);

  useEffect(() => {
    const id = ++request.current; // only the newest month may update the list
    setWorkouts(null);
    api.listWorkouts(monthRange(month)).then(
      (list) => {
        if (id !== request.current) return;
        setWorkouts(list);
        setListError(null);
      },
      (e: unknown) => id === request.current && setListError(errorMessage(e)),
    );
  }, [api, month, version]);

  useEffect(() => {
    let active = true;
    api.getTrainingLoad().then(
      (result) => {
        if (!active) return;
        setLoad(result);
        setLoadError(null);
      },
      (e: unknown) => active && setLoadError(errorMessage(e)),
    );
    return () => {
      active = false;
    };
  }, [api, version]);

  const changed = useCallback(() => setVersion((v) => v + 1), []);
  const thisMonth = monthOf(new Date());

  return (
    <main className="stack">
      <header className="page-header">
        <div>
          <h1>{t.training.title}</h1>
        </div>
        <Link to="/progress" className="button secondary">
          {t.training.chartLink}
        </Link>
      </header>
      {(load || loadError) && (
        <section className="card" aria-labelledby="t-week">
          <h2 id="t-week">{t.training.week}</h2>
          {loadError && (
            <p role="alert" className="error">
              {loadError}
            </p>
          )}
          {load && (
            <p className={`traffic ${load.ramp.verdict === "ok" ? "green" : "amber"}`} role="status">
              {s.rampText[load.ramp.verdict](
                Math.round(load.ramp.this_week_load),
                Math.round(load.ramp.max_allowed_load),
              )}
            </p>
          )}
        </section>
      )}
      <LogWorkoutCard
        onLogged={(workout) => {
          setMonth(workout.day.slice(0, 7));
          changed();
        }}
      />
      <section className="card" aria-labelledby="t-list">
        <div className="card-header">
          <h2 id="t-list">{t.training.list(monthName(month, t.dateLocale))}</h2>
        </div>
        <div className="actions" role="group" aria-label={t.training.month}>
          <button type="button" className="secondary small-button" onClick={() => setMonth(shiftMonth(month, -1))}>
            {t.training.previousMonth}
          </button>
          <button
            type="button"
            className="secondary small-button"
            disabled={month >= thisMonth}
            onClick={() => setMonth(shiftMonth(month, 1))}
          >
            {t.training.nextMonth}
          </button>
        </div>
        {listError && (
          <p role="alert" className="error">
            {listError}
          </p>
        )}
        {workouts === null && !listError && <p className="muted">{t.loading}</p>}
        {workouts?.length === 0 && <p className="muted">{t.training.none}</p>}
        {workouts && workouts.length > 0 && (
          <ul className="entries workouts" aria-labelledby="t-list">
            {workouts.map((w) => (
              <WorkoutItem key={w.id} workout={w} onChanged={changed} />
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}

/** "12.35 km" ("12,35 км"), rounded to 10 m. */
export function distanceText(km: number, locale: Locale, t: Messages): string {
  const value = Math.round(km * 100) / 100;
  return t.training.km(locale === "mk" ? mkNumber(value) : String(value));
}

/** "November 2026" ("ноември 2026") for "2026-11". */
function monthName(month: string, locale: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function LogWorkoutCard({ onLogged }: { onLogged: (workout: Workout) => void }) {
  const { api } = useSession();
  const { t, s } = useI18n();
  const [activity, setActivity] = useState<ActivityType>("running");
  const [minutes, setMinutes] = useState("");
  const [effort, setEffort] = useState<number | null>(null);
  const [distance, setDistance] = useState("");
  const [avgHr, setAvgHr] = useState("");
  const [day, setDay] = useState(() => localToday());
  const [time, setTime] = useState(() => localTime(new Date()));
  const [feeling, setFeeling] = useState<number | null>(null);
  const [pain, setPain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const duration = Number(minutes.replace(",", "."));
    if (!minutes || !Number.isFinite(duration) || duration < 1 || duration > MAX_MINUTES) {
      setError(t.training.minutesError);
      return;
    }
    const startedAt = localStartedAt(day, time);
    if (Date.parse(startedAt) > Date.now()) {
      setError(t.training.future);
      return;
    }
    const workout: WorkoutIn = { activity, started_at: startedAt, duration_min: duration };
    if (effort !== null) workout.rpe = effort;
    if (distance) workout.distance_km = Number(distance.replace(",", "."));
    if (avgHr) workout.avg_hr = Number(avgHr);
    if (feeling !== null) workout.feeling = feeling;
    if (pain) workout.pain = true;
    setError(null);
    setBusy(true);
    try {
      const logged = await api.logWorkout(workout);
      setMinutes("");
      setEffort(null);
      setDistance("");
      setAvgHr("");
      setFeeling(null);
      setPain(false);
      setDay(localToday());
      setTime(localTime(new Date()));
      setSaved(true);
      onLogged(logged);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="t-log">
      <h2 id="t-log">{t.training.log}</h2>
      <form onSubmit={submit} aria-label={t.training.log} className="stack">
        <fieldset className="scale">
          <legend>{t.training.activity}</legend>
          <div className="choice-chips">
            {(Object.keys(s.activityLabel) as ActivityType[]).map((value) => (
              <label key={value} className={activity === value ? "selected" : ""}>
                <input
                  type="radio"
                  name="activity"
                  value={value}
                  checked={activity === value}
                  onChange={() => setActivity(value)}
                />
                {s.activityLabel[value]}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid">
          <label>
            {t.training.minutes}
            <input
              type="text"
              inputMode="numeric"
              required
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
            />
          </label>
          <label>
            {t.training.date}
            <input type="date" required max={localToday()} value={day} onChange={(e) => setDay(e.target.value)} />
          </label>
          <label>
            {t.training.time}
            <input type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
          </label>
        </div>
        <EffortScale value={effort} onChange={setEffort} name="effort" />
        <div className="grid">
          <label>
            {t.training.distance}
            <input
              type="number"
              min={0}
              max={1000}
              step={0.01}
              value={distance}
              onChange={(e) => setDistance(e.target.value)}
            />
          </label>
          <label>
            {t.training.avgHr}
            <input type="number" min={30} max={230} step={1} value={avgHr} onChange={(e) => setAvgHr(e.target.value)} />
          </label>
        </div>
        <details>
          <summary>{t.training.more}</summary>
          <FeelingScale value={feeling} onChange={setFeeling} name="feeling" />
          <label className="checkbox">
            <input type="checkbox" checked={pain} onChange={(e) => setPain(e.target.checked)} />
            {t.training.pain}
          </label>
          {pain && <p className="muted small">{s.painNote}</p>}
        </details>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {saved && <p role="status">{t.training.saved}</p>}
        <div className="actions">
          <button type="submit" disabled={busy}>
            {busy ? t.training.saving : t.training.save}
          </button>
        </div>
      </form>
    </section>
  );
}

function EffortScale({
  value,
  onChange,
  name,
}: {
  value: number | null;
  onChange: (value: number) => void;
  name: string;
}) {
  const { t } = useI18n();
  return (
    <fieldset className="scale">
      <legend>{t.training.effort}</legend>
      <div className="scale-options ten">
        {EFFORT_VALUES.map((n) => (
          <label key={n} className={value === n ? "selected" : ""}>
            <input
              type="radio"
              name={name}
              value={n}
              checked={value === n}
              onChange={() => onChange(n)}
              aria-label={t.training.effortOption(n)}
            />
            <span aria-hidden="true">{n}</span>
          </label>
        ))}
      </div>
      <div className="scale-ends muted small" aria-hidden="true">
        <span>{t.training.effortLow}</span>
        <span>{t.training.effortHigh}</span>
      </div>
    </fieldset>
  );
}

function FeelingScale({
  value,
  onChange,
  name,
}: {
  value: number | null;
  onChange: (value: number) => void;
  name: string;
}) {
  const { t, s } = useI18n();
  const question = t.training.feeling;
  return (
    <fieldset className="scale">
      <legend>{question.question}</legend>
      <div className="scale-options">
        {SCALE_VALUES.map((n) => (
          <label key={n} className={value === n ? "selected" : ""}>
            <input
              type="radio"
              name={name}
              value={n}
              checked={value === n}
              onChange={() => onChange(n)}
              aria-label={s.scaleOptionLabel(n, question)}
            />
            <span aria-hidden="true">{n}</span>
          </label>
        ))}
      </div>
      <div className="scale-ends muted small" aria-hidden="true">
        <span>{question.low}</span>
        <span>{question.high}</span>
      </div>
    </fieldset>
  );
}

type Mode = "view" | "feedback" | "confirmDelete";

function WorkoutItem({ workout, onChanged }: { workout: Workout; onChanged: () => void }) {
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const [mode, setMode] = useState<Mode>("view");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const name = s.activityLabel[workout.activity];
  const day = shortDay(workout.day, t.dateLocale);
  const time = new Date(workout.started_at).toLocaleTimeString(t.dateLocale, { hour: "2-digit", minute: "2-digit" });
  const details = [
    t.training.sources[workout.source],
    t.training.duration(Math.round(workout.duration_min)),
    workout.distance_km !== null && workout.distance_km !== undefined
      ? distanceText(workout.distance_km, locale, t)
      : null,
    workout.load > 0 ? t.training.load(Math.round(workout.load)) : null,
    workout.pain ? t.training.painNoted : null,
  ].filter(Boolean);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api.deleteWorkout(workout.id);
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <li className="workout">
      <div className="workout-row">
        <div>
          <strong>{name}</strong>{" "}
          <span className="muted">
            {day}, {time}
          </span>
          <div className="muted small">{details.join(" · ")}</div>
        </div>
        {mode === "view" && (
          <div className="actions">
            <button
              type="button"
              className="secondary small-button"
              aria-label={t.training.feedbackFor(name, day)}
              onClick={() => setMode("feedback")}
            >
              {t.training.feedback}
            </button>
            <button
              type="button"
              className="ghost small-button"
              aria-label={t.training.deleteWorkout(name, day)}
              onClick={() => setMode("confirmDelete")}
            >
              {t.delete}
            </button>
          </div>
        )}
      </div>
      {mode === "confirmDelete" && (
        <div className="confirm" role="group" aria-label={t.training.deleteWorkout(name, day)}>
          <p>{t.training.confirmDelete}</p>
          <div className="actions">
            <button type="button" className="danger small-button" disabled={busy} onClick={() => void remove()}>
              {t.delete}
            </button>
            <button type="button" className="ghost small-button" onClick={() => setMode("view")}>
              {t.cancel}
            </button>
          </div>
        </div>
      )}
      {mode === "feedback" && (
        <FeedbackForm
          workout={workout}
          label={t.training.feedbackFor(name, day)}
          onDone={(saved) => {
            setMode("view");
            if (saved) onChanged();
          }}
        />
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </li>
  );
}

function FeedbackForm({
  workout,
  label,
  onDone,
}: {
  workout: Workout;
  label: string;
  onDone: (saved: boolean) => void;
}) {
  const { api } = useSession();
  const { t } = useI18n();
  const initialEffort = workout.rpe !== null && workout.rpe !== undefined ? Math.round(workout.rpe) : null;
  const [effort, setEffort] = useState<number | null>(initialEffort);
  const [feeling, setFeeling] = useState<number | null>(workout.feeling ?? null);
  const [pain, setPain] = useState(workout.pain);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    // Only what changed is sent: an untouched device RPE (e.g. 6.5) is never rounded, and an
    // empty answer never clears a rating.
    const feedback: WorkoutFeedback = {};
    if (effort !== null && effort !== initialEffort) feedback.rpe = effort;
    if (feeling !== null && feeling !== (workout.feeling ?? null)) feedback.feeling = feeling;
    if (pain !== workout.pain) feedback.pain = pain;
    if (Object.keys(feedback).length === 0) {
      onDone(false); // nothing changed: nothing to send
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.workoutFeedback(workout.id, feedback);
      onDone(true);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} aria-label={label} className="drawer stack">
      <EffortScale value={effort} onChange={setEffort} name={`effort-${workout.id}`} />
      <FeelingScale value={feeling} onChange={setFeeling} name={`feeling-${workout.id}`} />
      <label className="checkbox">
        <input type="checkbox" checked={pain} onChange={(e) => setPain(e.target.checked)} />
        {t.training.pain}
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="actions">
        <button type="submit" disabled={busy}>
          {t.training.saveFeedback}
        </button>
        <button type="button" className="ghost" onClick={() => onDone(false)}>
          {t.cancel}
        </button>
      </div>
    </form>
  );
}
