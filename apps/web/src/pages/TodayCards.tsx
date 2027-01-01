import type { ActivityType, PlannedWeek, TrainingLoad, Workout } from "@buddy/api-client";
import {
  EFFORT_VALUES,
  athleteDay,
  calendarFileName,
  dayMark,
  hasCyclingFile,
  hasPlannedWorkout,
  parseWorkoutMinutes,
  plannedStart,
  suggestedPlannedActivity,
  workoutFileName,
} from "@buddy/shared";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { failure, useI18n, useMessage } from "../i18n";
import { CheckIcon, CoachIcon, FoodIcon, ProgressIcon, TrainingIcon } from "../lib/icons";
import { saveFile } from "../lib/saveFile";
import { useSession } from "../lib/session";
import { useUnits } from "../lib/units";
import { RampText, distanceText } from "./TrainingPage";

/**
 * Shortcuts to the day's logging flows. Check-in and weight are on the dashboard itself, so
 * their buttons open the form there; they are shown only once known to be not done today, after
 * the fixed links so the row does not shift while loading.
 */
export function QuickActions({
  checkedIn,
  weighedToday,
  onCheckIn,
}: {
  /** False only when known that there is no check-in today (else the action is hidden). */
  checkedIn: boolean;
  /** False only when known that there is no weight today. */
  weighedToday: boolean;
  onCheckIn: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="quick-actions" role="group" aria-label={t.today.quickActions}>
      <Link to="/food" className="button secondary">
        <FoodIcon />
        {t.today.logMeal}
      </Link>
      <Link to="/training" className="button secondary">
        <TrainingIcon />
        {t.today.logWorkout}
      </Link>
      <Link to="/coach" className="button secondary">
        <CoachIcon />
        {t.dashboard.askCoach}
      </Link>
      {!checkedIn && (
        <button type="button" className="secondary" onClick={onCheckIn}>
          <CheckIcon />
          {t.today.checkIn}
        </button>
      )}
      {!weighedToday && (
        // Focusing the field scrolls it into view.
        <button type="button" className="secondary" onClick={() => document.getElementById("weight-input")?.focus()}>
          <ProgressIcon />
          {t.today.logWeight}
        </button>
      )}
    </div>
  );
}

type Session = { load: TrainingLoad; workouts: Workout[] };

/**
 * Today's training as logged or synced (there are no planned sessions) and this week's ramp
 * check. `onDay` receives the athlete's today as the server counts it (the profile's time zone),
 * or null while unknown: a failed refresh clears the card, so yesterday's workouts never show as
 * today's.
 */
