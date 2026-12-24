import type { Checkin, CheckinIn } from "@buddy/api-client";
import { dayMark, SCALE_VALUES, editableNumber, parseSleepHours, type CheckinScale } from "@buddy/shared";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import { failure, useI18n, useMessage, type TextPick } from "../i18n";
import { checkinSkippedOn, dayPart, skipCheckinOn } from "../lib/greeting";
import { keepFocus } from "../lib/focus";
import { useSession } from "../lib/session";

type Load = { state: "loading" } | { state: "failed"; error: TextPick } | { state: "ready" };

/**
 * Daily check-in: three taps, then today's readiness. Optional: "Not now" folds it away for the
 * server's today (`serverDay`); chosen while that day could not be loaded, it folds away on this
 * page and is remembered for the day once it is known. Asks about the day so far after the morning. Reloads when the tab is shown again.
 */
export function CheckinCard({
  onSaved,
  onToday,
  openRequest = 0,
  serverDay,
}: {
  onSaved?: () => void;
  /** Today's check-in (null: none yet) after each load and save. */
  onToday?: (checkin: Checkin | null) => void;
  /** A new value (a quick action) opens the form, even after "Not now", and focuses it. */
  openRequest?: number;
  /** The athlete's today as the server counts it (the profile's time zone): undefined while
   * loading (the card waits for it), null when it could not be loaded. */
  serverDay: string | null | undefined;
}) {
  const { api } = useSession();
  const i18n = useI18n();
  const { t } = i18n;
  const [part, setPart] = useState(dayPart);
  const [skipped, setSkipped] = useState(() => typeof serverDay === "string" && checkinSkippedOn(serverDay));
  /** "Not now" chosen while the server's day was unknown: remembered once it is known. */
  const pendingSkip = useRef(false);
  const checkInButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const changedByClick = useRef(false);
  const [today, setToday] = useState<Checkin | null>(null);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [editing, setEditing] = useState(false);
  const [saveError, setSaveError] = useMessage();
  const request = useRef(0);
  const [loaded] = useState(dayMark);
  const card = useRef<HTMLElement>(null);
  const [focusForm, setFocusForm] = useState(false);

  const fetchToday = useCallback(async () => {
    const id = ++request.current; // only the newest request may update the card
    if (loaded.past()) {
      // The answers of the day before are neither shown as today's nor changed as today's.
      setLoad({ state: "loading" });
      setToday(null);
      setEditing(false);
    }
    try {
      const checkin = await api.getTodayCheckin();
      if (id !== request.current) return;
      loaded.set();
      setToday(checkin);
      setLoad({ state: "ready" });
      onToday?.(checkin);
    } catch (e) {
      if (id !== request.current) return;
      // After a first successful load, a failed background refresh keeps what is on screen
      // (and anything being typed) and only reports the problem.
      const message = failure(e);
      setLoad((current) => (current.state === "ready" ? current : { state: "failed", error: message }));
      setSaveError(message, true);
    }
  }, [api, onToday, loaded]);

  useEffect(() => {
    void fetchToday();
    // A dashboard left open overnight shows the new day when the tab is visible again.
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      setPart(dayPart());
      void fetchToday();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [fetchToday]);

  useEffect(() => {
    // Keep keyboard focus on the card when the form folds away or opens again.
    if (!changedByClick.current) return;
    changedByClick.current = false;
    if (skipped) checkInButton.current?.focus();
    else heading.current?.focus();
  }, [skipped]);

  useEffect(() => {
    // A new day (or the day becoming known) decides "Not now" again; never the device's day.
    if (typeof serverDay !== "string") return;
    if (pendingSkip.current) {
      pendingSkip.current = false;
      skipCheckinOn(serverDay);
      setSkipped(true);
    } else setSkipped(checkinSkippedOn(serverDay));
  }, [serverDay]);

  useEffect(() => {
    if (!openRequest) return;
    pendingSkip.current = false;
    skipCheckinOn(null);
    setSkipped(false);
    setFocusForm(true);
  }, [openRequest]);

  useEffect(() => {
    // Once the form is on screen (it may still be loading), focus its first answer.
    if (!focusForm) return;
    const first = card.current?.querySelector<HTMLElement>("form input");
    if (!first) return;
    first.focus();
    setFocusForm(false);
  }, [focusForm, load, skipped, editing]);

  function skip(value: boolean) {
    const known = typeof serverDay === "string";
    pendingSkip.current = value && !known;
    if (!value) skipCheckinOn(null);
    else if (known) skipCheckinOn(serverDay);
    changedByClick.current = true;
    setSkipped(value);
  }

  function edit() {
    setEditing(true);
    setFocusForm(true);
  }

  let body;
  if (load.state === "loading" || (load.state === "ready" && !today && serverDay === undefined)) {
    // Without today's check-in, wait for the server's day: it decides whether "Not now" holds.
    body = (
      <p className="muted">{t.loading}</p>
    );
  } else if (load.state === "failed") {
    // Never show an empty form here: saving it would overwrite a check-in we could not load.
    body = (
      <>
        <p role="alert" className="error">
          {load.error(i18n)}
        </p>
        <button type="button" onClick={() => void fetchToday()}>
          {t.tryAgain}
        </button>
      </>
    );
  } else if (today && !editing) {
    body = <ReadinessView checkin={today} onEdit={edit} />;
  } else if (!today && skipped) {
    body = (
      <div className="skipped">
        <p className="muted">{t.checkin.skipped}</p>
        <button type="button" className="secondary" ref={checkInButton} onClick={() => skip(false)}>
          {t.checkin.checkIn}
        </button>
      </div>
    );
  } else {
    body = (
      <>
        {saveError && (
          <p role="alert" className="error">
            {saveError}
          </p>
        )}
        <CheckinForm
          initial={today}
          lateDay={() => (loaded.past() ? (serverDay ?? undefined) : undefined)}
          onSaving={() => setSaveError(null)}
          onSaved={(saved) => {
            request.current++; // a load started before the save must not undo it
            setToday(saved);
            setEditing(false);
            keepFocus(heading.current, card.current?.querySelector("form")); // the form goes
            onSaved?.();
            onToday?.(saved);
            if (loaded.past()) void fetchToday(); // saved past midnight, for the day the form was opened
          }}
          onError={setSaveError}
          {...(today ? {} : { onSkip: () => skip(true) })}
        />
      </>
    );
  }

  return (
    <section className="card" aria-labelledby="checkin-title" ref={card}>
      <div className="card-header">
        <h2 id="checkin-title" ref={heading} tabIndex={-1}>
          {t.checkinPrompt[part]}
        </h2>
        {load.state === "ready" && !today && <span className="badge">{t.checkin.optional}</span>}
      </div>
      {body}
    </section>
  );
}

function ReadinessView({ checkin, onEdit }: { checkin: Checkin; onEdit: () => void }) {
  const { t, s } = useI18n();
  const { score, level, limiting_factors } = checkin.readiness;
  const limiting = s.limitingText(limiting_factors);
  return (
    <div className="readiness">
      <p className={`traffic ${level}`} role="status">
        <strong>{t.checkin.readiness(score)}</strong> – {s.readinessText[level]}
      </p>
      {limiting && <p className="muted">{limiting}</p>}
      {checkin.pain && <p>{s.painNote}</p>}
      <p className="muted small">{s.readinessNote}</p>
      <button type="button" className="link" onClick={onEdit}>
        {t.checkin.change}
      </button>
    </div>
  );
}

/**
 * The three questions, sleep hours and pain. Saves the loaded check-in's day when editing, `day`
 * for a missed day, else today (the server picks it).
 */
export function CheckinForm({
  initial,
  day,
  lateDay,
  onSaving,
  onSaved,
  onError,
  onSkip,
}: {
  initial: Checkin | null;
  /** A missed day to fill in (ISO date); ignored when editing `initial`. */
  day?: string;
  /** The day a new check-in was opened for, when that is over by now. */
  lateDay?: () => string | undefined;
  onSaving: () => void;
  onSaved: (checkin: Checkin) => void;
  onError: (message: TextPick) => void;
  /** Only for a new check-in: fold the card away for today. */
  onSkip?: () => void;
}) {
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const [answers, setAnswers] = useState<Partial<Record<CheckinScale, number>>>(() =>
    initial
      ? { sleep_quality: initial.sleep_quality, soreness: initial.soreness, mood: initial.mood }
      : {},
  );
  const [sleepHours, setSleepHours] = useState(() =>
    initial?.sleep_hours == null ? "" : editableNumber(initial.sleep_hours, locale),
  );
  const [pain, setPain] = useState(initial?.pain ?? false);
  const [busy, setBusy] = useState(false);

  const hours = parseSleepHours(sleepHours);
  const complete =
    s.checkinQuestions.every((q) => answers[q.key] !== undefined) && hours !== "invalid";

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (hours === "invalid" || !complete) return;
    const body: CheckinIn = {
      sleep_quality: answers.sleep_quality!,
      soreness: answers.soreness!,
      mood: answers.mood!,
      pain,
      ...(hours !== null ? { sleep_hours: hours } : {}),
    };
    onSaving();
    setBusy(true);
    try {
      // Editing keeps the day that was loaded; a new check-in lets the server pick today.
      const target = initial?.day ?? day ?? lateDay?.();
      const saved = target ? await api.saveCheckin(target, body) : await api.saveTodayCheckin(body);
      onSaved(saved);
    } catch (e) {
      onError(failure(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} aria-label={t.checkin.form}>
      {s.checkinQuestions.map((q) => (
        <fieldset key={q.key} className="scale">
          <legend>{q.question}</legend>
          <div className="scale-options">
            {SCALE_VALUES.map((value) => (
              <label key={value} className={answers[q.key] === value ? "selected" : ""}>
                <input
                  type="radio"
                  name={q.key}
                  value={value}
                  checked={answers[q.key] === value}
                  onChange={() => setAnswers((a) => ({ ...a, [q.key]: value }))}
                  aria-label={s.scaleOptionLabel(value, q)}
                />
                <span aria-hidden="true">{value}</span>
              </label>
            ))}
          </div>
          <div className="scale-ends muted small" aria-hidden="true">
            <span>{q.low}</span>
            <span>{q.high}</span>
          </div>
        </fieldset>
      ))}
      <label>
        {t.checkin.sleepHours}
        <input
          type="text"
          inputMode="decimal"
          value={sleepHours}
          aria-invalid={hours === "invalid"}
          aria-describedby={hours === "invalid" ? "sleep-hours-error" : undefined}
          onChange={(e) => setSleepHours(e.target.value)}
        />
      </label>
      {hours === "invalid" && (
        <p id="sleep-hours-error" className="error">
          {s.sleepHoursError}
        </p>
      )}
      <label className="checkbox">
        <input type="checkbox" checked={pain} onChange={(e) => setPain(e.target.checked)} />
        {s.painLabel}
      </label>
      <div className="actions">
        <button type="submit" disabled={!complete || busy}>
          {busy ? t.checkin.saving : t.checkin.save}
        </button>
        {onSkip && (
          <button type="button" className="ghost" onClick={onSkip}>
            {t.checkin.notNow}
          </button>
        )}
      </div>
    </form>
  );
}
