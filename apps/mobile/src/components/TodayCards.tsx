import type { ActivityType, PlannedWeek, TrainingLoad, Workout } from "@buddy/api-client";
import {
  EFFORT_VALUES,
  athleteDay,
  calendarFileName,
  dayMark,
  hasCyclingFile,
  hasPlannedWorkout,
  parseWorkoutMinutes,
  plannedStart,
  rampKey,
  suggestedPlannedActivity,
  workoutFileName,
} from "@buddy/shared";
import { useEffect, useRef, useState, type ComponentRef, type Ref } from "react";
import { StyleSheet, Text, View } from "react-native";

import { useI18n } from "../i18n";
import { saveAndShareFile } from "../lib/exportFile";
import { errorMessage, useSession } from "../lib/session";
import { font, radius, space, themed, useColors } from "../theme";
import { LEVEL_COLORS } from "./CheckinCard";
import { Caution } from "./HealthAndFood";
import { Button, Card, Choices, ErrorBanner, Field, InfoBanner } from "./ui";

/** What the Food tab opens with from a quick action. */
export type MealAction = "photo" | "search" | "scan";

/**
 * Shortcuts to the day's logging flows. Check-in and weight live on Today itself (the screen
 * scrolls to them); they are shown only once known to be not done today, after the fixed
 * actions so the grid does not shift while loading.
 */
export function QuickActions({
  checkedIn,
  weighedToday,
  onCheckIn,
  onLogMeal,
  onLogWeight,
  onLogWorkout,
  onAskCoach,
}: {
  /** False only when known that there is no check-in today (else the action is hidden). */
  checkedIn: boolean;
  /** False only when known that there is no weight today. */
  weighedToday: boolean;
  onCheckIn: () => void;
  onLogMeal: (action: MealAction) => void;
  onLogWeight: () => void;
  onLogWorkout: () => void;
  onAskCoach: () => void;
}) {
  const styles = useStyles();
  const { t } = useI18n();
  const actions = [
    { label: t.today.mealPhoto, onPress: () => onLogMeal("photo") },
    { label: t.today.searchFood, onPress: () => onLogMeal("search") },
    { label: t.today.scanBarcode, onPress: () => onLogMeal("scan") },
    { label: t.home.askCoach, onPress: onAskCoach },
    { label: t.today.logWorkout, onPress: onLogWorkout },
    checkedIn ? null : { label: t.today.checkIn, onPress: onCheckIn },
    weighedToday ? null : { label: t.today.logWeight, onPress: onLogWeight },
  ].filter((a) => a !== null);
  return (
    <View accessibilityLabel={t.today.quickActions} style={styles.grid}>
      {actions.map((a) => (
        <View key={a.label} style={styles.cell}>
          <Button variant="secondary" label={a.label} onPress={a.onPress} />
        </View>
      ))}
    </View>
  );
}

type Session = { load: TrainingLoad; workouts: Workout[] };

/**
 * Today's workouts as synced or logged (there are no planned sessions) and this week's ramp
 * check. `onDay` receives the athlete's today as the server counts it (the profile's time zone),
 * or null while unknown: a failed refresh clears the card, so yesterday's workouts never show as
 * today's.
 */
