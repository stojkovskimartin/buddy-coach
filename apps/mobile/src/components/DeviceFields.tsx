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
import { StyleSheet, Text, TextInput, View } from "react-native";

import { useI18n } from "../i18n";
import { useSession } from "../lib/session";
import { TOUCH_TARGET, font, radius, space, themed } from "../theme";
import { Button } from "./ui";

type Field = "sleep_hours" | "hrv_ms" | "resting_hr";
const PARSE = { sleep_hours: parseSleepHours, hrv_ms: parseHrv, resting_hr: parseRestingHr };
const FIELDS = Object.keys(PARSE) as Field[];
const SOURCE = {
  sleep_hours: "sleep_hours_source",
  hrv_ms: "hrv_source",
  resting_hr: "resting_hr_source",
} as const;

/**
 * The check-in's measured values, by the rules of the web's `DeviceFields`: a new check-in is
 * filled in with what the athlete's devices have for the day, never over something typed; an
 * existing one shows what is saved and offers the device's value below it. Nothing here saves.
 *
 * Device values belong to one day, the server's (`day` in the answer). A form still unanswered on
 * the next day gets that day's (`renew`); one begun the day before (`lateDay`) keeps its own. A new
 * `reloadKey` asks for them again.
 */
export function useDeviceFields(initial: Checkin | null, lateDay: () => string | undefined, reloadKey: number) {
  const styles = useStyles();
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
  const day = initial?.day;
  const isNew = initial === null;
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
        const late = isNew ? latest.current.lateDay() : undefined;
        if (late !== undefined && found.day !== late) return; // came after midnight
        show(found);
      },
      () => undefined, // the check-in works without a device
    );
  }, [api, day, isNew, loaded, show]);

  useEffect(() => {
    // Begun the day before: today's values are not for it.
    if (!isNew || latest.current.lateDay() === undefined) load();
  }, [load, isNew, reloadKey]);
  useEffect(() => () => void request.current++, []);

  /** On another day than the values were loaded, before anything is answered: today's instead. */
  function renew() {
    if (!isNew || !loaded.past() || lateDay() !== undefined) return;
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
   * own). A heart value that is not shown is left out: the server keeps what is stored; an emptied
   * one is cleared. */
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
      {prefilled && <Text style={styles.small}>{t.checkin.prefilled}</Text>}
      {shown.map((key) => {
        const invalid = parsed(key) === "invalid";
        const source = sourceOf(key);
        const offered = device?.[key];
        const offer = offered && editableNumber(offered.value, locale);
        return (
          <View key={key} style={styles.field}>
            <Text style={styles.label}>{labels[key]}</Text>
            <TextInput
              accessibilityLabel={labels[key]}
              accessibilityHint={invalid ? errors[key] : source ? t.checkin.from(nameOf(source)) : undefined}
              keyboardType="decimal-pad"
              value={texts[key]}
              onFocus={renew}
              onChangeText={(value) => change(key, value)}
              style={styles.input}
            />
            {invalid && <Text style={styles.error}>{errors[key]}</Text>}
            {source && <Text style={styles.small}>{t.checkin.from(nameOf(source))}</Text>}
            {offered && offer && parsed(key) !== offered.value && (
              <Button
                variant="secondary"
                label={t.checkin.use(offer, RECOVERY_SOURCE_NAME[offered.source])}
                onPress={() => change(key, offer)}
              />
            )}
          </View>
        );
      })}
    </>
  );
  /** The server's day of the values on screen; undefined while there are none or they are old. */
  const deviceDay = loaded.past() && lateDay() === undefined ? undefined : device?.day;
  /** A new check-in with values from a device is for their day. */
  const boundDay = isNew && shown.some((key) => sourceOf(key) !== null) ? deviceDay : undefined;
  return { inputs, typed, valid, values, renew, deviceDay, boundDay };
}

const useStyles = themed((colors) => StyleSheet.create({
  field: { gap: space.xs },
  label: { fontSize: font.body, fontWeight: "600", color: colors.text },
  small: { fontSize: font.small, color: colors.muted },
  error: { fontSize: font.small, color: colors.danger },
  input: {
    minHeight: TOUCH_TARGET,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    fontSize: font.body,
    color: colors.text,
  },
}));
