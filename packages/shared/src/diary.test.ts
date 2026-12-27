import { describe, expect, it } from "vitest";

import {
  MAX_COPIED,
  SAME_REQUEST_MS,
  aboveTarget,
  addingOnce,
  commonFoods,
  copyable,
  holdsFoods,
  diaryDay,
  entryChanges,
  entryGramsText,
  portionEntry,
  sameAsBefore,
  scaledValue,
  sumValues,
  typedEntry,
  valuedFood,
} from "./diary";

describe("the diary's day", () => {
  const today = "2026-11-19";

  it("is the athlete's today unless another one is picked", () => {
    expect(diaryDay("", today)).toEqual({ current: today, oldest: "2025-11-19", isToday: true, canAdd: true });
    expect(diaryDay(today, today).isToday).toBe(true);
    expect(diaryDay("2026-11-18", today)).toMatchObject({ current: "2026-11-18", isToday: false, canAdd: true });
  });

  it("takes food up to 365 days back and never in the future", () => {
    expect(diaryDay("2025-11-19", today).canAdd).toBe(true);
    expect(diaryDay("2025-11-18", today).canAdd).toBe(false);
    expect(diaryDay("2026-11-20", today).canAdd).toBe(false);
  });

  it("is unknown until the server has said it, and takes no food on a picked day until then", () => {
    expect(diaryDay("", null)).toEqual({ current: "", oldest: null, isToday: true, canAdd: true });
    expect(diaryDay("2026-11-18", null).canAdd).toBe(false);
  });
});

it("calls a day above the target only when it clearly is", () => {
  expect(aboveTarget(2100, 2000)).toBe(false);
  expect(aboveTarget(2101, 2000)).toBe(true);
});

describe("foods to add", () => {
  it("finds common foods in the language shown and marks them as the table's", () => {
    const [rice] = commonFoods("rice", "en");
    expect(rice).toMatchObject({ name: "Rice", brand: null, barcode: null });
    expect(portionEntry(rice!, 100)).toEqual({
      name: "Rice", grams: 100, kcal: 130, protein_g: 2.5, carbs_g: 28.5, fat_g: 0, source: "food_table",
    });
    expect(commonFoods("ориз", "mk")[0]!.name).toBe("Ориз");
    expect(commonFoods("gnocchi", "en")).toEqual([]);
  });

  it("keeps a product's barcode", () => {
    const per100g = { kcal: 60, protein_g: 11, carbs_g: 4, fat_g: 0.2 };
    expect(portionEntry({ name: "Skyr", brand: "Coop", barcode: "7613404147010", per100g }, 150)).toEqual({
      name: "Skyr", grams: 150, kcal: 90, protein_g: 16.5, carbs_g: 6, fat_g: 0.3,
      source: "open_food_facts", barcode: "7613404147010",
    });
  });

  it("values a recognised food only when its name and grams are known", () => {
    expect(valuedFood({ name: "chicken", grams: "180" })).toMatchObject({
      grams: 180, food: { name: { en: "Chicken breast" } }, values: { kcal: 297 },
    });
    expect(valuedFood({ name: "gnocchi", grams: "180" })).toBeNull();
    expect(valuedFood({ name: "chicken", grams: "" })).toBeNull();
  });

  it("adds values up without rounding errors", () => {
    const value = { kcal: 0.1, protein_g: 0.2, carbs_g: 1, fat_g: 0 };
    expect(sumValues([value, { ...value, kcal: 0.2, protein_g: 0.1 }])).toEqual({
      kcal: 0.3, protein_g: 0.3, carbs_g: 2, fat_g: 0,
    });
    expect(sumValues([])).toEqual({ kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 });
  });

  it("sums sub-tenth entries before rounding the total", () => {
    const trace = { kcal: 0.04, protein_g: 0.04, carbs_g: 0.04, fat_g: 0.04 };
    expect(sumValues([trace, trace, trace])).toEqual({
      kcal: 0.1, protein_g: 0.1, carbs_g: 0.1, fat_g: 0.1,
    });
  });

  it("reads a typed-in food; protein, carbs and fat are optional", () => {
    const soup = { name: " Soup ", grams: "300", kcal: "90,5", protein_g: "", carbs_g: "12", fat_g: "" };
    expect(typedEntry(soup)).toEqual({ name: "Soup", grams: 300, kcal: 90.5, protein_g: 0, carbs_g: 12, fat_g: 0 });
    for (const wrong of [{ name: " " }, { grams: "0" }, { kcal: "" }, { fat_g: "x" }]) {
      expect(typedEntry({ ...soup, ...wrong })).toBeNull();
    }
  });
});

