import type { Profile, ProfileIn } from "@buddy/api-client";
import { PROFILE_LIMITS as L, maxBirthYear, parseAmount } from "@buddy/shared";
import { getCalendars } from "expo-localization";
import { useState } from "react";
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button, Card, Choices, ErrorBanner, Field } from "../components/ui";
import { useI18n, type Locale } from "../i18n";
import type { Messages } from "../i18n/messages";
import { errorMessage, useSession } from "../lib/session";
import { colors, font, space } from "../theme";

/** Form state keeps text, so body data starts empty instead of with made-up numbers. */
export interface ProfileForm {
  birth_year: string;
  sex: ProfileIn["sex"] | null;
  height_cm: string;
  weight_kg: string;
  experience: ProfileIn["experience"];
  coach_style: NonNullable<ProfileIn["coach_style"]>;
  available_days_per_week: string;
  minutes_per_session: string;
}

function toForm(profile: Profile | null, num: (value: number) => string): ProfileForm {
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
 * The profile to save, or the problems to fix: the same limits as the web form and the API.
 * Time zone and language are passed in (`zone`).
 */
export function checkProfile(
  form: ProfileForm,
  t: Messages,
  zone: { timezone: string; locale: string },
  today: Date = new Date(),
): { profile: ProfileIn } | { problems: string[] } {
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
      timezone: zone.timezone,
      locale: zone.locale,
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

/** Body data and availability, the same as the web's profile page: first setup or editing; when
 * editing, a way to Settings (consents, security, data download, account deletion). */
export function ProfileScreen({
  initial,
  onSaved,
  onCancel,
  onOpenSettings,
}: {
  initial: Profile | null;
  onSaved: (profile: Profile) => void;
  onCancel: () => void;
  /** Leaves the form (unsaved changes are dropped) and opens Settings. */
  onOpenSettings?: () => void;
}) {
  const { api } = useSession();
  const { t, locale, num } = useI18n();
  const insets = useSafeAreaInsets();
  const [form, setForm] = useState<ProfileForm>(() => toForm(initial, num));
  /** The weight the form was opened with; `initial` can change while it is open. */
  const [openedWith] = useState(form.weight_kg);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const p = t.profile;

  function set<K extends keyof ProfileForm>(key: K, value: ProfileForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit() {
    if (busy) return;
    // An existing profile keeps its time zone and language (the language switch changes that);
    // a new one takes them from the phone and the app.
    const checked = checkProfile(form, t, {
      timezone: initial?.timezone ?? phoneTimeZone(),
      locale: (initial?.locale as Locale | undefined) ?? locale,
    });
    if ("problems" in checked) {
      setError(checked.problems.join("\n"));
      return;
    }
    setError(null);
    setBusy(true);
    try {
      // A weight not touched here may have been measured since the form was opened: keep the newest.
      const untouched = initial !== null && form.weight_kg === openedWith;
      const now = untouched ? await api.getProfile() : null;
      onSaved(await api.saveProfile(now ? { ...checked.profile, weight_kg: now.weight_kg } : checked.profile));
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={insets.top} style={styles.fill}>
      <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
        <Text accessibilityRole="header" style={styles.title}>
          {initial ? p.yours : p.about}
        </Text>
        <Text style={styles.body}>{p.intro}</Text>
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
        <Button label={initial ? p.save : p.saveContinue} busy={busy} onPress={() => void submit()} />
        <Button variant="secondary" label={t.cancel} disabled={busy} onPress={onCancel} />
        {/* Consents and security live in Settings, once the profile exists (not during the first setup). */}
        {initial && onOpenSettings && (
          <Button variant="secondary" label={t.settings.open} disabled={busy} onPress={onOpenSettings} />
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.background },
  screen: { padding: space.lg, gap: space.lg, backgroundColor: colors.background },
  title: { fontSize: font.heading, fontWeight: "700", color: colors.text },
  heading: { fontSize: font.title, fontWeight: "600", color: colors.text },
  body: { fontSize: font.body, color: colors.text },
});
