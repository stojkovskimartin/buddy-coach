import type { Checkin, Goal, PlannedWeek, Profile } from "@buddy/api-client";
import {
  athleteDay,
  athleteHour,
  briefMode,
  buildDailyBrief,
  daysUntil,
  setAthleteZone,
  weighedToday,
  weightGoalPaused,
} from "@buddy/shared";
import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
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
import { PlannedSessionCard, QuickActions, SessionCard, type MealAction } from "../components/TodayCards";
import { PhotoStrip } from "../components/PhotoStrip";
import { TargetsCard } from "../components/TargetsCard";
import { WeightCard } from "../components/WeightCard";
import { Button, Card, ErrorBanner } from "../components/ui";
import { useI18n } from "../i18n";
import { LanguageSwitch } from "../i18n/LanguageSwitch";
import { useMoveFocus } from "../lib/a11y";
import { useBackButton, useForeground } from "../lib/phone";
import { checkedInOn, type ReminderKind } from "../lib/reminders";
import { errorMessage, useSession } from "../lib/session";
import { font, space, themed, useColors } from "../theme";
import { ProfileScreen } from "./ProfileScreen";
import { RacesScreen } from "./RacesScreen";
import { SettingsScreen } from "./SettingsScreen";
import { StartScreen } from "./StartScreen";
import { TrainingScreen } from "./TrainingScreen";

/** Today; for a new athlete the guided start in its place until that is finished. `active` is true
 * while the Today tab is shown; data reloads each time it becomes active. */
