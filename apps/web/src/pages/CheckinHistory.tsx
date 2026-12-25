import type { Checkin, ValueSource } from "@buddy/api-client";
import { CHECKIN_RANGE_DAYS, MAX_LATE_DAYS, RECOVERY_SOURCE_NAME, checkinEditable, daysBefore, formatDate, formatNumber, todayIn } from "@buddy/shared";
import { useCallback, useEffect, useRef, useState } from "react";

import { failure, useI18n, useMessage } from "../i18n";
import { losesFocus } from "../lib/focus";
import { useSession } from "../lib/session";
import { CheckinForm } from "./CheckinCard";

/** Days shown before "Show more": two weeks. */
const FIRST_DAYS = 14;

/** The button that opened the form is gone: focus goes on in the form. */
function focusFirstAnswer(form: HTMLElement | null) {
  (form?.querySelector<HTMLElement>("input:checked") ?? form?.querySelector("input"))?.focus();
}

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
  const [error, setError] = useMessage();
  const [editing, setEditing] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const focusEdit = useRef<string | null>(null); // the day whose button gets focus back
  const open = useRef<string | null>(null); // `editing` for a save that ends later
  open.current = editing;
  const list = useRef<HTMLUListElement>(null);
  const firstMore = useRef<HTMLLIElement>(null);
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
      if (id === request.current) setError(failure(e));
    }
  }, [api, from, to]);

  useEffect(() => {
    setCheckins(null);
    setEditing(null);
    setShowAll(false);
    void load();
  }, [load]);

  useEffect(() => {
    // The button is gone: keyboard users go on with the first row it brought.
    if (showAll) firstMore.current?.focus();
  }, [showAll]);

  const number = (value: number | null | undefined) =>
    value === null || value === undefined ? null : formatNumber(value, locale);

  /** " (WHOOP)" after a value taken from a device; nothing after the athlete's own. */
  const device = (source: ValueSource | null | undefined) =>
    source ? ` (${source === "device" ? t.checkin.someDevice : RECOVERY_SOURCE_NAME[source]})` : "";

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

  function saved(day: string) {
    if (open.current === day) {
      // Not when saved late: another day's form is open by then.
      if (losesFocus(list.current?.querySelector("form"))) focusEdit.current = day;
      setEditing(null);
    }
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
          ref={list}
          className="history"
          aria-label={t.progress.historyList(formatDate(from, locale, "weekday"), formatDate(to, locale, "weekday"))}
        >
          {(showAll ? rows : rows.slice(0, FIRST_DAYS)).map(({ day: iso, checkin: c }, index) => {
            const day = formatDate(iso, locale, "weekday");
            const limiting = c ? s.limitingText(c.readiness.limiting_factors) : null;
            const editable = today !== null && checkinEditable(iso, today);
            return (
              <li
                key={iso}
                className="history-entry"
                {...(index === FIRST_DAYS ? { ref: firstMore, tabIndex: -1 } : {})}
              >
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
                      t.progress.sleep(c.sleep_quality, number(c.sleep_hours)) + device(c.sleep_hours_source),
                      t.progress.muscles(c.soreness),
                      t.progress.mood(c.mood),
                      ...(c.hrv_ms == null ? [] : [t.progress.hrv(number(c.hrv_ms)!) + device(c.hrv_source)]),
                      ...(c.resting_hr == null
                        ? []
                        : [t.progress.restingHr(number(c.resting_hr)!) + device(c.resting_hr_source)]),
                    ].join(" · ")}
                    {limiting && ` · ${limiting}`}
                  </div>
                )}
                {editing === iso ? (
                  <div className="drawer" ref={focusFirstAnswer}>
                    <CheckinForm
                      initial={c}
                      day={iso}
                      onSaving={() => setError(null)}
                      onSaved={() => saved(iso)}
                      onError={setError}
                    />
                  </div>
                ) : (
                  editable && (
                    <button
                      type="button"
                      className="link"
                      ref={(button) => {
                        if (button && focusEdit.current === iso) {
                          focusEdit.current = null;
                          button.focus();
                        }
                      }}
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
      {!showAll && rows.length > FIRST_DAYS && (
        <button type="button" className="secondary block show-more" onClick={() => setShowAll(true)}>
          {t.progress.showMore}
        </button>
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