export function SessionCard({
  reloadKey = 0,
  onDay,
  onHasWorkouts,
  onWorkoutSummary,
  onLogWorkout,
  headingRef,
}: {
  reloadKey?: number;
  onDay: (day: string | null) => void;
  onHasWorkouts?: (has: boolean | null) => void;
  onWorkoutSummary?: (summary: { count: number; totalMin: number } | null) => void;
  /** Open the form to log a workout by hand. */
  onLogWorkout: () => void;
  /** The card's heading, for moving screen-reader focus to it. */
  headingRef?: Ref<ComponentRef<typeof Text>>;
}) {
  const colors = useColors();
  const styles = useStyles();
  const { api } = useSession();
  const { t, s } = useI18n();
  const [session, setSession] = useState<Session | null>(null);
  const [loaded] = useState(dayMark);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (loaded.past()) {
      setSession(null); // yesterday's workouts are not today's
      onHasWorkouts?.(null);
      onWorkoutSummary?.(null);
    }
    // The default list (last 28 days) always holds today; the load says which day that is.
    Promise.all([api.getTrainingLoad(7), api.listWorkouts()]).then(
      ([load, recent]) => {
        if (!active) return;
        loaded.set();
        const todayWorkouts = recent.filter((w) => w.day === load.today.day);
        setSession({ load, workouts: todayWorkouts });
        setError(null);
        onDay(load.today.day);
        onHasWorkouts?.(todayWorkouts.length > 0);
        onWorkoutSummary?.({
          count: todayWorkouts.length,
          totalMin: todayWorkouts.reduce((sum, w) => sum + w.duration_min, 0),
        });
      },
      (e: unknown) => {
        if (!active) return;
        setSession(null);
        setError(errorMessage(e));
        onDay(null);
        onHasWorkouts?.(null);
        onWorkoutSummary?.(null);
      },
    );
    return () => {
      active = false;
    };
  }, [api, reloadKey, onDay, onHasWorkouts, onWorkoutSummary, loaded]);

  const ramp = session?.load.ramp;
  const rampColors = LEVEL_COLORS[ramp?.verdict === "too_steep" ? "amber" : "green"];
  return (
    <Card>
      <Text ref={headingRef} accessibilityRole="header" style={styles.heading}>
        {t.today.session}
      </Text>
      <ErrorBanner message={error} />
      {!session && !error && <Text style={styles.muted}>{t.loading}</Text>}
      {session && session.workouts.length === 0 && (
        <Text style={styles.body}>
          {t.today.noWorkout} {t.today.fromHealth}
        </Text>
      )}
      {session && session.workouts.length > 0 && (
        <View accessibilityLabel={t.today.workouts}>
          {session.workouts.map((w) => (
            <Text key={w.id} style={styles.body}>
              {t.today.workout(s.activityLabel[w.activity], Math.round(w.duration_min), Math.round(w.load))}
            </Text>
          ))}
        </View>
      )}
      {ramp && ramp.this_week_load < 0.5 && <Text style={styles.muted}>{s.noLoad}</Text>}
      {ramp && ramp.this_week_load >= 0.5 && (
        <View style={[styles.ramp, { backgroundColor: colors[rampColors.background] }]}>
          <Text style={[styles.body, { color: colors[rampColors.text] }]}>
            {s.rampText[rampKey(ramp)](Math.round(ramp.this_week_load), Math.round(ramp.max_allowed_load))}
          </Text>
        </View>
      )}
      <Button variant="secondary" label={t.today.logWorkout} onPress={onLogWorkout} />
    </Card>
  );
}

