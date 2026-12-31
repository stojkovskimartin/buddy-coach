import type { Goal, GoalIn } from "@buddy/api-client";
import { GOAL_LIMITS, editableNumber, goalDateBounds, isoDate, parseAmount } from "@buddy/shared";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { useI18n } from "../i18n";
import { errorMessage, useSession } from "../lib/session";
import { TOUCH_TARGET, font, space, themed } from "../theme";
import { Button, Card, Choices, ErrorBanner, Field, Switch } from "./ui";

type GoalType = GoalIn["goal_type"];
type Sport = NonNullable<GoalIn["sport"]>;

const GOAL_TYPES: readonly GoalType[] = [
  "lose_weight",
  "gain_weight",
  "maintain_weight",
  "recomposition",
  "endurance_event",
  "mountain_sport",
  "strength",
  "general_fitness",
];
const ENDURANCE_SPORTS: readonly Sport[] = ["running", "cycling", "swimming", "triathlon"];
const MOUNTAIN_SPORTS: readonly Sport[] = ["hiking", "ski_touring", "alpine_skiing", "climbing"];

/** A real calendar day written as YYYY-MM-DD. */
function isDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const [y, m, d] = text.split("-").map(Number);
  return isoDate(new Date(y!, m! - 1, d!)) === text;
}

/** New goal, like the web's "New goal" panel: the fields follow the goal type. `prefill` drafts
 * a new goal in create mode with canonical metric values. In the guided start (`guided`: what
 * stands under its button) it is the main goal, and the title may stay empty. */
