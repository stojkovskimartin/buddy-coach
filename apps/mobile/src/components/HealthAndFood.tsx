import type { Profile, ProfileUpdate } from "@buddy/api-client";
import {
  ALLERGENS,
  BODY_AREAS,
  DIET_TYPES,
  HEALTH_POINTS,
  MEALS_PER_DAY,
  clearable,
  foodAnswered,
  healthAnswered,
  healthAnswers,
  healthForm,
  toggled,
  togglePoint,
  type Allergen,
  type FoodHabits,
} from "@buddy/shared";
import { useEffect, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { useI18n } from "../i18n";
import { errorMessage, useSession } from "../lib/session";
import { TOUCH_TARGET, font, radius, space, themed } from "../theme";
import { Button, Card, Choices, ErrorBanner, InfoBanner } from "./ui";

interface Props {
  profile: Profile | null;
  /** In the guided start: the buttons under "Save and continue". Without them the form is a card of
   * the profile, with a title, which says what was saved and can take the answers back. */
  guided?: ReactNode;
  /** The answers are stored; null: the profile is gone. */
  onSaved: (profile: Profile | null) => void;
}

/** Saves what one of the two forms answers; the server has the profile's other fields. */
function useSave(onSaved: Props["onSaved"]) {
  const { api } = useSession();
  const { s } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function save(changes: ProfileUpdate, removed = false): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const saved = await api.updateProfile(changes);
      if (saved) setDone(removed ? s.health.removed : s.health.saved);
      onSaved(saved);
      return saved !== null;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, setError, done, setDone, save };
}

/** Points that matter before training, the same as on the web (ADR-0035). */
export function HealthCheckForm({ profile, guided, onSaved }: Props) {
  const styles = useStyles();
  const { t, s } = useI18n();
  const h = s.health;
  const [form, setForm] = useState(() => healthForm(profile));
  const [stored, setStored] = useState(() => healthAnswered(profile));
  const { busy, error, setError, done, setDone, save } = useSave(onSaved);

  function change(next: typeof form) {
    setDone(null);
    setForm(next);
  }

  async function submit() {
    if (form.points === null) return setError(h.choose);
    if (await save(healthAnswers(form))) setStored(true);
  }

  async function remove() {
    const empty = healthForm(null);
    if (!(await save(healthAnswers(empty), true))) return;
    setForm(empty);
    setStored(false);
  }

  return (
    <Card>
      {!guided && <Title title={h.title} text={h.text} />}
      <Text style={styles.question}>{h.question}</Text>
      {HEALTH_POINTS.map((point) => (
        <Tick
          key={point}
          {...h.points[point]}
          on={form.points?.includes(point) ?? false}
          onPress={() => change(togglePoint(form, point))}
        />
      ))}
      <Tick
        label={h.none}
        on={form.points?.length === 0}
        onPress={() => change({ points: form.points?.length === 0 ? null : [], areas: [], cleared: false })}
      />
      {form.points?.includes("injury") && (
        <>
          <Text style={styles.question}>{h.areaQuestion}</Text>
          {BODY_AREAS.map((area) => (
            <Tick
              key={area}
              label={h.areas[area]}
              on={form.areas.includes(area)}
              onPress={() => change({ ...form, areas: toggled(form.areas, area) ?? [] })}
            />
          ))}
        </>
      )}
      {(form.points?.length ?? 0) > 0 && !form.cleared && <Caution text={h.seeDoctor} />}
      {form.points?.includes("chest_pain") && <Caution text={h.chestPain} />}
      {clearable(form.points).length > 0 && (
        <Tick
          label={h.cleared}
          example={h.clearedHint}
          on={form.cleared}
          onPress={() => change({ ...form, cleared: !form.cleared })}
        />
      )}
      <Text style={styles.muted}>{h.coach}</Text>
      <Text style={styles.muted}>{h.source}</Text>
      {guided && <Text style={styles.muted}>{h.later}</Text>}
      <ErrorBanner message={error} />
      {!guided && <InfoBanner message={done} />}
      <Button label={guided ? t.profile.saveContinue : h.save} busy={busy} onPress={() => void submit()} />
      {guided ??
        (stored && <Button variant="secondary" label={h.remove} disabled={busy} onPress={() => void remove()} />)}
    </Card>
  );
}

const habits = (profile: FoodHabits | null): Required<FoodHabits> => ({
  diet_type: profile?.diet_type ?? null,
  allergies: profile?.allergies ?? null,
  meals_per_day: profile?.meals_per_day ?? null,
});

