import type { MealEntry } from "@buddy/api-client";
import {
  editableNumber,
  entryChanges,
  entryGrams,
  entryGramsText,
  scaledValue,
  type Nutrient,
} from "@buddy/shared";
import { useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { useI18n } from "../i18n";
import { useAnnounced } from "../lib/a11y";
import { errorMessage, useSession } from "../lib/session";
import { font, space, themed } from "../theme";
import { MealChoice } from "./MealChoice";
import { Button, ErrorBanner, Field } from "./ui";

/** Corrects a diary entry, like the web: meal and grams, and for a typed-in food its name and
 * nutrients too. The nutrients follow the grams (the server works them out) until the user types
 * over one. They are not shown while the app hides food numbers (`quiet`). */
export function EditEntry({
  entry,
  quiet,
  onSaved,
  onCancel,
}: {
  entry: MealEntry;
  quiet: boolean;
  onSaved: () => Promise<void>;
  onCancel: () => void;
}) {
  const styles = useStyles();
  const { api } = useSession();
  const { t, locale, num } = useI18n();
  const [meal, setMeal] = useState(entry.meal);
  const [name, setName] = useState(entry.name);
  const [untouched] = useState(() => entryGramsText(entry, locale));
  const [gramsText, setGrams] = useState(untouched);
  const [typed, setTyped] = useState<Partial<Record<Nutrient, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false); // a second tap before the busy state shows sends nothing
  useAnnounced(error);

  const manual = entry.source === "manual";
  const grams = entryGrams(entry, gramsText, untouched);
  const follows = (key: Nutrient) => scaledValue(entry, key, grams);

  async function submit() {
    if (saving.current) return;
    const read = entryChanges(entry, { meal, name, grams: gramsText, typed }, untouched, locale);
    if ("error" in read) return setError(read.error === "grams" ? t.food.gramsError : t.food.manualError);
    if (Object.keys(read.changes).length === 0) return onCancel();
    saving.current = true;
    setBusy(true);
    setError(null);
    try {
      await api.editMeal(entry.id, read.changes);
      await onSaved();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const nutrient = (key: Nutrient, label: string) => (
    <Field
      label={label}
      keyboardType="decimal-pad"
      maxLength={8}
      value={typed[key] ?? editableNumber(follows(key), locale)}
      onChangeText={(text) => setTyped((all) => ({ ...all, [key]: text }))}
    />
  );

  return (
    <View accessibilityLabel={t.food.editEntry(entry.name)} style={styles.form}>
      <Text accessibilityRole="header" style={styles.name}>
        {t.food.editEntry(entry.name)}
      </Text>
      {manual && <Field label={t.food.foodName} maxLength={120} value={name} onChangeText={setName} />}
      <Field
        label={t.food.gramsEaten}
        autoFocus
        keyboardType="decimal-pad"
        maxLength={8}
        value={gramsText}
        onChangeText={setGrams}
      />
      <MealChoice value={meal} onChange={setMeal} />
      {quiet ? null : manual ? (
        <>
          {nutrient("kcal", t.food.kcalField)}
          {nutrient("protein_g", t.food.proteinField)}
          {nutrient("carbs_g", t.food.carbsField)}
          {nutrient("fat_g", t.food.fatField)}
          <Text style={styles.muted}>{t.food.valuesFollow}</Text>
        </>
      ) : (
        <Text accessibilityLiveRegion="polite" style={styles.muted}>
          {t.food.preview(
            num(Math.round(follows("kcal"))),
            num(follows("protein_g")),
            num(follows("carbs_g")),
            num(follows("fat_g")),
          )}
        </Text>
      )}
      <ErrorBanner message={error} />
      <Button label={t.food.saveEntry} busy={busy} onPress={() => void submit()} />
      <Button variant="secondary" label={t.cancel} onPress={onCancel} />
    </View>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  form: { gap: space.md, paddingVertical: space.sm },
  name: { fontSize: font.body, fontWeight: "700", color: colors.text },
  muted: { fontSize: font.small, color: colors.muted },
}));