describe("editing a diary entry", () => {
  const oats = {
    meal: "breakfast", name: "Oats", grams: 80, source: "manual", kcal: 300, protein_g: 10.4, carbs_g: 47.2, fat_g: 5.6,
  };
  const same = { meal: "breakfast", name: "Oats", grams: "80", typed: {} };

  it("sends nothing when nothing changed, also with grams finer than shown", () => {
    expect(entryChanges(oats, same, "80", "en")).toEqual({ changes: {} });
    const fine = { ...oats, grams: 200.52 };
    const text = entryGramsText(fine, "mk");
    expect(text).toBe("200,5");
    expect(entryChanges(fine, { ...same, grams: text }, text, "mk")).toEqual({ changes: {} });
  });

  it("sends the values typed over; the others follow the grams", () => {
    expect(scaledValue(oats, "protein_g", 160)).toBe(20.8);
    const typed = { kcal: "250,5", protein_g: "20.8" }; // the protein is what follows anyway
    expect(entryChanges(oats, { ...same, name: "Porridge", grams: "160", typed }, "80", "en")).toEqual({
      changes: { name: "Porridge", grams: 160, kcal: 250.5 },
    });
  });

  it("changes only meal and grams of a product", () => {
    const edited = { meal: "snack", name: "Other", grams: "120", typed: { kcal: "1" } };
    expect(entryChanges({ ...oats, source: "open_food_facts" }, edited, "80", "en")).toEqual({
      changes: { meal: "snack", grams: 120 },
    });
  });

  it("refuses grams that are no amount, a missing name and a value that is no number", () => {
    expect(entryChanges(oats, { ...same, grams: "0" }, "80", "en")).toEqual({ error: "grams" });
    expect(entryChanges(oats, { ...same, name: " " }, "80", "en")).toEqual({ error: "manual" });
    expect(entryChanges(oats, { ...same, typed: { fat_g: "x" } }, "80", "en")).toEqual({ error: "manual" });
  });
});

describe("copying a meal", () => {
  const food = (meal: string, n = 0) => ({ meal, name: `Food ${n}` });

  it("offers a meal of the day before only where the day shown has none", () => {
    const before = [food("lunch", 1), food("lunch", 2), food("dinner")];
    expect(sameAsBefore([food("dinner")], before, "lunch")).toEqual([food("lunch", 1), food("lunch", 2)]);
    expect(sameAsBefore([food("lunch")], before, "lunch")).toEqual([]);
    expect(sameAsBefore([], before, "snack")).toEqual([]);
  });

  it("finds copied foods only when all are in their meal with their grams", () => {
    const rice = { meal: "lunch", name: "Rice", grams: 150 };
    const tofu = { meal: "lunch", name: "Tofu", grams: 120.5 };
    expect(holdsFoods([tofu, rice], [rice, tofu])).toBe(true);
    expect(holdsFoods([rice], [rice, tofu])).toBe(false);
    expect(holdsFoods([{ ...rice, grams: 100 }, tofu], [rice, tofu])).toBe(false);
    expect(holdsFoods([{ ...rice, meal: "dinner" }, tofu], [rice, tofu])).toBe(false);
  });

  it("copies no more foods than the server takes at once", () => {
    const meal = Array.from({ length: MAX_COPIED }, (_, n) => food("lunch", n));
    expect(copyable(meal, "lunch")).toHaveLength(MAX_COPIED);
    expect(copyable([...meal, food("lunch")], "lunch")).toEqual([]);
  });
});

describe("requests that add food", () => {
  const RICE = { day: "2026-11-19", meal: "lunch", name: "Rice", grams: 100 };
  function requests() {
    let made = 0;
    const clock = { now: 0 };
    const once = addingOnce(() => `id-${++made}`, () => clock.now);
    const sent: string[] = [];
    return {
      clock,
      sent,
      send: (food: typeof RICE, works = true) =>
        once(food, async (id) => {
          sent.push(id);
          if (!works) throw new Error("lost");
        }).catch(() => undefined),
    };
  }

  it("keeps the id of a request sent again after a failure, until it worked", async () => {
    const { sent, send } = requests();
    await send(RICE, false);
    await send(RICE, false);
    await send(RICE);
    await send(RICE); // wanted twice
    expect(sent).toEqual(["id-1", "id-1", "id-1", "id-2"]);
  });

  it("gives another request an id of its own, and keeps those of several failed ones", async () => {
    const { sent, send } = requests();
    await send(RICE, false);
    await send({ ...RICE, grams: 150 }, false);
    await send(RICE);
    await send({ ...RICE, grams: 150 });
    expect(sent).toEqual(["id-1", "id-2", "id-1", "id-2"]);
  });

  it("is a new request two minutes after the failure", async () => {
    const { clock, sent, send } = requests();
    await send(RICE, false);
    clock.now = SAME_REQUEST_MS - 1;
    await send(RICE, false);
    clock.now += SAME_REQUEST_MS;
    await send(RICE);
    expect(sent).toEqual(["id-1", "id-1", "id-2"]);
  });
});