/** Diet, allergies and meals per day, each on its own and all optional, the same as on the web. */
export function FoodHabitsForm({ profile, guided, onSaved }: Props) {
  const styles = useStyles();
  const { t, s } = useI18n();
  const h = s.health;
  const [form, setForm] = useState(() => habits(profile));
  const [stored, setStored] = useState(() => foodAnswered(profile));
  const { busy, error, setError, done, setDone, save } = useSave(onSaved);

  function change(next: Partial<FoodHabits>) {
    setDone(null);
    setForm((now) => ({ ...now, ...next }));
  }

  async function submit() {
    if (!foodAnswered(form)) return setError(h.chooseFood);
    if (await save(form)) setStored(true);
  }

  async function remove() {
    const empty = habits(null);
    if (!(await save(empty, true))) return;
    setForm(empty);
    setStored(false);
  }

  return (
    <Card>
      {!guided && <Title title={h.foodTitle} text={h.foodText} />}
      <Text accessible={false} importantForAccessibility="no" style={styles.question}>
        {h.dietQuestion}
      </Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={h.dietQuestion} style={styles.group}>
        {DIET_TYPES.map((diet) => (
          <Tick
            key={diet}
            role="radio"
            {...h.diets[diet]}
            on={form.diet_type === diet}
            onPress={() => change({ diet_type: diet })}
          />
        ))}
      </View>
      {form.diet_type === "vegan" && <Caution text={h.veganNote} />}
      <Text style={styles.question}>{h.allergyQuestion}</Text>
      <Caution text={h.allergyNote} />
      {ALLERGENS.map((allergen) => (
        <Tick
          key={allergen}
          label={h.allergens[allergen]}
          on={form.allergies?.includes(allergen) ?? false}
          onPress={() => change({ allergies: toggled(form.allergies, allergen) })}
        />
      ))}
      <Tick
        label={h.noAllergies}
        on={form.allergies?.length === 0}
        onPress={() => change({ allergies: form.allergies?.length === 0 ? null : [] })}
      />
      <Choices
        label={h.mealsQuestion}
        options={[
          { value: "", label: s.start.notAnswered },
          ...MEALS_PER_DAY.map((n) => ({ value: String(n), label: String(n) })),
        ]}
        value={String(form.meals_per_day ?? "")}
        onChange={(n) => change({ meals_per_day: n ? Number(n) : null })}
      />
      <Text style={styles.muted}>{h.foodCoach}</Text>
      <ErrorBanner message={error} />
      {!guided && <InfoBanner message={done} />}
      <Button label={guided ? t.profile.saveContinue : h.saveFood} busy={busy} onPress={() => void submit()} />
      {guided ??
        (stored && <Button variant="secondary" label={h.remove} disabled={busy} onPress={() => void remove()} />)}
    </Card>
  );
}

function Title({ title, text }: { title: string; text: string }) {
  const styles = useStyles();
  return (
    <>
      <Text accessibilityRole="header" style={styles.heading}>
        {title}
      </Text>
      <Text style={styles.body}>{text}</Text>
    </>
  );
}

/** One of several answers: all can apply, or only one (`radio`). */
function Tick({
  label,
  example,
  on,
  role = "checkbox",
  onPress,
}: {
  label: string;
  example?: string;
  on: boolean;
  role?: "checkbox" | "radio";
  onPress: () => void;
}) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={example ? `${label}. ${example}` : label}
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={[styles.tick, on && styles.on]}
    >
      <Text style={[styles.mark, on && styles.textOn]}>{on ? "✓" : " "}</Text>
      <View style={styles.texts}>
        <Text style={[styles.label, on && styles.textOn]}>{label}</Text>
        {example && <Text style={[styles.muted, on && styles.textOn]}>{example}</Text>}
      </View>
    </Pressable>
  );
}

/** What to mind; said by the screen reader when it appears. */
export function Caution({ text }: { text: string }) {
  const styles = useStyles();
  return (
    <View accessible accessibilityLiveRegion="polite" style={styles.caution}>
      <Text style={styles.cautionText}>{text}</Text>
    </View>
  );
}

/** Where foods are added: the athlete's allergies, which nothing here is checked for. Read again
 * whenever the tab is shown, because they are changed in the profile. */
export function AllergyReminder({ active }: { active: boolean }) {
  const { api } = useSession();
  const { s } = useI18n();
  const [allergies, setAllergies] = useState<readonly Allergen[]>([]);
  useEffect(() => {
    if (!active) return;
    let current = true;
    api.getProfile().then(
      (profile) => current && setAllergies(profile?.allergies ?? []),
      () => undefined, // the screen shows its own errors
    );
    return () => {
      current = false;
    };
  }, [api, active]);
  return allergies.length > 0 ? <Caution text={s.health.allergyReminder(allergies)} /> : null;
}

const useStyles = themed((colors) => StyleSheet.create({
  heading: { fontSize: font.title, fontWeight: "600", color: colors.text },
  question: { fontSize: font.small, fontWeight: "600", color: colors.text },
  body: { fontSize: font.body, color: colors.text },
  muted: { fontSize: font.small, color: colors.muted },
  group: { gap: space.md },
  tick: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    minHeight: TOUCH_TARGET,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  on: { backgroundColor: colors.primary, borderColor: colors.primary },
  mark: { minWidth: space.lg, fontSize: font.body, fontWeight: "700", color: colors.text },
  texts: { flex: 1 },
  label: { fontSize: font.body, fontWeight: "600", color: colors.text },
  textOn: { color: colors.primaryText },
  caution: {
    borderRadius: radius.sm,
    backgroundColor: colors.warnSurface,
    padding: space.md,
  },
  cautionText: { color: colors.warn, fontSize: font.small },
}));
