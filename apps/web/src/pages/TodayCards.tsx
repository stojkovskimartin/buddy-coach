import type { TrainingLoad, Workout } from "@buddy/api-client";
import { mkNumber } from "@buddy/shared";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { useI18n } from "../i18n";
import { CheckIcon, CoachIcon, FoodIcon, ProgressIcon, TrainingIcon } from "../lib/icons";
import { errorMessage, useSession } from "../lib/session";

/** Focus a control further down the dashboard (it scrolls into view with the focus). */
function focusOn(id: string) {
  document.getElementById(id)?.focus();
}

/**
 * Shortcuts to the day's logging flows. Check-in and weight are on the dashboard itself, so
 * their buttons move the focus there, and they are left out once done today.
 */
export function QuickActions({ checkedIn, weighedToday }: { checkedIn: boolean; weighedToday: boolean }) {
  const { t } = useI18n();
  return (
    <div className="quick-actions" role="group" aria-label={t.today.quickActions}>
      {!checkedIn && (
        <button type="button" className="secondary" onClick={() => focusOn("checkin-title")}>
          <CheckIcon />
          {t.today.checkIn}
        </button>
      )}
      <Link to="/food" className="button secondary">
        <FoodIcon />
        {t.today.logMeal}
      </Link>
      <Link to="/training" className="button secondary">
        <TrainingIcon />
        {t.today.logWorkout}
      </Link>
      {!weighedToday && (
        <button type="button" className="secondary" onClick={() => focusOn("weight-input")}>
          <ProgressIcon />
          {t.today.logWeight}
        </button>
      )}
      <Link to="/coach" className="button secondary">
        <CoachIcon />
        {t.dashboard.askCoach}
      </Link>
    </div>
  );
}

type Session = { load: TrainingLoad; workouts: Workout[] };

/**
 * Today's training as logged or synced (there are no planned sessions) and this week's ramp
 * check. `onDay` receives the athlete's today as the server counts it (the profile's time zone).
 */
export function SessionCard({ version, onDay }: { version: number; onDay: (day: string) => void }) {
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<string | null>(null);
  const number = (value: number) => (locale === "mk" ? mkNumber(value) : String(value));

  useEffect(() => {
    let active = true;
    // The default list (last 28 days) always holds today; the load says which day that is.
    Promise.all([api.getTrainingLoad(7), api.listWorkouts()]).then(
      ([load, recent]) => {
        if (!active) return;
        setSession({ load, workouts: recent.filter((w) => w.day === load.today.day) });
        setError(null);
        onDay(load.today.day);
      },
      (e: unknown) => active && setError(errorMessage(e)),
    );
    return () => {
      active = false;
    };
  }, [api, version, onDay]);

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
                      w.distance_km != null ? t.training.km(number(Math.round(w.distance_km * 100) / 100)) : null,
                      w.load > 0 ? t.training.load(Math.round(w.load)) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className={`traffic ${session.load.ramp.verdict === "ok" ? "green" : "amber"}`}>
            {s.rampText[session.load.ramp.verdict](
              Math.round(session.load.ramp.this_week_load),
              Math.round(session.load.ramp.max_allowed_load),
            )}
          </p>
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