export function GoalForm({
  hasPrimary,
  currentWeightKg,
  prefill,
  dateHint,
  guided,
  onCreated,
  onCancel,
}: {
  hasPrimary: boolean;
  /** From the profile: a weight-loss target must be below it, a gain target above it. */
  currentWeightKg?: number | undefined;
  prefill?: {
    goal_type: GoalType;
    title?: string;
    sport?: Sport;
    event_distance_km?: number;
  };
  /** Under the date, e.g. the month a race is usually in. */
  dateHint?: string;
  guided?: ReactNode;
  onCreated: (goal: Goal) => void;
  onCancel?: () => void;
}) {
  const styles = useStyles();
  const { api } = useSession();
  const { t, locale } = useI18n();
  const f = t.goalForm;
  const [goalType, setGoalType] = useState<GoalType>(prefill?.goal_type ?? "general_fitness");
  const [title, setTitle] = useState(prefill?.title ?? "");
  const [sport, setSport] = useState<Sport>(prefill?.sport ?? "running");
  const [targetDate, setTargetDate] = useState("");
  const [targetWeight, setTargetWeight] = useState("");
  const [distance, setDistance] = useState(
    prefill?.event_distance_km !== undefined ? editableNumber(prefill.event_distance_km, locale) : "",
  );
  const [makeMain, setMakeMain] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isEndurance = goalType === "endurance_event";
  const needsSport = isEndurance || goalType === "mountain_sport";
  const needsWeight = goalType === "lose_weight" || goalType === "gain_weight";
  const allowsWeight = needsWeight || goalType === "recomposition";
  // The first goal is the main goal; later ones only replace it when the user says so.
  const main = makeMain ?? !hasPrimary;

  function chooseType(next: GoalType) {
    setGoalType(next);
    setSport(next === "mountain_sport" ? "hiking" : "running");
  }

  /** The goal to create, or the problems to fix (the same limits as the web form and the API). */
  function check(): GoalIn | string[] {
    const problems: string[] = [];
    const range = (label: string, limits: { min: number; max: number }) =>
      t.profile.range(label, editableNumber(limits.min, locale), editableNumber(limits.max, locale)); // "10,000" would be read as 10
    const goal: GoalIn = {
      goal_type: goalType,
      title: title.trim() || (guided ? t.home.goalTypes[goalType] : ""),
      priority: main ? "primary" : "secondary",
    };
    if (!goal.title) problems.push(f.nameMissing);
    if (needsSport) goal.sport = sport;
    if (isEndurance && distance.trim()) {
      const km = parseAmount(distance);
      const { min, max } = GOAL_LIMITS.distanceKm;
      if (km === null || km < min || km > max) problems.push(range(f.distance, GOAL_LIMITS.distanceKm));
      else goal.event_distance_km = km;
    }
    if (allowsWeight && (needsWeight || targetWeight.trim())) {
      const kg = parseAmount(targetWeight);
      const { min, max } = GOAL_LIMITS.targetWeightKg;
      if (kg === null || kg < min || kg > max) problems.push(range(f.targetWeight, GOAL_LIMITS.targetWeightKg));
      else if (currentWeightKg !== undefined && goalType === "lose_weight" && kg >= currentWeightKg) {
        problems.push(f.loseBelow);
      } else if (currentWeightKg !== undefined && goalType === "gain_weight" && kg <= currentWeightKg) {
        problems.push(f.gainAbove);
      } else goal.target_weight_kg = kg;
    }
    const day = targetDate.trim();
    if (isEndurance || day) {
      const bounds = goalDateBounds();
      if (!isDay(day) || day < bounds.min || day > bounds.max) {
        problems.push(f.dateRange(f.targetDate, bounds.min, bounds.max));
      } else goal.target_date = day;
    }
    return problems.length ? problems : goal;
  }

  async function submit() {
    if (busy) return;
    const goal = check();
    if (Array.isArray(goal)) {
      setError(goal.join("\n"));
      return;
    }
    setError(null);
    setBusy(true);
    try {
      onCreated(await api.createGoal(goal));
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  const sports = isEndurance ? ENDURANCE_SPORTS : MOUNTAIN_SPORTS;

  return (
    <Card>
      {!guided && (
        <Text accessibilityRole="header" style={styles.heading}>
          {f.title}
        </Text>
      )}
      <Choices
        label={f.type}
        options={GOAL_TYPES.map((value) => ({ value, label: t.home.goalTypes[value] }))}
        value={goalType}
        onChange={chooseType}
      />
      <Field
        label={f.name + (guided ? f.optional : "")}
        maxLength={GOAL_LIMITS.titleMax}
        value={title}
        onChangeText={setTitle}
      />
      {needsSport && (
        <Choices
          label={f.sport}
          options={sports.map((value) => ({ value, label: t.sports[value as keyof typeof t.sports] }))}
          value={sport}
          onChange={setSport}
        />
      )}
      {isEndurance && (
        <Field
          label={f.distance + f.optional}
          keyboardType="decimal-pad"
          value={distance}
          onChangeText={setDistance}
        />
      )}
      {allowsWeight && (
        <Field
          label={f.targetWeight + (needsWeight ? "" : f.optional)}
          keyboardType="decimal-pad"
          value={targetWeight}
          onChangeText={setTargetWeight}
        />
      )}
      <Field
        label={f.targetDate + (isEndurance ? "" : f.optional)}
        placeholder={f.dateFormat}
        keyboardType="numbers-and-punctuation"
        maxLength={10}
        value={targetDate}
        onChangeText={setTargetDate}
        accessibilityHint={dateHint}
      />
      {dateHint && <Text style={styles.muted}>{dateHint}</Text>}
      {/* The whole row is one switch: tapping the text toggles it, and it is read once. */}
      {!guided && (
        <Pressable
          accessibilityRole="switch"
          accessibilityLabel={f.makeMain}
          accessibilityHint={hasPrimary && main ? f.mainReplaced : undefined}
          accessibilityState={{ checked: main }}
          onPress={() => setMakeMain(!main)}
          style={styles.row}
        >
          <Text style={styles.rowLabel}>{f.makeMain}</Text>
          <Switch
            accessible={false}
            importantForAccessibility="no"
            value={main}
            onValueChange={setMakeMain}
          />
        </Pressable>
      )}
      {hasPrimary && main && <Text style={styles.muted}>{f.mainReplaced}</Text>}
      <ErrorBanner message={error} />
      <Button label={guided ? t.profile.saveContinue : f.add} busy={busy} onPress={() => void submit()} />
      {onCancel && !guided && <Button variant="secondary" label={t.cancel} disabled={busy} onPress={onCancel} />}
      {guided}
    </Card>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  heading: { fontSize: font.title, fontWeight: "600", color: colors.text },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: TOUCH_TARGET },
  rowLabel: { flex: 1, fontSize: font.body, color: colors.text },
  muted: { fontSize: font.small, color: colors.muted },
}));
