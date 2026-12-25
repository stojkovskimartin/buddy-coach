import type { Checkin, CheckinIn, DeviceValues, ValueSource } from "@buddy/api-client";
import {
  RECOVERY_SOURCE_NAME,
  dayMark,
  editableNumber,
  parseHrv,
  parseRestingHr,
  parseSleepHours,
} from "@buddy/shared";
import { useCallback, useEffect, useRef, useState } from "react";

import { useI18n } from "../i18n";
import { useSession } from "../lib/session";

type Field = "sleep_hours" | "hrv_ms" | "resting_hr";
const PARSE = { sleep_hours: parseSleepHours, hrv_ms: parseHrv, resting_hr: parseRestingHr };
const FIELDS = Object.keys(PARSE) as Field[];
const SOURCE = {
  sleep_hours: "sleep_hours_source",
  hrv_ms: "hrv_source",
  resting_hr: "resting_hr_source",
} as const;

/**
 * The check-in's measured values: sleep hours always, HRV and resting heart rate when a device or
 * the saved check-in has them. A new check-in is filled in with what the athlete's devices have for
 * the day, never over something already typed; an existing one shows what is saved and offers the
 * device's value next to it. Nothing here saves: the form does, when the athlete says so.
 *
 * Device values belong to one day, the server's (`day` in the answer). A form for today that is
 * still open and unanswered on the next day gets that day's (`renew`); one begun the day before
 * (`lateDay`) keeps its own. Showing the tab again asks for them again: a sync may have brought
 * last night's.
 */
