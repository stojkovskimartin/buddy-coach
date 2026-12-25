/** Rules of the food diary, the same on the web and the phone. */
import { matchFood, searchFoodTable, type TableFood } from "./foodTable";
import { parseAmount, parseGrams, portion, type Food, type Per100g } from "./foods";
import { editableNumber } from "./format";
import type { Locale } from "./i18n";
import { daysBefore } from "./progress";

/** How far back food can be added (the server's rule). */
export const FOOD_DAYS_BACK = 365;

/** Foods copied with one request (the server's rule). */
export const MAX_COPIED = 50;

/** Estimated portions are not exact enough to speak of less. */
const CLEARLY_ABOVE = 1.05;

/** Whether a day's calories are clearly above the target. */
export function aboveTarget(eatenKcal: number, targetKcal: number): boolean {
  return eatenKcal > targetKcal * CLEARLY_ABOVE;
}

/** The diary's day from the one picked ("" = today) and the athlete's today (null until the server
 * has said it): the day itself ("" while unknown), the oldest one to go back to, and whether food
 * can be added. */
export function diaryDay(picked: string, today: string | null) {
  const isToday = !picked || picked === today;
  const oldest = today && daysBefore(today, FOOD_DAYS_BACK);
  const canAdd = isToday || (today !== null && oldest !== null && picked >= oldest && picked < today);
  return { current: picked || today || "", oldest, isToday, canAdd };
}

/** The foods of a meal when they can be copied to another day, else none. */
export function copyable<Entry extends { meal: string }>(entries: readonly Entry[], meal: string): Entry[] {
  const foods = entries.filter((e) => e.meal === meal);
  return foods.length <= MAX_COPIED ? foods : [];
}

/** What "same as yesterday" adds to a meal: that of the day before, offered for an empty meal only. */
export function sameAsBefore<Entry extends { meal: string }>(
  shown: readonly Entry[],
  before: readonly Entry[],
  meal: string,
): Entry[] {
  return shown.some((e) => e.meal === meal) ? [] : copyable(before, meal);
}

/** A food a request adds; `day` is missing while the server decides it. */
type AddedFood = { meal: string; name: string; grams: number; day?: string | null | undefined };

/** How long a request that failed can be meant again; the same one later is a new wish. */
export const SAME_REQUEST_MS = 2 * 60_000;

/**
 * Sends requests to add food under an id (`newId` makes one). The server may have stored the food
 * although the answer was lost, so a request that failed keeps its id when it is sent again soon,
 * and nothing is added twice. It is a new request, with a new id, after `SAME_REQUEST_MS` or once
 * the diary has shown the food (`seen`): whoever adds it then wants it twice.
 */
export function addingOnce(newId: () => string, now: () => number = Date.now) {
  const failed = new Map<string, { id: string; at: number; food: AddedFood }>();
  const known = new Set<string>(); // entries the diary has shown
  return {
    /** `request` tells one wish from another; `food` is (the first of) what it adds. */
    async send<T>(request: object, food: AddedFood, action: (id: string) => Promise<T>): Promise<T> {
      const key = JSON.stringify(request);
      const before = failed.get(key);
      const id = before && now() - before.at < SAME_REQUEST_MS ? before.id : newId();
      try {
        const answer = await action(id);
        failed.delete(key);
        return answer;
      } catch (e) {
        failed.set(key, { id, at: now(), food });
        throw e;
      }
    },
    /** The entries of a day just loaded: a food among them for the first time needs no second try. */
    seen(entries: readonly (AddedFood & { id: string })[]): void {
      const fresh = entries.filter((e) => !known.has(e.id));
      for (const [key, { food }] of failed) {
        const stored = (e: AddedFood) =>
          e.meal === food.meal && e.name === food.name && e.grams === food.grams && (!food.day || e.day === food.day);
        if (fresh.some(stored)) failed.delete(key);
      }
      for (const e of fresh) known.add(e.id);
    },
  };
}

/** A food picked in the search: a product, or one of the built-in table (no barcode). */
export type FoodChoice = Omit<Food, "barcode"> & { barcode: string | null };

/** The built-in foods matching a search, shown before the products of Open Food Facts. */
export function commonFoods(query: string, locale: Locale): FoodChoice[] {
  return searchFoodTable(query, locale).map((f) => ({
    name: f.name[locale],
    brand: null,
    barcode: null,
    per100g: f.per100g,
  }));
}

