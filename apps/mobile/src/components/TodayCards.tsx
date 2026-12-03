import type { TrainingLoad, Workout } from "@buddy/api-client";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { useI18n } from "../i18n";
import { errorMessage, useSession, type CoachApi } from "../lib/session";
import { colors, font, radius, space } from "../theme";
import { Button, Card, ErrorBanner } from "./ui";

/** What the Food tab opens with from a quick action. */
export type MealAction = "photo" | "search" | "scan";

/**
 * Shortcuts to the day's logging flows. Check-in and weight live on Today itself (the screen
 * scrolls to them) and are left out once done today.
 */
export function QuickActions({
  checkedIn,
  weighedToday,
  onCheckIn,
  onLogMeal,
  onLogWeight,
  onAskCoach,
}: {
  checkedIn: boolean;
  weighedToday: boolean;
  onCheckIn: () => void;
  onLogMeal: (action: MealAction) => void;
  onLogWeight: () => void;
  onAskCoach: () => void;
}) {
  const { t } = useI18n();
  const actions = [
    checkedIn ? null : { label: t.today.checkIn, onPress: onCheckIn },
    { label: t.today.mealPhoto, onPress: () => onLogMeal("photo") },
    { label: t.today.searchFood, onPress: () => onLogMeal("search") },
    { label: t.today.scanBarcode, onPress: () => onLogMeal("scan") },
    weighedToday ? null : { label: t.today.logWeight, onPress: onLogWeight },
    { label: t.home.askCoach, onPress: onAskCoach },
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

/** The client (`BuddyClient`) lists workouts; `CoachApi` in lib/session.tsx does not declare the
 * call yet (that file is being changed elsewhere; see docs/backlog.md). */
type WorkoutsApi = CoachApi & { listWorkouts(range?: { from?: string; to?: string }): Promise<Workout[]> };

/**
 * Today's workouts as synced or logged (there are no planned sessions) and this week's ramp
 * check. `onDay` receives the athlete's today as the server counts it (the profile's time zone).
 */
export function SessionCard({ reloadKey = 0, onDay }: { reloadKey?: number; onDay: (day: string) => void }) {
  const { api } = useSession();
  const { t, s } = useI18n();
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    // The default list (last 28 days) always holds today; the load says which day that is.
    Promise.all([api.getTrainingLoad(7), (api as WorkoutsApi).listWorkouts()]).then(
      ([load, recent]) => {
        if (!active) return;
        setSession({ load, workouts: recent.filter((w) => w.day === load.today.day) });
        setError(null);
        onDay(load.today.day);
      },
      (e: unknown) => active && setError(errorMessage(e)),
    );
    return () => {
      active = false;
    };
  }, [api, reloadKey, onDay]);

  const ramp = session?.load.ramp;
  return (
    <Card>
      <Text accessibilityRole="header" style={styles.heading}>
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
      {ramp && (
        <View style={[styles.ramp, ramp.verdict === "ok" ? styles.ok : styles.steep]}>
          <Text style={[styles.body, ramp.verdict === "ok" ? styles.okText : styles.steepText]}>
            {s.rampText[ramp.verdict](Math.round(ramp.this_week_load), Math.round(ramp.max_allowed_load))}
          </Text>
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  cell: { flexGrow: 1, flexBasis: "45%" },
  heading: { fontSize: font.title, fontWeight: "600", color: colors.text },
  body: { fontSize: font.body, color: colors.text },
  muted: { fontSize: font.body, color: colors.muted },
  ramp: { borderRadius: radius.sm, padding: space.md },
  // The readiness colours of the check-in card.
  ok: { backgroundColor: "#dcfce7" },
  okText: { color: "#14532d" },
  steep: { backgroundColor: "#fef3c7" },
  steepText: { color: "#78350f" },
});