export function useDeviceFields(
  initial: Checkin | null,
  day: string | undefined,
  lateDay: (() => string | undefined) | undefined,
) {
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const [texts, setTexts] = useState<Record<Field, string>>(() => {
    const text = (value: number | null | undefined) => (value == null ? "" : editableNumber(value, locale));
    return {
      sleep_hours: text(initial?.sleep_hours),
      hrv_ms: text(initial?.hrv_ms),
      resting_hr: text(initial?.resting_hr),
    };
  });
  const [device, setDevice] = useState<DeviceValues | null>(null);
  const touched = useRef(new Set<Field>());
  /** Every reading this form was given ("hrv_ms 62"), with its source. */
  const given = useRef(new Map<string, ValueSource>());
  const isNew = initial === null;
  const floating = isNew && day === undefined;
  const latest = useRef({ locale, lateDay });
  latest.current = { locale, lateDay };
  const [loaded] = useState(dayMark);
  const request = useRef(0);

  /** Fills a new form's fields the athlete has not touched; null empties them. */
  const show = useCallback(
    (found: DeviceValues | null) => {
      setDevice(found);
      for (const key of FIELDS) {
        const reading = found?.[key];
        if (reading) given.current.set(`${key} ${reading.value}`, reading.source);
      }
      if (!isNew) return;
      const open = FIELDS.filter((key) => !touched.current.has(key));
      const filled = open.map((key) => {
        const value = found?.[key]?.value;
        return [key, value === undefined ? "" : editableNumber(value, latest.current.locale)];
      });
      setTexts((all) => ({ ...all, ...Object.fromEntries(filled) }));
    },
    [isNew],
  );

  const load = useCallback(() => {
    const id = ++request.current;
    loaded.set();
    api.deviceValues(day).then(
      (found) => {
        if (id !== request.current) return;
        const late = latest.current.lateDay?.();
        if (floating && late !== undefined && found.day !== late) return; // came after midnight
        show(found);
      },
      () => undefined, // the check-in works without a device
    );
  }, [api, day, floating, loaded, show]);

  useEffect(() => {
    load();
    const onVisible = () => {
      // Begun the day before: today's values are not for it.
      if (document.visibilityState === "visible" && latest.current.lateDay?.() === undefined) load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      request.current++;
    };
  }, [load]);

  /** On another day than the values were loaded, before anything is answered: today's instead. */
  function renew() {
    if (!floating || !loaded.past() || lateDay?.() !== undefined) return;
    show(null);
    load();
  }

  function change(key: Field, value: string) {
    touched.current.add(key);
    setTexts((all) => ({ ...all, [key]: value }));
  }

  /** Whether the athlete typed something: what the devices filled in is no answer. */
  const typed = [...touched.current].some((key) => texts[key] !== "");
  const parsed = (key: Field) => PARSE[key](texts[key]);
  // A heart field the athlete typed in stays, also when a reload finds no device value any more.
  const shown = FIELDS.filter(
    (key) => key === "sleep_hours" || initial?.[key] != null || device?.[key] != null || touched.current.has(key),
  );
  const valid = shown.every((key) => parsed(key) !== "invalid");
  const prefilled = isNew && shown.some((key) => device?.[key] != null && parsed(key) === device[key].value);

  /** Where the value in a field comes from; null: it is the athlete's own, or there is none. */
  function sourceOf(key: Field): ValueSource | null {
    const value = parsed(key);
    if (value === null || value === "invalid") return null;
    if (value === device?.[key]?.value) return device[key].source;
    if (value === initial?.[key]) return initial?.[SOURCE[key]] ?? null;
    // Taken over before the device's value changed or went: still not the athlete's own.
    return given.current.get(`${key} ${value}`) ?? null;
  }

  const nameOf = (source: ValueSource) =>
    source === "device" ? t.checkin.someDevice : RECOVERY_SOURCE_NAME[source];

  /** What to save (only when `valid`), with the source shown for each value (null: the athlete's
   * own), so a value taken over is never taken for a typed one. A heart value that is not shown is left out: the server
   * keeps what is stored; an emptied one is cleared. */
  function values(): Pick<CheckinIn, Field | (typeof SOURCE)[Field]> {
    const out: ReturnType<typeof values> = {};
    for (const key of shown) {
      const value = parsed(key);
      if (value === "invalid" || (value === null && key === "sleep_hours")) continue;
      out[key] = value;
      out[SOURCE[key]] = sourceOf(key);
    }
    return out;
  }

  const labels = { sleep_hours: t.checkin.sleepHours, hrv_ms: t.checkin.hrv, resting_hr: t.checkin.restingHr };
  const errors = { sleep_hours: s.sleepHoursError, hrv_ms: t.checkin.hrvError, resting_hr: t.checkin.restingHrError };
  const inputs = (
    <>
      {prefilled && <p className="muted small">{t.checkin.prefilled}</p>}
      {shown.map((key) => {
        const invalid = parsed(key) === "invalid";
        const source = sourceOf(key);
        const offered = device?.[key];
        const hint = `checkin-${key}-hint`;
        return (
          <div key={key}>
            <label>
              {labels[key]}
              <input
                type="text"
                inputMode="decimal"
                value={texts[key]}
                aria-invalid={invalid}
                aria-describedby={invalid || source ? hint : undefined}
                onChange={(e) => change(key, e.target.value)}
              />
            </label>
            {invalid && (
              <p id={hint} className="error">
                {errors[key]}
              </p>
            )}
            {source && (
              <p id={hint} className="muted small">
                {t.checkin.from(nameOf(source))}
              </p>
            )}
            {offered && parsed(key) !== offered.value && (
              <button
                type="button"
                className="link"
                onClick={() => change(key, editableNumber(offered.value, locale))}
              >
                {t.checkin.use(editableNumber(offered.value, locale), RECOVERY_SOURCE_NAME[offered.source])}
              </button>
            )}
          </div>
        );
      })}
    </>
  );
  /** The server's day of the values on screen; undefined while there are none or they are old. */
  const deviceDay = loaded.past() && lateDay?.() === undefined ? undefined : device?.day;
  /** A new check-in with values from a device is for their day. */
  const boundDay = floating && shown.some((key) => sourceOf(key) !== null) ? deviceDay : undefined;
  return { inputs, typed, valid, values, renew, deviceDay, boundDay };
}
