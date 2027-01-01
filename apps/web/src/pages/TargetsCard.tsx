import type { MealDay, NutritionTargets } from "@buddy/api-client";
import { dayMark } from "@buddy/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

import { failure, useI18n, type TextPick } from "../i18n";
import { useSession } from "../lib/session";
import { DayTotals } from "./DayTotals";
import { NumbersPaused } from "./NumbersPaused";

/** What the day's brief takes over; "paused" while the app hides food numbers. */
export type FoodSummary = { eatenKcal: number | null; targetKcal: number | null } | "paused";

type Load =
  | { state: "loading" }
  | { state: "failed"; error: TextPick }
  | { state: "ready"; targets: NutritionTargets | "paused" | null; day: MealDay | null };

/** What was eaten today against the calorie and macro targets, with the reasons behind them. Reloads when the tab is shown
 * again and when `version` changes (something on the page moved the targets). */
export function TargetsCard({
  version,
  onSummary,
}: {
  version: number;
  onSummary?: (summary: FoodSummary | null) => void;
}) {
  const { api } = useSession();
  const i18n = useI18n();
  const { t, s } = i18n;
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const request = useRef(0);
  const readyRef = useRef(false);
  const [loaded] = useState(dayMark);

  const fetchTargets = useCallback(async () => {
    const id = ++request.current; // only the newest request may update the card
    if (loaded.past()) {
      readyRef.current = false;
      setLoad({ state: "loading" }); // yesterday's numbers are not today's
      onSummary?.(null);
    }
    try {
      // The diary is optional here: without it the targets still show.
      const [targets, day] = await Promise.all([api.getTodayTargets(), api.getMealDay().catch(() => null)]);
      if (id !== request.current) return;
      loaded.set();
      readyRef.current = true;
      setLoad({ state: "ready", targets, day });
      onSummary?.(
        targets === "paused"
          ? targets
          : { eatenKcal: day ? day.totals.kcal : null, targetKcal: targets ? targets.kcal : null },
      );
    } catch (e) {
      // A failed background refresh keeps the numbers on screen.
      if (id === request.current && !readyRef.current) {
        onSummary?.(null);
        setLoad({ state: "failed", error: failure(e) });
      }
    }
  }, [api, loaded, onSummary]);

  useEffect(() => {
    void fetchTargets();
  }, [fetchTargets, version]);

  useEffect(() => {
    // A dashboard left open overnight shows the new day's targets when the tab is visible again.
    const onVisible = () => {
      if (document.visibilityState === "visible") void fetchTargets();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [fetchTargets]);

  let body;
  if (load.state === "loading") {
    body = <p className="muted">{t.loading}</p>;
  } else if (load.state === "failed") {
    body = (
      <>
        <p role="alert" className="error">
          {load.error(i18n)}
        </p>
        <button type="button" onClick={() => void fetchTargets()}>
          {t.tryAgain}
        </button>
      </>
    );
  } else if (load.targets === "paused") {
    return (
      <section className="card">
        <NumbersPaused />
      </section>
    );
  } else if (!load.targets) {
    body = <p className="muted">{s.noTargets}</p>;
  } else {
    const targets = load.targets;
    body = (
      <>
        <DayTotals eaten={load.day?.totals ?? null} targets={targets} />
        <p className="muted">{s.energyGoalText[targets.goal]}</p>
        {targets.reasons.length > 0 && (
          <ul className="muted small">
            {s.targetReasons(targets.reasons).map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        )}
        {targets.reasons.some((r) => r.code === "movement_assumed") && (
          <p className="small">
            <Link to="/onboarding" state={{ movement: true }}>
              {s.start.sayMovement}
            </Link>
          </p>
        )}
      </>
    );
  }

  return (
    <section className="card" aria-labelledby="targets-title">
      <h2 id="targets-title">{t.targets.title}</h2>
      {body}
    </section>
  );
}
