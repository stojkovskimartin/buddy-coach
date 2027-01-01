import { describe, expect, it } from "vitest";

import { FOOD_DE, FOOD_TABLE, matchFood, searchFoodTable, splitGrams } from "./foodTable";

const name = (text: string) => matchFood(text)?.name.en ?? null;

describe("the built-in food table", () => {
  it("works out the values per 100 g from the source's portion", () => {
    // Item 636: rice, white, long grain, cooked: 1 cup, 158 g, 205 kcal, 4 g, trace, 45 g.
    expect(matchFood("rice")).toEqual({
      id: 636,
      name: { en: "Rice", de: "Reis", mk: "Ориз" },
      per100g: { kcal: 130, protein_g: 2.5, fat_g: 0, carbs_g: 28.5 },
    });
  });

  it("holds plausible values only: the energy fits the macros, and no copy mistake slips in", () => {
    for (const { id, name, per100g: p } of FOOD_TABLE) {
      const label = `${id} ${name.en}`;
      const sum = p.protein_g + p.carbs_g + p.fat_g;
      expect(sum, label).toBeLessThanOrEqual(100.5);
      expect(p.kcal, label).toBeLessThanOrEqual(900);
      // Whole grams in the source lose up to half a gram of each macro per portion, and fibre
      // (dark chocolate) counts less than 4 kcal/g.
      const fromMacros = 4 * p.protein_g + 4 * p.carbs_g + 9 * p.fat_g;
      expect(Math.abs(fromMacros - p.kcal), `${label}: ${fromMacros} / ${p.kcal}`).toBeLessThan(
        Math.max(45, p.kcal * 0.13),
      );
    }
  });

  it("lists every item once, with a name in both languages that finds it", () => {
    expect(new Set(FOOD_TABLE.map((f) => f.id)).size).toBe(FOOD_TABLE.length);
    for (const food of FOOD_TABLE) {
      expect(matchFood(food.name.en)?.id, food.name.en).toBe(food.id);
      expect(matchFood(food.name.mk)?.id, food.name.mk).toBe(food.id);
      expect(food.name.mk).toMatch(/^[\u0400-\u04FF]/);
      expect(food.name.en).toMatch(/^[A-Z]/);
    }
  });

  it("provides a non-empty German name for every row and finds foods via German search", () => {
    expect(Object.keys(FOOD_DE).length).toBe(FOOD_TABLE.length);
    for (const food of FOOD_TABLE) {
      const de = FOOD_DE[food.id]?.[0];
      expect(de, `${food.id} ${food.name.en}`).toBeTruthy();
      expect(de?.trim().length, `${food.id} ${food.name.en}`).toBeGreaterThan(0);
    }
    expect(searchFoodTable("Haferbrei", "de").map((f) => f.id)).toContain(433);
    expect(searchFoodTable("Pizza", "de").map((f) => f.id)).toContain(851);
    expect(FOOD_DE[417]?.[0]).toBe("Weissbrot"); // Swiss spelling, found with either
    expect(searchFoodTable("Weißbrot", "de").map((f) => f.id)).toContain(417);
    expect(searchFoodTable("Weissbrot", "de").map((f) => f.id)).toContain(417);
    expect(searchFoodTable("Hähnchenbrust", "en").map((f) => f.id)).toContain(876);
    expect(searchFoodTable("Käsekuchen", "en").map((f) => f.id)).toContain(520);
    // Regression: German "-s" nouns must not collide via English singular() stripping
    expect(searchFoodTable("Eis", "en").map((f) => f.id)).toContain(112);
    expect(searchFoodTable("Eis", "en").map((f) => f.id)).not.toContain(147);
    expect(searchFoodTable("Ei", "en").map((f) => f.id)).toContain(147);
    expect(searchFoodTable("Ei", "en").map((f) => f.id)).not.toContain(112);
    expect(searchFoodTable("Wasser", "en").map((f) => f.id)).not.toContain(379);
    // Pepperoni pizza is cured salami sausage, not German chili peppers (Peperoni)
    expect(FOOD_DE[853]?.[0]).toBe("Salamipizza");
    // English search stays unaffected by German aliases like Cornichons
    expect(searchFoodTable("corn", "en").map((f) => f.id)).not.toContain(1253);
  });
});

