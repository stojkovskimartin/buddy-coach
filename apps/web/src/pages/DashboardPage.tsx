import type { Checkin, Goal, GoalIn } from "@buddy/api-client";
import { GOAL_LIMITS, daysBefore, daysUntil, goalDateBounds, weighedToday } from "@buddy/shared";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import { failure, useI18n, useMessage } from "../i18n";
import { dayPart, longDate, shortDay } from "../lib/greeting";
import { useSession } from "../lib/session";
import { CheckinCard } from "./CheckinCard";
import { TargetsCard } from "./TargetsCard";
import { QuickActions, SessionCard } from "./TodayCards";
import { WeightCard } from "./WeightCard";

const HISTORY_DAYS = 7;

/** The athlete's day at a glance: quick actions, check-in, training, food, goals, weight and the
 * last days. */
export function DashboardPage() {
  const { t } = useI18n();
  const [now, setNow] = useState(() => new Date());
  const [historyVersion, setHistoryVersion] = useState(0);
  const [sessionVersion, setSessionVersion] = useState(0);
  const [openCheckin, setOpenCheckin] = useState(0);
  const [checkin, setCheckin] = useState<Checkin | null | undefined>(undefined);
  const [weighedOn, setWeighedOn] = useState<string | null | undefined>(undefined);
  /** The server's today (the profile's time zone): undefined while loading, null when it could
   * not be loaded. */
  const [serverToday, setServerToday] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    // The greeting follows the clock when the tab is shown again (e.g. the next morning).
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      setNow(new Date());
      setHistoryVersion((v) => v + 1); // a dashboard left open overnight shows the new week
      setSessionVersion((v) => v + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  return (
    <main className="stack">
      <header className="page-header">
        <div>
          <h1>{t.greeting[dayPart(now)]}</h1>
          <p className="muted">{longDate(now, t.dateLocale)}</p>
        </div>
      </header>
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
            onSaved={() => setHistoryVersion((v) => v + 1)}
            onToday={setCheckin}
            openRequest={openCheckin}
            serverDay={serverToday}
          />
          <SessionCard version={sessionVersion} onDay={setServerToday} />
          <TargetsCard />
        </div>
        <div className="stack">
          <GoalsCard />
          <WeightCard onLatestDay={setWeighedOn} />
          <HistoryCard version={historyVersion} today={serverToday} />
        </div>
      </div>
    </main>
  );
}

type GoalTab = "active" | "done";

/** Active goals with Achieved / Abandon; done goals with Reactivate. Goals are not edited. */
function GoalsCard() {
  const { api } = useSession();
  const { t } = useI18n();
  const [goals, setGoals] = useState<Goal[]>([]);
  const [error, setError] = useMessage();
  const [adding, setAdding] = useState(false);
  const [tab, setTab] = useState<GoalTab>("active");
  const [confirming, setConfirming] = useState<Goal | null>(null);
  const [busy, setBusy] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    try {
      setGoals(await api.listGoals());
      setError(null);
    } catch (e) {
      setError(failure(e));
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const active = goals.filter((g) => g.status === "active");
  const done = goals.filter((g) => g.status !== "active");
  const hasPrimary = active.some((g) => g.priority === "primary");
  const shown = tab === "active" ? active : done;

  async function setStatus(goal: Goal, status: Goal["status"]) {
    setBusy(true);
    setError(null);
    try {
      await api.updateGoalStatus(goal.id, status);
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
                {t.goalTypes[goal.goal_type]}
                {goal.priority === "primary" && t.dashboard.mainGoal}
                {goal.status !== "active" && t.dashboard.status[goal.status]}
                {goal.status === "active" && goal.target_date && t.dashboard.daysToGo(daysUntil(goal.target_date))}
              </span>
              {confirming?.id === goal.id ? (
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
          <NewGoalForm
            hasPrimary={hasPrimary}
            onCreated={async () => {
              await load();
              setTab("active");
              setAdding(false);
              toggle.current?.focus(); // the panel closes; focus stays on its button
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
  const { t, s } = useI18n();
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
              <span className="history-day">{shortDay(c.day, t.dateLocale)}</span>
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

function NewGoalForm({
  onCreated,
  hasPrimary,
}: {
  onCreated: () => Promise<void>;
  hasPrimary: boolean;
}) {
  const { api } = useSession();
  const { t } = useI18n();
  const [goalType, setGoalType] = useState<GoalIn["goal_type"]>("general_fitness");
  const [title, setTitle] = useState("");
  const [sport, setSport] = useState<NonNullable<GoalIn["sport"]>>("running");
  const [targetDate, setTargetDate] = useState("");
  const [targetWeight, setTargetWeight] = useState("");
  const [distance, setDistance] = useState("");
  const [makeMain, setMakeMain] = useState<boolean | null>(null);
  const [error, setError] = useMessage();
  const titleInput = useRef<HTMLInputElement>(null);

  useEffect(() => titleInput.current?.focus(), []);

  const isEndurance = goalType === "endurance_event";
  const needsSport = isEndurance || goalType === "mountain_sport";
  const needsWeight = goalType === "lose_weight" || goalType === "gain_weight";
  const allowsWeight = needsWeight || goalType === "recomposition";
  // The first goal is the main goal; later ones only replace it when the user says so.
  const main = makeMain ?? !hasPrimary;
  const bounds = goalDateBounds();

  function chooseType(next: GoalIn["goal_type"]) {
    setGoalType(next);
    setSport(next === "mountain_sport" ? "hiking" : "running");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const goal: GoalIn = { goal_type: goalType, title, priority: main ? "primary" : "secondary" };
    if (needsSport) goal.sport = sport;
    if (targetDate) goal.target_date = targetDate;
    if (allowsWeight && targetWeight) goal.target_weight_kg = Number(targetWeight);
    if (isEndurance && distance) goal.event_distance_km = Number(distance);
    try {
      await api.createGoal(goal);
      setTitle("");
      setTargetWeight("");
      setDistance("");
      setTargetDate("");
      setMakeMain(null);
      await onCreated();
    } catch (e) {
      setError(failure(e));
    }
  }

  return (
    <>
      <h3>{t.goalForm.title}</h3>
      <form onSubmit={submit} aria-label={t.goalForm.title} className="grid">
        <label>
          {t.goalForm.type}
          <select value={goalType} onChange={(e) => chooseType(e.target.value as GoalIn["goal_type"])}>
            {Object.entries(t.goalTypes).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.goalForm.name}
          <input
            ref={titleInput}
            required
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
              type="number"
              min={GOAL_LIMITS.distanceKm.min}
              max={GOAL_LIMITS.distanceKm.max}
              step={0.1}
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
              type="number"
              min={GOAL_LIMITS.targetWeightKg.min}
              max={GOAL_LIMITS.targetWeightKg.max}
              step={0.1}
              required={needsWeight}
              value={targetWeight}
              onChange={(e) => setTargetWeight(e.target.value)}
            />
          </label>
        )}
        <label>
          {t.goalForm.targetDate}
          {isEndurance ? "" : t.goalForm.optional}
          <input
            type="date"
            min={bounds.min}
            max={bounds.max}
            required={isEndurance}
            value={targetDate}
            onChange={(e) => setTargetDate(e.target.value)}
          />
        </label>
        <label className="checkbox span">
          <input type="checkbox" checked={main} onChange={(e) => setMakeMain(e.target.checked)} />
          {t.goalForm.makeMain}
          {hasPrimary && main && <span className="muted">{t.goalForm.mainReplaced}</span>}
        </label>
        {error && (
          <p role="alert" className="error span">
            {error}
          </p>
        )}
        <button type="submit" className="span">
          {t.goalForm.add}
        </button>
      </form>
    </>
  );
}
