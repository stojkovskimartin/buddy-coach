import { formatTime } from "@buddy/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";

import { useI18n } from "../i18n";
import { announce } from "../lib/a11y";
import { useForeground } from "../lib/phone";
import {
  REMINDER_KINDS,
  REMINDER_TIMES,
  STEP_MIN,
  readReminders,
  remindersAllowed,
  remindersAvailable,
  setReminder,
  type Reminder,
  type ReminderKind,
  type Reminders,
} from "../lib/reminders";
import { TOUCH_TARGET, font, space, themed } from "../theme";
import { Button, Card, ErrorBanner, InfoBanner, Switch } from "./ui";

const clock = (minutes: number) => formatTime(new Date(2027, 0, 1, 0, minutes));

/** The reminders of this phone (ADR-0036), off at first, each with its own time. The system asks for
 * its permission only when one is switched on; refused, the switch stays off with the way to allow it. */
export function RemindersCard() {
  const styles = useStyles();
  const { t } = useI18n();
  const r = t.reminders;
  const available = remindersAvailable();
  const [reminders, setReminders] = useState<Reminders | null>(null);
  const [allowed, setAllowed] = useState(true);
  const [asked, setAsked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);

  const check = useCallback(() => {
    remindersAllowed().then((yes) => mounted.current && setAllowed(yes), () => undefined);
  }, []);
  useEffect(() => {
    mounted.current = true;
    readReminders().then(
      (saved) => mounted.current && setReminders(saved),
      () => mounted.current && setError(r.failed),
    );
    check();
    return () => {
      mounted.current = false;
    };
    // Once: another language changes only the texts.
  }, [check]);
  useForeground(check); // back from the phone's settings

  async function save(kind: ReminderKind, reminder: Reminder) {
    setError(null);
    setReminders((now) => now && { ...now, [kind]: reminder });
    try {
      await setReminder(kind, reminder);
    } catch {
      const saved = await readReminders().catch(() => null);
      if (!mounted.current) return;
      if (saved) setReminders(saved);
      setError(r.failed);
    }
  }

  async function toggle(kind: ReminderKind, on: boolean) {
    setBusy(true); // one permission request at a time
    setError(null);
    try {
      if (on) {
        const yes = await remindersAllowed(true);
        // Logged out while the system asked: nothing may be switched on for the next account.
        if (!mounted.current) return;
        setAsked(true);
        setAllowed(yes);
        if (!yes) return;
      }
      await save(kind, { ...reminders![kind], on });
    } catch {
      if (mounted.current) setError(r.failed);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  function move(kind: ReminderKind, by: number) {
    const minutes = reminders![kind].minutes + by;
    announce(clock(minutes));
    void save(kind, { on: true, minutes });
  }

  const refused = available && !allowed && (asked || REMINDER_KINDS.some((kind) => reminders?.[kind].on));

  return (
    <Card>
      <Text accessibilityRole="header" style={styles.heading}>
        {r.title}
      </Text>
      <Text style={styles.muted}>{available ? r.text : r.missing}</Text>
      <ErrorBanner message={error} />
      {REMINDER_KINDS.map((kind) => {
        const { on, minutes } = reminders?.[kind] ?? { on: false, minutes: REMINDER_TIMES[kind].usual };
        const { first, last } = REMINDER_TIMES[kind];
        const label = r.labels[kind];
        return (
          <View key={kind}>
            <View style={styles.row}>
              <Text style={styles.label} accessible={false} importantForAccessibility="no">
                {label}
              </Text>
              <Switch
                accessibilityLabel={label}
                accessibilityHint={available ? undefined : r.missing}
                value={on}
                disabled={!available || !reminders || busy}
                onValueChange={(next) => void toggle(kind, next)}
              />
            </View>
            {on && (
              <View style={styles.time}>
                <Button
                  variant="secondary"
                  label="−"
                  accessibilityLabel={r.earlier(label)}
                  disabled={minutes - STEP_MIN < first}
                  onPress={() => move(kind, -STEP_MIN)}
                />
                <Text accessibilityLiveRegion="polite" style={styles.clock}>
                  {clock(minutes)}
                </Text>
                <Button
                  variant="secondary"
                  label="+"
                  accessibilityLabel={r.later(label)}
                  disabled={minutes + STEP_MIN > last}
                  onPress={() => move(kind, STEP_MIN)}
                />
              </View>
            )}
          </View>
        );
      })}
      <InfoBanner message={refused ? r.refused : null} />
      {refused && (
        <Button
          variant="secondary"
          label={r.openSettings}
          onPress={() => void Linking.openSettings().catch(() => undefined)}
        />
      )}
    </Card>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  heading: { fontSize: font.title, fontWeight: "600", color: colors.text },
  muted: { fontSize: font.small, color: colors.muted },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: TOUCH_TARGET },
  label: { flex: 1, fontSize: font.body, color: colors.text },
  time: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.md },
  clock: { fontSize: font.title, color: colors.text },
}));
