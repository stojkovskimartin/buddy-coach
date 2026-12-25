import { ApiError, NetworkError, type MealCopyIn, type MealDay, type MealEntry, type MealEntryIn, type NutritionTargets } from "@buddy/api-client";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { getLocales } from "expo-localization";
import { AccessibilityInfo, Alert, BackHandler, Platform, ScrollView, TextInput } from "react-native";

import App from "../App";
import { appProps, consents, fakeApi, meal } from "../test/fakeApi";
import { setPhoneDate, watchForeground } from "../test/foreground";

const TODAY = "2026-11-19";
const ZERO = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };
const TARGETS = {
  day: TODAY, kcal: 2500, protein_g: 150, carbs_g: 300, fat_g: 80, goal: "maintain", reasons: [],
} as unknown as NutritionTargets;
const SKYR = meal("Skyr", { source: "open_food_facts", barcode: "7613404147010", grams: 150 });

const dayWith = (...entries: MealEntry[]) =>
  jest.fn(async (day?: string): Promise<MealDay> => ({ day: day ?? TODAY, entries, totals: ZERO }));

const realFetch = globalThis.fetch;
const realOS = Platform.OS;
beforeEach(() => {
  globalThis.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ products: [] }) })) as unknown as typeof fetch;
});
afterEach(() => {
  jest.useRealTimers();
  globalThis.fetch = realFetch;
  Platform.OS = realOS;
  jest.restoreAllMocks();
  (getLocales as jest.Mock).mockImplementation(() => [{ languageTag: "en-US", languageCode: "en" }]);
});

async function openFood(api: ReturnType<typeof fakeApi>, tab = "Food") {
  await render(<App {...appProps(api, true)} />);
  await fireEvent.press(await screen.findByRole("tab", { name: tab }));
  return api;
}
const press = async (name: string | RegExp) => fireEvent.press(await screen.findByRole("button", { name }));
const type = async (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);

