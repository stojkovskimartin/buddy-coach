import type { Goal, Profile, ProfileUpdate } from "@buddy/api-client";
import { LAST_STEP, START_STEPS, firstOpenStep, type DailyMovement, type StartStep } from "@buddy/shared";
import { useEffect, useRef, useState, type ComponentRef, type ReactNode, type RefObject } from "react";
import { Keyboard, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from "react-native";

import { GoalForm } from "../components/GoalForm";
import { FoodHabitsForm, HealthCheckForm } from "../components/HealthAndFood";
import { HealthSyncCard } from "../components/HealthSyncCard";
import { MovementChoices } from "../components/MovementChoices";
import { Button, Card, ErrorBanner } from "../components/ui";
import { useI18n } from "../i18n";
import { moveFocus } from "../lib/a11y";
import { useBackButton } from "../lib/phone";
import { errorMessage, useSession } from "../lib/session";
import { font, space, themed } from "../theme";
import { ProfileForm } from "./ProfileScreen";

/**
 * The guided start of a new athlete, the same steps and rules as on the web (ADR-0027): about you,
 * the ordinary day, the health check, how you eat, the main goal, the phone's health app. Shown in place of Today while the
 * profile is missing or its `setup_open` is true; it begins at the first step whose answer is not
 * stored. `profile` and `goal` are what the server has; the callbacks report what was saved here.
 */
export function StartScreen({
  profile,
  goal,
  active,
  hidden,
  headingRef: heading,
  onProfile,
  onGoal,
  onSynced,
  onFinished,
  children,
}: {
  profile: Profile | null;
  /** The main goal, when there is one. */
  goal: Goal | null;
  /** On screen: only then Android's back button is the start's. */
  active: boolean;
  /** Settings or Training are open on top; what was typed stays. */
  hidden: boolean;
  headingRef: RefObject<ComponentRef<typeof Text> | null>;
  onProfile: (profile: Profile | null) => void;
  onGoal: (goal: Goal) => void;
  /** The health app brought something, maybe a new weight. */
  onSynced: () => void;
  onFinished: (profile: Profile) => void;
  /** Under every step: language, settings, log out. */
  children: ReactNode;
}) {
  const styles = useStyles();
  const { api } = useSession();
  const { t, s } = useI18n();
  const [asked, setAsked] = useState<StartStep>(() => firstOpenStep(profile, goal !== null));
  const step = profile ? asked : 1;
  /** Null until chosen here; the stored answer shows until then. */
  const [chosen, setChosen] = useState<DailyMovement | null>(null);
  const movement = chosen ?? profile?.daily_movement ?? null;
  /** A save of it failed: it may be stored all the same, so the next one is sent whatever it is. */
  const unsure = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scroll = useRef<ScrollViewInstance>(null);
  const shown = useRef(step);
  const here = useRef<StartStep | null>(step); // null once the start is left

  useEffect(() => {
    here.current = step;
    return () => {
      here.current = null;
    };
  }, [step]);

  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    setError(null);
    scroll.current?.scrollTo({ y: 0, animated: false });
    if (!active || hidden) return; // a late answer leaves another tab alone
    Keyboard.dismiss(); // the field typed in is hidden now
    moveFocus(heading.current);
  }, [step, active, hidden, heading]);

  /** To the next step, unless the athlete went elsewhere while something was being saved. */
  function forward(from: StartStep) {
    if (here.current === from) setAsked((from + 1) as StartStep);
  }

  function goBack() {
    setAsked((step - 1) as StartStep);
  }
  useBackButton(!hidden && step > 1, active, () => {
    if (!(busy && step === LAST_STEP)) goBack(); // the last save ends the start: nothing to go back to
  });

  async function change(changes: ProfileUpdate): Promise<Profile | null> {
    setBusy(true);
    setError(null);
    try {
      const saved = await api.updateProfile(changes);
      if (!saved) onProfile(null);
      return saved;
    } catch (e) {
      setError(errorMessage(e));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function saveMovement() {
    if (!movement) return setError(t.start.chooseDay);
    if (unsure.current || movement !== profile?.daily_movement) {
      unsure.current = true;
      const saved = await change({ daily_movement: movement });
      if (!saved) return;
      unsure.current = false;
      setChosen(null);
      onProfile(saved);
    }
    forward(2);
  }

  async function finish() {
    const saved = await change({ setup_open: false });
    if (saved && here.current === LAST_STEP) onFinished(saved);
  }

  const title = {
    1: t.profile.about,
    2: s.start.movementTitle,
    3: s.health.title,
    4: s.health.foodTitle,
    5: s.start.goalTitle,
    6: t.start.connectTitle,
  }[step];
  const text = {
    1: t.profile.intro,
    2: s.start.movementText,
    3: s.health.text,
    4: s.health.foodText,
    5: s.start.goalText,
    6: t.start.connectText,
  }[step];
  const progress = s.start.step(step, START_STEPS.length);
  const back = <Button variant="secondary" label={s.start.back} disabled={busy} onPress={goBack} />;
  const skip = (
    <Button variant="secondary" label={s.start.skip} disabled={busy} onPress={() => forward(step)} />
  );
  /** The forms stay while another step shows, so going back loses nothing typed. */
  const only = (n: StartStep) => (step === n ? styles.step : styles.hidden);

  return (
    <ScrollView
      ref={scroll}
      style={hidden && styles.hidden}
      contentContainerStyle={styles.screen}
      automaticallyAdjustKeyboardInsets // iPhones; on Android the view around it makes room
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.header}>
        <Text style={styles.muted}>{progress}</Text>
        <View style={styles.bar} accessible={false} importantForAccessibility="no-hide-descendants">
          {START_STEPS.map((n) => (
            <View key={n} style={[styles.part, n <= step && styles.done]} />
          ))}
        </View>
        <Text ref={heading} accessibilityRole="header" accessibilityHint={progress} style={styles.title}>
          {title}
        </Text>
        <Text style={styles.body}>{text}</Text>
      </View>

      <View style={only(1)}>
        <ProfileForm
          key={profile ? "stored" : "new"} // saved on the web meanwhile: the form shows that
          guided
          initial={profile}
          onSaved={(saved) => {
            onProfile(saved);
            forward(1);
          }}
        />
      </View>

      <View style={only(2)}>
        <Card>
          <MovementChoices label={s.start.movementQuestion} value={movement} onChange={setChosen} />
          <Text style={styles.muted}>{s.start.movementSkip}</Text>
          {step === 2 && <ErrorBanner message={error} />}
          <Button label={t.profile.saveContinue} busy={busy} onPress={() => void saveMovement()} />
          {skip}
          {back}
        </Card>
      </View>

      {([3, 4] as const).map((n) => {
        const Form = n === 3 ? HealthCheckForm : FoodHabitsForm;
        return (
          <View key={n} style={only(n)}>
            <Form
              key={profile ? "stored" : "new"}
              profile={profile}
              guided={
                <>
                  {skip}
                  {back}
                </>
              }
              onSaved={(saved) => {
                onProfile(saved);
                if (saved) forward(n);
              }}
            />
          </View>
        );
      })}

      <View style={only(5)}>
        {goal ? (
          <Card>
            <Text style={styles.body}>{t.start.goalSaved(goal.title)}</Text>
            <Button label={s.start.goOn} onPress={() => forward(5)} />
            {back}
          </Card>
        ) : (
          <GoalForm
            hasPrimary={false}
            currentWeightKg={profile?.weight_kg}
            guided={
              <>
                {skip}
                {back}
              </>
            }
            onCreated={(created) => {
              onGoal(created);
              forward(5);
            }}
          />
        )}
      </View>

      {step === LAST_STEP && (
        <>
          <HealthSyncCard onSynced={onSynced} onError={setError} />
          <ErrorBanner message={error} />
          <Button label={t.start.toToday} busy={busy} onPress={() => void finish()} />
          {back}
        </>
      )}
      {children}
    </ScrollView>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  hidden: { display: "none" },
  screen: { padding: space.lg, gap: space.lg, backgroundColor: colors.background },
  step: { gap: space.lg },
  header: { gap: space.sm },
  bar: { flexDirection: "row", gap: space.xs },
  part: { flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.border },
  done: { backgroundColor: colors.primary },
  title: { fontSize: font.heading, fontWeight: "700", color: colors.text },
  body: { fontSize: font.body, color: colors.text },
  muted: { fontSize: font.small, color: colors.muted },
}));