/** Today's planned session from the periodised week, adapted to check-in readiness and pain. */
export function PlannedSessionCard({
  reloadKey = 0,
  hasWorkoutToday = null,
  primarySport = null,
  onLogged,
  onWeek,
}: {
  reloadKey?: string | number;
  hasWorkoutToday?: boolean | null;
  primarySport?: string | null;
  onLogged?: () => void;
  onWeek?: (week: PlannedWeek | null) => void;
}) {
  const styles = useStyles();
  const { api } = useSession();
  const { t, s } = useI18n();
  const [week, setWeek] = useState<PlannedWeek | null>(null);
  const [loaded] = useState(dayMark);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [activity, setActivity] = useState<ActivityType | "">("");
  const [minutes, setMinutes] = useState("");
  const [rpe, setRpe] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    let active = true;
    if (loaded.past()) {
      setWeek(null);
      setOpen(false);
      onWeek?.(null);
    }
    api.getPlannedWeek().then(
      (next) => {
        if (!active) return;
        loaded.set();
        setWeek(next);
        onWeek?.(next);
        setError(null);
      },
      (e) => {
        if (active) setError(errorMessage(e));
      },
    );
    return () => {
      active = false;
    };
  }, [api, reloadKey, loaded, onWeek]);

  const canLog =
    week !== null && hasPlannedWorkout(week.today_session) && hasWorkoutToday === false;

  function openConfirm() {
    if (!week) return;
    setActivity(suggestedPlannedActivity(week.today_session.kind, primarySport) as ActivityType | "");
    setMinutes(String(Math.round(week.today_session.duration_min)));
    setRpe(null);
    setFormError(null);
    setOpen(true);
  }

  async function save() {
    if (!week || busyRef.current) return;
    if (athleteDay(new Date()) !== week.today || loaded.past()) {
      setOpen(false);
      setError(s.plannedDayChanged);
      onLogged?.();
      return;
    }
    if (!activity) {
      setFormError(s.plannedActivityRequired);
      return;
    }
    const duration_min = parseWorkoutMinutes(minutes);
    if (duration_min === null) {
      setFormError(s.plannedMinutesError);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setFormError(null);
    try {
      await api.logWorkout({
        activity,
        started_at: plannedStart(duration_min),
        duration_min,
        ...(rpe !== null ? { rpe } : {}),
      });
      setOpen(false);
      onLogged?.();
    } catch (e) {
      setFormError(errorMessage(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  if (!week && !error) return null;
  const activityOptions = (Object.keys(s.activityLabel) as ActivityType[]).map((key) => ({
    value: key,
    label: s.activityLabel[key],
  }));
  const rpeOptions: { value: string; label: string }[] = [
    { value: "", label: "—" },
    ...EFFORT_VALUES.map((val) => ({ value: String(val), label: String(val) })),
  ];
  return (
    <Card>
      <Text accessibilityRole="header" style={styles.heading}>
        {s.plannedTitle}
      </Text>
      {error && <ErrorBanner message={error} />}
      {week && (
        <>
          <Text style={styles.body}>{s.plannedSessionText(week.today_session)}</Text>
          <Text style={styles.muted}>
            {s.plannedWeekNote(week.phase, week.target_load, week.pain_reported, week.adapted_for_readiness)}
          </Text>
          {week.safe_start && <Caution text={s.health.safeStart(week.spare_areas ?? [])} />}
          {canLog && !open && (
            <Button variant="secondary" label={s.doneAsPlanned} onPress={openConfirm} />
          )}
          {canLog && open && (
            <View style={styles.form}>
              <Choices
                label={s.plannedActivityLabel}
                options={activityOptions}
                value={activity}
                onChange={(val) => setActivity(val as ActivityType)}
              />
              <Field
                label={s.plannedMinutesLabel}
                keyboardType="decimal-pad"
                value={minutes}
                onChangeText={setMinutes}
              />
              <Choices
                label={s.plannedRpeLabel}
                options={rpeOptions}
                value={rpe === null ? "" : String(rpe)}
                onChange={(val) => setRpe(val ? Number(val) : null)}
              />
              {week.today_session.target_rpe !== null && (
                <Text style={styles.muted}>{s.plannedRpeHint(week.today_session.target_rpe)}</Text>
              )}
              <ErrorBanner message={formError} />
              <Button label={s.plannedSave} busy={busy} onPress={() => void save()} />
              <Button variant="secondary" label={t.cancel} disabled={busy} onPress={() => setOpen(false)} />
            </View>
          )}
          <PlannedFiles week={week} />
        </>
      )}
    </Card>
  );
}

/** Files for the share menu: the week for a calendar app, today's session for a cycling app (not for
 * a rest day or strength training). */
function PlannedFiles({ week }: { week: PlannedWeek }) {
  const styles = useStyles();
  const { api } = useSession();
  const { t, s } = useI18n();
  const [busy, setBusy] = useState<"week" | "today" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notShared, setNotShared] = useState(false);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const today = week.today_session;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  async function share(
    which: "week" | "today",
    load: () => Promise<Blob>,
    name: Parameters<typeof saveAndShareFile>[1],
  ) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(which);
    setError(null);
    setNotShared(false);
    try {
      const file = await load();
      if (!mountedRef.current) return; // logged out or left the screen: no share menu any more
      const shared = await saveAndShareFile(file, name).catch(() => false);
      if (mountedRef.current) setNotShared(!shared);
    } catch (e) {
      if (mountedRef.current) setError(errorMessage(e));
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(null);
    }
  }

  if (!week.sessions.some(hasPlannedWorkout)) return null;
  return (
    <View style={styles.form}>
      <Text style={styles.muted}>{s.plannedFiles}</Text>
      <Button
        variant="secondary"
        label={s.plannedCalendarFile}
        busy={busy === "week"}
        disabled={busy !== null}
        onPress={() => void share("week", () => api.exportPlannedWeek(), calendarFileName(week.week_start))}
      />
      {hasCyclingFile(today) && (
        <Button
          variant="secondary"
          label={s.plannedWorkoutFile}
          busy={busy === "today"}
          disabled={busy !== null}
          onPress={() => void share("today", () => api.exportPlannedWorkout(today.day), workoutFileName(today))}
        />
      )}
      <ErrorBanner message={error} />
      <InfoBanner message={notShared ? t.today.fileNotShared : null} />
    </View>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  cell: { flexGrow: 1, flexBasis: "45%" },
  heading: { fontSize: font.title, fontWeight: "600", color: colors.text },
  body: { fontSize: font.body, color: colors.text },
  muted: { fontSize: font.body, color: colors.muted },
  ramp: { borderRadius: radius.sm, padding: space.md },
  form: { gap: space.sm },
}));