describe("matchFood", () => {
  it("finds a food whatever the case, number or neutral cooking words", () => {
    expect(name("Steamed white RICE")).toBe("Rice");
    expect(name("tomatoes, sliced")).toBe("Tomato");
    expect(name("strawberry")).toBe("Strawberries");
    expect(name("grilled chicken breast")).toBe("Chicken breast");
    expect(name("roasted salmon")).toBe("Salmon");
    expect(name("Домати")).toBe("Tomato");
    expect(name("shrimp")).toBe("Prawns");
    expect(name("brownies")).toBe("Brownie");
    expect(name("seared tuna")).toBe("Tuna steak");
    expect(name("canned tuna")).toBe("Tuna (in water)");
    expect(name("heavy cream")).toBe("Whipping cream");
    expect(name("grilled chicken")).toBe("Chicken breast");
  });

  it("knows Macedonian spellings, gender forms and simple plurals", () => {
    for (const text of ["фстаци", "ф'стаци", "Ф’стаци"]) expect(name(text), text).toBe("Pistachios");
    expect(name("Рибни стапчиња")).toBe("Fish fingers");
    expect(name("елда")).toBe("Buckwheat");
    expect(name("варени тестенини")).toBe("Pasta");
    expect(name("варена брокула")).toBe("Broccoli");
    expect(name("печена пастрмка")).toBe("Trout");
    expect(name("лосос на скара")).toBe("Salmon");
    expect(name("свежи јагоди")).toBe("Strawberries");
    expect(name("печурка")).toBe("Mushrooms");
    expect(name("слатка павлака")).toBe("Whipping cream");
  });

  it("never guesses: another preparation, an unknown or a mixed dish has no values", () => {
    for (const text of [
      "", "  ", "cooked", "chicken curry", "fried rice", "raw chicken breast", "dry pasta", "roasted potatoes",
      "baked beans", "tomato salad", "rice and beans", "cheese", "ајвар", "constructor", "ham", "шунка",
      // Another cut or preparation than the row's
      "whole chicken", "roast chicken", "Roasted chicken", "whole roast chicken", "sliced baked chicken", "печено пилешко", "roast duck", "печена патка", "печено месо од патка",
      "grilled chicken wings", "baked chicken nuggets", "fresh sardines", "roasted fish fingers", "grilled smoked tuna",
      // Names of more than one thing
      "wrap", "tortilla wrap", "chili", "cream", "fresh cream", "павлака", "свежо сирење", "печени тиквички",
      // A variant with less of something
      "milk 2%", "Јогурт 0,1 %", "0% yoghurt", "cola 0", "Cola 0.0", "0 cola",
    ]) {
      expect(name(text), text).toBeNull();
    }
  });

  it("stays as strict after a photo as before: what only the search knows has no values of its own", () => {
    for (const text of [
      "water", "tap water", "ham", "ham and cheese", "tuna in", "sardines in tomato sauce", "canned peaches", "canned tomatoes",
      "frozen yoghurt", "frozen pizza", "frozen peas", "canned corn", "canned sardines", "tinned tuna", "100 g rice", "milk 3.5%",
      "jajce", "mleko", "leb", "grashok", "med", "riba", "tea", "чај", "риба", "вода",
    ]) {
      expect(name(text), text).toBeNull();
    }
  });
});

