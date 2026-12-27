import type { PlannedWeek, TrainingLoad, Workout } from "@buddy/api-client";
import { dayMark, rampKey } from "@buddy/shared";
import { useEffect, useState, type ComponentRef, type Ref } from "react";
import { StyleSheet, Text, View } from "react-native";

import { useI18n } from "../i18n";
import { errorMessage, useSession } from "../lib/session";
import { font, radius, space, themed, useColors } from "../theme";
import { LEVEL_COLORS } from "./CheckinCard";
import { Button, Card, ErrorBanner } from "./ui";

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
  onLogWorkout,
  headingRef,
}: {
  reloadKey?: number;
  onDay: (day: string | null) => void;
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
    if (loaded.past()) setSession(null); // yesterday's workouts are not today's
    // The default list (last 28 days) always holds today; the load says which day that is.
    Promise.all([api.getTrainingLoad(7), api.listWorkouts()]).then(
      ([load, recent]) => {
        if (!active) return;
        loaded.set();
        setSession({ load, workouts: recent.filter((w) => w.day === load.today.day) });
        setError(null);
        onDay(load.today.day);
      },
      (e: unknown) => {
        if (!active) return;
        setSession(null);
        setError(errorMessage(e));
        onDay(null);
      },
    );
    return () => {
      active = false;
    };
  }, [api, reloadKey, onDay, loaded]);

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
export function PlannedSessionCard({ reloadKey = 0 }: { reloadKey?: string | number }) {
  const styles = useStyles();
  const { api } = useSession();
  const { s } = useI18n();
  const [week, setWeek] = useState<PlannedWeek | null>(null);
  const [loaded] = useState(dayMark);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (loaded.past()) setWeek(null);
    api.getPlannedWeek().then(
      (next) => {
        if (!active) return;
        loaded.set();
        setWeek(next);
        setError(null);
      },
      (e) => {
        if (active) setError(errorMessage(e));
      },
    );
    return () => {
      active = false;
    };
  }, [api, reloadKey, loaded]);

  if (!week && !error) return null;
  return (
    <Card>
      <Text accessibilityRole="header" style={styles.heading}>
        {s.plannedTitle}
      </Text>
      {error && !week && <ErrorBanner message={error} />}
      {week && (
        <>
          <Text style={styles.body}>{s.plannedSessionText(week.today_session)}</Text>
          <Text style={styles.muted}>
            {s.plannedWeekNote(week.phase, week.target_load, week.pain_reported, week.adapted_for_readiness)}
          </Text>
        </>
      )}
    </Card>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  cell: { flexGrow: 1, flexBasis: "45%" },
  heading: { fontSize: font.title, fontWeight: "600", color: colors.text },
  body: { fontSize: font.body, color: colors.text },
  muted: { fontSize: font.body, color: colors.muted },
  ramp: { borderRadius: radius.sm, padding: space.md },
}));
