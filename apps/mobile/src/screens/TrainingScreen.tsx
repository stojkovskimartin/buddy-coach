import type { ActivityType, Workout, WorkoutFeedback, WorkoutIn } from "@buddy/api-client";
import {
  INTL_LOCALE,
  SCALE_VALUES,
  localStartedAt,
  localTime,
  localToday,
  parseWorkoutMinutes,
} from "@buddy/shared";
import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import {
  AccessibilityInfo,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";

import { Button, Card, Choices, ErrorBanner, Field, InfoBanner } from "../components/ui";
import { useI18n } from "../i18n";
import { errorMessage, useSession } from "../lib/session";
import { TOUCH_TARGET, colors, font, radius, space } from "../theme";

const EFFORT_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

/** Activities without a distance worth typing in: the field is left out for them. */
const NO_DISTANCE: ReadonlySet<ActivityType> = new Set(["strength", "hiit", "yoga", "climbing"]);

/** Whether the distance field applies to an activity. */
export function hasDistance(activity: ActivityType): boolean {
  return !NO_DISTANCE.has(activity);
}

/** A day and a time as typed, or null when they are no real date or time. */
function parseDay(text: string): string | null {
  const day = text.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const parsed = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day ? day : null;
}

function parseTime(text: string): string | null {
  const match = /^(\d{1,2})[:.](\d{2})$/.exec(text.trim());
  if (!match) return null;
  const [hours, minutes] = [Number(match[1]), Number(match[2])];
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${match[2]}`;
}

/** An optional number in a range: undefined when empty, null when invalid. */
function parseOptional(text: string, min: number, max: number): number | undefined | null {
  if (!text.trim()) return undefined;
  const value = Number(text.trim().replace(",", "."));
  return Number.isFinite(value) && value >= min && value <= max ? value : null;
}

/** Android reads live regions by itself; iOS needs an explicit announcement. */
function announce(text: string) {
  if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(text);
}

/**
 * Log a workout by hand and look back over the last 4 weeks: feedback and delete per workout,
 * like the web's Training page. `today` is the athlete's today as the server counts it (the
 * profile's time zone), the date the form starts with; this phone's day while unknown.
 * `onChanged` runs after every save, feedback or delete.
 */
export function TrainingScreen({
  today,
  onClose,
  onChanged,
}: {
  today: string | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { api } = useSession();
  const { t } = useI18n();
  const [workouts, setWorkouts] = useState<Workout[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const request = useRef(0);
  const heading = useRef<ComponentRef<typeof Text>>(null);

  // The screen replaces Today: the screen reader starts at its heading.
  useEffect(() => {
    if (heading.current) AccessibilityInfo.sendAccessibilityEvent(heading.current, "focus");
  }, []);

  useEffect(() => {
    const id = ++request.current; // only the newest request may update the list
    api.listWorkouts().then(
      (list) => {
        if (id !== request.current) return;
        setWorkouts(list);
        setListError(null);
      },
      (e: unknown) => id === request.current && setListError(errorMessage(e)),
    );
  }, [api, version]);

  const changed = useCallback(() => {
    setVersion((v) => v + 1);
    onChanged();
  }, [onChanged]);

  return (
    <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
      <Button variant="secondary" label={t.training.back} onPress={onClose} />
      <Text ref={heading} accessibilityRole="header" style={styles.title}>
        {t.training.title}
      </Text>
      <LogWorkoutForm today={today ?? localToday()} onLogged={changed} />
      <Card>
        <Text accessibilityRole="header" style={styles.heading}>
          {t.training.recent}
        </Text>
        <ErrorBanner message={listError} />
        {workouts === null && !listError && <Text style={styles.muted}>{t.loading}</Text>}
        {workouts?.length === 0 && <Text style={styles.body}>{t.training.none}</Text>}
        {workouts?.map((w) => <WorkoutItem key={w.id} workout={w} onChanged={changed} />)}
      </Card>
    </ScrollView>
  );
}

function LogWorkoutForm({ today, onLogged }: { today: string; onLogged: (workout: Workout) => void }) {
  const { api } = useSession();
  const { t, s } = useI18n();
  const [activity, setActivity] = useState<ActivityType>("running");
  const [minutes, setMinutes] = useState("");
  const [effort, setEffort] = useState<number | null>(null);
  const [distance, setDistance] = useState("");
  const [avgHr, setAvgHr] = useState("");
  const [day, setDay] = useState(today);
  const [time, setTime] = useState(() => localTime(new Date()));
  const [more, setMore] = useState(false);
  const [feeling, setFeeling] = useState<number | null>(null);
  const [pain, setPain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const touchedDay = useRef(false);

  // The server's day arrives after the form: it replaces the phone's day until the user types one.
  useEffect(() => {
    if (!touchedDay.current) setDay(today);
  }, [today]);

  function fail(message: string) {
    setError(message);
    announce(message);
  }

  async function submit() {
    if (busy) return;
    setSaved(false);
    const duration = parseWorkoutMinutes(minutes);
    if (duration === null) return fail(t.training.minutesError);
    const date = parseDay(day);
    if (date === null) return fail(t.training.dateError);
    const clock = parseTime(time);
    if (clock === null) return fail(t.training.timeError);
    const startedAt = localStartedAt(date, clock);
    if (date > today || Date.parse(startedAt) > Date.now()) return fail(t.training.future);
    const km = hasDistance(activity) ? parseOptional(distance, 0, 1000) : undefined;
    if (km === null) return fail(t.training.distanceError);
    const hr = parseOptional(avgHr, 30, 230);
    if (hr === null) return fail(t.training.avgHrError);

    const workout: WorkoutIn = { activity, started_at: startedAt, duration_min: duration };
    if (effort !== null) workout.rpe = effort;
    if (km !== undefined) workout.distance_km = km;
    if (hr !== undefined) workout.avg_hr = hr;
    if (feeling !== null) workout.feeling = feeling;
    if (pain) workout.pain = true;
    setError(null);
    setBusy(true);
    try {
      const logged = await api.logWorkout(workout);
      setMinutes("");
      setEffort(null);
      setDistance("");
      setAvgHr("");
      setFeeling(null);
      setPain(false);
      touchedDay.current = false;
      setDay(today);
      setTime(localTime(new Date()));
      setSaved(true);
      announce(t.training.saved);
      onLogged(logged);
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const activities = (Object.keys(s.activityLabel) as ActivityType[]).map((value) => ({
    value,
    label: s.activityLabel[value],
  }));

  return (
    <Card>
      <Text accessibilityRole="header" style={styles.heading}>
        {t.training.log}
      </Text>
      <Choices label={t.training.activity} options={activities} value={activity} onChange={setActivity} />
      <Field label={t.training.minutes} keyboardType="decimal-pad" value={minutes} onChangeText={setMinutes} />
      <View style={styles.row}>
        <View style={styles.half}>
          <Field
            label={t.training.date}
            value={day}
            onChangeText={(text) => {
              touchedDay.current = true;
              setDay(text);
            }}
            keyboardType="numbers-and-punctuation"
            autoCorrect={false}
          />
        </View>
        <View style={styles.half}>
          <Field
            label={t.training.time}
            value={time}
            onChangeText={setTime}
            keyboardType="numbers-and-punctuation"
            autoCorrect={false}
          />
        </View>
      </View>
      <EffortScale value={effort} onChange={setEffort} />
      {hasDistance(activity) && (
        <Field label={t.training.distance} keyboardType="decimal-pad" value={distance} onChangeText={setDistance} />
      )}
      <Field label={t.training.avgHr} keyboardType="number-pad" value={avgHr} onChangeText={setAvgHr} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t.training.more}
        accessibilityState={{ expanded: more }}
        onPress={() => setMore((open) => !open)}
        style={styles.toggle}
      >
        <Text style={styles.link}>
          {more ? "▾" : "▸"} {t.training.more}
        </Text>
      </Pressable>
      {more && (
        <>
          <FeelingScale value={feeling} onChange={setFeeling} />
          <PainSwitch value={pain} onChange={setPain} />
        </>
      )}
      <ErrorBanner message={error} />
      <InfoBanner message={saved ? t.training.saved : null} />
      <Button label={t.training.save} busy={busy} onPress={() => void submit()} />
    </Card>
  );
}

function EffortScale({ value, onChange }: { value: number | null; onChange: (value: number) => void }) {
  const { t } = useI18n();
  return (
    <View style={styles.question}>
      <Text style={styles.label} importantForAccessibility="no" accessible={false}>
        {t.training.effort}
      </Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={t.training.effort} style={styles.scale}>
        {EFFORT_VALUES.map((n) => (
          <ScaleOption
            key={n}
            value={n}
            label={t.training.effortOption(n)}
            selected={value === n}
            onPress={() => onChange(n)}
            wide
          />
        ))}
      </View>
      <View style={styles.ends} importantForAccessibility="no-hide-descendants">
        <Text style={styles.muted}>{t.training.effortLow}</Text>
        <Text style={styles.muted}>{t.training.effortHigh}</Text>
      </View>
    </View>
  );
}

function FeelingScale({ value, onChange }: { value: number | null; onChange: (value: number) => void }) {
  const { t, s } = useI18n();
  const question = t.training.feeling;
  return (
    <View style={styles.question}>
      <Text style={styles.label} importantForAccessibility="no" accessible={false}>
        {question.question}
      </Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={question.question} style={styles.scale}>
        {SCALE_VALUES.map((n) => (
          <ScaleOption
            key={n}
            value={n}
            // iOS has no radio groups, so every option names its question.
            label={`${question.question} ${s.scaleOptionLabel(n, question)}`}
            selected={value === n}
            onPress={() => onChange(n)}
          />
        ))}
      </View>
      <View style={styles.ends} importantForAccessibility="no-hide-descendants">
        <Text style={styles.muted}>{question.low}</Text>
        <Text style={styles.muted}>{question.high}</Text>
      </View>
    </View>
  );
}

function ScaleOption({
  value,
  label,
  selected,
  onPress,
  wide = false,
}: {
  value: number;
  label: string;
  selected: boolean;
  onPress: () => void;
  /** Ten options wrap into two rows of five. */
  wide?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={[styles.option, wide && styles.optionOfTen, selected && styles.selected]}
    >
      <Text style={[styles.optionText, selected && styles.selectedText]}>{value}</Text>
    </Pressable>
  );
}

/** The whole row is one switch: tapping the text toggles it, and it is read once. */
function PainSwitch({ value, onChange }: { value: boolean; onChange: (value: boolean) => void }) {
  const { t, s } = useI18n();
  return (
    <>
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel={t.training.pain}
        accessibilityState={{ checked: value }}
        onPress={() => onChange(!value)}
        style={styles.switchRow}
      >
        <Text style={styles.rowLabel}>{t.training.pain}</Text>
        <Switch
          accessible={false}
          importantForAccessibility="no"
          value={value}
          onValueChange={onChange}
          trackColor={{ true: colors.primary, false: colors.border }}
        />
      </Pressable>
      {value && <Text style={styles.muted}>{s.painNote}</Text>}
    </>
  );
}

function WorkoutItem({ workout, onChanged }: { workout: Workout; onChanged: () => void }) {
  const { api } = useSession();
  const { t, s, locale, num } = useI18n();
  const [feedback, setFeedback] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = s.activityLabel[workout.activity];
  const day = new Date(`${workout.day}T00:00:00Z`).toLocaleDateString(INTL_LOCALE[locale], {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  const time = new Date(workout.started_at).toLocaleTimeString(INTL_LOCALE[locale], {
    hour: "2-digit",
    minute: "2-digit",
  });
  const details = [
    t.training.sources[workout.source],
    t.training.duration(Math.round(workout.duration_min)),
    workout.distance_km !== null && workout.distance_km !== undefined
      ? t.training.km(num(Math.round(workout.distance_km * 100) / 100))
      : null,
    workout.load > 0 ? t.training.load(Math.round(workout.load)) : null,
    workout.pain ? t.training.painNoted : null,
  ].filter(Boolean);

  function confirmDelete() {
    Alert.alert(t.training.deleteWorkout(name, day), t.training.confirmDelete, [
      { text: t.cancel, style: "cancel" },
      {
        text: t.delete,
        style: "destructive",
        onPress: () => {
          setBusy(true);
          setError(null);
          api.deleteWorkout(workout.id).then(onChanged, (e: unknown) => {
            setError(errorMessage(e));
            setBusy(false);
          });
        },
      },
    ]);
  }

  return (
    <View style={styles.item}>
      <Text style={styles.body}>
        <Text style={styles.strong}>{name}</Text> · {day}, {time}
      </Text>
      <Text style={styles.muted}>{details.join(" · ")}</Text>
      {!feedback && (
        <View style={styles.row}>
          <View style={styles.half}>
            <Button
              variant="secondary"
              label={t.training.feedback}
              accessibilityLabel={t.training.feedbackFor(name, day)}
              disabled={busy}
              onPress={() => setFeedback(true)}
            />
          </View>
          <View style={styles.half}>
            <Button
              variant="secondary"
              label={t.delete}
              accessibilityLabel={t.training.deleteWorkout(name, day)}
              busy={busy}
              onPress={confirmDelete}
            />
          </View>
        </View>
      )}
      {feedback && (
        <FeedbackForm
          workout={workout}
          label={t.training.feedbackFor(name, day)}
          onDone={(saved) => {
            setFeedback(false);
            if (saved) onChanged();
          }}
        />
      )}
      <ErrorBanner message={error} />
    </View>
  );
}

function FeedbackForm({
  workout,
  label,
  onDone,
}: {
  workout: Workout;
  label: string;
  onDone: (saved: boolean) => void;
}) {
  const { api } = useSession();
  const { t } = useI18n();
  const initialEffort = workout.rpe !== null && workout.rpe !== undefined ? Math.round(workout.rpe) : null;
  const [effort, setEffort] = useState<number | null>(initialEffort);
  const [feeling, setFeeling] = useState<number | null>(workout.feeling ?? null);
  const [pain, setPain] = useState(workout.pain);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    // Only what changed is sent: an untouched device RPE (e.g. 6.5) is never rounded, and an
    // empty answer never clears a rating.
    const changes: WorkoutFeedback = {};
    if (effort !== null && effort !== initialEffort) changes.rpe = effort;
    if (feeling !== null && feeling !== (workout.feeling ?? null)) changes.feeling = feeling;
    if (pain !== workout.pain) changes.pain = pain;
    if (Object.keys(changes).length === 0) {
      onDone(false); // nothing changed: nothing to send
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.workoutFeedback(workout.id, changes);
      onDone(true);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <View accessibilityLabel={label} style={styles.drawer}>
      <EffortScale value={effort} onChange={setEffort} />
      <FeelingScale value={feeling} onChange={setFeeling} />
      <PainSwitch value={pain} onChange={setPain} />
      <ErrorBanner message={error} />
      <View style={styles.row}>
        <View style={styles.half}>
          <Button label={t.training.saveFeedback} busy={busy} onPress={() => void submit()} />
        </View>
        <View style={styles.half}>
          <Button variant="secondary" label={t.cancel} onPress={() => onDone(false)} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: space.lg, gap: space.lg, backgroundColor: colors.background },
  title: { fontSize: font.heading, fontWeight: "700", color: colors.text },
  heading: { fontSize: font.title, fontWeight: "600", color: colors.text },
  body: { fontSize: font.body, color: colors.text },
  strong: { fontWeight: "600" },
  muted: { fontSize: font.small, color: colors.muted },
  label: { fontSize: font.small, fontWeight: "600", color: colors.text },
  link: { color: colors.primary, fontWeight: "600", fontSize: font.body },
  row: { flexDirection: "row", gap: space.sm },
  half: { flex: 1 },
  question: { gap: space.xs },
  scale: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  option: {
    flexGrow: 1,
    flexBasis: 0,
    minHeight: TOUCH_TARGET,
    minWidth: TOUCH_TARGET,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  optionOfTen: { flexBasis: "17%" },
  selected: { backgroundColor: colors.primary, borderColor: colors.primary },
  optionText: { fontSize: font.body, fontWeight: "600", color: colors.text },
  selectedText: { color: colors.primaryText },
  ends: { flexDirection: "row", justifyContent: "space-between" },
  toggle: { minHeight: TOUCH_TARGET, justifyContent: "center" },
  switchRow: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: TOUCH_TARGET },
  rowLabel: { flex: 1, fontSize: font.body, color: colors.text },
  item: {
    gap: space.xs,
    paddingTop: space.md,
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  drawer: { gap: space.md, paddingTop: space.sm },
});