describe("searchFoodTable", () => {
  const en = (query: string) => searchFoodTable(query, "en").map((f) => f.name.en);

  it("does not take a word in brackets or a beginning for the food", () => {
    expect(en("water")).toEqual([]);
    expect(searchFoodTable("вода", "mk")).toEqual([]);
    expect(en("ham")).toEqual([]);
    expect(en("hamb")).toEqual(["Hamburger"]);
    expect(en("watermelon")).toEqual(["Watermelon"]);
    expect(en("tuna in water")).toEqual(["Tuna (in water)"]);
    expect(en("tuna water")).toEqual(["Tuna (in water)"]);
  });

  it("reads Latin letters as Macedonian, however they are typed", () => {
    for (const [typed, food] of [
      ["jajce", "Boiled egg"], ["mleko", "Milk (whole)"], ["Leb", "White bread"], ["bel leb", "White bread"],
      ["grašok", "Peas"], ["gras\u030cok", "Peas"], ["grashok", "Peas"], ["grasok", "Peas"],
      ["leḱa", "Lentils"], ["leća", "Lentils"], ["lekja", "Lentils"], ["leka", "Lentils"],
      ["džem", "Jam"], ["dzhem", "Jam"], ["dzem", "Jam"], ["čokolado", "Milk chocolate"], ["chokolado", "Milk chocolate"],
      ["pileshki gradi", "Chicken breast"], ["f'staci", "Pistachios"],
    ] as const) {
      expect(en(typed)[0], typed).toBe(food);
      expect(searchFoodTable(typed, "mk")[0]?.name.en, typed).toBe(food);
    }
    expect(en("pita")).toEqual(["Pita bread"]); // an English name comes before "пита" (pie)
    // Short words only as whole ones: no pretzels for "sole", no mozzarella for "mocha".
    for (const typed of ["sol", "sole", "mocha", "gra"]) expect(en(typed).filter((f) => /Pretz|Mozz|Peas/.test(f)), typed).toEqual([]);
    for (const typed of ["riba", "chaj", "burek"]) expect(en(typed), typed).toEqual([]); // no such row
  });

  it("finds tinned and frozen foods only where the row is one", () => {
    for (const [typed, food] of [
      ["canned sardines", "Sardines"], ["tinned tuna", "Tuna (in water)"], ["frozen peas", "Peas"],
      ["canned corn", "Sweetcorn"], ["100 g rice", "Rice"], ["пченка од конзерва", "Sweetcorn"],
    ] as const) {
      expect(en(typed)[0], typed).toBe(food);
    }
    for (const typed of ["fresh sardines", "canned peaches", "frozen yoghurt", "fried rice"]) expect(en(typed), typed).toEqual([]);
  });

  it("takes the grams out of a search", () => {
    expect(splitGrams("100 g rice")).toEqual({ text: "rice", grams: "100" });
    expect(splitGrams(" 62,5g of oats ")).toEqual({ text: "oats", grams: "62,5" });
    expect(splitGrams("ориз 150 гр")).toEqual({ text: "ориз", grams: "150" });
    for (const text of ["100 g. rice", "100 gr. rice", "rice (100 g)", "rice (100 gr.)", "rice 100g."]) {
      expect(splitGrams(text), text).toEqual({ text: "rice", grams: "100" });
      expect(en(text)[0], text).toBe("Rice");
    }
    for (const text of ["100 green beans", "100 g", "0 g rice", "milk 3.5%", "2 eggs", "200 ml milk"]) {
      expect(splitGrams(text), text).toEqual({ text, grams: null });
    }
  });

  it("finds foods by the start of any word, in both languages, the closest names first", () => {
    expect(searchFoodTable("ябл", "en")).toEqual([]);
    expect(searchFoodTable("јабол", "en").map((f) => f.name.en)).toEqual(["Apple", "Apple pie", "Apple juice"]);
    expect(searchFoodTable("rice", "en")[0]?.name.en).toBe("Rice");
    expect(searchFoodTable("chick bre", "en").map((f) => f.name.en)).toEqual(["Chicken breast", "Fried chicken"]);
    expect(searchFoodTable("e", "en").length).toBeLessThanOrEqual(5);
    expect(searchFoodTable(" ", "en")).toEqual([]);
  });

  it("puts the name shown and whole words first, and the food's other names last", () => {
    const en = (query: string) => searchFoodTable(query, "en").map((f) => f.name.en);
    const mk = (query: string) => searchFoodTable(query, "mk").map((f) => f.name.mk);
    expect(en("egg")).toEqual(["Boiled egg", "Egg noodles", "Fried egg", "Scrambled eggs", "Aubergine"]);
    expect(mk("леб").slice(0, 4)).toEqual(["Бел леб", "Интегрален леб", "Ржан леб", "Пита-леб"]);
    expect(mk("леб").at(-1)).toBe("Наут"); // "леблебија", chickpeas
    expect(en("chicken")[0]).toBe("Chicken breast");
    expect(en("eggplant")).toEqual(["Aubergine"]); // still found by a name that is not shown
  });

  it("lists semi-skimmed milk first for 1 or 2 % fat, whole milk otherwise", () => {
    for (const query of ["milk 1.5%", "млеко 1,5 %", "2% milk"]) {
      expect(searchFoodTable(query, "en")[0]?.name.en, query).toBe("Semi-skimmed milk");
    }
    for (const query of ["milk", "milk 3.5%", "milk 0.1%"]) {
      expect(searchFoodTable(query, "en")[0]?.name.en, query).toBe("Milk (whole)");
    }
    expect(searchFoodTable("yoghurt 1.5%", "en").map((f) => f.id)).not.toContain(119);
  });
});
