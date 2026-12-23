import type { ActivityType, TrainingLoad, Workout, WorkoutFeedback, WorkoutIn } from "@buddy/api-client";
import {
  AVG_HR_RANGE,
  DISTANCE_KM_RANGE,
  EFFORT_VALUES,
  SCALE_VALUES,
  editableNumber,
  feedbackChanges,
  formatDate,
  formatNumber,
  formatTime,
  localStartedAt,
  localTime,
  localToday,
  parseOptionalNumber,
  parseWorkoutMinutes,
  rampKey,
  workoutChanges,
} from "@buddy/shared";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { failure, type Locale, type TextPick, useI18n, useMessage } from "../i18n";
import type { Messages } from "../i18n/messages";
import { keepFocus } from "../lib/focus";
import { useSession } from "../lib/session";
import { monthOf, monthRange, shiftMonth } from "../lib/training";


/**
 * Log a session in a few taps and look back month by month: feedback and delete per workout.
 * The weekly ramp check is shown here; the fitness and fatigue chart stays on Progress.
 */
export function TrainingPage() {
  const { api } = useSession();
  const { t, locale } = useI18n();
  const [month, setMonth] = useState(() => monthOf(new Date()));
  const [workouts, setWorkouts] = useState<Workout[] | null>(null);
  const [load, setLoad] = useState<TrainingLoad | null>(null);
  const [listError, setListError] = useMessage();
  const [loadError, setLoadError] = useMessage();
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
      (e: unknown) => id === request.current && setListError(failure(e)),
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
      (e: unknown) => active && setLoadError(failure(e)),
    );
    return () => {
      active = false;
    };
  }, [api, version]);

  const changed = useCallback(() => setVersion((v) => v + 1), []);
  const listHeading = useRef<HTMLHeadingElement>(null);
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
            <div role="status">
              <RampText ramp={load.ramp} />
            </div>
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
          <h2 id="t-list" ref={listHeading} tabIndex={-1}>
            {t.training.list(formatDate(`${month}-01`, locale, "month"))}
          </h2>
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
              <WorkoutItem
                key={w.id}
                workout={w}
                onChanged={changed}
                onEdited={(item) => {
                  changed();
                  // The list reloads and the workout may leave the month: focus stays on the list.
                  keepFocus(listHeading.current, item);
                }}
              />
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}

/** This week's load against the safe step up; a plain line while there is no load yet. */
export function RampText({ ramp }: { ramp: TrainingLoad["ramp"] }) {
  const { s } = useI18n();
  const load = Math.round(ramp.this_week_load);
  if (load === 0) return <p className="muted">{s.noLoad}</p>;
  return (
    <p className={`traffic ${ramp.verdict === "ok" ? "green" : "amber"}`}>
      {s.rampText[rampKey(ramp)](load, Math.round(ramp.max_allowed_load))}
    </p>
  );
}

/** "12.35 km" ("12,35 км"), rounded to 10 m. */
export function distanceText(km: number, locale: Locale, t: Messages): string {
  return t.training.km(formatNumber(Math.round(km * 100) / 100, locale));
}

/** What the workout form holds, as typed. */
interface WorkoutFieldsValue {
  activity: ActivityType;
  minutes: string;
  day: string;
  time: string;
  distance: string;
  avgHr: string;
}

type WorkoutFieldsData = Pick<WorkoutIn, "activity" | "started_at" | "duration_min" | "distance_km" | "avg_hr">;

function emptyFields(): WorkoutFieldsValue {
  return { activity: "running", minutes: "", day: localToday(), time: localTime(new Date()), distance: "", avgHr: "" };
}

/** The form's values for a stored workout, in this device's time zone (as it was logged). */
function fieldsOf(workout: Workout, locale: Locale): WorkoutFieldsValue {
  const number = (value: number | null | undefined) => (value == null ? "" : editableNumber(value, locale));
  const start = new Date(workout.started_at);
  return {
    activity: workout.activity,
    minutes: number(workout.duration_min),
    day: localToday(start),
    time: localTime(start),
    distance: number(workout.distance_km),
    avgHr: number(workout.avg_hr),
  };
}

