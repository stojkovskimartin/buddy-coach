import type { PlannedWeek, TrainingLoad, Workout } from "@buddy/api-client";
import { dayMark } from "@buddy/shared";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { failure, useI18n, useMessage } from "../i18n";
import { CheckIcon, CoachIcon, FoodIcon, ProgressIcon, TrainingIcon } from "../lib/icons";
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
export function SessionCard({ version, onDay }: { version: number; onDay: (day: string | null) => void }) {
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const [units] = useUnits();
  const [session, setSession] = useState<Session | null>(null);
  const [loaded] = useState(dayMark);
  const [error, setError] = useMessage();

  useEffect(() => {
    let active = true;
    if (loaded.past()) setSession(null); // yesterday's workouts are not today's
    // The default list (last 28 days) always holds today; the load says which day that is.
    Promise.all([api.getTrainingLoad(7), api.listWorkouts()]).then(
      ([load, recent]) => {
        if (!active) return;
        loaded.set();
        setSession({ load, workouts: recent.filter((w) => w.day === load.today.day) });
        setError(null);
        onDay(load.today.day);
      },
      (e: unknown) => {
        if (!active) return;
        setSession(null);
        setError(failure(e));
        onDay(null);
      },
    );
    return () => {
      active = false;
    };
  }, [api, version, onDay, loaded]);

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
export function PlannedSessionCard({ version }: { version: number }) {
  const { api } = useSession();
  const { s } = useI18n();
  const [week, setWeek] = useState<PlannedWeek | null>(null);
  const [loaded] = useState(dayMark);
  const [error, setError] = useMessage();

  useEffect(() => {
    let active = true;
    if (loaded.past()) setWeek(null);
    api.getPlannedWeek().then(
      (next) => {
        if (!active) return;
        loaded.set();
        setWeek(next);
        setError(null);
      },
      (e) => {
        if (active) setError(failure(e));
      },
    );
    return () => {
      active = false;
    };
  }, [api, version, loaded, setError]);

  if (!week && !error) return null;
  return (
    <section className="card" aria-labelledby="planned-session-title">
      <h2 id="planned-session-title">{s.plannedTitle}</h2>
      {error && !week && (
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
        </>
      )}
    </section>
  );
}
