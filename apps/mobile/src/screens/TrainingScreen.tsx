import type { ActivityType, Workout, WorkoutFeedback, WorkoutIn } from "@buddy/api-client";
import {
  EFFORT_VALUES,
  SCALE_VALUES,
  feedbackChanges,
  formatDate,
  formatDistance,
  formatTime,
  localTime,
  localToday,
  readWorkoutForm,
  sameWorkoutForm,
  workoutChanges,
  workoutForm,
  type WorkoutForm,
} from "@buddy/shared";
import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import {
  AccessibilityInfo,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { Button, Card, Choices, ErrorBanner, Field, InfoBanner, Switch } from "../components/ui";
import { useI18n } from "../i18n";
import { announce, useAnnounced, useMoveFocus } from "../lib/a11y";
import { useBackButton, useForeground } from "../lib/phone";
import { useUnits } from "../units";
import { errorMessage, useSession } from "../lib/session";
import { TOUCH_TARGET, font, radius, space, themed } from "../theme";

/**
 * Log a workout by hand and look back over the last 4 weeks: feedback and delete per workout, and
 * correcting one logged by hand, like the web's Training page (the date starts on this phone's day, as the web's does).
 * `onChanged` runs after every save, edit, feedback or delete.
 */
export function TrainingScreen({
  active = true,
  onClose,
  onOpenRaces,
  onChanged,
}: {
  /** Whether its tab is shown: only then is Android's back button its own. */
  active?: boolean;
  onClose: () => void;
  onOpenRaces?: () => void;
  onChanged: () => void;
}) {
  const styles = useStyles();
  const { api } = useSession();
  const { t, s } = useI18n();
  const [workouts, setWorkouts] = useState<Workout[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const request = useRef(0);
  const heading = useRef<ComponentRef<typeof Text>>(null);
  const listHeading = useRef<ComponentRef<typeof Text>>(null);
  const focusLater = useMoveFocus();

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

  useForeground(() => setVersion((v) => v + 1)); // the last 4 weeks end on another day by now

  const changed = useCallback(() => {
    setVersion((v) => v + 1);
    onChanged();
  }, [onChanged]);

  return (
    <ScrollView
      contentContainerStyle={styles.screen}
      automaticallyAdjustKeyboardInsets // iPhones; on Android Today's view around it makes room
      keyboardShouldPersistTaps="handled"
    >
      <Button variant="secondary" label={t.training.back} onPress={onClose} />
      {onOpenRaces && <Button variant="secondary" label={s.races.browseLink} onPress={onOpenRaces} />}
      <Text ref={heading} accessibilityRole="header" style={styles.title}>
        {t.training.title}
      </Text>
      <LogWorkoutForm onLogged={changed} />
      <Card>
        <Text ref={listHeading} accessibilityRole="header" style={styles.heading}>
          {t.training.recent}
        </Text>
        <ErrorBanner message={listError} />
        {workouts === null && !listError && <Text style={styles.muted}>{t.loading}</Text>}
        {workouts?.length === 0 && <Text style={styles.body}>{t.training.none}</Text>}
        {workouts?.map((w) => (
          <WorkoutItem
            key={w.id}
            workout={w}
            active={active}
            onChanged={changed}
            onEdited={() => {
              changed();
              // The list loads again and the workout may move or leave it.
              focusLater(() => listHeading.current);
            }}
            onDeleted={() => {
              // Gone at once, even if the reload that follows fails.
              setWorkouts((list) => list?.filter((x) => x.id !== w.id) ?? null);
              changed();
            }}
          />
        ))}
      </Card>
    </ScrollView>
  );
}

type WorkoutFormValue = WorkoutForm<ActivityType>;

function emptyForm(): WorkoutFormValue {
  return { activity: "running", minutes: "", day: localToday(), time: localTime(new Date()), distance: "", avgHr: "" };
}

/** Activity, minutes, date and time: logging and editing alike. */
function WorkoutFields({ value, onChange }: { value: WorkoutFormValue; onChange: (value: WorkoutFormValue) => void }) {
  const styles = useStyles();
  const { t, s } = useI18n();
  const activities = (Object.keys(s.activityLabel) as ActivityType[]).map((activity) => ({
    value: activity,
    label: s.activityLabel[activity],
  }));
  return (
    <>
      <Choices
        label={t.training.activity}
        options={activities}
        value={value.activity}
        onChange={(activity) => onChange({ ...value, activity })}
      />
      <Field
        label={t.training.minutes}
        keyboardType="decimal-pad"
        value={value.minutes}
        onChangeText={(minutes) => onChange({ ...value, minutes })}
      />
      <View style={styles.row}>
        <View style={styles.half}>
          <Field
            label={t.training.date}
            value={value.day}
            onChangeText={(day) => onChange({ ...value, day })}
            keyboardType="numbers-and-punctuation"
            autoCorrect={false}
          />
        </View>
        <View style={styles.half}>
          <Field
            label={t.training.time}
            value={value.time}
            onChangeText={(time) => onChange({ ...value, time })}
            keyboardType="numbers-and-punctuation"
            autoCorrect={false}
          />
        </View>
      </View>
    </>
  );
}

/** Distance and average heart rate. */
function WorkoutNumbers({ value, onChange }: { value: WorkoutFormValue; onChange: (value: WorkoutFormValue) => void }) {
  const { t } = useI18n();
  return (
    <>
      <Field
        label={t.training.distance}
        keyboardType="decimal-pad"
        value={value.distance}
        onChangeText={(distance) => onChange({ ...value, distance })}
      />
      <Field
        label={t.training.avgHr}
        keyboardType="number-pad"
        value={value.avgHr}
        onChangeText={(avgHr) => onChange({ ...value, avgHr })}
      />
    </>
  );
}

function LogWorkoutForm({ onLogged }: { onLogged: (workout: Workout) => void }) {
  const styles = useStyles();
  const { api } = useSession();
  const { t } = useI18n();
  const [fields, setFields] = useState<WorkoutFormValue>(emptyForm);
  const given = useRef(fields); // the form as it was before the athlete touched it
  const [effort, setEffort] = useState<number | null>(null);
  const [more, setMore] = useState(false);
  const [feeling, setFeeling] = useState<number | null>(null);
  const [pain, setPain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const saving = useRef(false); // a second tap before the busy state shows sends nothing
  useForeground(() => {
    // Left open overnight, an untouched form would still have yesterday's date. A workout already
    // begun here keeps its day.
    const rated = effort !== null || feeling !== null || pain;
    if (given.current.day === localToday() || rated || !sameWorkoutForm(fields, given.current)) return;
    given.current = { ...emptyForm(), activity: fields.activity };
    setFields(given.current);
  });

  /** What was wrong may be corrected now: the next check says. */
  function change(next: WorkoutFormValue) {
    setFields(next);
    setError(null);
  }

  function fail(message: string) {
    setError(message);
    announce(message);
  }

  async function submit() {
    if (saving.current) return;
    setSaved(false);
    const read = readWorkoutForm(fields);
    if ("error" in read) return fail(t.training[read.error]);
    const workout: WorkoutIn = { ...read.data };
    if (effort !== null) workout.rpe = effort;
    if (feeling !== null) workout.feeling = feeling;
    if (pain) workout.pain = true;
    setError(null);
    saving.current = true;
    setBusy(true);
    try {
      const logged = await api.logWorkout(workout);
      given.current = { ...emptyForm(), activity: fields.activity };
      setFields(given.current);
      setEffort(null);
      setFeeling(null);
      setPain(false);
      setSaved(true);
      announce(t.training.saved);
      onLogged(logged);
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return (
    <Card>
      <Text accessibilityRole="header" style={styles.heading}>
        {t.training.log}
      </Text>
      <WorkoutFields value={fields} onChange={change} />
      <EffortScale value={effort} onChange={setEffort} />
      <WorkoutNumbers value={fields} onChange={change} />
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
  const styles = useStyles();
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
  const styles = useStyles();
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
  const styles = useStyles();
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
  const styles = useStyles();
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
        />
      </Pressable>
      {value && <Text style={styles.muted}>{s.painNote}</Text>}
    </>
  );
}

function WorkoutItem({
  workout,
  active,
  onChanged,
  onEdited,
  onDeleted,
}: {
  workout: Workout;
  active: boolean;
  onChanged: () => void;
  onEdited: () => void;
  onDeleted: () => void;
}) {
  const styles = useStyles();
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const units = useUnits();
  const [mode, setMode] = useState<"view" | "edit" | "feedback">("view");
  const editButton = useRef<ComponentRef<typeof Pressable>>(null);
  const focusLater = useMoveFocus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Back closes the open form first, then the screen.
  useBackButton(mode !== "view", active, () => {
    if (mode === "edit") focusLater(() => editButton.current);
    setMode("view");
  });
  const name = s.activityLabel[workout.activity];
  const day = formatDate(workout.day, locale, "weekday");
  const time = formatTime(new Date(workout.started_at));
  const details = [
    t.training.sources[workout.source],
    t.training.duration(Math.round(workout.duration_min)),
    workout.distance_km !== null && workout.distance_km !== undefined
      ? formatDistance(workout.distance_km, locale, units)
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
          api.deleteWorkout(workout.id).then(
            () => {
              setBusy(false);
              onDeleted();
            },
            (e: unknown) => {
              setError(errorMessage(e));
              setBusy(false);
            },
          );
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
      {mode === "view" && (
        <View style={styles.actions}>
          {workout.source === "manual" && (
            // A synced workout keeps its device's values: the next sync would overwrite a change.
            <View style={styles.action}>
              <Button
                ref={editButton}
                variant="secondary"
                label={t.training.edit}
                accessibilityLabel={t.training.editFor(name, day)}
                disabled={busy}
                onPress={() => setMode("edit")}
              />
            </View>
          )}
          <View style={styles.action}>
            <Button
              variant="secondary"
              label={t.training.feedback}
              accessibilityLabel={t.training.feedbackFor(name, day)}
              disabled={busy}
              onPress={() => setMode("feedback")}
            />
          </View>
          <View style={styles.action}>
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
      {mode === "edit" && (
        <EditWorkoutForm
          workout={workout}
          label={t.training.editFor(name, day)}
          onDone={(saved) => {
            setMode("view");
            if (saved) onEdited();
            else focusLater(() => editButton.current);
          }}
        />
      )}
      {mode === "feedback" && (
        <FeedbackForm
          workout={workout}
          label={t.training.feedbackFor(name, day)}
          onDone={(saved) => {
            setMode("view");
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
  const styles = useStyles();
  const { api } = useSession();
  const { t } = useI18n();
  // A device's 6.5 shows as 7; feedbackChanges never sends it unless it was changed.
  const initialEffort = workout.rpe !== null && workout.rpe !== undefined ? Math.round(workout.rpe) : null;
  const [effort, setEffort] = useState<number | null>(initialEffort);
  const [feeling, setFeeling] = useState<number | null>(workout.feeling ?? null);
  const [pain, setPain] = useState(workout.pain);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sending = useRef(false);

  async function submit() {
    if (sending.current) return;
    const changes: WorkoutFeedback = feedbackChanges(workout, { effort, feeling, pain });
    if (Object.keys(changes).length === 0) {
      onDone(false); // nothing changed: nothing to send
      return;
    }
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      await api.workoutFeedback(workout.id, changes);
      onDone(true);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    } finally {
      sending.current = false;
    }
  }

  return (
    // Not one accessible element (that would hide the controls inside it on iOS): a heading
    // names the drawer instead.
    <View accessibilityLabel={label} style={styles.drawer}>
      <Text accessibilityRole="header" style={styles.label}>
        {label}
      </Text>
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

/** Correct a workout logged by hand; only the fields changed are sent (feedback stays). */
function EditWorkoutForm({
  workout,
  label,
  onDone,
}: {
  workout: Workout;
  label: string;
  onDone: (saved: boolean) => void;
}) {
  const styles = useStyles();
  const { api } = useSession();
  const { t, locale } = useI18n();
  const [fields, setFields] = useState<WorkoutFormValue>(() => workoutForm(workout, locale));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);
  const heading = useRef<ComponentRef<typeof Text>>(null);
  const focusLater = useMoveFocus();
  useAnnounced(error);
  useEffect(() => focusLater(() => heading.current), [focusLater]);

  function change(next: WorkoutFormValue) {
    setFields(next);
    setError(null);
  }

  async function submit() {
    if (saving.current) return;
    const read = readWorkoutForm(fields, { correcting: true });
    if ("error" in read) return setError(t.training[read.error]);
    const changes = workoutChanges(workout, read.data);
    if (Object.keys(changes).length === 0) return onDone(false); // nothing changed: nothing to send
    saving.current = true;
    setBusy(true);
    setError(null);
    try {
      await api.editWorkout(workout.id, changes);
      onDone(true);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    } finally {
      saving.current = false;
    }
  }

  return (
    <View accessibilityLabel={label} style={styles.drawer}>
      <Text ref={heading} accessibilityRole="header" style={styles.label}>
        {label}
      </Text>
      <WorkoutFields value={fields} onChange={change} />
      <WorkoutNumbers value={fields} onChange={change} />
      <ErrorBanner message={error} />
      <View style={styles.actions}>
        <View style={styles.action}>
          <Button label={t.training.saveChanges} busy={busy} onPress={() => void submit()} />
        </View>
        <View style={styles.action}>
          <Button variant="secondary" label={t.cancel} onPress={() => onDone(false)} />
        </View>
      </View>
    </View>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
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
  actions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  action: { flexGrow: 1 },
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
    borderColor: colors.borderStrong,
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
}));
