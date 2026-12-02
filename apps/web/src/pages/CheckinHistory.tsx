import type { Checkin } from "@buddy/api-client";
import { CHECKIN_RANGE_DAYS, checkinEditable, daysBefore, localToday, mkNumber } from "@buddy/shared";
import { useCallback, useEffect, useRef, useState } from "react";

import { useI18n } from "../i18n";
import { shortDay } from "../lib/greeting";
import { errorMessage, useSession } from "../lib/session";
import { CheckinForm } from "./CheckinCard";

/**
 * Every check-in, newest first, 92 days at a time. The last 8 days (today and 7 late days, as the
 * server allows) can be changed with the dashboard's form; older ones are read-only.
 */
export function CheckinHistory({ onSaved }: { onSaved?: () => void }) {
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const [today] = useState(() => localToday());
  const [page, setPage] = useState(0);
  const [checkins, setCheckins] = useState<Checkin[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const request = useRef(0);

  const to = daysBefore(today, page * CHECKIN_RANGE_DAYS);
  const from = daysBefore(to, CHECKIN_RANGE_DAYS - 1);

  const load = useCallback(async () => {
    const id = ++request.current; // only the newest window may update the list
    try {
      const list = await api.listCheckins({ from, to });
      if (id !== request.current) return;
      setCheckins([...list].sort((a, b) => b.day.localeCompare(a.day)));
      setError(null);
    } catch (e) {
      if (id === request.current) setError(errorMessage(e));
    }
  }, [api, from, to]);

  useEffect(() => {
    setCheckins(null);
    setEditing(null);
    void load();
  }, [load]);

  const hours = (value: number | null | undefined) =>
    value === null || value === undefined ? null : locale === "mk" ? mkNumber(value) : String(value);
  const fromText = shortDay(from, t.dateLocale);
  const toText = shortDay(to, t.dateLocale);

  return (
    <section className="card" aria-labelledby="p-history">
      <h2 id="p-history">{t.progress.history}</h2>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {checkins === null && !error && <p className="muted">{t.loading}</p>}
      {checkins?.length === 0 && <p className="muted">{t.progress.historyEmpty}</p>}
      {checkins && checkins.length > 0 && (
        <ul className="history" aria-label={t.progress.historyList(fromText, toText)}>
          {checkins.map((c) => {
            const day = shortDay(c.day, t.dateLocale);
            const limiting = s.limitingText(c.readiness.limiting_factors);
            return (
              <li key={c.day} className="history-entry">
                <div className="history-line">
                  <span className="history-day">{day}</span>
                  <span className={`dot ${c.readiness.level}`} aria-hidden="true" />
                  <span className="history-text">{s.readinessText[c.readiness.level]}</span>
                  <strong className="history-score">{c.readiness.score}</strong>
                </div>
                <div className="muted small">
                  {[
                    t.progress.sleep(c.sleep_quality, hours(c.sleep_hours)),
                    t.progress.muscles(c.soreness),
                    t.progress.mood(c.mood),
                  ].join(" · ")}
                  {limiting && ` · ${limiting}`}
                </div>
                {editing === c.day ? (
                  <div className="drawer">
                    <CheckinForm
                      initial={c}
                      onSaving={() => setError(null)}
                      onSaved={() => {
                        setEditing(null);
                        void load(); // a late check-in can change the readiness of the days after it
                        onSaved?.();
                      }}
                      onError={setError}
                    />
                  </div>
                ) : (
                  checkinEditable(c.day, today) && (
                    <button
                      type="button"
                      className="link"
                      aria-label={t.progress.editDay(day)}
                      onClick={() => setEditing(c.day)}
                    >
                      {t.progress.edit}
                    </button>
                  )
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="actions">
        <button type="button" className="secondary small-button" onClick={() => setPage((p) => p + 1)}>
          {t.progress.older}
        </button>
        <button
          type="button"
          className="secondary small-button"
          disabled={page === 0}
          onClick={() => setPage((p) => Math.max(0, p - 1))}
        >
          {t.progress.newer}
        </button>
      </div>
    </section>
  );
}