export function HomeScreen({
  onOpenCoach,
  onLogMeal = () => undefined,
  onConversationCleared,
  numbersRun = 0,
  reminder = null,
  active = true,
}: {
  onOpenCoach: () => void;
  /** Open the Food tab ready for a photo, a search or a barcode scan. */
  onLogMeal?: (action: MealAction) => void;
  /** After Settings deleted the conversation with the coach. */
  onConversationCleared?: () => void;
  /** Changes when the coach says that the app hides food numbers: what was loaded before goes. */
  numbersRun?: number;
  /** The reminder just tapped, a new object each time. */
  reminder?: { kind: ReminderKind } | null;
  active?: boolean;
}) {
  const colors = useColors();
  const styles = useStyles();
  const { api, logout } = useSession();
  const { t, s } = useI18n();
  /** Undefined until the server answered: only its "no profile" (null) means a new athlete. */
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  useEffect(() => setAthleteZone(profile?.timezone), [profile]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [loading, setLoading] = useState(true);
  const [tried, setTried] = useState(false); // the first load has ended, well or not
  const request = useRef(0);
  /** The day the guided start was finished here: Today then begins with the check-in. */
  const [startedOn, setStartedOn] = useState<string | null>(null);
  const focusLater = useMoveFocus();
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const [editingProfile, setEditingProfile] = useState<false | "top" | "movement">(false);
  const [addingGoal, setAddingGoal] = useState(false);
  const [changing, setChanging] = useState<{ id: string; status: Goal["status"] } | null>(null);
  const insets = useSafeAreaInsets();
  const [checkin, setCheckin] = useState<Checkin | null | undefined>(undefined);
  const [weighedOn, setWeighedOn] = useState<string | null | undefined>(undefined);
  const [serverToday, setServerToday] = useState<string | null>(null);
  const [hasWorkoutToday, setHasWorkoutToday] = useState<boolean | null>(null);
  const [plannedWeek, setPlannedWeek] = useState<PlannedWeek | null>(null);
  const [workoutSummary, setWorkoutSummary] = useState<{ count: number; totalMin: number } | null>(null);
  const brief = buildDailyBrief({
    mode: briefMode(athleteHour()),
    readinessScore: checkin?.readiness.score ?? null,
    hasCheckin: checkin === undefined || serverToday === null ? null : checkin !== null,
    plannedSession: plannedWeek?.today_session ?? null,
    workoutsCount: workoutSummary?.count ?? null,
    workoutsMinutes: workoutSummary?.totalMin ?? null,
  });
  const [training, setTraining] = useState(false);
  const [racesOpen, setRacesOpen] = useState(false);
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
    const id = ++request.current; // only the newest request may change the screen
    setLoading(true);
    setError(null);
    try {
      const [p, g] = await Promise.all([api.getProfile(), api.listGoals("active")]);
      if (id !== request.current) return;
      setAthleteZone(p?.timezone);
      setProfile(p);
      setGoals(g);
    } catch (e) {
      if (id === request.current) setError(errorMessage(e));
    } finally {
      if (id === request.current) {
        setLoading(false);
        setTried(true);
      }
    }
  }, [api]);

  /** Only the language: an answer that comes late must not bring back a start finished meanwhile. */
  const languageSaved = ({ locale }: Profile) => setProfile((now) => now && { ...now, locale });

  /** What the guided start saved: an answer still on its way is older. */
  const keep = (save: () => void) => {
    request.current++;
    setLoading(false);
    save();
  };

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

  useEffect(() => {
    if (numbersRun === 0) return;
    setGoals([]);
    setWeighedOn(undefined);
    void load();
  }, [numbersRun, load]);

  // Cancel any in-flight profile load on unmount (e.g. logout) so it never re-applies the old zone.
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );

  // Left open overnight, Today is another day by now.
  useForeground(() => {
    if (active) reload(); // else when the tab is shown again
  });

  /** A new weight also becomes the profile's. */
  const weightChanged = useCallback(() => {
    targetsChanged();
    api.getProfile().then(setProfile, () => undefined); // a form open sends only what is changed in it
  }, [api, targetsChanged]);

  /** Close Training and give the screen reader back the card it belongs to. */
  const closeTraining = useCallback(() => {
    setTraining(false);
    // After Today is shown again (the next frame), not while it is still hidden.
    setTimeout(() => {
      const heading = sessionHeading.current ?? titleRef.current; // the start may be in Today's place
      if (heading) AccessibilityInfo.sendAccessibilityEvent(heading, "focus");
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

  /** Close Races and give the screen reader back Today's heading when returning to Today. */
  const closeRaces = useCallback(() => {
    setRacesOpen(false);
    if (!training) {
      setTimeout(() => {
        if (titleRef.current) AccessibilityInfo.sendAccessibilityEvent(titleRef.current, "focus");
      }, 0);
    }
  }, [training]);

  // Android's back button closes an open screen on top of Today instead of leaving the app.
  const closeProfile = useCallback(() => setEditingProfile(false), []);
  const overlay = racesOpen
    ? closeRaces
    : training
      ? closeTraining
      : settings
        ? closeSettings
        : editingProfile
          ? closeProfile
          : null;
  useBackButton(overlay !== null, active, () => overlay?.());

  useEffect(() => {
    if (checkin) void checkedInOn(checkin.day).catch(() => undefined);
  }, [checkin]);

  // A tapped reminder leads to its place on Today, once that is shown: an open form stays open, so
  // nothing typed in it is lost.
  const followed = useRef(reminder);
  const todayShown = active && tried && overlay === null && profile !== null && !profile?.setup_open;
  useEffect(() => {
    if (!reminder || followed.current === reminder || !todayShown) return;
    followed.current = reminder;
    setTimeout(() => {
      if (reminder.kind === "checkin") goTo(positions.current.checkin, checkinHeading.current);
      else goTo(0, titleRef.current);
    }, 0);
  }, [reminder, todayShown]);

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

  if (editingProfile && profile) {
    return (
      <ProfileScreen
        initial={profile}
        atMovement={editingProfile === "movement"}
        onCancel={() => setEditingProfile(false)}
        onOpenSettings={openSettings}
        onAnswered={(saved) => {
          setProfile(saved);
          reload(); // the plan and the targets follow the health check
        }}
        onSaved={(saved) => {
          setProfile(saved);
          setEditingProfile(false);
          reload(); // new targets
        }}
      />
    );
  }

  // The title of a weight goal may name a weight: the kind of goal stands in for it.
  const named = goals.map((g) => (weightGoalPaused(g) ? { ...g, title: t.home.goalTypes[g.goal_type] } : g));
  const primary = named.find((g) => g.priority === "primary");
  const starting = profile === null || profile?.setup_open === true;

  /** Under Today and under the guided start. */
  const account = (
    <>
      <Button variant="secondary" label={t.settings.open} onPress={openSettings} />
      <Button variant="secondary" label={t.home.logout} onPress={() => void logout()} />
      <LanguageSwitch onProfileSaved={languageSaved} />
    </>
  );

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
      // On an iPhone the training screen and the guided start move the field typed in above the
      // keyboard themselves.
      enabled={(!training && !racesOpen && !starting) || Platform.OS === "android"}
      behavior="padding"
      keyboardVerticalOffset={insets.top}
      style={styles.fill}
    >
      {training && !racesOpen && (
        <TrainingScreen
          active={active}
          onClose={closeTraining}
          onOpenRaces={() => setRacesOpen(true)}
          onChanged={() => setWorkoutChanges((n) => n + 1)}
        />
      )}
      {racesOpen && (
        <RacesScreen
          hasPrimary={primary !== undefined}
          currentWeightKg={profile?.weight_kg}
          onClose={closeRaces}
          onGoalCreated={() => {
            setRacesOpen(false);
            targetsChanged();
            void load();
          }}
        />
      )}
      {settings && (
        <SettingsScreen
          onClose={closeSettings}
          onProfileSaved={languageSaved}
          onConversationCleared={onConversationCleared}
        />
      )}
      {!tried ? (
        <ScrollView style={settings && styles.hidden} contentContainerStyle={styles.screen}>
          <ActivityIndicator accessibilityLabel={t.loading} color={colors.primary} />
          {account}
        </ScrollView>
      ) : starting ? (
        <StartScreen
          profile={profile ?? null}
          goal={primary ?? null}
          active={active}
          hidden={settings || training || racesOpen}
          headingRef={titleRef}
          onProfile={(saved) =>
            keep(() => {
              setAthleteZone(saved?.timezone);
              setProfile(saved);
            })
          }
          onGoal={(created) => keep(() => setGoals((all) => [...all, created]))}
          onSynced={() => void load()}
          onFinished={(saved) => {
            keep(() => {
              setAthleteZone(saved.timezone);
              setProfile(saved);
            });
            setError(null); // of a load during the start
            setStartedOn(athleteDay());
            if (active) focusLater(() => titleRef.current);
          }}
        >
          {account}
        </StartScreen>
      ) : (
        // Today stays mounted under the training and settings screens, so it keeps its place and
        // its cards.
        <ScrollView
          ref={scroll}
          style={(training || racesOpen || settings) && styles.hidden}
          contentContainerStyle={styles.screen}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
        >
          <Text ref={titleRef} accessibilityRole="header" style={styles.title}>
            {t.home.title}
          </Text>
          {brief && (
            <Text style={styles.brief}>
              {s.briefTitle[brief.mode]}: {s.briefSummary(brief)}
            </Text>
          )}
          <ErrorBanner message={error} />
          {startedOn === athleteDay() && checkin === null && (
            <Card>
              <Text accessibilityRole="header" style={styles.heading}>
                {s.start.firstTitle}
              </Text>
              <Text style={styles.body}>{s.start.firstText}</Text>
              <Button
                label={s.start.firstButton}
                onPress={() => goTo(positions.current.checkin, checkinHeading.current)}
              />
            </Card>
          )}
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
            <CheckinCard serverDay={serverToday} reloadKey={reloads} onToday={setCheckin} headingRef={checkinHeading} />
          </View>
          <PlannedSessionCard
            reloadKey={`${reloads}:${workoutChanges}:${targetChanges}:${checkin?.pain ?? ""}:${checkin?.readiness.level ?? ""}`}
            hasWorkoutToday={hasWorkoutToday}
            primarySport={primary?.sport ?? null}
            onLogged={() => {
              setHasWorkoutToday(null);
              setWorkoutChanges((n) => n + 1);
            }}
            onWeek={setPlannedWeek}
          />
          <SessionCard
            // A saved, rated or deleted workout refreshes the card as well, and the targets below.
            reloadKey={reloads + workoutChanges}
            onDay={setServerToday}
            onHasWorkouts={setHasWorkoutToday}
            onWorkoutSummary={setWorkoutSummary}
            onLogWorkout={() => setTraining(true)}
            headingRef={sessionHeading}
          />
          {profile && (
            <TargetsCard
              key={numbersRun}
              reloadKey={reloads + workoutChanges + targetChanges}
              onSayMovement={() => setEditingProfile("movement")}
              onHelp={onOpenCoach}
            />
          )}
          <View onLayout={(e) => (positions.current.weight = e.nativeEvent.layout.y)}>
            <WeightCard
              key={numbersRun}
              reloadKey={reloads}
              onLatestDay={setWeighedOn}
              onChanged={weightChanged}
              headingRef={weightHeading}
            />
          </View>
          <HealthSyncCard onSynced={reload} />
          {primary && (
            <Card>
              <Text style={styles.label}>{t.home.mainGoal}</Text>
              <Text style={styles.heading}>{primary.title}</Text>
              {!weightGoalPaused(primary) && <Text style={styles.body}>{t.home.goalTypes[primary.goal_type]}</Text>}
              {primary.target_date && <Countdown date={primary.target_date} />}
              {goalActions(primary)}
            </Card>
          )}
          {named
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
            <View style={styles.actions}>
              <View style={styles.action}>
                <Button
                  variant="secondary"
                  label={addingGoal ? t.close : t.goals.newGoal}
                  onPress={() => setAddingGoal((open) => !open)}
                />
              </View>
              <View style={styles.action}>
                <Button
                  variant="secondary"
                  label={s.races.browseLink}
                  onPress={() => setRacesOpen(true)}
                />
              </View>
            </View>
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
            <Button variant="secondary" label={t.home.editProfile} onPress={() => setEditingProfile("top")} />
          )}
          {account}
        </ScrollView>
      )}
    </KeyboardAvoidingView>
  );
}

function Countdown({ date }: { date: string }) {
  const styles = useStyles();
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

const useStyles = themed((colors) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.background },
  hidden: { display: "none" },
  actions: { flexDirection: "row", gap: space.sm },
  action: { flex: 1 },
  screen: { padding: space.lg, gap: space.lg, backgroundColor: colors.background },
  title: { fontSize: font.heading, fontWeight: "700", color: colors.text },
  heading: { fontSize: font.title, fontWeight: "600", color: colors.text },
  label: { fontSize: font.small, color: colors.muted, textTransform: "uppercase" },
  body: { fontSize: font.body, color: colors.text },
  brief: { fontSize: font.small, color: colors.muted },
  countdown: { alignSelf: "flex-start" },
  countdownText: { color: colors.primary, fontWeight: "700", fontSize: font.body },
}));