export function SessionCard({
  version,
  onDay,
  onHasWorkouts,
  onWorkoutSummary,
}: {
  version: number;
  onDay: (day: string | null) => void;
  onHasWorkouts?: (has: boolean | null) => void;
  onWorkoutSummary?: (summary: { count: number; totalMin: number } | null) => void;
}) {
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const [units] = useUnits();
  const [session, setSession] = useState<Session | null>(null);
  const [loaded] = useState(dayMark);
  const [error, setError] = useMessage();

  useEffect(() => {
    let active = true;
    if (loaded.past()) {
      setSession(null); // yesterday's workouts are not today's
      onHasWorkouts?.(null);
      onWorkoutSummary?.(null);
    }
    // The default list (last 28 days) always holds today; the load says which day that is.
    Promise.all([api.getTrainingLoad(7), api.listWorkouts()]).then(
      ([load, recent]) => {
        if (!active) return;
        loaded.set();
        const todayWorkouts = recent.filter((w) => w.day === load.today.day);
        setSession({ load, workouts: todayWorkouts });
        setError(null);
        onDay(load.today.day);
        onHasWorkouts?.(todayWorkouts.length > 0);
        onWorkoutSummary?.({
          count: todayWorkouts.length,
          totalMin: todayWorkouts.reduce((sum, w) => sum + w.duration_min, 0),
        });
      },
      (e: unknown) => {
        if (!active) return;
        setSession(null);
        setError(failure(e));
        onDay(null);
        onHasWorkouts?.(null);
        onWorkoutSummary?.(null);
      },
    );
    return () => {
      active = false;
    };
  }, [api, version, onDay, onHasWorkouts, onWorkoutSummary, loaded]);

  return (
    <section className="card" aria-labelledby="session-title">
      <h2 id="session-title">{t.today.session}</h2>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!session && !error && <p className="muted">{t.loading}</p>}
      {session && (
        <>
          {session.workouts.length === 0 ? (
            <p className="muted">{t.today.noWorkout}</p>
          ) : (
            <ul className="entries" aria-label={t.today.workouts}>
              {session.workouts.map((w) => (
                <li key={w.id}>
                  <strong>{s.activityLabel[w.activity]}</strong>{" "}
                  <span className="muted">
                    {[
                      t.training.duration(Math.round(w.duration_min)),
                      w.distance_km != null ? distanceText(w.distance_km, locale, t, units) : null,
                      w.load > 0 ? t.training.load(Math.round(w.load)) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <RampText ramp={session.load.ramp} />
          <div className="actions">
            <Link to="/training" className="button secondary">
              {t.today.training}
            </Link>
          </div>
        </>
      )}
    </section>
  );
}

/** Today's planned session from the periodised week, adapted to check-in readiness and pain. */
export function PlannedSessionCard({
  version,
  hasWorkoutToday = null,
  primarySport = null,
  onLogged,
  onWeek,
}: {
  version: number;
  /** False only when today's workout list loaded empty; null hides the quick-log button. */
  hasWorkoutToday?: boolean | null;
  primarySport?: string | null;
  onLogged?: () => void;
  onWeek?: (week: PlannedWeek | null) => void;
}) {
  const { api } = useSession();
  const { t, s } = useI18n();
  const [week, setWeek] = useState<PlannedWeek | null>(null);
  const [loaded] = useState(dayMark);
  const [error, setError] = useMessage();
  const [open, setOpen] = useState(false);
  const [activity, setActivity] = useState<ActivityType | "">("");
  const [minutes, setMinutes] = useState("");
  const [rpe, setRpe] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useMessage();
  const busyRef = useRef(false);

  useEffect(() => {
    let active = true;
    if (loaded.past()) {
      setWeek(null);
      setOpen(false);
      onWeek?.(null);
    }
    api.getPlannedWeek().then(
      (next) => {
        if (!active) return;
        loaded.set();
        setWeek(next);
        onWeek?.(next);
        setError(null);
      },
      (e) => {
        if (active) setError(failure(e));
      },
    );
    return () => {
      active = false;
    };
  }, [api, version, loaded, onWeek, setError]);

  const canLog =
    week !== null && hasPlannedWorkout(week.today_session) && hasWorkoutToday === false;

  function openConfirm() {
    if (!week) return;
    setActivity(suggestedPlannedActivity(week.today_session.kind, primarySport) as ActivityType | "");
    setMinutes(String(Math.round(week.today_session.duration_min)));
    setRpe("");
    setFormError(null);
    setOpen(true);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!week || busyRef.current) return;
    if (athleteDay(new Date()) !== week.today || loaded.past()) {
      setOpen(false);
      setError(({ s }) => s.plannedDayChanged);
      onLogged?.();
      return;
    }
    if (!activity) {
      setFormError(({ s }) => s.plannedActivityRequired);
      return;
    }
    const duration_min = parseWorkoutMinutes(minutes);
    if (duration_min === null) {
      setFormError(({ s }) => s.plannedMinutesError);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setFormError(null);
    try {
      const parsedRpe = rpe ? Number(rpe) : undefined;
      await api.logWorkout({
        activity,
        started_at: plannedStart(duration_min),
        duration_min,
        ...(parsedRpe !== undefined ? { rpe: parsedRpe } : {}),
      });
      setOpen(false);
      onLogged?.();
    } catch (e) {
      setFormError(failure(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  if (!week && !error) return null;
  return (
    <section className="card" aria-labelledby="planned-session-title">
      <h2 id="planned-session-title">{s.plannedTitle}</h2>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {week && (
        <>
          <p>
            <strong>{s.plannedSessionText(week.today_session)}</strong>
          </p>
          <p className="muted small">
            {s.plannedWeekNote(week.phase, week.target_load, week.pain_reported, week.adapted_for_readiness)}
          </p>
          {week.safe_start && (
            <p className="caution">
              {s.health.safeStart(week.spare_areas ?? [])}{" "}
              <Link to="/onboarding" state={{ health: true }}>
                {s.health.openCheck}
              </Link>
            </p>
          )}
          {canLog && !open && (
            <div className="actions">
              <button type="button" className="secondary" onClick={openConfirm}>
                {s.doneAsPlanned}
              </button>
            </div>
          )}
          {canLog && open && (
            <form className="stack" onSubmit={(e) => void save(e)}>
              <label>
                {s.plannedActivityLabel}
                <select value={activity} onChange={(e) => setActivity(e.target.value as ActivityType | "")}>
                  <option value="">{s.plannedActivityChoose}</option>
                  {(Object.keys(s.activityLabel) as ActivityType[]).map((key) => (
                    <option key={key} value={key}>
                      {s.activityLabel[key]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {s.plannedMinutesLabel}
                <input inputMode="decimal" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
              </label>
              <label>
                {s.plannedRpeLabel}
                <select value={rpe} onChange={(e) => setRpe(e.target.value)}>
                  <option value="">—</option>
                  {EFFORT_VALUES.map((val) => (
                    <option key={val} value={String(val)}>
                      {val}
                    </option>
                  ))}
                </select>
              </label>
              {week.today_session.target_rpe !== null && (
                <p className="muted small">{s.plannedRpeHint(week.today_session.target_rpe)}</p>
              )}
              {formError && (
                <p role="alert" className="error">
                  {formError}
                </p>
              )}
              <div className="actions">
                <button type="submit" disabled={busy}>
                  {s.plannedSave}
                </button>
                <button type="button" className="secondary" disabled={busy} onClick={() => setOpen(false)}>
                  {t.cancel}
                </button>
              </div>
            </form>
          )}
          <PlannedFiles week={week} />
        </>
      )}
    </section>
  );
}

/** Downloads: the week for a calendar app, today's session for a cycling app (not for a rest day
 * or strength training). */
function PlannedFiles({ week }: { week: PlannedWeek }) {
  const { api } = useSession();
  const { s } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useMessage();
  const mountedRef = useRef(true);
  const today = week.today_session;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  async function download(load: () => Promise<Blob>, name: string) {
    setBusy(true);
    setError(null);
    try {
      const file = await load();
      if (mountedRef.current) saveFile(file, name); // not after a logout
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }

  if (!week.sessions.some(hasPlannedWorkout)) return null;
  return (
    <>
      <div className="actions" role="group" aria-label={s.plannedFiles}>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => void download(() => api.exportPlannedWeek(), calendarFileName(week.week_start))}
        >
          {s.plannedCalendarFile}
        </button>
        {hasCyclingFile(today) && (
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => void download(() => api.exportPlannedWorkout(today.day), workoutFileName(today))}
          >
            {s.plannedWorkoutFile}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </>
  );
}
