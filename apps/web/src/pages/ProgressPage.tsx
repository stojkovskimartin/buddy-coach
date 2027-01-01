import type { Checkin, DailyTotals, NutritionTargets, TrainingLoad, WeightHistory } from "@buddy/api-client";
import {
  CHECKIN_RANGE_DAYS,
  PROGRESS_RANGES,
  athleteDay,
  currentStreak,
  daysBefore,
  displayWeight,
  formatWeight,
  longestStreak,
  reviewAnchorDay,
  summarizeWindow,
  trainingLoadDaysCount,
  weightUnitLabel,
} from "@buddy/shared";
import { useCallback, useEffect, useRef, useState } from "react";

import { failure, useI18n, useMessage } from "../i18n";
import { useSession } from "../lib/session";
import { useUnits } from "../lib/units";
import { BarChart, LineChart } from "./Charts";
import { CheckinHistory } from "./CheckinHistory";
import { NumbersPaused } from "./NumbersPaused";
import { PhotoStrip } from "./Photos";

interface Data {
  weights: WeightHistory;
  food: DailyTotals[];
  targets: NutritionTargets | "paused" | null;
  load: TrainingLoad;
  checkins: Checkin[];
  /** The period these results are for, so charts never mix a new period with old data. */
  days: number;
  range: readonly [string, string];
  checkinRange: readonly [string, string];
}

