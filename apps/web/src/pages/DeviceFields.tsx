import type { Checkin, CheckinIn, DeviceValues, RecoverySource } from "@buddy/api-client";
import {
  RECOVERY_SOURCE_NAME,
  editableNumber,
  parseHrv,
  parseRestingHr,
  parseSleepHours,
} from "@buddy/shared";
import { useEffect, useRef, useState } from "react";

import { useI18n } from "../i18n";
import { useSession } from "../lib/session";

type Field = "sleep_hours" | "hrv_ms" | "resting_hr";
const PARSE = { sleep_hours: parseSleepHours, hrv_ms: parseHrv, resting_hr: parseRestingHr };
const FIELDS = Object.keys(PARSE) as Field[];

/**
 * The check-in's measured values: sleep hours always, HRV and resting heart rate when a device or
 * the saved check-in has them. A new check-in is filled in with what the athlete's devices have for
 * the day, never over something already typed; an existing one shows what is saved and offers the
 * device's value next to it. Nothing here saves: the form does, when the athlete says so.
 */
export function useDeviceFields(initial: Checkin | null, day: string | undefined) {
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
  const isNew = initial === null;
  const language = useRef(locale);
  language.current = locale;

  useEffect(() => {
    let current = true;
    api.deviceValues(day).then(
      (found) => {
        if (!current) return;
        setDevice(found);
        if (!isNew) return;
        const open = FIELDS.filter((key) => found[key] && !touched.current.has(key));
        const filled = open.map((key) => [key, editableNumber(found[key]!.value, language.current)]);
        setTexts((all) => ({ ...all, ...Object.fromEntries(filled) }));
      },
      () => undefined, // the check-in works without a device
    );
    return () => {
      current = false;
    };
  }, [api, day, isNew]);

  function change(key: Field, value: string) {
    touched.current.add(key);
    setTexts((all) => ({ ...all, [key]: value }));
  }

  /** Whether the athlete typed something: what the devices filled in is no answer. */
  const typed = [...touched.current].some((key) => texts[key] !== "");
  const parsed = (key: Field) => PARSE[key](texts[key]);
  const shown = FIELDS.filter((key) => key === "sleep_hours" || initial?.[key] != null || device?.[key] != null);
  const valid = shown.every((key) => parsed(key) !== "invalid");
  const prefilled = isNew && shown.some((key) => device?.[key] != null && parsed(key) === device[key].value);

  const saved: Record<Field, RecoverySource | null | undefined> = {
    sleep_hours: initial?.sleep_hours_source,
    hrv_ms: initial?.hrv_source,
    resting_hr: initial?.resting_hr_source,
  };
  /** Where the value in a field comes from; null: it is the athlete's own, or there is none. */
  function sourceOf(key: Field): RecoverySource | null {
    const value = parsed(key);
    if (value === null || value === "invalid") return null;
    if (value === device?.[key]?.value) return device[key].source;
    return value === initial?.[key] ? (saved[key] ?? null) : null;
  }

  /** What to save (only when `valid`). A heart value that is not shown is left out: the server
   * keeps what is stored; an emptied one is cleared. */
  function values(): Pick<CheckinIn, Field> {
    const out: Pick<CheckinIn, Field> = {};
    for (const key of shown) {
      const value = parsed(key);
      if (value !== "invalid" && (value !== null || key !== "sleep_hours")) out[key] = value;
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
                {t.checkin.from(RECOVERY_SOURCE_NAME[source])}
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
  return { inputs, typed, valid, values };
}
