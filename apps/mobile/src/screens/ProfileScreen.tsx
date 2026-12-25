import type { Profile, ProfileIn } from "@buddy/api-client";
import { PROFILE_LIMITS as L, maxBirthYear, parseAmount, type DailyMovement } from "@buddy/shared";
import { getCalendars } from "expo-localization";
import { useState, type ReactNode } from "react";
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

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
  onSaved,
  onCancel,
  onOpenSettings,
}: {
  initial: Profile;
  onSaved: (profile: Profile) => void;
  onCancel: () => void;
  /** Leaves the form (unsaved changes are dropped) and opens Settings. */
  onOpenSettings: () => void;
}) {
  const styles = useStyles();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={insets.top} style={styles.fill}>
      <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
        <Text accessibilityRole="header" style={styles.title}>
          {t.profile.yours}
        </Text>
        <Text style={styles.body}>{t.profile.intro}</Text>
        <ProfileForm initial={initial} onSaved={onSaved}>
          {(busy) => (
            <>
              <Button variant="secondary" label={t.cancel} disabled={busy} onPress={onCancel} />
              <Button variant="secondary" label={t.settings.open} disabled={busy} onPress={onOpenSettings} />
            </>
          )}
        </ProfileForm>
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
  children,
}: {
  initial: Profile | null;
  guided?: boolean;
  onSaved: (profile: Profile) => void;
  /** Further buttons under "Save". */
  children?: (busy: boolean) => ReactNode;
}) {
  const styles = useStyles();
  const { api } = useSession();
  const { t, s, locale, num } = useI18n();
  const [form, setForm] = useState<FormState>(() => toForm(initial, num));
  /** The stored weight as the form showed it last; null while there is none. */
  const [storedWeight, setStoredWeight] = useState(initial && form.weight_kg);
  /** Undefined until chosen here: the stored answer shows then, and is left as it is. */
  const [movement, setMovement] = useState<DailyMovement | null | undefined>(undefined);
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
    try {
      // As it is stored now: the language, a weight or the ordinary day may have been saved
      // elsewhere since the form was opened, and a start finished elsewhere must not open again.
      const stored = await api.getProfile();
      const profile: ProfileIn = {
        ...checked.profile,
        timezone: stored?.timezone ?? phoneTimeZone(),
        locale: stored?.locale ?? locale,
      };
      if (stored && form.weight_kg === storedWeight) profile.weight_kg = stored.weight_kg;
      if (movement !== undefined) profile.daily_movement = movement; // left out, the server keeps its own
      if (guided && !stored) profile.setup_open = true;
      const saved = await api.saveProfile(profile);
      const weight = num(saved.weight_kg);
      setForm((now) => (now.weight_kg === form.weight_kg ? { ...now, weight_kg: weight } : now));
      setStoredWeight(weight);
      onSaved(saved);
    } catch (e) {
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
          <>
            <MovementChoices
              withNone
              label={s.start.dailyMovement}
              value={movement === undefined ? (initial?.daily_movement ?? null) : movement}
              onChange={setMovement}
            />
            <Text style={styles.muted}>{s.start.movementText}</Text>
          </>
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
  title: { fontSize: font.heading, fontWeight: "700", color: colors.text },
  heading: { fontSize: font.title, fontWeight: "600", color: colors.text },
  body: { fontSize: font.body, color: colors.text },
  muted: { fontSize: font.small, color: colors.muted },
}));