/** Everything in one place, over 4 weeks, 3 months or a year: weight, food, training, readiness. */
export function ProgressPage() {
  const { api } = useSession();
  const { t, s } = useI18n();
  const [days, setDays] = useState<number>(PROGRESS_RANGES[0].days);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useMessage();
  // The history goes under the readiness chart once the page has loaded, and stays (keeping its
  // paging) while another period loads.
  const [loadedOnce, setLoadedOnce] = useState(false);
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current; // only the newest range may update the page
    setData(null);
    const to = athleteDay();
    const from = daysBefore(to, days - 1);
    const checkinFrom = days > CHECKIN_RANGE_DAYS ? daysBefore(to, CHECKIN_RANGE_DAYS - 1) : from;
    try {
      const [weights, food, targets, trainingLoad, checkins] = await Promise.all([
        api.listWeights({ from, to }),
        api.listDailyTotals({ from, to }),
        api.getTodayTargets(),
        api.getTrainingLoad(days),
        api.listCheckins({ from: checkinFrom, to }),
      ]);
      if (id !== request.current) return;
      setData({
        weights,
        food,
        targets,
        load: trainingLoad,
        checkins,
        days,
        range: [from, to],
        checkinRange: [checkinFrom, to],
      });
      setLoadedOnce(true);
      setError(null);
    } catch (e) {
      if (id === request.current) setError(failure(e));
    }
  }, [api, days]);

  useEffect(() => {
    void load();
  }, [load]);

  const shownPaused = data && data.weights.numbers_paused === true;
  useEffect(() => {
    // A tab left open: loaded again only when the numbers are hidden by now, or not any more.
    const onVisible = () => {
      if (document.visibilityState !== "visible" || shownPaused === null) return;
      api.getTodayTargets().then(
        (targets) => {
          if ((targets === "paused") !== shownPaused) void load();
        },
        () => undefined,
      );
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [api, load, shownPaused]);

  /** After a check-in was changed below, the readiness chart shows the new scores. */
  async function refreshCheckins() {
    const id = request.current;
    const range = data?.checkinRange;
    if (!range) return;
    try {
      const checkins = await api.listCheckins({ from: range[0], to: range[1] });
      if (id === request.current) setData((d) => d && { ...d, checkins });
    } catch (e) {
      if (id === request.current) setError(failure(e));
    }
  }

  return (
    <main className="stack">
      <section className="card">
        <h1>{t.progress.title}</h1>
        <div className="segmented" role="group" aria-label={t.progress.period}>
          {PROGRESS_RANGES.map((r) => (
            <button key={r.days} type="button" aria-pressed={days === r.days} onClick={() => setDays(r.days)}>
              {s.rangeLabel[r.days]}
            </button>
          ))}
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {!data && !error && <p className="muted">{t.loading}</p>}
      </section>
      {data && <Sections data={data} />}
      {loadedOnce && <CheckinHistory onSaved={() => void refreshCheckins()} />}
    </main>
  );
}

function Sections({ data }: { data: Data }) {
  const { t, s, locale } = useI18n();
  const [units] = useUnits();
  const unit = weightUnitLabel(units, locale);
  const w = (value: number) => formatWeight(value, locale, units);
  const { weights, targets, load, checkins, days, range, checkinRange } = data;
  /** The app hides food and body-weight numbers, in the summaries too (ADR-0021). */
  const quiet = weights.numbers_paused === true || targets === "paused";
  const food = quiet ? [] : data.food;
  const trend = weights.trend.map((p) => ({ day: p.day, value: displayWeight(p.weight_kg, units) }));
  const measured = weights.weights.map((entry) => ({
    day: entry.day,
    value: displayWeight(entry.weight_kg, units),
  }));
  const readiness = checkins.map((c) => ({ day: c.day, value: c.readiness.score }));
  const today = range[1];
  const checkinDays = checkins.map((c) => c.day);
  const foodDays = food.map((d) => d.day);
  const checkinWindow = Math.min(days, CHECKIN_RANGE_DAYS);
  const activeTrainingDays = trainingLoadDaysCount(load.days);
  const anchor = reviewAnchorDay(load.today.day, today);
  const reviewInput = { weights: quiet ? { trend: [] } : weights, food, load, checkins, today: anchor };
  const prev7 = summarizeWindow(reviewInput, daysBefore(anchor, 7), 7, {
    exactTotalLoad: load.ramp?.last_week_load,
  });
  const last7 = summarizeWindow(reviewInput, anchor, 7, {
    exactTotalLoad: load.ramp?.this_week_load,
  });
  const last30 = days >= 30 ? summarizeWindow(reviewInput, anchor, 30) : null;

  return (
    <>
      <section className="card" aria-labelledby="p-review">
        <h2 id="p-review">{s.reviewTitle(last30 !== null)}</h2>
        <p>
          <strong>{s.reviewLast7Label}:</strong> {s.reviewSummary(last7, prev7.totalLoad, units)}
        </p>
        <p>
          <strong>{s.reviewPrev7Label}:</strong> {s.reviewSummary(prev7, undefined, units)}
        </p>
        {last30 && (
          <p>
            <strong>{s.reviewLast30Label}:</strong> {s.reviewSummary(last30, undefined, units)}
          </p>
        )}
      </section>

      <section className="card" aria-labelledby="p-consistency">
        <h2 id="p-consistency">{s.consistencyTitle}</h2>
        <p>
          <strong>{s.streakCheckinsLabel}:</strong>{" "}
          {s.streakSummary(
            currentStreak(checkinDays, today),
            longestStreak(checkinDays, today),
            checkinWindow,
            days > CHECKIN_RANGE_DAYS,
          )}
        </p>
        {!quiet && (
          <p>
            <strong>{s.streakFoodLabel}:</strong>{" "}
            {s.streakSummary(currentStreak(foodDays, today), longestStreak(foodDays, today), days)}
          </p>
        )}
        <p>
          <strong>{s.streakTrainingLabel}:</strong> {s.trainingDaysSummary(activeTrainingDays, days)}
        </p>
        <p className="muted small">{s.trainingDaysNote}</p>
      </section>

      {quiet ? (
        <section className="card">
          <NumbersPaused />
        </section>
      ) : (
        <>
          <section className="card" aria-labelledby="p-weight">
            <h2 id="p-weight">{t.progress.weight}</h2>
            {trend.length === 0 ? (
              <p className="muted">{t.progress.noWeights}</p>
            ) : (
              <>
                <p>
                  {s.trendChangeText(weights.trend, units) ??
                    t.progress.latest(w(weights.weights[0]?.weight_kg ?? 0), unit)}
                </p>
                <LineChart
                  label={t.progress.weightChart(days)}
                  days={range}
                  unit={unit}
                  series={[
                    { name: t.progress.measured, points: measured, tone: "muted" },
                    { name: t.progress.trend, points: trend, tone: "accent" },
                  ]}
                />
              </>
            )}
          </section>

          <section className="card" aria-labelledby="p-food">
            <h2 id="p-food">{t.progress.food}</h2>
            {food.length === 0 ? (
              <p className="muted">{t.progress.noFood}</p>
            ) : (
              <>
                <p>{s.foodSummary(food, targets)}</p>
                <BarChart
                  label={t.progress.kcalChart(days, targets?.kcal ?? null)}
                  name={t.progress.kcal}
                  days={range}
                  unit={t.units.kcal}
                  target={targets?.kcal ?? null}
                  points={food.map((d) => ({ day: d.day, value: Math.round(d.kcal) }))}
                />
              </>
            )}
          </section>
        </>
      )}

      <section className="card" aria-labelledby="p-training">
        <h2 id="p-training">{t.progress.training}</h2>
        {load.days.every((d) => d.load === 0) ? (
          <p className="muted">{t.progress.noWorkouts}</p>
        ) : (
          <>
            <p>{s.trainingSummary(load.today, load.acute_chronic_ratio)}</p>
            <LineChart
              label={t.progress.loadChart(days)}
              days={range}
              unit=""
              series={[
                {
                  name: t.progress.fitness,
                  points: load.days.map((d) => ({ day: d.day, value: d.fitness })),
                  tone: "accent",
                },
                {
                  name: t.progress.fatigue,
                  points: load.days.map((d) => ({ day: d.day, value: d.fatigue })),
                  tone: "warm",
                },
              ]}
            />
          </>
        )}
      </section>

      <section className="card" aria-labelledby="p-photos">
        <h2 id="p-photos">{t.progress.photos}</h2>
        <PhotoStrip kind="progress" title={t.progress.photos} range={{ from: range[0], to: range[1] }} />
        <p className="muted small">{t.progress.photosNote}</p>
      </section>

      <section className="card" aria-labelledby="p-readiness">
        <h2 id="p-readiness">{t.progress.readiness}</h2>
        {readiness.length === 0 ? (
          <p className="muted">{t.progress.noCheckins}</p>
        ) : (
          <>
            <p>{s.readinessSummary(readiness.map((r) => r.value), days)}</p>
            <LineChart
              label={t.progress.readinessChart}
              days={checkinRange}
              unit=""
              values={[0, 100]}
              series={[{ name: t.progress.readiness, points: readiness, tone: "accent" }]}
            />
          </>
        )}
      </section>
    </>
  );
}