describe("Food diary: the day", () => {
  it("goes back day by day, adds to the day shown and returns to today", async () => {
    const getMealDay = jest.fn(async (day?: string): Promise<MealDay> => ({
      day: day ?? TODAY,
      entries: [],
      totals: { ...ZERO, kcal: day ? 1800 : 0 },
    }));
    const api = await openFood(fakeApi({ getMealDay, getTodayTargets: jest.fn().mockResolvedValue(TARGETS) }));
    expect(await screen.findByText("Today · 19 Nov 2026")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Today" })).toBeNull();
    await press("Previous day");
    await press("Previous day");
    expect(await screen.findByLabelText("Calories: 1,800 of 2,500 kcal")).toBeTruthy();
    expect(screen.getByText("17 Nov 2026")).toBeTruthy();
    expect(screen.getByText(/^Compared with today's targets/)).toBeTruthy();
    expect(screen.getByRole("header", { name: "Add food on 17 Nov 2026" })).toBeTruthy();

    await press("Type in a food instead");
    await type("Food", "Soup");
    await type("Grams eaten", "300");
    await type("Calories (kcal)", "150");
    await press(/^Add to/);
    expect(api.logMeal).toHaveBeenCalledWith(expect.objectContaining({ name: "Soup", day: "2026-11-17" }));
    expect(await screen.findByText("1 food added.")).toBeTruthy();

    await press("Today");
    expect(await screen.findByLabelText("Calories: 0 of 2,500 kcal")).toBeTruthy();
    expect(getMealDay).toHaveBeenLastCalledWith(undefined); // today is the server's, never a fixed day
    expect(screen.queryByText("1 food added.")).toBeNull();
    expect(screen.queryByText(/^Compared with/)).toBeNull();
  });

  it("goes back 365 days and no further", async () => {
    await openFood(fakeApi());
    await screen.findByText("Today · 19 Nov 2026");
    const back = screen.getByRole("button", { name: "Previous day" });
    for (let i = 0; i < 364; i++) await fireEvent.press(back);
    expect(screen.getByRole("button", { name: "Previous day" })).toBeEnabled();
    await fireEvent.press(back);
    expect(screen.getByRole("header", { name: "Add food on 19 Nov 2025" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Previous day" })).toBeDisabled();
  }, 60_000);

  it("never shows one day's food under another day that could not be loaded, and can try again", async () => {
    let offline = true;
    const getMealDay = jest.fn(async (day?: string): Promise<MealDay> => {
      if (day && offline) throw new NetworkError(null);
      return { day: day ?? TODAY, entries: day ? [] : [meal("Rice")], totals: ZERO };
    });
    await openFood(fakeApi({ getMealDay }));
    await screen.findByRole("button", { name: "Edit Rice" });
    await press("Previous day");
    expect(await screen.findByRole("alert")).toHaveTextContent(/cannot be reached/);
    expect(screen.getByText("18 Nov 2026")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit Rice" })).toBeNull();
    offline = false;
    await press("Try again");
    expect(await screen.findByText("Nothing logged for this day yet.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers nothing to add before the server has said which day it is", async () => {
    await openFood(fakeApi({ getMealDay: jest.fn().mockRejectedValue(new NetworkError(null)) }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("header", { name: "Add food" })).toBeNull();
    expect(screen.getByRole("button", { name: "Previous day" })).toBeDisabled();
  });

  it("logs on the day shown when it is left open over midnight, and says where the food is", async () => {
    let serverDay = "2026-11-18";
    const api = fakeApi({
      getMealDay: jest.fn(async (day?: string): Promise<MealDay> => ({ day: day ?? serverDay, entries: [], totals: ZERO })),
      recentFoods: jest.fn().mockResolvedValue([SKYR]),
    });
    await openFood(api);
    await screen.findByText("Today · 18 Nov 2026");
    serverDay = "2026-11-19";
    await press(/^Add Skyr/);
    expect(api.logMeal).toHaveBeenCalledWith(expect.objectContaining({ name: "Skyr", day: "2026-11-18" }));
    expect(await screen.findByText("1 food added on 18 Nov 2026.")).toBeTruthy();
    expect(screen.getByText("Today · 19 Nov 2026")).toBeTruthy();
  });

  it("stays on the day shown when a food added on another day is saved late", async () => {
    let saved: (e: MealEntry) => void = () => undefined;
    const api = fakeApi({
      logMeal: jest.fn(() => new Promise<MealEntry>((resolve) => (saved = resolve))),
      recentFoods: jest.fn().mockResolvedValue([SKYR]),
    });
    await openFood(api);
    await press(/^Add Skyr/);
    await press("Previous day");
    await act(async () => saved(SKYR));
    expect(await screen.findByText("1 food added on 19 Nov 2026.")).toBeTruthy();
    expect(api.getMealDay).toHaveBeenLastCalledWith("2026-11-18");
    expect(screen.getByText("18 Nov 2026")).toBeTruthy();
  });

  it("says on the day shown by then that a food could not be added", async () => {
    let fail: (e: Error) => void = () => undefined;
    await openFood(
      fakeApi({
        logMeal: jest.fn(() => new Promise<MealEntry>((_, reject) => (fail = reject))),
        recentFoods: jest.fn().mockResolvedValue([SKYR]),
      }),
    );
    await press(/^Add Skyr/);
    await press("Previous day");
    await act(async () => fail(new ApiError(422, "validation_failed", "Refused.")));
    expect(await screen.findByRole("alert")).toHaveTextContent("Refused.");
  });
});

describe("Food diary: against the targets", () => {
  const eaten = (kcal: number) =>
    fakeApi({
      getMealDay: jest.fn().mockResolvedValue({ day: TODAY, entries: [], totals: { ...ZERO, kcal } }),
      getTodayTargets: jest.fn().mockResolvedValue(TARGETS),
    });

  it("says neutrally that the day is above the target", async () => {
    await openFood(eaten(2700));
    expect(await screen.findByLabelText("Calories: 2,700 of 2,500 kcal")).toBeTruthy();
    expect(screen.getByText("Above the target for the day. Days differ, and that is normal.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says nothing about a few kcal above the target", async () => {
    await openFood(eaten(2600));
    expect(await screen.findByLabelText("Calories: 2,600 of 2,500 kcal")).toBeTruthy();
    expect(screen.queryByText(/^Above the target/)).toBeNull();
  });
});

describe("Food diary: editing an entry", () => {
  const open = async (api: ReturnType<typeof fakeApi>, name: string) => {
    await openFood(api);
    await press(`Edit ${name}`);
    // The food form's own fields, not those of "Add food" below.
    return within(screen.getByLabelText(`Edit ${name}`));
  };

  it("changes the grams and the meal of a product, showing the values that follow", async () => {
    const api = fakeApi({ getMealDay: dayWith(SKYR) });
    const form = await open(api, "Skyr");
    const grams = form.getByLabelText("Grams eaten");
    expect(grams.props.autoFocus).toBe(true);
    expect(form.queryByLabelText("Food")).toBeNull();
    expect(form.queryByLabelText("Calories (kcal)")).toBeNull();
    await fireEvent.changeText(grams, "300");
    expect(form.getByText(/^600 kcal · protein 20.8 g/)).toBeTruthy();
    await fireEvent.press(form.getByRole("radio", { name: "Snacks" }));
    await fireEvent.press(form.getByRole("button", { name: "Save changes" }));
    expect(api.editMeal).toHaveBeenCalledWith("m-Skyr", { meal: "snack", grams: 300 });
    expect(await screen.findByText("Entry saved.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit Skyr" })).toBeTruthy();
  });

  it("corrects a typed-in food's name and values; those not typed over follow the grams", async () => {
    const api = fakeApi({ getMealDay: dayWith(meal("Oats")) });
    const form = await open(api, "Oats");
    await fireEvent.changeText(form.getByLabelText("Food"), "Porridge");
    await fireEvent.changeText(form.getByLabelText("Grams eaten"), "160");
    expect(form.getByLabelText("Calories (kcal)").props.value).toBe("600");
    expect(form.getByLabelText("Protein (g)").props.value).toBe("20.8");
    await fireEvent.changeText(form.getByLabelText("Calories (kcal)"), "250,5");
    await fireEvent.press(form.getByRole("button", { name: "Save changes" }));
    expect(api.editMeal).toHaveBeenCalledWith("m-Oats", { name: "Porridge", grams: 160, kcal: 250.5 });
  });

  it.each([
    ["Grams eaten", "0", "Enter the grams eaten (1-5000)."],
    ["Food", " ", /^Enter a name, the grams/],
    ["Fat (g)", "x", /^Enter a name, the grams/],
  ])("refuses %s = %p before sending", async (label, value, message) => {
    const api = fakeApi({ getMealDay: dayWith(meal("Oats")) });
    const form = await open(api, "Oats");
    await fireEvent.changeText(form.getByLabelText(label), value);
    await fireEvent.press(form.getByRole("button", { name: "Save changes" }));
    expect(form.getByRole("alert")).toHaveTextContent(message);
    await fireEvent.press(form.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(api.editMeal).not.toHaveBeenCalled();
  });

  it("sends nothing when nothing changed, and gives the screen reader its button back", async () => {
    const focus = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => undefined);
    const api = fakeApi({ getMealDay: dayWith(meal("Oats", { grams: 33.333 })) });
    const form = await open(api, "Oats");
    focus.mockClear();
    await fireEvent.press(form.getByRole("button", { name: "Save changes" }));
    expect(screen.getByRole("button", { name: "Edit Oats" })).toBeTruthy();
    expect(focus).toHaveBeenCalledTimes(1);
    expect(api.editMeal).not.toHaveBeenCalled();
  });

  it("keeps the form and says why when the server refuses, in Macedonian too", async () => {
    (getLocales as jest.Mock).mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
    const editMeal = jest
      .fn()
      .mockRejectedValue(
        new ApiError(422, "validation_failed", "Too much energy.", undefined, undefined, "energy_over_portion"),
      );
    const api = fakeApi({ getMealDay: dayWith(meal("Супа", { grams: 200.52 })), editMeal });
    await openFood(api, "Исхрана");
    await press("Измени Супа");
    const form = within(screen.getByLabelText("Измени Супа"));
    expect(form.getByLabelText("Изедени грамови").props.value).toBe("200,5");
    await fireEvent.changeText(form.getByLabelText("Калории (ккал)"), "9000");
    await fireEvent.press(form.getByRole("button", { name: "Зачувај ги промените" }));
    expect(editMeal).toHaveBeenCalledWith("m-Супа", { kcal: 9000 }); // the finer grams stay
    expect(await form.findByRole("alert")).toHaveTextContent(/kJ наместо ккал/);
    expect(form.getByLabelText("Калории (ккал)").props.value).toBe("9000");
  });

  it("leaves another entry's form open when a save ends late", async () => {
    let save: (e: MealEntry) => void = () => undefined;
    const editMeal = jest.fn(() => new Promise<MealEntry>((resolve) => (save = resolve)));
    const form = await open(fakeApi({ getMealDay: dayWith(meal("Oats"), meal("Rice")), editMeal }), "Oats");
    await fireEvent.changeText(form.getByLabelText("Grams eaten"), "100");
    await fireEvent.press(form.getByRole("button", { name: "Save changes" }));
    await press("Edit Rice");
    const rice = within(screen.getByLabelText("Edit Rice"));
    await fireEvent.changeText(rice.getByLabelText("Grams eaten"), "55");
    await act(async () => save(meal("Oats")));
    expect(await screen.findByText("Entry saved.")).toBeTruthy();
    expect(rice.getByLabelText("Grams eaten").props.value).toBe("55");
  });

  it("closes the form with the day", async () => {
    await open(fakeApi({ getMealDay: dayWith(meal("Oats")) }), "Oats");
    await press("Previous day");
    expect(await screen.findByRole("button", { name: "Edit Oats" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });

  it("says that an entry is deleted, without taking the focus from someone typing", async () => {
    jest.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => buttons?.[1]?.onPress?.());
    const focus = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => undefined);
    const api = await openFood(fakeApi({ getMealDay: dayWith(meal("Rice")) }));
    await screen.findByRole("button", { name: "Delete Rice" });
    focus.mockClear();
    await press("Delete Rice");
    expect(await screen.findByText("Rice deleted.")).toBeTruthy();
    expect(focus).toHaveBeenCalledTimes(1); // the heading: the button is gone
    jest.spyOn(TextInput.State, "currentlyFocusedInput").mockReturnValue({} as never);
    await press("Delete Rice");
    await waitFor(() => expect(api.deleteMeal).toHaveBeenCalledTimes(2));
    expect(focus).toHaveBeenCalledTimes(1);
  });
});

describe("Food diary: copying a meal", () => {
  const YESTERDAY = "2026-11-18";
  const RICE = meal("Rice", { id: "y1", meal: "lunch", grams: 150, kcal: 195.4, day: YESTERDAY });
  const TOFU = meal("Tofu", { id: "y2", meal: "lunch", grams: 120.5, kcal: 150.2, day: YESTERDAY });
  const TEA = meal("Tea", { id: "b1", day: "2026-11-17" });
  const same = "Same as yesterday: add 2 foods to lunch";
  /** A diary that behaves like the server's: copies are stored and found again. */
  function diary(entries: MealEntry[], overrides: Parameters<typeof fakeApi>[0] = {}) {
    const stored = [...entries];
    const dayOf = async (day: string) => ({ day, entries: stored.filter((e) => e.day === day), totals: ZERO });
    return fakeApi({
      getMealDay: jest.fn((day?: string) => dayOf(day ?? TODAY)),
      getMealDayBefore: jest.fn((day: string) =>
        dayOf(new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10)),
      ),
      copyMeal: jest.fn(async ({ id, entries: ids, day }: MealCopyIn) => {
        const copies = ids.map((source) => ({
          ...stored.find((e) => e.id === source)!, id: `${id}:${source}`, day: day ?? TODAY,
        }));
        for (const copy of copies) if (!stored.some((e) => e.id === copy.id)) stored.push(copy);
        return copies;
      }),
      deleteMeals: jest.fn(async (ids: string[]) => {
        for (const id of ids) stored.splice(stored.findIndex((e) => e.id === id), 1);
      }),
      ...overrides,
    });
  }

  it("offers yesterday's meal for an empty one, adds it with one tap and takes it back, announced", async () => {
    Platform.OS = "ios";
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    const focus = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => undefined);
    const api = await openFood(diary([RICE, TOFU, meal("Skyr", { id: "t1" })]));
    const offer = await screen.findByRole("button", { name: same });
    expect(screen.getByText("Rice 150 g · Tofu 120.5 g – 346 kcal")).toBeTruthy();
    focus.mockClear(); // opening the tab moves it too
    expect(screen.queryByRole("button", { name: /^Copy to today/ })).toBeNull();
    const click = offer.props.onClick as (event: object) => void;
    const event = { nativeEvent: {}, persist: () => undefined };
    await act(async () => {
      click(event);
      click(event);
    });
    expect(api.copyMeal).toHaveBeenCalledTimes(1);
    expect(api.copyMeal).toHaveBeenCalledWith({
      id: expect.any(String), entries: ["y1", "y2"], day: TODAY, only_if_empty: true,
    });
    expect(await screen.findByRole("button", { name: "Edit Tofu" })).toBeTruthy();
    expect(screen.getByText("2 foods added.")).toBeTruthy();
    expect(announce).toHaveBeenLastCalledWith("2 foods added.");
    expect(focus).toHaveBeenCalledTimes(1); // the heading: the offer is gone
    expect(screen.queryByRole("button", { name: same })).toBeNull();

    const { id } = api.copyMeal.mock.calls[0]![0] as MealCopyIn;
    await press("Undo: remove the 2 foods just added");
    expect(api.deleteMeals).toHaveBeenCalledWith([`${id}:y1`, `${id}:y2`]);
    expect(await screen.findByRole("button", { name: same })).toBeTruthy();
    expect(announce).toHaveBeenLastCalledWith("The 2 foods just added are removed.");
    expect(screen.getByRole("button", { name: "Edit Skyr" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Undo/ })).toBeNull();
  });

  it("sends the same request again under the same id after a lost answer", async () => {
    const api = diary([RICE, TOFU]);
    api.copyMeal.mockRejectedValueOnce(new NetworkError(null));
    await openFood(api);
    await press(same);
    expect(await screen.findByRole("alert")).toHaveTextContent(/cannot be reached/);
    await press(same);
    expect(await screen.findByText("2 foods added.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(api.copyMeal.mock.calls[1]).toEqual(api.copyMeal.mock.calls[0]);
  });

  it("says that the foods were added, with Undo, when only the answer was lost", async () => {
    const api = diary([RICE, TOFU]);
    const store = api.copyMeal.getMockImplementation()!;
    api.copyMeal.mockImplementationOnce(async (copy: MealCopyIn) => {
      await store(copy);
      throw new NetworkError(null);
    });
    await openFood(api);
    await press(same);
    expect(await screen.findByText("2 foods added.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    await press("Undo: remove the 2 foods just added");
    expect(await screen.findByRole("button", { name: same })).toBeTruthy();
  });

  it("copies a meal of an earlier day to today, says to which day, and ends Undo on another day", async () => {
    const api = await openFood(diary([RICE, TOFU, TEA]));
    await screen.findByRole("button", { name: same });
    await press("Previous day");
    expect(await screen.findByRole("button", { name: "Same as the day before: add 1 food to breakfast" })).toBeTruthy();
    await press("Copy to today: lunch");
    expect(api.copyMeal).toHaveBeenCalledWith({ id: expect.any(String), entries: ["y1", "y2"] });
    expect(await screen.findByText("2 foods added on 19 Nov 2026.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Undo/ })).toBeTruthy();
    await press("Next day");
    expect(await screen.findByRole("button", { name: "Edit Tofu" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Undo/ })).toBeNull();
  });

  it("takes a tap on Undo while the diary is still loading again", async () => {
    const api = await openFood(diary([RICE, TOFU]));
    await screen.findByRole("button", { name: same });
    api.getMealDay.mockImplementation(() => new Promise(() => undefined));
    await press(same);
    await press(/^Undo/);
    expect(api.deleteMeals).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("The 2 foods just added are removed.")).toBeTruthy();
  });

  const EGGS = meal("Eggs", { id: "y3", day: YESTERDAY });
  const SOUP = meal("Soup", { id: "y4", meal: "dinner", day: YESTERDAY });
  /** A diary whose copies wait until the test lets each of them go. */
  function slowCopies(entries: MealEntry[]) {
    const api = diary(entries);
    const store = api.copyMeal.getMockImplementation()!;
    const answers: (() => void)[] = [];
    api.copyMeal.mockImplementation(async (copy: MealCopyIn) => {
      await new Promise<void>((resolve) => answers.push(resolve));
      return store(copy);
    });
    return { api, answers };
  }

  it("copies several meals tapped one after the other, each shown as busy", async () => {
    const { api, answers } = slowCopies([EGGS, RICE, TOFU, SOUP]);
    await openFood(api);
    await press(/ to breakfast$/);
    await press(/ to lunch$/);
    await press(/ to dinner$/);
    expect(api.copyMeal).toHaveBeenCalledTimes(3);
    for (const meal of ["breakfast", "lunch", "dinner"]) {
      const button = screen.getByRole("button", { name: new RegExp(`^Same as yesterday.* to ${meal}$`) });
      expect(button).toBeDisabled();
    }
    await act(async () => answers.forEach((answer) => answer()));
    for (const name of ["Edit Eggs", "Edit Rice", "Edit Tofu", "Edit Soup"]) {
      expect(await screen.findByRole("button", { name })).toBeTruthy();
    }
    expect(screen.queryByRole("button", { name: /^Same as/ })).toBeNull();
  });

  it("keeps the Undo of a meal copied while another one was being undone", async () => {
    const { api, answers } = slowCopies([EGGS, RICE, TOFU]);
    let undone: () => void = () => undefined;
    api.deleteMeals.mockImplementationOnce(() => new Promise<undefined>((resolve) => (undone = () => resolve(undefined))));
    await openFood(api);
    await press(/ to breakfast$/);
    await act(async () => answers[0]!());
    await press("Undo: remove the food just added");
    await press(/ to lunch$/);
    await act(async () => answers[1]!());
    await act(async () => undone());
    expect(screen.getByText("2 foods added.")).toBeTruthy();
    await press("Undo: remove the 2 foods just added");
    const lunch = api.copyMeal.mock.calls[1]![0] as MealCopyIn;
    expect(api.deleteMeals).toHaveBeenLastCalledWith([`${lunch.id}:y1`, `${lunch.id}:y2`]);
  });

  it("shows the diary without waiting for the day before", async () => {
    const never = jest.fn(() => new Promise<MealDay>(() => undefined));
    await openFood(diary([RICE, meal("Skyr", { id: "t1" })], { getMealDayBefore: never }));
    expect(await screen.findByRole("button", { name: "Edit Skyr" })).toBeTruthy();
  });

  it("keeps Undo when it failed", async () => {
    const api = diary([RICE, TOFU]);
    api.deleteMeals.mockRejectedValueOnce(new NetworkError(null));
    await openFood(api);
    await press(same);
    await press(/^Undo/);
    expect(await screen.findByRole("alert")).toHaveTextContent(/cannot be reached/);
    await press(/^Undo/);
    expect(await screen.findByText("The 2 foods just added are removed.")).toBeTruthy();
    expect(api.deleteMeals.mock.calls[1]).toEqual(api.deleteMeals.mock.calls[0]);
  });

  it("shows the diary without offers when the day before cannot be loaded", async () => {
    await openFood(diary([RICE, meal("Skyr")], { getMealDayBefore: jest.fn().mockRejectedValue(new NetworkError(null)) }));
    expect(await screen.findByRole("button", { name: "Edit Skyr" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Same as/ })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("speaks Macedonian, also when the server refuses", async () => {
    (getLocales as jest.Mock).mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
    const refused = new ApiError(422, "validation_failed", "Already there.", undefined, undefined, "meal_not_empty");
    await openFood(diary([RICE, TOFU], { copyMeal: jest.fn().mockRejectedValue(refused) }), "Исхрана");
    await press("Исто како вчера: додади 2 намирници во ручек");
    expect(await screen.findByRole("alert")).toHaveTextContent("Во овој оброк веќе има храна. Ништо не е додадено.");
  });
});

describe("Food diary: adding food", () => {
  it("has one entry when a food is tried again after a lost answer, also with the diary loaded in between", async () => {
    const stored = new Map<string, MealEntry>(); // by the request's id, like the server
    const logMeal = jest.fn(async (e: MealEntryIn): Promise<MealEntry> => {
      const lost = stored.size === 0;
      if (!stored.has(e.id!)) stored.set(e.id!, meal(e.name, { id: `stored-${stored.size}`, meal: e.meal, grams: e.grams }));
      if (lost) throw new NetworkError(null);
      return stored.get(e.id!)!;
    });
    const getMealDay = jest.fn(async (): Promise<MealDay> => ({ day: TODAY, entries: [...stored.values()], totals: ZERO }));
    await openFood(fakeApi({ logMeal, getMealDay, recentFoods: jest.fn().mockResolvedValue([meal("Coffee")]) }));
    await press(/^Add Coffee/);
    await screen.findByRole("button", { name: "Edit Coffee" }); // stored, and loaded again
    expect(await screen.findByRole("alert")).toHaveTextContent(/try again/);
    await press(/^Add Coffee/);
    expect(await screen.findByText("1 food added.")).toBeTruthy();
    expect(logMeal).toHaveBeenCalledTimes(2);
    expect(screen.getAllByRole("button", { name: "Edit Coffee" })).toHaveLength(1);
  });

  it("sends a food again under its id after a lost answer", async () => {
    const logMeal = jest.fn().mockRejectedValueOnce(new NetworkError(null)).mockResolvedValue(SKYR);
    await openFood(fakeApi({ recentFoods: jest.fn().mockResolvedValue([SKYR]), logMeal }));
    await press(/^Add Skyr/);
    expect(await screen.findByRole("alert")).toBeTruthy();
    await press(/^Add Skyr/);
    expect(await screen.findByText("1 food added.")).toBeTruthy();
    await press(/^Add Skyr/);
    await waitFor(() => expect(logMeal).toHaveBeenCalledTimes(3));
    const [first, again, more] = logMeal.mock.calls.map(([e]) => e.id);
    expect(again).toBe(first);
    expect(more).not.toBe(first);
  });

  it("adds a food used lately again with one tap, to the meal chosen, once", async () => {
    const api = await openFood(fakeApi({ recentFoods: jest.fn().mockResolvedValue([SKYR]) }));
    await fireEvent.press(await screen.findByRole("radio", { name: "Snacks" }));
    const chip = screen.getByRole("button", { name: "Add Skyr, 150 g, to snacks" });
    const click = chip.props.onClick as (event: object) => void;
    const event = { nativeEvent: {}, persist: () => undefined };
    await act(async () => {
      click(event); // both before React draws the busy state
      click(event);
    });
    expect(api.logMeal).toHaveBeenCalledTimes(1);
    expect(api.logMeal).toHaveBeenCalledWith({
      id: expect.any(String), day: TODAY, meal: "snack", name: "Skyr", grams: 150, kcal: 300, protein_g: 10.4, carbs_g: 47.2, fat_g: 5.6,
      source: "open_food_facts", barcode: "7613404147010",
    });
    expect(await screen.findByText("1 food added.")).toBeTruthy();
  });

  it("announces on an iPhone what was added and what went wrong", async () => {
    Platform.OS = "ios";
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    const logMeal = jest.fn().mockResolvedValueOnce(SKYR).mockRejectedValue(new NetworkError(null));
    await openFood(fakeApi({ recentFoods: jest.fn().mockResolvedValue([SKYR]), logMeal }));
    await press(/^Add Skyr/);
    await waitFor(() => expect(announce).toHaveBeenLastCalledWith("1 food added."));
    await press(/^Add Skyr/);
    await waitFor(() => expect(announce).toHaveBeenLastCalledWith(expect.stringMatching(/cannot be reached/)));
  });

  it("finds a common food first, also when Open Food Facts is down", async () => {
    globalThis.fetch = jest.fn().mockRejectedValue(new TypeError("Network request failed")) as unknown as typeof fetch;
    const api = await openFood(fakeApi());
    await fireEvent.press(await screen.findByRole("radio", { name: "Lunch" }));
    await type("Search food", "rice");
    await press("Search");
    expect(await screen.findByRole("alert")).toHaveTextContent(/^Food search is not available right now/);
    expect(screen.getAllByText(/· Common food ·/).length).toBeGreaterThan(0);
    await press("Choose Rice");
    await press("Add to lunch");
    expect(api.logMeal).toHaveBeenCalledWith({
      id: expect.any(String), day: TODAY, meal: "lunch", name: "Rice", grams: 100, kcal: 130, protein_g: 2.5, carbs_g: 28.5, fat_g: 0, source: "food_table",
    });
  });

  it("takes over the grams typed with the food", async () => {
    const api = await openFood(fakeApi());
    await screen.findByText("Today · 19 Nov 2026");
    await type("Search food", "150 g rice");
    await press("Search");
    await press("Choose Rice");
    expect(new URL((globalThis.fetch as jest.Mock).mock.calls[0]![0]).searchParams.get("search_terms")).toBe("rice");
    await press(/^Add to/);
    expect(api.logMeal).toHaveBeenCalledWith(expect.objectContaining({ name: "Rice", grams: 150, kcal: 195 }));
  });

  it("adds a common food while Open Food Facts is still searching, and drops its late answer", async () => {
    let answer: (r: unknown) => void = () => undefined;
    globalThis.fetch = jest.fn(() => new Promise((resolve) => (answer = resolve))) as unknown as typeof fetch;
    const api = await openFood(fakeApi());
    await screen.findByLabelText("Search food");
    await type("Search food", "rice");
    await press("Search");
    await press("Choose Rice");
    await press(/^Add to /);
    expect(api.logMeal).toHaveBeenCalledWith(expect.objectContaining({ name: "Rice", source: "food_table" }));
    const product = { code: "4000417025005", product_name: "Rice cakes", nutriments: { "energy-kcal_100g": 375 } };
    await act(async () => answer({ ok: true, status: 200, json: async () => ({ products: [product] }) }));
    expect(screen.queryByRole("button", { name: "Choose Rice cakes" })).toBeNull();
  });

  it.each([
    ["a food used lately", async () => press(/^Add Skyr/)],
    [
      "a searched food",
      async () => {
        await screen.findByLabelText("Search food");
        await type("Search food", "rice");
        await press("Search");
        await press("Choose Rice");
        await press(/^Add to /);
      },
    ],
    [
      "a typed-in food",
      async () => {
        await press("Type in a food instead");
        await type("Food", "Soup");
        await type("Grams eaten", "300");
        await type("Calories (kcal)", "90");
        await press(/^Add to /);
        expect(screen.getByLabelText("Food").props.value).toBe("Soup"); // nothing typed is lost
      },
    ],
  ])("shows what the server stored although the answer was lost: %s", async (_, add) => {
    const stored: MealEntry[] = [];
    await openFood(
      fakeApi({
        recentFoods: jest.fn().mockResolvedValue([SKYR]),
        getMealDay: jest.fn(async (): Promise<MealDay> => ({ day: TODAY, entries: [...stored], totals: ZERO })),
        logMeal: jest.fn(async (e: MealEntry) => {
          stored.push(meal(e.name));
          throw new NetworkError(null);
        }),
      }),
    );
    await add();
    expect(await screen.findByRole("button", { name: /^Edit / })).toBeTruthy();
    expect(screen.getByRole("alert")).toBeTruthy(); // and the failure is still said
  });
});

describe("Food diary: keeping the place", () => {
  /** "Add food" is `y` below the top of the page by now. */
  const layout = (y: number) =>
    fireEvent(screen.getByRole("header", { name: "Add food" }), "layout", { nativeEvent: { layout: { y } } });

  it("brings Add food into view after adding, once more when the diary has grown, not while typing", async () => {
    // The preset's ScrollView gives every instance the same mock.
    const { scrollTo } = new (ScrollView as unknown as new (props: object) => { scrollTo: jest.Mock })({});
    await openFood(fakeApi({ recentFoods: jest.fn().mockResolvedValue([SKYR]) }));
    await screen.findByRole("button", { name: /^Add Skyr/ });
    await layout(900);
    scrollTo.mockClear();
    await press(/^Add Skyr/);
    expect(scrollTo.mock.calls).toEqual([[{ y: 900, animated: true }]]);
    await layout(950); // the new entry above it
    await layout(1000); // anything later
    expect(scrollTo.mock.calls).toEqual([[{ y: 900, animated: true }], [{ y: 950, animated: true }]]);

    jest.spyOn(TextInput.State, "currentlyFocusedInput").mockReturnValue({} as never);
    await press(/^Add Skyr/);
    await layout(1050);
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });
});

describe("Food diary: the app comes back the next day", () => {
  /** The server's day is 18 November until `night()`; the test answers a day when it wants. */
  function overnight(overrides: Parameters<typeof fakeApi>[0] = {}) {
    let serverDay = "2026-11-18";
    let hold: Promise<void> | null = null;
    let release: () => void = () => undefined;
    const api = fakeApi({
      getMealDay: jest.fn(async (day?: string): Promise<MealDay> => {
        const answer = { day: day ?? serverDay, entries: [], totals: ZERO };
        if (hold) await hold;
        return answer;
      }),
      recentFoods: jest.fn().mockResolvedValue([SKYR]),
      ...overrides,
    });
    return {
      api,
      night: () => {
        serverDay = "2026-11-19";
        hold = new Promise((resolve) => (release = resolve));
      },
      answer: () => act(async () => release()),
    };
  }

  it("loads the new day, and food added before it has loaded goes to the new day too", async () => {
    const back = watchForeground();
    const { api, night, answer } = overnight();
    await openFood(api);
    await screen.findByText("Today · 18 Nov 2026");
    night();
    await back();
    await press(/^Add Skyr/); // the screen still says 18 November
    expect(api.logMeal).not.toHaveBeenCalled();
    await answer();
    await waitFor(() => expect(api.logMeal).toHaveBeenCalledTimes(1));
    expect(api.logMeal).toHaveBeenCalledWith(expect.objectContaining({ day: "2026-11-19" }));
    expect(await screen.findByText("Today · 19 Nov 2026")).toBeTruthy();
    expect(screen.getByText("1 food added.")).toBeTruthy();
  });

  it("adds nothing while the server cannot say which day it is", async () => {
    const back = watchForeground();
    const getMealDay = jest
      .fn()
      .mockResolvedValueOnce({ day: "2026-11-18", entries: [], totals: ZERO })
      .mockRejectedValue(new NetworkError(null));
    const { api } = overnight({ getMealDay });
    await openFood(api);
    await screen.findByText("Today · 18 Nov 2026");
    await back();
    await press(/^Add Skyr/);
    expect((await screen.findAllByRole("alert")).length).toBeGreaterThan(0);
    expect(api.logMeal).not.toHaveBeenCalled();
  });

  it("keeps a day the athlete chose", async () => {
    const back = watchForeground();
    const { api, night, answer } = overnight();
    await openFood(api);
    await press("Previous day");
    await screen.findByText("17 Nov 2026");
    night();
    await back();
    await press(/^Add Skyr/);
    expect(api.logMeal).toHaveBeenCalledWith(expect.objectContaining({ day: "2026-11-17" }));
    await answer();
    expect(screen.getByText("17 Nov 2026")).toBeTruthy();
    await press("Next day");
    expect(await screen.findByText("18 Nov 2026")).toBeTruthy(); // no longer today
  });

  it("is not loaded when it was never opened", async () => {
    const back = watchForeground();
    const { api } = overnight();
    await render(<App {...appProps(api, true)} />);
    await screen.findByRole("tab", { name: "Food" });
    await back();
    expect(api.getMealDay).not.toHaveBeenCalled();
  });

  it("closes yesterday's recognition panel and starts with the meal of the hour", async () => {
    const back = watchForeground();
    const { api, night, answer } = overnight({
      recognitionStatus: jest.fn().mockResolvedValue({ enabled: true, provider_label: null }),
      listPhotos: jest.fn().mockResolvedValue([{ id: "p1", kind: "meal", day: "2026-11-18" }]),
      getConsents: jest.fn().mockResolvedValue(consents(true, "x", true)),
    });
    const hour = jest.spyOn(Date.prototype, "getHours").mockReturnValue(20);
    await openFood(api);
    await press("Recognise the food on meal photo 1");
    await screen.findByText("Pasta with tomato sauce");
    expect(screen.getAllByRole("radio", { name: "Dinner", checked: true })).toHaveLength(2);
    hour.mockReturnValue(8);
    night();
    await back();
    await answer();
    expect(await screen.findByText("Today · 19 Nov 2026")).toBeTruthy();
    expect(screen.queryByText("Pasta with tomato sauce")).toBeNull();
    expect(screen.getByRole("radio", { name: "Breakfast", checked: true })).toBeTruthy();
  });
});

describe("Food diary: the morning after", () => {
  const evening = new Date(2026, 10, 18, 21, 0);
  const morning = new Date(2026, 10, 19, 7, 30);
  /** The server follows the phone's clock; it answers nothing while `offline`. */
  function server(overrides: Parameters<typeof fakeApi>[0] = {}) {
    const state = { offline: false };
    const api = fakeApi({
      getMealDay: jest.fn(async (day?: string): Promise<MealDay> => {
        if (state.offline) throw new NetworkError(null);
        const now = `2026-11-${new Date().getDate()}`;
        return { day: day ?? now, entries: (day ?? now) === "2026-11-18" ? [meal("Rice")] : [], totals: ZERO };
      }),
      recognitionStatus: jest.fn().mockResolvedValue({ enabled: true, provider_label: null }),
      listPhotos: jest.fn().mockResolvedValue([{ id: "p1", kind: "meal", day: "2026-11-18" }]),
      getConsents: jest.fn().mockResolvedValue(consents(true, "x", true)),
      ...overrides,
    });
    return { api, state };
  }

  it("does not show yesterday's food as today's when the diary cannot be loaded", async () => {
    setPhoneDate(evening);
    const back = watchForeground();
    const { api, state } = server();
    await openFood(api);
    await screen.findByRole("button", { name: "Edit Rice" });
    jest.setSystemTime(morning);
    state.offline = true;
    await back();
    expect(screen.queryByRole("button", { name: "Edit Rice" })).toBeNull();
    expect(screen.queryByText(/18 Nov 2026/)).toBeNull();
    expect(screen.getByRole("alert")).toBeTruthy();
    state.offline = false;
    await press("Try again");
    expect(await screen.findByText("Today · 19 Nov 2026")).toBeTruthy();
  });

  describe("never skips a day", () => {
    /** The evening's diary, the next morning before the server has answered. */
    async function stillLoading(from: string[] = []) {
      setPhoneDate(evening);
      const back = watchForeground();
      const { api, state } = server();
      await openFood(api);
      await screen.findByText("Today · 18 Nov 2026");
      for (const name of from) await press(name);
      jest.setSystemTime(morning);
      state.offline = true;
      await back();
      return { api, online: () => (state.offline = false) };
    }

    it("with Next day pressed while the new day is loading", async () => {
      const { api, online } = await stillLoading(["Previous day"]);
      online();
      await press("Next day");
      expect(await screen.findByRole("button", { name: "Edit Rice" })).toBeTruthy();
      expect(screen.getByText("18 Nov 2026")).toBeTruthy();
      expect(api.getMealDay).toHaveBeenCalledWith("2026-11-18");
      await press("Next day");
      expect(await screen.findByText("Today · 19 Nov 2026")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Next day" })).toBeDisabled();
    });

    it("with Next day pressed offline, and goes no further until it knows today", async () => {
      await stillLoading(["Previous day"]);
      await press("Next day");
      expect(screen.getByText("18 Nov 2026")).toBeTruthy(); // not as today's
      expect(screen.getByRole("button", { name: "Next day" })).toBeDisabled();
    });

    it("on a screen left open past midnight without the app going away", async () => {
      setPhoneDate(evening);
      await openFood(server().api);
      await screen.findByText("Today · 18 Nov 2026");
      await press("Previous day");
      await screen.findByText("17 Nov 2026");
      jest.setSystemTime(morning);
      await press("Previous day");
      await screen.findByText("Nothing logged for this day yet.");
      for (const day of ["17 Nov 2026", "18 Nov 2026", "Today · 19 Nov 2026"]) {
        await press("Next day");
        expect(await screen.findByText(day)).toBeTruthy();
      }
    });

    it("with Previous day pressed while the new day is loading", async () => {
      const { online } = await stillLoading();
      online();
      await press("Previous day");
      expect(await screen.findByText("18 Nov 2026")).toBeTruthy();
    });
  });

  it("keeps what was typed for a food of yesterday's photo, says its day and adds it there", async () => {
    setPhoneDate(evening);
    const back = watchForeground();
    const { api } = server();
    await openFood(api);
    await press("Recognise the food on meal photo 1");
    await press("Type in values for Tomato sauce");
    await type("Calories (kcal)", "60");
    expect(screen.queryByText(/^Add food on/)).toBeNull(); // it is the day shown
    jest.setSystemTime(morning);
    await back();
    expect(await screen.findByText("Today · 19 Nov 2026")).toBeTruthy();
    expect(screen.queryByText("Pasta with tomato sauce")).toBeNull();
    expect(screen.getByLabelText("Calories (kcal)").props.value).toBe("60");
    expect(screen.getByText("Add food on 18 Nov 2026")).toBeTruthy();
    await press(/^Add to /);
    expect(api.logMeal).toHaveBeenCalledWith(expect.objectContaining({ name: "Tomato sauce", day: "2026-11-18" }));
    expect(await screen.findByText("1 food added on 18 Nov 2026.")).toBeTruthy();
  });

  it("adds a food searched for from yesterday's photo to that day too, but not one of its own", async () => {
    setPhoneDate(evening);
    const back = watchForeground();
    const { api } = server({ recentFoods: jest.fn().mockResolvedValue([SKYR]) });
    await openFood(api);
    await press("Recognise the food on meal photo 1");
    await press("Find Tomato sauce in Open Food Facts");
    await press("Choose Tomato sauce");
    jest.setSystemTime(morning);
    await back();
    await screen.findByText("Today · 19 Nov 2026");
    await press(/^Add Skyr/);
    expect(api.logMeal).toHaveBeenLastCalledWith(expect.objectContaining({ name: "Skyr", day: "2026-11-19" }));
    await press(/^Add to /);
    await waitFor(() =>
      expect(api.logMeal).toHaveBeenLastCalledWith(expect.objectContaining({ name: "Tomato sauce", day: "2026-11-18" })),
    );
  });

  it("keeps a meal chosen before the new day has loaded", async () => {
    setPhoneDate(evening);
    const back = watchForeground();
    const { api } = server();
    await openFood(api);
    await screen.findByText("Today · 18 Nov 2026");
    jest.setSystemTime(morning);
    let answer: () => void = () => undefined;
    api.getMealDay.mockImplementationOnce(
      () => new Promise((r) => (answer = () => r({ day: "2026-11-19", entries: [], totals: ZERO }))),
    );
    await back();
    await fireEvent.press(screen.getByRole("radio", { name: "Snacks" }));
    await act(async () => answer());
    expect(await screen.findByText("Today · 19 Nov 2026")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Snacks", checked: true })).toBeTruthy();
  });
});

describe("Food diary: late and closed", () => {
  it("says on the page that a photo could not be uploaded after a change of day", async () => {
    let fail: (e: Error) => void = () => undefined;
    await openFood(fakeApi({ uploadPhoto: jest.fn(() => new Promise((_, reject) => (fail = reject))) }));
    await press("Choose from photos");
    await press("Previous day");
    await screen.findByText("Nothing logged for this day yet.");
    await act(async () => fail(new NetworkError(null)));
    expect(await screen.findByRole("alert")).toHaveTextContent(/cannot be reached/);
  });

  it("closes with Android's back button what was opened last, whichever that is", async () => {
    // As Android does it: the newest listener is asked first, until one handles it.
    const listeners: Parameters<typeof BackHandler.addEventListener>[1][] = [];
    jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, listener) => {
      listeners.push(listener);
      return { remove: () => void listeners.splice(listeners.indexOf(listener), 1) } as never;
    });
    const back = () => act(async () => void [...listeners].reverse().some((listener) => listener({} as never)));
    const form = () => screen.queryByRole("button", { name: "Save changes" });
    const panel = () => screen.queryByText("Pasta with tomato sauce");
    await openFood(
      fakeApi({
        getMealDay: dayWith(meal("Oats"), meal("Soup")),
        recognitionStatus: jest.fn().mockResolvedValue({ enabled: true, provider_label: null }),
        listPhotos: jest.fn().mockResolvedValue([{ id: "p1", kind: "meal", day: TODAY }]),
        getConsents: jest.fn().mockResolvedValue(consents(true, "x", true)),
      }),
    );
    const recognise = async () => {
      await press("Recognise the food on meal photo 1");
      await screen.findByText("Pasta with tomato sauce");
    };
    await press("Edit Oats");
    await recognise();
    await back();
    expect(panel()).toBeNull();
    expect(form()).toBeTruthy();

    await recognise();
    await press("Edit Soup"); // in place of the other form: opened last now
    await back();
    expect(form()).toBeNull();
    expect(panel()).toBeTruthy();
    await back();
    expect(panel()).toBeNull();
  });

  it("closes the edit form with Android's back button, not the app", async () => {
    const add = jest.spyOn(BackHandler, "addEventListener");
    const goBack = () => (add.mock.calls.at(-1)![1] as () => boolean)();
    await openFood(fakeApi({ getMealDay: dayWith(meal("Oats")) }));
    await press("Edit Oats");
    let handled: boolean | null | undefined;
    await act(async () => {
      handled = goBack();
    });
    expect(handled).toBe(true);
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.getByRole("button", { name: "Edit Oats" })).toBeTruthy();
  });
});
