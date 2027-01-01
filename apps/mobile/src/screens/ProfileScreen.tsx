import type { Profile, ProfileIn } from "@buddy/api-client";
import { PROFILE_LIMITS as L, maxBirthYear, parseAmount, touchedFields, unsureFields, type DailyMovement } from "@buddy/shared";
import { getCalendars } from "expo-localization";
import { useRef, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { FoodHabitsForm, HealthCheckForm } from "../components/HealthAndFood";
import { MovementChoices } from "../components/MovementChoices";
import { Button, Card, Choices, ErrorBanner, Field } from "../components/ui";
import { useI18n } from "../i18n";
import type { Messages } from "../i18n/messages";
import { errorMessage, useSession } from "../lib/session";
import { font, space, themed } from "../theme";

/** Form state keeps text, so body data starts empty instead of with made-up numbers. */
export interface FormState {
  birth_year: string;
  sex: ProfileIn["sex"] | null;
  height_cm: string;
  weight_kg: string;
  daily_movement: DailyMovement | null;
  experience: ProfileIn["experience"];
  coach_style: NonNullable<ProfileIn["coach_style"]>;
  available_days_per_week: string;
  minutes_per_session: string;
}

function toForm(profile: Profile | null, num: (value: number) => string): FormState {
  return {
    birth_year: profile ? String(profile.birth_year) : "",
    sex: profile?.sex ?? null,
    height_cm: profile ? num(profile.height_cm) : "",
    weight_kg: profile ? num(profile.weight_kg) : "",
    daily_movement: profile?.daily_movement ?? null,
    experience: profile?.experience ?? "beginner",
    coach_style: profile?.coach_style ?? "friendly",
    available_days_per_week: profile ? String(profile.available_days_per_week) : "3",
    minutes_per_session: profile ? String(profile.minutes_per_session) : "45",
  };
}

const whole = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : null);
const within = (value: number | null, { min, max }: { min: number; max: number }) =>
  value !== null && value >= min && value <= max ? value : null;

/**
 * The body data and availability to save, or the problems to fix: the same limits as the web form
 * and the API.
 */
export function checkProfile(
  form: FormState,
  t: Messages,
  today: Date = new Date(),
): { profile: Omit<ProfileIn, "timezone" | "locale"> } | { problems: string[] } {
  const p = t.profile;
  const problems: string[] = [];
  const range = (label: string, limits: { min: number; max: number }) =>
    p.range(label, String(limits.min), String(limits.max));

  const birthLimits = { min: L.birthYear.min, max: maxBirthYear(today) };
  const birthYear = within(whole(form.birth_year), birthLimits);
  if (birthYear === null) problems.push(p.adultsOnly(birthLimits.min, birthLimits.max));
  if (!form.sex) problems.push(p.chooseSex);
  const height = within(parseAmount(form.height_cm), L.heightCm);
  if (height === null) problems.push(range(p.height, L.heightCm));
  const weight = within(parseAmount(form.weight_kg), L.weightKg);
  if (weight === null) problems.push(range(p.weight, L.weightKg));
  const days = within(whole(form.available_days_per_week), L.daysPerWeek);
  if (days === null) problems.push(range(p.days, L.daysPerWeek));
  const minutes = within(whole(form.minutes_per_session), L.minutesPerSession);
  if (minutes === null) problems.push(range(p.minutes, L.minutesPerSession));

  if (
    birthYear === null ||
    !form.sex ||
    height === null ||
    weight === null ||
    days === null ||
    minutes === null
  ) {
    return { problems };
  }
  return {
    profile: {
      birth_year: birthYear,
      sex: form.sex,
      height_cm: height,
      weight_kg: weight,
      daily_movement: form.daily_movement,
      experience: form.experience,
      coach_style: form.coach_style,
      available_days_per_week: days,
      minutes_per_session: minutes,
    },
  };
}

/** The phone's time zone; Europe/Zurich when the phone does not say. */
function phoneTimeZone(): string {
  try {
    return getCalendars()[0]?.timeZone || "Europe/Zurich";
  } catch {
    return "Europe/Zurich";
  }
}

/** The profile of an athlete who has one, with a way to Settings (consents, security, data
 * download, account deletion). */