/** The workout the fields describe, or what is wrong with them (checked before sending). */
function readFields(
  v: WorkoutFieldsValue,
  { correcting = false } = {},
): { data: WorkoutFieldsData } | { error: TextPick } {
  // A stored workout keeps any duration the API accepts (above 0); a new one is at least 1 min.
  const duration = parseWorkoutMinutes(v.minutes, { anyPositive: correcting });
  if (duration === null)
    return { error: ({ t }) => (correcting ? t.training.minutesEditError : t.training.minutesError) };
  const startedAt = localStartedAt(v.day, v.time);
  if (Date.parse(startedAt) > Date.now()) return { error: ({ t }) => t.training.future };
  const km = parseOptionalNumber(v.distance, DISTANCE_KM_RANGE);
  if (km === null) return { error: ({ t }) => t.training.distanceError };
  const hr = parseOptionalNumber(v.avgHr, AVG_HR_RANGE);
  if (hr === null) return { error: ({ t }) => t.training.avgHrError };
  const data: WorkoutFieldsData = { activity: v.activity, started_at: startedAt, duration_min: duration };
  if (km !== undefined) data.distance_km = km;
  if (hr !== undefined) data.avg_hr = hr;
  return { data };
}

/** Activity, minutes, date, time, distance and average heart rate: logging and editing alike. */
function WorkoutFields({
  value,
  onChange,
  name,
}: {
  value: WorkoutFieldsValue;
  onChange: (value: WorkoutFieldsValue) => void;
  name: string;
}) {
  const { t, s } = useI18n();
  const set = (field: keyof WorkoutFieldsValue) => (e: { target: { value: string } }) =>
    onChange({ ...value, [field]: e.target.value });
  return (
    <>
      <fieldset className="scale">
        <legend>{t.training.activity}</legend>
        <div className="choice-chips">
          {(Object.keys(s.activityLabel) as ActivityType[]).map((activity) => (
            <label key={activity} className={value.activity === activity ? "selected" : ""}>
              <input
                type="radio"
                name={name}
                value={activity}
                checked={value.activity === activity}
                onChange={() => onChange({ ...value, activity })}
              />
              {s.activityLabel[activity]}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid">
        <label>
          {t.training.minutes}
          <input type="text" inputMode="numeric" required value={value.minutes} onChange={set("minutes")} />
        </label>
        <label>
          {t.training.date}
          <input type="date" required max={localToday()} value={value.day} onChange={set("day")} />
        </label>
        <label>
          {t.training.time}
          <input type="time" required value={value.time} onChange={set("time")} />
        </label>
      </div>
    </>
  );
}

/** Distance and average heart rate (text, so a decimal comma reaches the shared check). */
function WorkoutNumbers({
  value,
  onChange,
}: {
  value: WorkoutFieldsValue;
  onChange: (value: WorkoutFieldsValue) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="grid">
      <label>
        {t.training.distance}
        <input
          type="text"
          inputMode="decimal"
          value={value.distance}
          onChange={(e) => onChange({ ...value, distance: e.target.value })}
        />
      </label>
      <label>
        {t.training.avgHr}
        <input
          type="text"
          inputMode="numeric"
          value={value.avgHr}
          onChange={(e) => onChange({ ...value, avgHr: e.target.value })}
        />
      </label>
    </div>
  );
}

function LogWorkoutCard({ onLogged }: { onLogged: (workout: Workout) => void }) {
  const { api } = useSession();
  const { t, s } = useI18n();
  const [fields, setFields] = useState<WorkoutFieldsValue>(emptyFields);
  const [effort, setEffort] = useState<number | null>(null);
  const [feeling, setFeeling] = useState<number | null>(null);
  const [pain, setPain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useMessage();
  const [saved, setSaved] = useState(false);

  /** What was wrong may be corrected now: the next check says. */
  function change(next: WorkoutFieldsValue) {
    setFields(next);
    setError(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const read = readFields(fields);
    if ("error" in read) {
      setError(read.error);
      return;
    }
    const workout: WorkoutIn = { ...read.data };
    if (effort !== null) workout.rpe = effort;
    if (feeling !== null) workout.feeling = feeling;
    if (pain) workout.pain = true;
    setError(null);
    setBusy(true);
    try {
      const logged = await api.logWorkout(workout);
      setFields((current) => ({ ...emptyFields(), activity: current.activity }));
      setEffort(null);
      setFeeling(null);
      setPain(false);
      setSaved(true);
      onLogged(logged);
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="t-log">
      <h2 id="t-log">{t.training.log}</h2>
      <form onSubmit={submit} aria-label={t.training.log} className="stack">
        <WorkoutFields value={fields} onChange={change} name="activity" />
        <EffortScale value={effort} onChange={setEffort} name="effort" />
        <WorkoutNumbers value={fields} onChange={change} />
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

type Mode = "view" | "edit" | "feedback" | "confirmDelete";

function WorkoutItem({
  workout,
  onChanged,
  onEdited,
}: {
  workout: Workout;
  onChanged: () => void;
  /** `item` is the workout's own element, which goes when the list reloads. */
  onEdited: (item: Element | null) => void;
}) {
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const [mode, setMode] = useState<Mode>("view");
  const [error, setError] = useMessage();
  const [busy, setBusy] = useState(false);
  const item = useRef<HTMLLIElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const name = s.activityLabel[workout.activity];

  useEffect(() => {
    // Cancelling an edit returns focus to its button, so keyboard users keep their place.
    if (mode === "view" && refocus.current) {
      refocus.current = false;
      editButton.current?.focus();
    }
  }, [mode]);
  const day = formatDate(workout.day, locale, "weekday");
  const time = formatTime(new Date(workout.started_at));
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
      setError(failure(e));
      setBusy(false);
    }
  }

  return (
    <li className="workout" ref={item}>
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
            {workout.source === "manual" && (
              // A synced workout keeps its device's values: the next sync would overwrite a change.
              <button
                ref={editButton}
                type="button"
                className="secondary small-button"
                aria-label={t.training.editFor(name, day)}
                onClick={() => setMode("edit")}
              >
                {t.training.edit}
              </button>
            )}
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
      {mode === "edit" && (
        <EditWorkoutForm
          workout={workout}
          label={t.training.editFor(name, day)}
          onDone={(saved) => {
            setMode("view");
            if (saved) onEdited(item.current); // the list reloads; this item may move or leave the month
            else refocus.current = true;
          }}
        />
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
  const [error, setError] = useMessage();

  async function submit(event: FormEvent) {
    event.preventDefault();
    // Only what changed is sent (an untouched device RPE is never rounded).
    const feedback: WorkoutFeedback = feedbackChanges(workout, { effort, feeling, pain });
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
      setError(failure(e));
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

/** Correct a workout logged by hand; only the fields changed are sent (feedback stays). */
function EditWorkoutForm({
  workout,
  label,
  onDone,
}: {
  workout: Workout;
  label: string;
  onDone: (saved: boolean) => void;
}) {
  const { api } = useSession();
  const { t, locale } = useI18n();
  const [fields, setFields] = useState<WorkoutFieldsValue>(() => fieldsOf(workout, locale));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useMessage();
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    form.current?.querySelector<HTMLInputElement>("input:checked")?.focus();
  }, []);

  function change(next: WorkoutFieldsValue) {
    setFields(next);
    setError(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const read = readFields(fields, { correcting: true });
    if ("error" in read) {
      setError(read.error);
      return;
    }
    const changes = workoutChanges(workout, read.data);
    if (Object.keys(changes).length === 0) {
      onDone(false); // nothing changed: nothing to send
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.editWorkout(workout.id, changes);
      onDone(true);
    } catch (e) {
      setError(failure(e));
      setBusy(false);
    }
  }

  return (
    <form ref={form} onSubmit={submit} aria-label={label} className="drawer stack">
      <WorkoutFields value={fields} onChange={change} name={`activity-${workout.id}`} />
      <WorkoutNumbers value={fields} onChange={change} />
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="actions">
        <button type="submit" disabled={busy}>
          {busy ? t.training.saving : t.training.saveChanges}
        </button>
        <button type="button" className="ghost" onClick={() => onDone(false)}>
          {t.cancel}
        </button>
      </div>
    </form>
  );
}