/** The diary entry for a portion of a food picked in the search. */
export function portionEntry(food: FoodChoice, grams: number) {
  return {
    name: food.name,
    grams,
    ...portion(food.per100g, grams),
    ...(food.barcode === null
      ? { source: "food_table" as const }
      : { source: "open_food_facts" as const, barcode: food.barcode }),
  };
}

/** The fields of the typed-in form, as typed. */
export interface TypedFood {
  name: string;
  grams: string;
  kcal: string;
  protein_g: string;
  carbs_g: string;
  fat_g: string;
}

/** A typed-in food as a diary entry (empty protein, carbs and fat are 0), or null when the name,
 * the grams or the calories are missing or something is no number. */
export function typedEntry(fields: TypedFood): ({ name: string; grams: number } & Per100g) | null {
  const name = fields.name.trim();
  const grams = parseGrams(fields.grams);
  const kcal = parseAmount(fields.kcal);
  const protein_g = parseAmount(fields.protein_g || "0");
  const carbs_g = parseAmount(fields.carbs_g || "0");
  const fat_g = parseAmount(fields.fat_g || "0");
  if (!name || grams === null || kcal === null || protein_g === null || carbs_g === null || fat_g === null) return null;
  return { name, grams, kcal, protein_g, carbs_g, fat_g };
}

/** A recognised food's row: the table's food with its values for the grams, or null when it cannot
 * be added like this (a name the table does not know, or grams that are no amount). */
export function valuedFood(row: {
  name: string;
  grams: string;
}): { food: TableFood; grams: number; values: Per100g } | null {
  const food = matchFood(row.name);
  const grams = parseGrams(row.grams);
  return food && grams !== null ? { food, grams, values: portion(food.per100g, grams) } : null;
}

export const NUTRIENTS = ["kcal", "protein_g", "carbs_g", "fat_g"] as const;
export type Nutrient = (typeof NUTRIENTS)[number];

const rounded = (value: number) => Math.round(value * 10) / 10;

/** Several foods together, rounded to 0.1. */
export function sumValues(values: readonly Per100g[]): Per100g {
  const sum = (key: Nutrient) => values.reduce((total, v) => rounded(total + v[key]), 0);
  return { kcal: sum("kcal"), protein_g: sum("protein_g"), carbs_g: sum("carbs_g"), fat_g: sum("fat_g") };
}

type StoredEntry<Meal extends string> = { meal: Meal; name: string; grams: number; source: string } & Per100g;

/** An entry's grams for the text field that edits them. */
export function entryGramsText(entry: { grams: number }, locale: Locale): string {
  return editableNumber(rounded(entry.grams), locale);
}

/** The grams typed. The text not touched stands for the stored grams, also when they are finer
 * than shown; null when it is no amount. */
export function entryGrams(entry: { grams: number }, text: string, untouched: string): number | null {
  return text === untouched ? entry.grams : parseGrams(text);
}

/** A stored value for other grams (the server works it out in the same way). */
export function scaledValue(entry: { grams: number } & Per100g, key: Nutrient, grams: number | null): number {
  return rounded((entry[key] * (grams ?? entry.grams)) / entry.grams);
}

/**
 * What an edit of a diary entry changes; only the fields changed are sent. Name and nutrients count
 * for a typed-in food only, and nutrients only when typed over: the others follow the grams. Or
 * which rule was broken: `grams` are no amount, or a typed-in food misses its name or a number.
 */
export function entryChanges<Meal extends string>(
  entry: StoredEntry<Meal>,
  edited: { meal: Meal; name: string; grams: string; typed: Partial<Record<Nutrient, string>> },
  untouched: string,
  locale: Locale,
): { changes: { meal?: Meal; name?: string; grams?: number } & Partial<Per100g> } | { error: "grams" | "manual" } {
  const changes: { meal?: Meal; name?: string; grams?: number } & Partial<Per100g> = {};
  const grams = entryGrams(entry, edited.grams, untouched);
  if (edited.meal !== entry.meal) changes.meal = edited.meal;
  if (grams === null) return { error: "grams" };
  if (grams !== entry.grams) changes.grams = grams;
  if (entry.source !== "manual") return { changes };
  const name = edited.name.trim();
  if (!name) return { error: "manual" };
  if (name !== entry.name) changes.name = name;
  for (const key of NUTRIENTS) {
    const text = edited.typed[key];
    if (text === undefined || text === editableNumber(scaledValue(entry, key, grams), locale)) continue;
    const value = parseAmount(text);
    if (value === null) return { error: "manual" };
    changes[key] = value;
  }
  return { changes };
}
