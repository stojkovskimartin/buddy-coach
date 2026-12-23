import type { MealEntry, MealEntryEdit } from "@buddy/api-client";
import { MEAL_LABEL, editableNumber, parseAmount, parseGrams } from "@buddy/shared";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { failure, useI18n, useMessage } from "../i18n";
import { useSession } from "../lib/session";

type Meal = MealEntry["meal"];
const MEALS = Object.keys(MEAL_LABEL) as Meal[];
const NUTRIENTS = ["kcal", "protein_g", "carbs_g", "fat_g"] as const;
type Nutrient = (typeof NUTRIENTS)[number];

const rounded = (value: number) => Math.round(value * 10) / 10;

/** Corrects a diary entry: meal and grams, and for a typed-in food its name and nutrients too.
 * The nutrients follow the grams (the server works them out) until the user types over one. */
export function EditEntry({
  entry,
  onSaved,
  onCancel,
}: {
  entry: MealEntry;
  onSaved: () => Promise<void>;
  onCancel: () => void;
}) {
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const [meal, setMeal] = useState(entry.meal);
  const [name, setName] = useState(entry.name);
  const [untouched] = useState(() => editableNumber(rounded(entry.grams), locale));
  const [gramsText, setGrams] = useState(untouched);
  const [typed, setTyped] = useState<Partial<Record<Nutrient, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useMessage();
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);

  const manual = entry.source === "manual";
  const parsed = parseGrams(gramsText);
  // The text not touched stands for the stored grams, also when they are finer than shown.
  const grams = gramsText === untouched ? entry.grams : parsed;
  const follows = (key: Nutrient) => rounded((entry[key] * (grams ?? entry.grams)) / entry.grams);
  const scaled = (key: Nutrient) => editableNumber(follows(key), locale);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const changes: MealEntryEdit = {};
    if (meal !== entry.meal) changes.meal = meal;
    if (grams === null) return setError(({ t }) => t.food.gramsError);
    if (grams !== entry.grams) changes.grams = grams;
    if (manual) {
      if (!name.trim()) return setError(({ t }) => t.food.manualError);
      if (name.trim() !== entry.name) changes.name = name.trim();
      for (const key of NUTRIENTS) {
        const text = typed[key];
        if (text === undefined || text === scaled(key)) continue;
        const value = parseAmount(text);
        if (value === null) return setError(({ t }) => t.food.manualError);
        changes[key] = value;
      }
    }
    if (Object.keys(changes).length === 0) return onCancel();
    setBusy(true);
    setError(null);
    try {
      await api.editMeal(entry.id, changes);
      await onSaved();
    } catch (e) {
      setError(failure(e));
      setBusy(false);
    }
  }

  const nutrient = (key: Nutrient, label: string) => (
    <label>
      {label}
      <input
        inputMode="decimal"
        maxLength={8}
        value={typed[key] ?? scaled(key)}
        onChange={(e) => setTyped({ ...typed, [key]: e.target.value })}
      />
    </label>
  );

  return (
    <form className="edit-entry grid" onSubmit={submit} aria-label={t.food.editEntry(entry.name)}>
      {!manual && <strong className="span">{entry.name}</strong>}
      {manual && (
        <label className="span">
          {t.food.foodName}
          <input maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      <label>
        {t.food.gramsEaten}
        <input ref={first} inputMode="decimal" maxLength={8} value={gramsText} onChange={(e) => setGrams(e.target.value)} />
      </label>
      <label>
        {t.food.meal}
        <select value={meal} onChange={(e) => setMeal(e.target.value as Meal)}>
          {MEALS.map((m) => (
            <option key={m} value={m}>
              {s.mealLabel[m]}
            </option>
          ))}
        </select>
      </label>
      {manual ? (
        <>
          {nutrient("kcal", t.food.kcalField)}
          {nutrient("protein_g", t.food.proteinField)}
          {nutrient("carbs_g", t.food.carbsField)}
          {nutrient("fat_g", t.food.fatField)}
          <p className="muted small span">{t.food.valuesFollow}</p>
        </>
      ) : (
        <p className="muted small span" aria-live="polite">
          {t.food.preview(
            Math.round(follows("kcal")),
            follows("protein_g"),
            follows("carbs_g"),
            follows("fat_g"),
          )}
        </p>
      )}
      {error && (
        <p role="alert" className="error span">
          {error}
        </p>
      )}
      <div className="actions span">
        <button type="submit" disabled={busy}>
          {t.food.saveEntry}
        </button>
        <button type="button" className="ghost" onClick={onCancel}>
          {t.cancel}
        </button>
      </div>
    </form>
  );
}
