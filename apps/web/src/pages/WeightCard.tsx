import type { WeightHistory } from "@buddy/api-client";
import {
  displayWeight,
  formatDate,
  formatWeight,
  parseWeightKg,
  weightUnitLabel,
} from "@buddy/shared";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import { failure, useI18n, useMessage, type TextPick } from "../i18n";
import { useSession } from "../lib/session";
import { useUnits } from "../lib/units";
import { LineChart } from "./Charts";

const RECENT = 5;

type Load = { state: "loading" } | { state: "failed"; error: TextPick } | { state: "ready"; history: WeightHistory };

/** Latest weight, its 90-day trend, quick entry and the last few measurements. Not there while the app
 * hides body-weight numbers (ADR-0021). */
export function WeightCard({
  onLatestDay,
  onChanged,
}: {
  /** Undefined while the numbers are hidden: no shortcut asks for a weight then. */
  onLatestDay?: (day: string | null | undefined) => void;
  /** After a weight was saved or deleted. */
  onChanged?: () => void;
} = {}) {
  const { api } = useSession();
  const i18n = useI18n();
  const { t, s, locale } = i18n;
  const [units] = useUnits();
  const unit = weightUnitLabel(units, locale);
  const w = (value: number) => formatWeight(value, locale, units);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useMessage();
  const request = useRef(0);

  const fetchHistory = useCallback(async () => {
    const id = ++request.current; // only the newest request may update the card
    try {
      const history = await api.listWeights();
      if (id !== request.current) return;
      setLoad({ state: "ready", history });
      onLatestDay?.(history.numbers_paused ? undefined : (history.weights[0]?.day ?? null));
    } catch (e) {
      if (id === request.current)
        setLoad((current) => (current.state === "ready" ? current : { state: "failed", error: failure(e) }));
    }
  }, [api, onLatestDay]);

  useEffect(() => {
    void fetchHistory();
    // Reload when the tab is visible again (e.g. after a weight was logged on the phone).
    const onVisible = () => {
      if (document.visibilityState === "visible") void fetchHistory();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [fetchHistory]);

  async function change(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      onChanged?.();
      await fetchHistory();
      return true;
    } catch (e) {
      setError(failure(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const weight_kg = parseWeightKg(text);
    if (weight_kg === null) {
      setError(({ s }) => s.weightInputError);
      return;
    }
    if (await change(() => api.logWeight({ weight_kg }))) setText("");
  }

  let body;
  if (load.state === "ready" && load.history.numbers_paused) return null;
  if (load.state === "loading") {
    body = <p className="muted">{t.loading}</p>;
  } else if (load.state === "failed") {
    body = (
      <>
        <p role="alert" className="error">
          {load.error(i18n)}
        </p>
        <button type="button" onClick={() => void fetchHistory()}>
          {t.tryAgain}
        </button>
      </>
    );
  } else {
    const { weights, trend } = load.history;
    const latest = weights[0];
    const points = trend.map((p) => ({ day: p.day, value: displayWeight(p.weight_kg, units) }));
    const rawPoints = trend;
    const changeText = s.trendChangeText(rawPoints, units);
    body = latest ? (
      <>
        <p className="kcal">
          <strong>{w(latest.weight_kg)}</strong> {unit}
          <span className="muted"> · {changeText ?? t.weight.measured(formatDate(latest.day, locale, "medium"))}</span>
        </p>
        {points.length > 1 && (
          <LineChart
            label={t.weight.trend(w(rawPoints[0]!.weight_kg), w(rawPoints[rawPoints.length - 1]!.weight_kg), unit)}
            days={[points[0]!.day, points[points.length - 1]!.day]}
            unit={unit}
            series={[{ name: t.progress.trend, points, tone: "accent" }]}
          />
        )}
        <ul className="entries">
          {weights.slice(0, RECENT).map((entry) => (
            <li key={entry.id}>
              <span>
                {w(entry.weight_kg)} {unit}{" "}
                <span className="muted">
                  · {formatDate(entry.day, locale, "medium")} · {s.weightSourceLabel[entry.source]}
                </span>
              </span>
              <button
                type="button"
                className="link"
                disabled={busy}
                aria-label={t.weight.deleteEntry(w(entry.weight_kg), formatDate(entry.day, locale, "medium"), unit)}
                onClick={() => void change(() => api.deleteWeight(entry.id))}
              >
                {t.delete}
              </button>
            </li>
          ))}
        </ul>
      </>
    ) : (
      <p className="muted">{s.weightEmpty}</p>
    );
  }

  return (
    <section className="card" aria-labelledby="weight-title">
      <h2 id="weight-title">{t.weight.title}</h2>
      {body}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <form className="inline" onSubmit={submit} aria-label={t.weight.form}>
        <label>
          {t.weight.input}
          <input id="weight-input" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <button type="submit" disabled={busy || !text.trim()}>
          {t.weight.save}
        </button>
      </form>
    </section>
  );
}