export function ProfileScreen({
  initial,
  atMovement,
  onSaved,
  onAnswered,
  onCancel,
  onOpenSettings,
}: {
  initial: Profile;
  /** Opens at the question about daily movement. */
  atMovement: boolean;
  onSaved: (profile: Profile) => void;
  /** The health check or the food habits were saved; the screen stays. */
  onAnswered: (profile: Profile) => void;
  onCancel: () => void;
  /** Leaves the form (unsaved changes are dropped) and opens Settings. */
  onOpenSettings: () => void;
}) {
  const styles = useStyles();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const scroll = useRef<ScrollViewInstance>(null);
  const places = useRef<{ form?: number; question?: number }>({});
  /** Scrolls to the question once both places are known; later changes leave the page alone. */
  function placed(part: "form" | "question", y: number) {
    const { form, question } = places.current;
    if (!atMovement || (form !== undefined && question !== undefined)) return;
    places.current[part] = y;
    const now = places.current;
    if (now.form !== undefined && now.question !== undefined)
      scroll.current?.scrollTo({ y: now.form + now.question, animated: false });
  }
  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={insets.top} style={styles.fill}>
      <ScrollView ref={scroll} contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
        <Text accessibilityRole="header" style={styles.title}>
          {t.profile.yours}
        </Text>
        <Text style={styles.body}>{t.profile.intro}</Text>
        <View style={styles.form} onLayout={(e) => placed("form", e.nativeEvent.layout.y)}>
          <ProfileForm initial={initial} onSaved={onSaved} onMovementAt={(y) => placed("question", y)}>
            {(busy) => (
              <>
                <Button variant="secondary" label={t.cancel} disabled={busy} onPress={onCancel} />
                <Button variant="secondary" label={t.settings.open} disabled={busy} onPress={onOpenSettings} />
              </>
            )}
          </ProfileForm>
        </View>
        <HealthCheckForm profile={initial} onSaved={(saved) => saved && onAnswered(saved)} />
        <FoodHabitsForm profile={initial} onSaved={(saved) => saved && onAnswered(saved)} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** Body data and availability, with the web's fields and limits. In the guided start (`guided`)
 * the first save opens the setup, and daily movement has a step of its own. */
export function ProfileForm({
  initial,
  guided,
  onSaved,
  onMovementAt,
  children,
}: {
  initial: Profile | null;
  guided?: boolean;
  onSaved: (profile: Profile) => void;
  /** Where the question about daily movement is in the first card. */
  onMovementAt?: ((y: number) => void) | undefined;
  /** Further buttons under "Save". */
  children?: (busy: boolean) => ReactNode;
}) {
  const styles = useStyles();
  const { api } = useSession();
  const { t, s, locale, num } = useI18n();
  const [form, setForm] = useState<FormState>(() => toForm(initial, num));
  /** What the form showed at first or saved last: the rest was touched, or sent by a failed save. */
  const [shown, setShown] = useState<Partial<FormState>>(form);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const p = t.profile;

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit() {
    if (busy) return;
    const checked = checkProfile(form, t);
    if ("problems" in checked) {
      setError(checked.problems.join("\n"));
      return;
    }
    setError(null);
    setBusy(true);
    const touched = touchedFields(checked.profile, shown, form);
    try {
      let saved = initial;
      if (Object.keys(touched).length > 0) {
        // Without a profile there is nothing to change yet (null): it is created, and opens the start.
        saved =
          (await api.updateProfile(touched)) ??
          (await api.saveProfile({
            ...checked.profile,
            timezone: phoneTimeZone(),
            locale, // the coach answers in it
            setup_open: guided === true,
          }));
      }
      setShown(form);
      if (saved) onSaved(saved);
    } catch (e) {
      setShown(unsureFields(shown, touched));
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Card>
        <Text accessibilityRole="header" style={styles.heading}>
          {p.body}
        </Text>
        <Field
          label={p.birthYear}
          keyboardType="number-pad"
          maxLength={4}
          value={form.birth_year}
          onChangeText={(v) => set("birth_year", v)}
        />
        <Choices
          label={p.sex}
          options={[
            { value: "male", label: p.male },
            { value: "female", label: p.female },
          ]}
          value={form.sex}
          onChange={(v) => set("sex", v)}
        />
        <Field
          label={p.height}
          keyboardType="decimal-pad"
          value={form.height_cm}
          onChangeText={(v) => set("height_cm", v)}
        />
        <Field
          label={p.weight}
          keyboardType="decimal-pad"
          value={form.weight_kg}
          onChangeText={(v) => set("weight_kg", v)}
        />
        {!guided && (
          <View style={styles.question} onLayout={(e) => onMovementAt?.(e.nativeEvent.layout.y)}>
            <MovementChoices
              withNone
              label={s.start.dailyMovement}
              value={form.daily_movement}
              onChange={(v) => set("daily_movement", v)}
            />
            <Text style={styles.muted}>{s.start.movementText}</Text>
          </View>
        )}
      </Card>
      <Card>
        <Text accessibilityRole="header" style={styles.heading}>
          {p.training}
        </Text>
        <Choices
          label={p.experience}
          options={(["beginner", "intermediate", "advanced", "elite"] as const).map((value) => ({
            value,
            label: p.levels[value],
          }))}
          value={form.experience}
          onChange={(v) => set("experience", v)}
        />
        <Choices
          label={p.coachStyle}
          options={(["friendly", "strict", "data_driven"] as const).map((value) => ({
            value,
            label: p.styles[value],
          }))}
          value={form.coach_style}
          onChange={(v) => set("coach_style", v)}
        />
        <Field
          label={p.days}
          keyboardType="number-pad"
          maxLength={1}
          value={form.available_days_per_week}
          onChangeText={(v) => set("available_days_per_week", v)}
        />
        <Field
          label={p.minutes}
          keyboardType="number-pad"
          maxLength={3}
          value={form.minutes_per_session}
          onChangeText={(v) => set("minutes_per_session", v)}
        />
      </Card>
      <ErrorBanner message={error} />
      <Button label={guided ? p.saveContinue : p.save} busy={busy} onPress={() => void submit()} />
      {children?.(busy)}
    </>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.background },
  screen: { padding: space.lg, gap: space.lg, backgroundColor: colors.background },
  form: { gap: space.lg },
  question: { gap: space.md },
  title: { fontSize: font.heading, fontWeight: "700", color: colors.text },
  heading: { fontSize: font.title, fontWeight: "600", color: colors.text },
  body: { fontSize: font.body, color: colors.text },
  muted: { fontSize: font.small, color: colors.muted },
}));
