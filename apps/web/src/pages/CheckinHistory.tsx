import type { Checkin } from "@buddy/api-client";
import { CHECKIN_RANGE_DAYS, MAX_LATE_DAYS, checkinEditable, daysBefore, mkNumber, todayIn } from "@buddy/shared";
import { useCallback, useEffect, useRef, useState } from "react";

import { useI18n } from "../i18n";
import { shortDay } from "../lib/greeting";
import { errorMessage, useSession } from "../lib/session";
import { CheckinForm } from "./CheckinCard";

type Row = { day: string; checkin: Checkin | null };

/**
 * Every check-in, newest first, 92 days at a time. The last 8 days (today and 7 late days, as the
 * server allows) can be changed or, when missed, filled in with the dashboard's form; older ones
 * are read-only. "Today" is the profile's day, recomputed when the page is shown again.
 */
export function CheckinHistory({ onSaved }: { onSaved?: () => void }) {
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const [timeZone, setTimeZone] = useState<string | null | undefined>(undefined);
  const [today, setToday] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [checkins, setCheckins] = useState<Checkin[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const request = useRef(0);

  useEffect(() => {
    let active = true;
    api.getProfile().then(
      (profile) => active && setTimeZone(profile?.timezone ?? null),
      () => active && setTimeZone(null), // the device's day is a fair fallback; the server decides
    );
    return () => {
      active = false;
    };
  }, [api]);

  useEffect(() => {
    if (timeZone === undefined) return;
    setToday(todayIn(timeZone));
    const onVisible = () => {
      if (document.visibilityState === "visible") setToday(todayIn(timeZone));
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [timeZone]);

  const to = today ? daysBefore(today, page * CHECKIN_RANGE_DAYS) : null;
  const from = to ? daysBefore(to, CHECKIN_RANGE_DAYS - 1) : null;

  const load = useCallback(async () => {
    if (!from || !to) return;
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

  // Days of the last 8 without a check-in can still be filled in.
  const rows: Row[] = [];
  if (checkins && today && from && to) {
    const byDay = new Set(checkins.map((c) => c.day));
    const missing = Array.from({ length: MAX_LATE_DAYS + 1 }, (_, i) => daysBefore(today, i)).filter(
      (day) => !byDay.has(day) && day >= from && day <= to,
    );
    rows.push(...checkins.map((c) => ({ day: c.day, checkin: c })), ...missing.map((day) => ({ day, checkin: null })));
    rows.sort((a, b) => b.day.localeCompare(a.day));
  }

  function saved() {
    setEditing(null);
    void load(); // a late check-in can change the readiness of the days after it
    onSaved?.();
  }

  return (
    <section className="card" aria-labelledby="p-history">
      <h2 id="p-history">{t.progress.history}</h2>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {checkins === null && !error && <p className="muted">{t.loading}</p>}
      {checkins && rows.length === 0 && <p className="muted">{t.progress.historyEmpty}</p>}
      {from && to && rows.length > 0 && (
        <ul
          className="history"
          aria-label={t.progress.historyList(shortDay(from, t.dateLocale), shortDay(to, t.dateLocale))}
        >
          {rows.map(({ day: iso, checkin: c }) => {
            const day = shortDay(iso, t.dateLocale);
            const limiting = c ? s.limitingText(c.readiness.limiting_factors) : null;
            const editable = today !== null && checkinEditable(iso, today);
            return (
              <li key={iso} className="history-entry">
                <div className="history-line">
                  <span className="history-day">{day}</span>
                  {c ? (
                    <>
                      <span className={`dot ${c.readiness.level}`} aria-hidden="true" />
                      <span className="history-text">{s.readinessText[c.readiness.level]}</span>
                      <strong className="history-score">{c.readiness.score}</strong>
                    </>
                  ) : (
                    <span className="history-text muted">{t.progress.missing}</span>
                  )}
                </div>
                {c && (
                  <div className="muted small">
                    {[
                      t.progress.sleep(c.sleep_quality, hours(c.sleep_hours)),
                      t.progress.muscles(c.soreness),
                      t.progress.mood(c.mood),
                    ].join(" · ")}
                    {limiting && ` · ${limiting}`}
                  </div>
                )}
                {editing === iso ? (
                  <div className="drawer">
                    <CheckinForm
                      initial={c}
                      day={iso}
                      onSaving={() => setError(null)}
                      onSaved={saved}
                      onError={setError}
                    />
                  </div>
                ) : (
                  editable && (
                    <button
                      type="button"
                      className="link"
                      aria-label={c ? t.progress.editDay(day) : t.progress.addDay(day)}
                      onClick={() => setEditing(iso)}
                    >
                      {c ? t.progress.edit : t.progress.add}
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
