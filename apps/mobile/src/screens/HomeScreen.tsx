import type { Checkin, Goal, Profile } from "@buddy/api-client";
import { daysUntil, weighedToday } from "@buddy/shared";
import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import {
  AccessibilityInfo,
  Alert,
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CheckinCard } from "../components/CheckinCard";
import { GoalForm } from "../components/GoalForm";
import { HealthSyncCard } from "../components/HealthSyncCard";
import { QuickActions, SessionCard, type MealAction } from "../components/TodayCards";
import { PhotoStrip } from "../components/PhotoStrip";
import { TargetsCard } from "../components/TargetsCard";
import { WeightCard } from "../components/WeightCard";
import { Button, Card, ErrorBanner } from "../components/ui";
import { useI18n } from "../i18n";
import { LanguageSwitch } from "../i18n/LanguageSwitch";
import { useForeground } from "../lib/phone";
import { errorMessage, useSession } from "../lib/session";
import { colors, font, space } from "../theme";
import { ProfileScreen } from "./ProfileScreen";
import { SettingsScreen } from "./SettingsScreen";
import { TrainingScreen } from "./TrainingScreen";

/** `active` is true while the Today tab is shown; data reloads each time it becomes active. */
export function HomeScreen({
  onOpenCoach,
  onLogMeal = () => undefined,
  onConversationCleared,
  active = true,
}: {
  onOpenCoach: () => void;
  /** Open the Food tab ready for a photo, a search or a barcode scan. */
  onLogMeal?: (action: MealAction) => void;
  /** After Settings deleted the conversation with the coach. */
  onConversationCleared?: () => void;
  active?: boolean;
}) {
  const { api, logout } = useSession();
  const { t } = useI18n();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const [editingProfile, setEditingProfile] = useState(false);
  const [addingGoal, setAddingGoal] = useState(false);
  const [changing, setChanging] = useState<{ id: string; status: Goal["status"] } | null>(null);
  const insets = useSafeAreaInsets();
  const [checkin, setCheckin] = useState<Checkin | null | undefined>(undefined);
  const [weighedOn, setWeighedOn] = useState<string | null | undefined>(undefined);
  const [serverToday, setServerToday] = useState<string | null>(null);
  const [training, setTraining] = useState(false);
  const [settings, setSettings] = useState(false);
  const [workoutChanges, setWorkoutChanges] = useState(0);
  /** Counts the changes on this screen that move the food targets: goals and weights. */
  const [targetChanges, setTargetChanges] = useState(0);
  const targetsChanged = useCallback(() => setTargetChanges((n) => n + 1), []);
  const scroll = useRef<ScrollViewInstance>(null);
  const positions = useRef({ checkin: 0, weight: 0 });
  const checkinHeading = useRef<ComponentRef<typeof Text>>(null);
  const weightHeading = useRef<ComponentRef<typeof Text>>(null);
  const sessionHeading = useRef<ComponentRef<typeof Text>>(null);
  const titleRef = useRef<ComponentRef<typeof Text>>(null);

  /** Scroll to a card on this screen and move the screen reader to its heading. */
  function goTo(y: number, heading: ComponentRef<typeof Text> | null) {
    scroll.current?.scrollTo({ y });
    if (heading) AccessibilityInfo.sendAccessibilityEvent(heading, "focus");
  }

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [p, g] = await Promise.all([api.getProfile(), api.listGoals("active")]);
      setProfile(p);
      setGoals(g);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [api]);

  /** Reload goals and the cards (pull to refresh, tab shown again). */
  const reload = useCallback(() => {
    setReloads((n) => n + 1);
    void load();
  }, [load]);

  // First show loads once (the card loads itself); showing the tab again reloads everything.
  const shown = useRef(false);
  useEffect(() => {
    if (!active) return;
    if (shown.current) reload();
    else void load();
    shown.current = true;
  }, [active, load, reload]);

  // Left open overnight, Today is another day by now.
  useForeground(() => {
    if (active) reload(); // else when the tab is shown again
  });

  /** Counts the changes of the server's day: the check-in then starts anew, without the answers of
   * the day before. */
  const [dayChanges, setDayChanges] = useState(0);
  const lastDay = useRef<string | null>(null);
  const showDay = useCallback((day: string | null) => {
    setServerToday(day);
    if (day === null) return;
    if (lastDay.current !== null && lastDay.current !== day) setDayChanges((n) => n + 1);
    lastDay.current = day;
  }, []);

  /** A new weight also becomes the profile's. */
  const weightChanged = useCallback(() => {
    targetsChanged();
    api.getProfile().then(setProfile, () => undefined); // the form asks again before it saves
  }, [api, targetsChanged]);

  /** Close Training and give the screen reader back the card it belongs to. */
  const closeTraining = useCallback(() => {
    setTraining(false);
    // After Today is shown again (the next frame), not while it is still hidden.
    setTimeout(() => {
      if (sessionHeading.current) AccessibilityInfo.sendAccessibilityEvent(sessionHeading.current, "focus");
    }, 0);
  }, []);

  /** Open Settings (from Today or from the profile form, which it replaces). */
  const openSettings = useCallback(() => {
    setEditingProfile(false);
    setSettings(true);
  }, []);
  /** Close Settings and give the screen reader back Today's heading. */
  const closeSettings = useCallback(() => {
    setSettings(false);
    setTimeout(() => {
      if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, "focus");
    }, 0);
  }, []);

  // Android's back button closes an open screen on top of Today instead of leaving the app.
  const closeProfile = useCallback(() => setEditingProfile(false), []);
  const overlay = training ? closeTraining : settings ? closeSettings : editingProfile ? closeProfile : null;
  useEffect(() => {
    if (!overlay || !active) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      overlay();
      return true;
    });
    return () => subscription.remove();
  }, [overlay, active]);

  /** Achieved or abandoned, after the user confirms; the goal then leaves the active list. */
  function changeStatus(goal: Goal, status: "achieved" | "abandoned") {
    const achieved = status === "achieved";
    Alert.alert(
      achieved ? t.goals.confirmAchieved(goal.title) : t.goals.confirmAbandon(goal.title),
      t.goals.leavesActive,
      [
        { text: t.cancel, style: "cancel" },
        {
          text: achieved ? t.goals.achieved : t.goals.abandon,
          style: achieved ? "default" : "destructive",
          onPress: () => {
            setChanging({ id: goal.id, status });
            api
              .updateGoalStatus(goal.id, status)
              .then(
                () => {
                  targetsChanged();
                  return load();
                },
                (e: unknown) => setError(errorMessage(e)),
              )
              .finally(() => setChanging(null));
          },
        },
      ],
    );
  }

  if (editingProfile) {
    return (
      <ProfileScreen
        initial={profile}
        onCancel={() => setEditingProfile(false)}
        onOpenSettings={openSettings}
        onSaved={(saved) => {
          setProfile(saved);
          setEditingProfile(false);
          reload(); // new targets
        }}
      />
    );
  }

  const primary = goals.find((g) => g.priority === "primary");

  const goalActions = (g: Goal) => (
    <View style={styles.actions}>
      <View style={styles.action}>
        <Button
          variant="secondary"
          label={t.goals.achieved}
          accessibilityLabel={t.goals.markAchieved(g.title)}
          disabled={changing !== null}
          busy={changing?.id === g.id && changing.status === "achieved"}
          onPress={() => changeStatus(g, "achieved")}
        />
      </View>
      <View style={styles.action}>
        <Button
          variant="secondary"
          label={t.goals.abandon}
          accessibilityLabel={t.goals.abandonGoal(g.title)}
          disabled={changing !== null}
          busy={changing?.id === g.id && changing.status === "abandoned"}
          onPress={() => changeStatus(g, "abandoned")}
        />
      </View>
    </View>
  );

  return (
    <KeyboardAvoidingView
      // On an iPhone the training screen moves the field typed in above the keyboard itself.
      enabled={!training || Platform.OS === "android"}
      behavior="padding"
      keyboardVerticalOffset={insets.top}
      style={styles.fill}
    >
      {training && (
        <TrainingScreen
          active={active}
          onClose={closeTraining}
          onChanged={() => setWorkoutChanges((n) => n + 1)}
        />
      )}
      {settings && (
        <SettingsScreen
          onClose={closeSettings}
          onProfileSaved={setProfile}
          onConversationCleared={onConversationCleared}
        />
      )}
      {/* Today stays mounted under the training and settings screens, so it keeps its place and
          its cards. */}
      <ScrollView
        ref={scroll}
        style={(training || settings) && styles.hidden}
        contentContainerStyle={styles.screen}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
      >
        <Text ref={titleRef} accessibilityRole="header" style={styles.title}>
          {t.home.title}
        </Text>
        <ErrorBanner message={error} />
        <QuickActions
          // Unknown (still loading, failed, or the server's day not known) counts as done: the
          // cards below are there anyway.
          checkedIn={checkin !== null || serverToday === null}
          weighedToday={weighedToday(weighedOn, serverToday) !== false}
          onCheckIn={() => goTo(positions.current.checkin, checkinHeading.current)}
          onLogMeal={onLogMeal}
          onLogWeight={() => goTo(positions.current.weight, weightHeading.current)}
          onLogWorkout={() => setTraining(true)}
          onAskCoach={onOpenCoach}
        />
        <View onLayout={(e) => (positions.current.checkin = e.nativeEvent.layout.y)}>
          <CheckinCard key={dayChanges} serverDay={serverToday} reloadKey={reloads} onToday={setCheckin} headingRef={checkinHeading} />
        </View>
        <SessionCard
          // A saved, rated or deleted workout refreshes the card as well, and the targets below.
          reloadKey={reloads + workoutChanges}
          onDay={showDay}
          onLogWorkout={() => setTraining(true)}
          headingRef={sessionHeading}
        />
        {profile && <TargetsCard reloadKey={reloads + workoutChanges + targetChanges} />}
        <View onLayout={(e) => (positions.current.weight = e.nativeEvent.layout.y)}>
          <WeightCard
            reloadKey={reloads}
            onLatestDay={setWeighedOn}
            onChanged={weightChanged}
            headingRef={weightHeading}
          />
        </View>
        <HealthSyncCard onSynced={reload} />
        {!loading && !error && !profile && (
          <Card>
            <Text style={styles.body}>{t.home.setUpText}</Text>
            <Button label={t.home.setUp} onPress={() => setEditingProfile(true)} />
          </Card>
        )}
        {primary && (
          <Card>
            <Text style={styles.label}>{t.home.mainGoal}</Text>
            <Text style={styles.heading}>{primary.title}</Text>
            <Text style={styles.body}>{t.home.goalTypes[primary.goal_type]}</Text>
            {primary.target_date && <Countdown date={primary.target_date} />}
            {goalActions(primary)}
          </Card>
        )}
        {goals
          .filter((g) => g !== primary)
          .map((g) => (
            <Card key={g.id}>
              <Text style={styles.label}>{t.home.otherGoal}</Text>
              <Text style={styles.heading}>{g.title}</Text>
              {goalActions(g)}
            </Card>
          ))}
        {!loading && !error && profile && goals.length === 0 && (
          <Text style={styles.body}>{t.home.noGoal}</Text>
        )}
        {profile && (
          <Button
            variant="secondary"
            label={addingGoal ? t.close : t.goals.newGoal}
            onPress={() => setAddingGoal((open) => !open)}
          />
        )}
        {profile && addingGoal && (
          <GoalForm
            hasPrimary={primary !== undefined}
            currentWeightKg={profile.weight_kg}
            onCreated={() => {
              setAddingGoal(false);
              targetsChanged();
              void load();
            }}
          />
        )}
        {profile && (
          <Card>
            <Text accessibilityRole="header" style={styles.heading}>
              {t.home.profilePicture}
            </Text>
            <PhotoStrip kind="avatar" title={t.home.profilePicture} one={t.home.onePicture} reloadKey={reloads} />
          </Card>
        )}
        {profile && (
          <Button variant="secondary" label={t.home.editProfile} onPress={() => setEditingProfile(true)} />
        )}
        <Button variant="secondary" label={t.settings.open} onPress={openSettings} />
        <Button variant="secondary" label={t.home.logout} onPress={() => void logout()} />
        <LanguageSwitch onProfileSaved={setProfile} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Countdown({ date }: { date: string }) {
  const { t } = useI18n();
  const days = daysUntil(date);
  const text =
    days > 1
      ? t.home.daysToGo(days)
      : days === 1
        ? t.home.tomorrow
        : days === 0
          ? t.home.dayIsHere
          : t.home.datePassed;
  return (
    <View style={styles.countdown}>
      <Text style={styles.countdownText}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.background },
  hidden: { display: "none" },
  actions: { flexDirection: "row", gap: space.sm },
  action: { flex: 1 },
  screen: { padding: space.lg, gap: space.lg, backgroundColor: colors.background },
  title: { fontSize: font.heading, fontWeight: "700", color: colors.text },
  heading: { fontSize: font.title, fontWeight: "600", color: colors.text },
  label: { fontSize: font.small, color: colors.muted, textTransform: "uppercase" },
  body: { fontSize: font.body, color: colors.text },
  countdown: { alignSelf: "flex-start" },
  countdownText: { color: colors.primary, fontWeight: "700", fontSize: font.body },
});
