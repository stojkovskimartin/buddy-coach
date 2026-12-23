import type { MealEntry } from "@buddy/api-client";
import { MEAL_LABEL } from "@buddy/shared";

import { useI18n } from "../i18n";
import { Choices } from "./ui";

export type Meal = MealEntry["meal"];
export const MEALS = Object.keys(MEAL_LABEL) as Meal[];

/** Breakfast, lunch, dinner or snacks. */
export function MealChoice({ value, onChange }: { value: Meal; onChange: (meal: Meal) => void }) {
  const { t, s } = useI18n();
  return (
    <Choices
      label={t.food.meal}
      options={MEALS.map((meal) => ({ value: meal, label: s.mealLabel[meal] }))}
      value={value}
      onChange={onChange}
    />
  );
}
