import type { Checkin, Goal, GoalIn, GoalUpdate, PlannedWeek } from "@buddy/api-client";
import {
  GOAL_LIMITS,
  athleteDay,
  athleteHour,
  briefMode,
  buildDailyBrief,
  daysBefore,
  daysUntil,
  editableNumber,
  formatDate,
  goalDateBounds,
  parseOptionalNumber,
  weighedToday,
  weightGoalPaused,
} from "@buddy/shared";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useLocation } from "react-router-dom";

import { failure, useI18n, useMessage, type Locale, type TextPick } from "../i18n";
import type { Messages } from "../i18n/messages";
import { DateField } from "../lib/DateField";
import { dayPart } from "../lib/greeting";
import { keepFocus, losesFocus } from "../lib/focus";
import { useSession } from "../lib/session";
import { CheckinCard } from "./CheckinCard";
import { TargetsCard, type FoodSummary } from "./TargetsCard";
import { PlannedSessionCard, QuickActions, SessionCard } from "./TodayCards";
import { WeightCard } from "./WeightCard";

const HISTORY_DAYS = 7;

/** The athlete's day at a glance: quick actions, check-in, training, food, goals, weight and the
 * last days. */
export function DashboardPage() {
  const { t, s, locale } = useI18n();
  const { state } = useLocation();
  const [now, setNow] = useState(() => new Date());
  const [historyVersion, setHistoryVersion] = useState(0);
  const [sessionVersion, setSessionVersion] = useState(0);
  const [planVersion, setPlanVersion] = useState(0);
  /** Counts the changes on this page that move the food targets: goals and weights. */
  const [targetsVersion, setTargetsVersion] = useState(0);
  const targetsChanged = useCallback(() => {
    setTargetsVersion((v) => v + 1);
    setPlanVersion((v) => v + 1);
  }, []);
  const [openCheckin, setOpenCheckin] = useState(0);
  const [checkin, setCheckin] = useState<Checkin | null | undefined>(undefined);
  const [weighedOn, setWeighedOn] = useState<string | null | undefined>(undefined);
  /** The server's today (the profile's time zone): undefined while loading, null when it could
   * not be loaded. */
  const [serverToday, setServerToday] = useState<string | null | undefined>(undefined);
  const [hasWorkoutToday, setHasWorkoutToday] = useState<boolean | null>(null);
  const [primarySport, setPrimarySport] = useState<string | null>(null);
  const [plannedWeek, setPlannedWeek] = useState<PlannedWeek | null>(null);
  const [workoutSummary, setWorkoutSummary] = useState<{ count: number; totalMin: number } | null>(null);
  const [targetSummary, setTargetSummary] = useState<FoodSummary | null>(null);
  const eating = targetSummary === "paused" ? null : targetSummary;
  const workoutLogged = useCallback(() => {
    setHasWorkoutToday(null);
    setSessionVersion((v) => v + 1);
    setTargetsVersion((v) => v + 1);
    setPlanVersion((v) => v + 1);
  }, []);
  const brief = buildDailyBrief({
    mode: briefMode(athleteHour(now)),
    readinessScore: checkin?.readiness.score ?? null,
    hasCheckin: checkin === undefined || serverToday == null ? null : checkin !== null,
    plannedSession: plannedWeek?.today_session ?? null,
    workoutsCount: workoutSummary?.count ?? null,
    workoutsMinutes: workoutSummary?.totalMin ?? null,
    eatenKcal: eating?.eatenKcal ?? null,
    targetKcal: eating?.targetKcal ?? null,
    suppressCalories: targetSummary === "paused",
  });

  useEffect(() => {
    // The greeting follows the clock when the tab is shown again (e.g. the next morning).
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      setNow(new Date());
      setHistoryVersion((v) => v + 1); // a dashboard left open overnight shows the new week
      setSessionVersion((v) => v + 1);
      setPlanVersion((v) => v + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  return (
    <main className="stack">
      <header className="page-header">
        <div>
          <h1>{t.greeting[dayPart(now)]}</h1>
          <p className="muted">{formatDate(now, locale, "long")}</p>
        </div>
      </header>
      {brief && (
        <p className="muted small">
          <strong>{s.briefTitle[brief.mode]}:</strong> {s.briefSummary(brief)}
        </p>
      )}
      {(state as { started?: string } | null)?.started === athleteDay(now) && checkin === null && (
        <section className="card" aria-labelledby="first-title">
          <h2 id="first-title">{s.start.firstTitle}</h2>
          <p>{s.start.firstText}</p>
          <button type="button" onClick={() => setOpenCheckin((n) => n + 1)}>
            {s.start.firstButton}
          </button>
        </section>
      )}
      <QuickActions
        // Unknown (still loading, failed, or the server's day not known) counts as done: the
        // cards below are there anyway.
        checkedIn={checkin !== null || serverToday == null}
        weighedToday={weighedToday(weighedOn, serverToday ?? null) !== false}
        onCheckIn={() => setOpenCheckin((n) => n + 1)}
      />
      <div className="dashboard">
        <div className="stack">
          <CheckinCard
            onSaved={() => {
              setHistoryVersion((v) => v + 1);
              setPlanVersion((v) => v + 1);
            }}
            onToday={setCheckin}
            openRequest={openCheckin}
            serverDay={serverToday}
          />
          <PlannedSessionCard
            version={planVersion}
            hasWorkoutToday={hasWorkoutToday}
            primarySport={primarySport}
            onLogged={workoutLogged}
            onWeek={setPlannedWeek}
          />
          <SessionCard
            version={sessionVersion}
            onDay={setServerToday}
            onHasWorkouts={setHasWorkoutToday}
            onWorkoutSummary={setWorkoutSummary}
          />
          <TargetsCard version={targetsVersion} onSummary={setTargetSummary} />
        </div>
        <div className="stack">
          <GoalsCard onChanged={targetsChanged} onPrimarySport={setPrimarySport} />
          <WeightCard onLatestDay={setWeighedOn} onChanged={targetsChanged} />
          <HistoryCard version={historyVersion} today={serverToday} />
        </div>
      </div>
    </main>
  );
}

const editId = (goal: Goal) => `edit-goal-${goal.id}`;

type GoalTab = "active" | "done";

/** Active goals with Edit / Achieved / Abandon; done goals with Reactivate (edited once active). */
function GoalsCard({
  onChanged,
  onPrimarySport,
}: {
  onChanged: () => void;
  onPrimarySport?: (sport: string | null) => void;
}) {
  const { api } = useSession();
  const { t } = useI18n();
  const [goals, setGoals] = useState<Goal[]>([]);
  const [error, setError] = useMessage();
  const [adding, setAdding] = useState(false);
  const [tab, setTab] = useState<GoalTab>("active");
  const [confirming, setConfirming] = useState<Goal | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const focusEdit = useRef<string | null>(null); // the goal whose Edit button gets focus back

  function closeEdit(goal: Goal) {
    if (losesFocus(document.getElementById(editId(goal)))) focusEdit.current = goal.id;
    setEditing((open) => (open === goal.id ? null : open)); // saved late: another goal's form stays
  }

  const load = useCallback(async () => {
    try {
      const list = await api.listGoals();
      setGoals(list);
      const primary = list.find((g) => g.status === "active" && g.priority === "primary");
      onPrimarySport?.(primary?.sport ?? null);
      setError(null);
    } catch (e) {
      setError(failure(e));
    }
  }, [api, onPrimarySport]);

  useEffect(() => {
    void load();
    // A tab left open: the numbers of a weight goal may be held back by now.
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);

  const named = goals.map((g) => (weightGoalPaused(g) ? { ...g, title: t.goalTypes[g.goal_type] } : g));
  const active = named.filter((g) => g.status === "active");
  const done = named.filter((g) => g.status !== "active");
  const hasPrimary = active.some((g) => g.priority === "primary");
  const shown = tab === "active" ? active : done;

  async function setStatus(goal: Goal, status: Goal["status"]) {
    setBusy(true);
    setError(null);
    try {
      await api.updateGoalStatus(goal.id, status);
      onChanged();
      setConfirming(null);
      await load();
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }

  function reactivate(goal: Goal) {
    // The server makes a reactivated main goal the only one: say so before it happens.
    if (goal.priority === "primary" && hasPrimary) setConfirming(goal);
    else void setStatus(goal, "active");
  }

  return (
    <section className="card" aria-labelledby="goals-title">
      <div className="card-header">
        <h2 id="goals-title">{t.dashboard.goals}</h2>
        <button
          type="button"
          className="secondary small-button"
          aria-expanded={adding}
          aria-controls="new-goal"
          ref={toggle}
          onClick={() => setAdding((open) => !open)}
        >
          {adding ? t.close : t.dashboard.newGoal}
        </button>
      </div>
      <div className="segmented" role="group" aria-label={t.dashboard.goalTabs}>
        {(["active", "done"] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={tab === value}
            onClick={() => {
              setTab(value);
              setConfirming(null);
            }}
          >
            {t.dashboard[value]}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {shown.length === 0 ? (
        <p className="muted">{tab === "active" ? t.dashboard.noGoal : t.dashboard.noDone}</p>
      ) : (
        <ul className="goals">
          {shown.map((goal) => (
            <li key={goal.id} className={goal.priority === "primary" && goal.status === "active" ? "primary" : ""}>
              <strong>{goal.title}</strong>
              <span className="muted">
                {!weightGoalPaused(goal) && t.goalTypes[goal.goal_type]}
                {goal.priority === "primary" && t.dashboard.mainGoal}
                {goal.status !== "active" && t.dashboard.status[goal.status]}
                {goal.status === "active" && goal.target_date && t.dashboard.daysToGo(daysUntil(goal.target_date))}
              </span>
              {editing === goal.id && !weightGoalPaused(goal) ? (
                <div id={editId(goal)} className="drawer">
                  <GoalForm
                    goal={goal}
                    hasPrimary={hasPrimary}
                    onSaved={async () => {
                      onChanged();
                      await load();
                      closeEdit(goal);
                    }}
                    onCancel={() => closeEdit(goal)}
                  />
                </div>
              ) : confirming?.id === goal.id ? (
                <div className="confirm" role="group" aria-label={t.dashboard.reactivateGoal(goal.title)}>
                  <p>{t.dashboard.confirmMain(goal.title)}</p>
                  <div className="actions">
                    <button
                      type="button"
                      className="small-button"
                      disabled={busy}
                      onClick={() => void setStatus(goal, "active")}
                    >
                      {t.dashboard.makeMain}
                    </button>
                    <button type="button" className="ghost small-button" onClick={() => setConfirming(null)}>
                      {t.cancel}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="actions">
                  {goal.status === "active" ? (
                    <>
                      {!weightGoalPaused(goal) && (
                        <button
                          type="button"
                          className="secondary small-button"
                          disabled={busy}
                          aria-label={t.dashboard.editGoal(goal.title)}
                          ref={(button) => {
                            if (button && focusEdit.current === goal.id) {
                              focusEdit.current = null;
                              button.focus();
                            }
                          }}
                          onClick={() => {
                            setConfirming(null);
                            setEditing(goal.id);
                          }}
                        >
                          {t.dashboard.edit}
                        </button>
                      )}
                      <button
                        type="button"
                        className="secondary small-button"
                        disabled={busy}
                        aria-label={t.dashboard.markAchieved(goal.title)}
                        onClick={() => void setStatus(goal, "achieved")}
                      >
                        {t.dashboard.achieved}
                      </button>
                      <button
                        type="button"
                        className="ghost small-button"
                        disabled={busy}
                        aria-label={t.dashboard.abandonGoal(goal.title)}
                        onClick={() => void setStatus(goal, "abandoned")}
                      >
                        {t.dashboard.abandon}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="secondary small-button"
                      disabled={busy}
                      aria-label={t.dashboard.reactivateGoal(goal.title)}
                      onClick={() => reactivate(goal)}
                    >
                      {t.dashboard.reactivate}
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding && (
        <div id="new-goal" className="drawer">
          <GoalForm
            hasPrimary={hasPrimary}
            onSaved={async () => {
              onChanged();
              await load();
              setTab("active");
              setAdding(false);
              keepFocus(toggle.current, document.getElementById("new-goal")); // the panel closes
            }}
          />
        </div>
      )}
    </section>
  );
}

/** The last week's check-ins up to the server's today (undefined while loading, null when it
 * could not be loaded: nothing is loaded, never the device's day): only days with one, newest
 * first. */
function HistoryCard({ version, today }: { version: number; today: string | null | undefined }) {
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const [days, setDays] = useState<Checkin[] | null>(null);
  const [error, setError] = useMessage();

  useEffect(() => {
    if (today == null) return;
    let active = true;
    api.listCheckins({ from: daysBefore(today, HISTORY_DAYS - 1), to: today }).then(
      (checkins) => {
        if (!active) return;
        setDays([...checkins].sort((a, b) => b.day.localeCompare(a.day)));
        setError(null);
      },
      (e: unknown) => active && setError(failure(e)),
    );
    return () => {
      active = false;
    };
  }, [api, version, today]);

  return (
    <section className="card" aria-labelledby="history-title">
      <h2 id="history-title">{t.dashboard.recentDays}</h2>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {today === null && <p className="muted">{t.dashboard.recentUnavailable}</p>}
      {today !== null && days === null && !error && <p className="muted">{t.loading}</p>}
      {today !== null && days?.length === 0 && (
        <p className="muted">{t.dashboard.noHistory(HISTORY_DAYS)}</p>
      )}
      {today !== null && days && days.length > 0 && (
        <ul className="history" aria-label={t.dashboard.recentList}>
          {days.map((c) => (
            <li key={c.day}>
              <span className="history-day">{formatDate(c.day, locale, "weekday")}</span>
              <span className={`dot ${c.readiness.level}`} aria-hidden="true" />
              <span className="history-text">{s.readinessText[c.readiness.level]}</span>
              <strong className="history-score">{c.readiness.score}</strong>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** A new goal, or corrections to an active one (`goal`): its type and priority stay, and only
 * the fields changed are sent. `prefill` drafts a new goal (stays in create mode) with canonical
 * metric values. In the guided start (`guided`: the buttons beside "Save and continue") the goal
 * is the main one, its title may stay empty and the page keeps the focus. */
export function GoalForm({
  goal,
  prefill,
  dateHint,
  guided,
  onSaved,
  onCancel,
  hasPrimary,
}: {
  goal?: Goal;
  prefill?: {
    goal_type: GoalIn["goal_type"];
    title?: string;
    sport?: NonNullable<GoalIn["sport"]>;
    event_distance_km?: number;
  };
  /** Under the date, e.g. the month a race is usually in. */
  dateHint?: string;
  guided?: ReactNode;
  onSaved: (created?: Goal) => Promise<void> | void;
  onCancel?: () => void;
  hasPrimary: boolean;
}) {
  const { api } = useSession();
  const { t, locale } = useI18n();
  const [goalType, setGoalType] = useState<GoalIn["goal_type"]>(
    goal?.goal_type ?? prefill?.goal_type ?? "general_fitness",
  );
  const [title, setTitle] = useState(goal?.title ?? prefill?.title ?? "");
  const [sport, setSport] = useState<NonNullable<GoalIn["sport"]>>(
    goal?.sport ?? prefill?.sport ?? (goal?.goal_type === "mountain_sport" ? "hiking" : "running"),
  );
  const [targetDate, setTargetDate] = useState(goal?.target_date ?? "");
  const [targetWeight, setTargetWeight] = useState(numberText(goal?.target_weight_kg, locale));
  const [distance, setDistance] = useState(
    numberText(goal?.event_distance_km ?? prefill?.event_distance_km, locale),
  );
  const [makeMain, setMakeMain] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useMessage();
  const titleInput = useRef<HTMLInputElement>(null);
  const hintId = useId();

  useEffect(() => {
    if (!guided) titleInput.current?.focus();
  }, []);

  const isEndurance = goalType === "endurance_event";
  const needsSport = isEndurance || goalType === "mountain_sport";
  const needsWeight = goalType === "lose_weight" || goalType === "gain_weight";
  const allowsWeight = needsWeight || goalType === "recomposition";
  // The first goal is the main goal; later ones only replace it when the user says so.
  const main = makeMain ?? !hasPrimary;
  const bounds = goalDateBounds();
  const heading = goal ? t.goalForm.edit(goal.title) : t.goalForm.title;
  // An unchanged target date that has passed is kept as it is (the server checks only a new one).
  const dateMin = goal && targetDate === (goal.target_date ?? "") ? undefined : bounds.min;

  function chooseType(next: GoalIn["goal_type"]) {
    setGoalType(next);
    setSport(next === "mountain_sport" ? "hiking" : "running");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const km = isEndurance ? parseOptionalNumber(distance, GOAL_LIMITS.distanceKm) : undefined;
    if (km === null) return setError(outside((t) => t.goalForm.distance, GOAL_LIMITS.distanceKm));
    const kg = allowsWeight ? parseOptionalNumber(targetWeight, GOAL_LIMITS.targetWeightKg) : undefined;
    if (kg === null) return setError(outside((t) => t.goalForm.targetWeight, GOAL_LIMITS.targetWeightKg));
    setError(null);
    setBusy(true);
    try {
      if (goal) {
        const changes = goalChanges(goal, km, kg);
        if (Object.keys(changes).length > 0) await api.updateGoal(goal.id, changes);
        await onSaved();
        return;
      }
      const created: GoalIn = {
        goal_type: goalType,
        title: title.trim() || t.goalTypes[goalType],
        priority: main ? "primary" : "secondary",
      };
      if (needsSport) created.sport = sport;
      if (targetDate) created.target_date = targetDate;
      if (kg !== undefined) created.target_weight_kg = kg;
      if (km !== undefined) created.event_distance_km = km;
      const saved = await api.createGoal(created);
      setTitle("");
      setTargetWeight("");
      setDistance("");
      setTargetDate("");
      setMakeMain(null);
      await onSaved(saved);
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }

  /** What the form changes in a stored goal; an emptied optional target is sent as null. */
  function goalChanges(stored: Goal, km: number | undefined, kg: number | undefined): GoalUpdate {
    const changes: GoalUpdate = {};
    if (title !== stored.title) changes.title = title;
    if (needsSport && sport !== stored.sport) changes.sport = sport;
    const date = targetDate || null;
    if (date !== (stored.target_date ?? null)) changes.target_date = date;
    if ((kg ?? null) !== (stored.target_weight_kg ?? null)) changes.target_weight_kg = kg ?? null;
    if ((km ?? null) !== (stored.event_distance_km ?? null)) changes.event_distance_km = km ?? null;
    return changes;
  }

  return (
    <>
      {!guided && <h3>{heading}</h3>}
      <form onSubmit={submit} onChange={() => setError(null)} aria-label={heading} className="grid">
        <label>
          {t.goalForm.type}
          <select
            value={goalType}
            disabled={goal !== undefined} // the type stays: another type is a new goal
            onChange={(e) => chooseType(e.target.value as GoalIn["goal_type"])}
          >
            {Object.entries(t.goalTypes).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.goalForm.name}
          {guided ? t.goalForm.optional : ""}
          <input
            ref={titleInput}
            required={!guided}
            maxLength={GOAL_LIMITS.titleMax}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        {needsSport && (
          <label>
            {t.goalForm.sport}
            <select
              value={sport}
              onChange={(e) => setSport(e.target.value as NonNullable<GoalIn["sport"]>)}
            >
              {isEndurance ? (
                <>
                  <option value="running">{t.sports.running}</option>
                  <option value="cycling">{t.sports.cycling}</option>
                  <option value="swimming">{t.sports.swimming}</option>
                  <option value="triathlon">{t.sports.triathlon}</option>
                </>
              ) : (
                <>
                  <option value="hiking">{t.sports.hiking}</option>
                  <option value="ski_touring">{t.sports.ski_touring}</option>
                  <option value="alpine_skiing">{t.sports.alpine_skiing}</option>
                  <option value="climbing">{t.sports.climbing}</option>
                </>
              )}
            </select>
          </label>
        )}
        {isEndurance && (
          <label>
            {t.goalForm.distance}
            <input
              inputMode="decimal" // text, so a decimal comma reaches the check
              maxLength={10}
              value={distance}
              onChange={(e) => setDistance(e.target.value)}
            />
          </label>
        )}
        {allowsWeight && (
          <label>
            {t.goalForm.targetWeight}
            {needsWeight ? "" : t.goalForm.optional}
            <input
              inputMode="decimal"
              maxLength={10}
              required={needsWeight}
              value={targetWeight}
              onChange={(e) => setTargetWeight(e.target.value)}
            />
          </label>
        )}
        <DateField
          label={`${t.goalForm.targetDate}${isEndurance ? "" : t.goalForm.optional}`}
          min={dateMin}
          max={bounds.max}
          required={isEndurance}
          value={targetDate}
          onChange={(e) => setTargetDate(e.target.value)}
          aria-describedby={dateHint ? hintId : undefined}
        />
        {dateHint && (
          <p id={hintId} className="muted small span">
            {dateHint}
          </p>
        )}
        {!goal && !guided && (
          <label className="checkbox span">
            <input type="checkbox" checked={main} onChange={(e) => setMakeMain(e.target.checked)} />
            {t.goalForm.makeMain}
            {hasPrimary && main && <span className="muted">{t.goalForm.mainReplaced}</span>}
          </label>
        )}
        {error && (
          <p role="alert" className="error span">
            {error}
          </p>
        )}
        {goal ? (
          <div className="actions span">
            <button type="submit" disabled={busy}>
              {t.goalForm.save}
            </button>
            <button type="button" className="ghost" onClick={onCancel}>
              {t.cancel}
            </button>
          </div>
        ) : guided ? (
          <div className="actions span">
            <button type="submit" disabled={busy}>
              {t.profile.saveContinue}
            </button>
            {guided}
          </div>
        ) : onCancel ? (
          <div className="actions span">
            <button type="submit" disabled={busy}>
              {t.goalForm.add}
            </button>
            <button type="button" className="ghost" onClick={onCancel}>
              {t.cancel}
            </button>
          </div>
        ) : (
          <button type="submit" className="span" disabled={busy}>
            {t.goalForm.add}
          </button>
        )}
      </form>
    </>
  );
}

/** A stored number for a text field: "" when there is none. */
function numberText(value: number | null | undefined, locale: Locale): string {
  return value === null || value === undefined ? "" : editableNumber(value, locale);
}

/** "Distance (km): enter 0.1 to 10000.", without a separator: "10,000" typed back would be 10. */
function outside(label: (t: Messages) => string, { min, max }: { min: number; max: number }): TextPick {
  return ({ t, locale }) => t.numberRange(label(t), editableNumber(min, locale), editableNumber(max, locale));
}
