import { ApiError, NetworkError, type Consent, type NutritionTargets, type MealEntry, type Photo, type Recognition } from "@buddy/api-client";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { AccessibilityInfo, Platform, TextInput } from "react-native";

import App from "../App";
import { appProps, consents, fakeApi, meal, profile } from "../test/fakeApi";

const TARGETS = {
  day: "2026-11-19",
  kcal: 2400,
  protein_g: 150,
  carbs_g: 280,
  fat_g: 75,
  goal: "maintain",
  reasons: [],
} as unknown as NutritionTargets;
const PHOTO = { id: "p1", kind: "meal", day: "2026-11-19", width: 1280, height: 960, created_at: "2026-11-19T12:00:00Z" } as Photo;
const ON = { enabled: true, provider_label: "none: a model on this server" };
const RECOGNISE = "Recognise the food on meal photo 1";

/** A server with recognition on, one meal photo today, and the given consents. */
function withPhoto(overrides: Parameters<typeof fakeApi>[0] = {}, photosAllowed = false) {
  return fakeApi({
    getTodayTargets: jest.fn().mockResolvedValue(TARGETS),
    listPhotos: jest.fn().mockResolvedValue([PHOTO]),
    recognitionStatus: jest.fn().mockResolvedValue(ON),
    getConsents: jest.fn().mockResolvedValue(consents(true, "Anthropic (USA)", photosAllowed)),
    ...overrides,
  });
}

async function openFood(api: ReturnType<typeof fakeApi>) {
  await render(<App {...appProps(api, true)} />);
  await fireEvent.press(await screen.findByRole("tab", { name: "Food" }));
}

async function recognise(api: ReturnType<typeof fakeApi>) {
  await openFood(api);
  await fireEvent.press(await screen.findByRole("button", { name: RECOGNISE }));
}

/** A promise the test settles when it wants. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const GIVEN: Consent = { purpose: "food_photos_ai", granted: true, current: true, changed_at: "2026-11-24T09:00:00Z" };

const realFetch = globalThis.fetch;
const realOS = Platform.OS;
afterEach(() => {
  globalThis.fetch = realFetch;
  Platform.OS = realOS;
  jest.restoreAllMocks();
});

describe("Food recognition on meal photos", () => {
  it("offers no Recognise button when the server has it off", async () => {
    const api = withPhoto({ recognitionStatus: jest.fn().mockResolvedValue({ enabled: false, provider_label: null }) });
    await openFood(api);
    await screen.findByRole("button", { name: "Open meal photo from 19 Nov 2026" });
    expect(api.recognitionStatus).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: RECOGNISE })).toBeNull();
  });

  it("closes the panel on another day, and does not recognise again on coming back", async () => {
    const api = withPhoto({}, true);
    await recognise(api);
    await screen.findByText("Pasta with tomato sauce");
    await fireEvent.press(screen.getByRole("button", { name: "Previous day" }));
    expect(screen.queryByText("Pasta with tomato sauce")).toBeNull();
    expect(await screen.findByRole("button", { name: RECOGNISE })).toBeTruthy(); // that day's photo
    expect(screen.queryByText("Recognise food from a photo")).toBeNull(); // new photos are today's

    await fireEvent.press(screen.getByRole("button", { name: "Next day" }));
    await screen.findByRole("button", { name: RECOGNISE });
    expect(screen.queryByText("Food on the photo")).toBeNull();
    expect(api.recognisePhoto).toHaveBeenCalledTimes(1);
  });

  it("asks for the consent naming the recipient, then shows editable estimates and logs nothing", async () => {
    const api = withPhoto();
    await recognise(api);

    expect(await screen.findByText("Allow food recognition on photos?")).toBeTruthy();
    expect(screen.getByText(/sends this meal photo, .* to: no one: a model on this server\./)).toBeTruthy();
    expect(api.recognisePhoto).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole("button", { name: "Allow" }));

    expect(api.setConsent).toHaveBeenCalledWith("food_photos_ai", true);
    expect(api.recognisePhoto).toHaveBeenCalledWith("p1", expect.any(AbortSignal));
    expect(await screen.findByText("Pasta with tomato sauce")).toBeTruthy();
    expect(screen.getByText(/Development recogniser/)).toBeTruthy();
    expect(screen.getByLabelText("Food 1").props.value).toBe("Pasta");
    expect(screen.getByLabelText("Grams of food 1 (estimate — check it)").props.value).toBe("180");
    expect(screen.getByLabelText("Food 2").props.value).toBe("Tomato sauce");
    expect(api.logMeal).not.toHaveBeenCalled();
  });

  it("keeps recognition off after Not now", async () => {
    const api = withPhoto();
    await recognise(api);
    await fireEvent.press(await screen.findByRole("button", { name: "Not now" }));
    expect(screen.getByText("Food recognition stays off until you allow it.")).toBeTruthy();
    expect(api.setConsent).not.toHaveBeenCalled();
    expect(api.recognisePhoto).not.toHaveBeenCalled();
  });

  it("runs at once with the consent given, and finds an edited food with its grams", async () => {
    const body = {
      products: [
        {
          code: "8076800195057",
          product_name: "Spaghetti",
          brands: "Barilla",
          nutriments: { "energy-kcal_100g": 359, proteins_100g: 12, carbohydrates_100g: 71, fat_100g: 2 },
        },
      ],
    };
    const offFetch = jest.fn(async (_url: string) => ({ ok: true, status: 200, json: async () => body }));
    globalThis.fetch = offFetch as unknown as typeof fetch;
    const api = withPhoto({}, true);
    await recognise(api);

    await screen.findByText("Pasta with tomato sauce");
    expect(screen.queryByText("Allow food recognition on photos?")).toBeNull();
    await fireEvent.changeText(screen.getByLabelText("Food 1"), "spaghetti");
    await fireEvent.changeText(screen.getByLabelText("Grams of food 1 (estimate — check it)"), "200");
    await fireEvent.press(screen.getByRole("button", { name: "Find spaghetti in Open Food Facts" }));

    expect(String(offFetch.mock.calls[0]![0])).toContain("spaghetti");
    expect(screen.getByLabelText("Search food").props.value).toBe("spaghetti");
    await fireEvent.press(await screen.findByRole("button", { name: "Choose Spaghetti" }));
    expect(screen.getByLabelText("Grams eaten").props.value).toBe("200");
    expect(api.logMeal).not.toHaveBeenCalled(); // only "Add to …" logs it
  });

  it("opens the typed-in form with the recognised name and grams", async () => {
    const api = withPhoto({}, true);
    await recognise(api);
    await fireEvent.press(await screen.findByRole("button", { name: "Type in values for Tomato sauce" }));

    expect(screen.getByLabelText("Calories (kcal)")).toBeTruthy();
    const names = screen.getAllByLabelText("Food").map((f) => f.props.value);
    expect(names).toContain("Tomato sauce");
    expect(screen.getByLabelText("Grams eaten").props.value).toBe("120");
    expect(api.logMeal).not.toHaveBeenCalled();
  });

  it("asks for the consent when the server refuses for want of it", async () => {
    const recognisePhoto = jest
      .fn()
      .mockRejectedValueOnce(new ApiError(403, "consent_required", "Consent needed.", "food_photos_ai"))
      .mockResolvedValue({ dish: "Rice", items: [{ name: "rice", grams: 150 }], provider: "openai_compatible" });
    const api = withPhoto({ recognisePhoto }, true);
    await recognise(api);

    expect(await screen.findByText("Allow food recognition on photos?")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Allow" }));
    expect(await screen.findByText("Rice")).toBeTruthy();
    expect(screen.queryByText(/Development recogniser/)).toBeNull();
  });

  it("cancels the wait: the request is aborted, the panel closes and a late answer is not shown", async () => {
    let signal: AbortSignal | undefined;
    const answer = deferred<Recognition>();
    const recognisePhoto = jest.fn((_id: string, s?: AbortSignal) => {
      signal = s;
      return answer.promise;
    });
    const api = withPhoto({ recognisePhoto }, true);
    await recognise(api);

    expect(await screen.findByText("Recognising the food…")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByText("Recognising the food…")).toBeNull();

    await act(async () => answer.resolve({ dish: "Rice", items: [{ name: "rice", grams: 150 }], provider: "dev" }));
    expect(screen.queryByText("Rice")).toBeNull();
    expect(screen.queryByLabelText("Food 1")).toBeNull();
  });

  it("sends no photo when the panel is closed while the consent is being saved", async () => {
    const saved = deferred<Consent>();
    const api = withPhoto({ setConsent: jest.fn(() => saved.promise) });
    await recognise(api);

    await fireEvent.press(await screen.findByRole("button", { name: "Allow" }));
    const close = screen.getByRole("button", { name: "Close" });
    expect(close.props.accessibilityState?.disabled).toBeFalsy(); // Close stays usable
    await fireEvent.press(close);
    expect(screen.queryByText("Allow food recognition on photos?")).toBeNull();

    await act(async () => saved.resolve(GIVEN));
    expect(api.setConsent).toHaveBeenCalledWith("food_photos_ai", true);
    expect(api.recognisePhoto).not.toHaveBeenCalled();
  });

  it("sends no photo when the day is switched while the consent is being saved", async () => {
    const saved = deferred<Consent>();
    const api = withPhoto({ setConsent: jest.fn(() => saved.promise) });
    await recognise(api);

    await fireEvent.press(await screen.findByRole("button", { name: "Allow" }));
    await fireEvent.press(screen.getByRole("button", { name: "Previous day" }));
    await waitFor(() => expect(screen.queryByText("Allow food recognition on photos?")).toBeNull());

    await act(async () => saved.resolve(GIVEN));
    expect(api.recognisePhoto).not.toHaveBeenCalled();
  });

  it("shows the app's consent screen, not the photo consent, when the server wants the health-data consent", async () => {
    const recognisePhoto = jest
      .fn()
      .mockRejectedValue(new ApiError(403, "consent_required", "This needs your consent for 'health_data'.", "health_data"));
    const api = withPhoto({ recognisePhoto }, true);
    await recognise(api);

    expect(await screen.findByRole("header", { name: "Your consent is needed" })).toBeTruthy();
    expect(screen.queryByText("Allow food recognition on photos?")).toBeNull();
  });

  it("asks the server when the consents cannot be loaded (the server decides)", async () => {
    const api = withPhoto({ getConsents: jest.fn().mockRejectedValue(new NetworkError(new TypeError("Network request failed"))) });
    await recognise(api);

    expect(await screen.findByText("Pasta with tomato sauce")).toBeTruthy();
    expect(api.recognisePhoto).toHaveBeenCalledWith("p1", expect.any(AbortSignal));
    expect(screen.queryByText("Allow food recognition on photos?")).toBeNull();
  });

  it("announces the consent, the wait and the result on iOS", async () => {
    Platform.OS = "ios";
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    const api = withPhoto();
    await recognise(api);

    await waitFor(() => expect(announce).toHaveBeenCalledWith("Allow food recognition on photos?"));
    await fireEvent.press(screen.getByRole("button", { name: "Allow" }));
    await screen.findByText("Pasta with tomato sauce");
    expect(announce).toHaveBeenCalledWith("Recognising the food…");
    expect(announce).toHaveBeenLastCalledWith("Pasta with tomato sauce");
  });

  it("names a row by its number when its food name is emptied", async () => {
    const api = withPhoto({}, true);
    await recognise(api);
    await screen.findByText("Pasta with tomato sauce");
    await fireEvent.changeText(screen.getByLabelText("Food 1"), "  ");

    expect(screen.getByRole("button", { name: "Find Food 1 in Open Food Facts" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Type in values for Food 1" })).toBeTruthy();
  });

  it("does not repeat a hand-over after paging away from today and back", async () => {
    const api = withPhoto({}, true);
    await recognise(api);
    await fireEvent.press(await screen.findByRole("button", { name: "Type in values for Tomato sauce" }));
    expect(screen.getByLabelText("Calories (kcal)")).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "Previous day" }));
    await waitFor(() => expect(screen.queryByLabelText("Calories (kcal)")).toBeNull());
    await fireEvent.press(screen.getByRole("button", { name: "Next day" }));
    await screen.findByRole("button", { name: RECOGNISE });
    expect(screen.queryByLabelText("Calories (kcal)")).toBeNull();
    expect(screen.getByLabelText("Search food").props.value).toBe("");
  });

  it("leaves the grams empty when the handed-over grams are no amount", async () => {
    const body = {
      products: [
        {
          code: "8076800195057",
          product_name: "Spaghetti",
          brands: "Barilla",
          nutriments: { "energy-kcal_100g": 359, proteins_100g: 12, carbohydrates_100g: 71, fat_100g: 2 },
        },
      ],
    };
    globalThis.fetch = jest.fn(async (_url: string) => ({ ok: true, status: 200, json: async () => body })) as unknown as typeof fetch;
    const api = withPhoto({}, true);
    await recognise(api);
    await fireEvent.press(await screen.findByRole("button", { name: "Find Tomato sauce in Open Food Facts" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Choose Spaghetti" }));
    expect(screen.getByLabelText("Grams eaten").props.value).toBe("120");

    await fireEvent.changeText(screen.getByLabelText("Grams of food 1 (estimate — check it)"), "lots");
    await fireEvent.press(screen.getByRole("button", { name: "Find Pasta in Open Food Facts" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Choose Spaghetti" }));
    expect(screen.getByLabelText("Grams eaten").props.value).toBe("");
  });

  it.each([
    [new ApiError(429, "recognition_busy", "Busy."), "A photo is already being recognised"],
    [new ApiError(503, "recognition_unavailable", "Unavailable."), "Food recognition is busy right now"],
    [new ApiError(502, "provider_error", "Bad answer."), "Could not recognise the photo. Try again"],
    [new NetworkError(new TypeError("Network request failed")), "The server cannot be reached"],
  ])("says what went wrong (%s) and can try again", async (error, text) => {
    const recognisePhoto = jest.fn().mockRejectedValueOnce(error).mockResolvedValue({
      dish: "Rice",
      items: [{ name: "rice", grams: 150 }],
      provider: "dev",
    });
    const api = withPhoto({ recognisePhoto }, true);
    await recognise(api);

    expect(await screen.findByRole("alert")).toHaveTextContent(new RegExp(text));
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Rice")).toBeTruthy();
    expect(recognisePhoto).toHaveBeenCalledTimes(2);
  });

  it("shows the consent and the errors in Macedonian", async () => {
    jest.requireMock("expo-localization").getLocales.mockReturnValueOnce([{ languageTag: "mk-MK", languageCode: "mk" }]);
    const recognisePhoto = jest.fn().mockRejectedValue(new ApiError(429, "recognition_busy", "Busy."));
    const api = withPhoto({ recognisePhoto });
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("tab", { name: "Исхрана" }));
    await fireEvent.press(
      await screen.findByRole("button", { name: "Препознај ја храната на фотографијата од оброк 1" }),
    );

    expect(await screen.findByText("Да дозволиш препознавање храна од фотографии?")).toBeTruthy();
    expect(screen.getByText(/до: никој: модел на овој сервер\./)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Дозволи" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Веќе се препознава една фотографија/);
  });
});

describe("Adding recognised foods", () => {
  /** Opens the panel of today's photo with its two foods: 180 g of pasta, 120 g of tomato sauce. */
  async function recognised(api: ReturnType<typeof fakeApi>) {
    await recognise(api);
    await screen.findByText("Pasta with tomato sauce");
  }
  const button = (name: string | RegExp) => screen.getByRole("button", { name });
  const press = (name: string | RegExp) => fireEvent.press(button(name));
  /** Saves that end when the test says so, first come first served. */
  function lateSaves() {
    const saves: { resolve: (e: MealEntry) => void; reject: (e: Error) => void }[] = [];
    const logMeal = jest.fn(() => new Promise<MealEntry>((resolve, reject) => saves.push({ resolve, reject })));
    return { saves, logMeal };
  }

  it("estimates each food's values from the table, following its grams and name", async () => {
    await recognised(withPhoto({}, true));
    expect(screen.getByText("About 254 kcal · protein 9 g · carbs 51.5 g · fat 1.3 g")).toBeTruthy();
    const grams = screen.getByLabelText("Grams of food 1 (estimate — check it)");
    await fireEvent.changeText(grams, "");
    expect(screen.getByText("Enter the grams eaten (1-5000).")).toBeTruthy();
    expect(button(/^Add Pasta to/)).toBeDisabled();
    await fireEvent.changeText(grams, "100");
    expect(screen.getByText(/^About 141 kcal · protein 5 g/)).toBeTruthy();
    expect(screen.getByText(/^All of it: about 177 kcal/)).toBeTruthy();

    await fireEvent.changeText(screen.getByLabelText("Food 1"), "gnocchi"); // not in the table: no invented number
    expect(screen.getByText(/^No average values for this food/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Add gnocchi to/ })).toBeNull();
    expect(button(/^Add 1 food to/)).toBeTruthy();
    expect(screen.getByText("1 food without values is left out.")).toBeTruthy();
  });

  it("names the food whose values are used when another name is typed, and logs it under that name", async () => {
    const api = withPhoto({}, true);
    await recognised(api);
    await fireEvent.changeText(screen.getByLabelText("Food 1"), "chicken");
    expect(screen.getByText(/^As Chicken breast: about 297 kcal/)).toBeTruthy();
    await press(/^Add Chicken breast to/);
    expect(api.logMeal).toHaveBeenCalledWith(expect.objectContaining({ name: "Chicken breast", grams: 180 }));
    expect(await screen.findByText(/^Chicken breast · 180 g ✓ Added$/)).toBeTruthy();
  });

  it("adds one food, then all the others, to the meal chosen", async () => {
    const api = withPhoto({}, true);
    await recognised(api);
    await fireEvent.press(screen.getAllByRole("radio", { name: "Dinner" })[0]!);
    await press("Add Tomato sauce to dinner");
    expect(api.logMeal).toHaveBeenCalledTimes(1);
    expect(api.logMeal).toHaveBeenCalledWith({
      id: expect.any(String), day: "2026-11-19", meal: "dinner", name: "Tomato sauce", grams: 120, kcal: 36, protein_g: 1.44, carbs_g: 8.76, fat_g: 0, source: "food_table",
    });
    expect(await screen.findAllByText(/✓ Added$/)).toHaveLength(1);
    expect(screen.getByText("1 food added.")).toBeTruthy();
    await press("Add 1 food to dinner");
    expect(await screen.findAllByText(/✓ Added$/)).toHaveLength(2);
    expect(api.logMeal).toHaveBeenCalledTimes(2); // the one added before is not added again
    expect(api.logMeal).toHaveBeenLastCalledWith(expect.objectContaining({ name: "Pasta", grams: 180, meal: "dinner" }));
    expect(screen.queryByRole("button", { name: /^Add (all|1 food|Pasta|Tomato)/ })).toBeNull();
  });

  it("adds the foods once when Add all is tapped twice", async () => {
    const { logMeal } = lateSaves();
    await recognised(withPhoto({ logMeal }, true));
    const click = button(/^Add all 2 to/).props.onClick as (event: object) => void;
    const event = { nativeEvent: {}, persist: () => undefined };
    await act(async () => {
      click(event); // both before React draws the busy state
      click(event);
    });
    expect(logMeal).toHaveBeenCalledTimes(1);
  });

  it("keeps what could not be added, so trying again adds nothing twice, and loads the diary again", async () => {
    const logMeal = jest
      .fn()
      .mockResolvedValueOnce(meal("Pasta"))
      .mockRejectedValueOnce(new NetworkError(null))
      .mockResolvedValueOnce(meal("Tomato sauce"));
    const api = withPhoto({ logMeal }, true);
    await recognised(api);
    const loads = api.getMealDay.mock.calls.length;
    await press(/^Add all 2 to/);
    expect(await screen.findByRole("alert")).toHaveTextContent(/The server cannot be reached/);
    expect(api.getMealDay.mock.calls.length).toBeGreaterThan(loads);
    expect(screen.getAllByText(/✓ Added$/)).toHaveLength(1);
    await press(/^Add 1 food to/);
    await waitFor(() => expect(screen.getAllByText(/✓ Added$/)).toHaveLength(2));
    expect(logMeal.mock.calls.map(([e]) => e.name)).toEqual(["Pasta", "Tomato sauce", "Tomato sauce"]);
  });

  it("stops adding all when the panel is closed, and marks nothing in a panel opened later", async () => {
    const { saves, logMeal } = lateSaves();
    await recognised(withPhoto({ logMeal }, true));
    await press(/^Add all 2 to/);
    await press("Close");
    await press(RECOGNISE); // the same photo
    await screen.findByText("Pasta with tomato sauce");
    await act(async () => saves[0]!.resolve(meal("Pasta")));
    expect(await screen.findByText("1 food added.")).toBeTruthy();
    expect(logMeal).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/✓ Added$/)).toBeNull();
  });

  it("says in the diary that a food could not be added after the panel was closed", async () => {
    const { saves, logMeal } = lateSaves();
    const api = withPhoto({ logMeal }, true);
    await recognised(api);
    await press(/^Add all 2 to/);
    await press("Close");
    const loads = api.getMealDay.mock.calls.length;
    await act(async () => saves[0]!.reject(new ApiError(422, "validation_failed", "Refused.")));
    expect(await screen.findByRole("alert")).toHaveTextContent("Refused.");
    expect(api.getMealDay.mock.calls.length).toBeGreaterThan(loads);
    expect(logMeal).toHaveBeenCalledTimes(1);
  });

  it("says to which day the foods went when another day is shown by then", async () => {
    const { saves, logMeal } = lateSaves();
    await recognised(withPhoto({ logMeal }, true));
    await press(/^Add all 2 to/);
    await press("Previous day");
    await act(async () => saves[0]!.resolve(meal("Pasta")));
    expect(await screen.findByText("1 food added on 19 Nov 2026.")).toBeTruthy();
    expect(logMeal).toHaveBeenCalledTimes(1); // leaving the day stops, like Close
  });

  it("adds an earlier day's photo to that day", async () => {
    const api = withPhoto({}, true);
    await openFood(api);
    await screen.findByRole("button", { name: RECOGNISE });
    await press("Previous day");
    await fireEvent.press(await screen.findByRole("button", { name: RECOGNISE }));
    await fireEvent.press(await screen.findByRole("button", { name: /^Add Pasta to/ }));
    expect(api.logMeal).toHaveBeenCalledWith(expect.objectContaining({ name: "Pasta", day: "2026-11-18" }));
  });

  const CHOOSE = "Recognise food from a photo: Choose from photos";

  it("recognises a photo right after it is chosen, and adds nothing by itself", async () => {
    const api = withPhoto({ uploadPhoto: jest.fn().mockResolvedValue({ ...PHOTO, id: "new" }) }, true);
    await openFood(api);
    await fireEvent.press(await screen.findByRole("button", { name: CHOOSE }));
    expect(await screen.findByText("Pasta with tomato sauce")).toBeTruthy();
    expect(api.recognisePhoto).toHaveBeenCalledWith("new", expect.any(AbortSignal));
    const lists = api.listPhotos.mock.calls.filter(([query]) => query.kind === "meal");
    expect(lists).toHaveLength(2); // the new photo is in the list below
    expect(api.logMeal).not.toHaveBeenCalled();
  });

  it("keeps a photo uploaded until after a change of day, but opens nothing on the other day", async () => {
    const upload = deferred<Photo>();
    const api = withPhoto({ uploadPhoto: jest.fn(() => upload.promise) }, true);
    await openFood(api);
    await fireEvent.press(await screen.findByRole("button", { name: CHOOSE }));
    await press("Previous day");
    await screen.findByRole("button", { name: RECOGNISE });
    await act(async () => upload.resolve({ ...PHOTO, id: "new" }));
    expect(api.uploadPhoto).toHaveBeenCalledTimes(1);
    expect(api.recognisePhoto).not.toHaveBeenCalled();
    expect(screen.queryByText("Food on the photo")).toBeNull();
    expect(api.listPhotos).toHaveBeenLastCalledWith({ kind: "meal", from: "2026-11-18", to: "2026-11-18" });
  });

  it("marks the row whose food was typed in, and not when another food was logged instead", async () => {
    const api = withPhoto({}, true);
    await recognised(api);
    // Cancelled, then another food typed in.
    await press("Type in values for Tomato sauce");
    await press("Back to search");
    await press("Type in a food instead");
    for (const [label, value] of [["Food", "Apple"], ["Grams eaten", "150"], ["Calories (kcal)", "78"]] as const) {
      await fireEvent.changeText(screen.getByLabelText(label), value);
    }
    await press(/^Add to /);
    expect(await screen.findByText("1 food added.")).toBeTruthy();
    expect(screen.queryByText(/✓ Added$/)).toBeNull();

    await press("Type in values for Tomato sauce");
    await fireEvent.changeText(screen.getByLabelText("Calories (kcal)"), "60");
    await press(/^Add to /);
    expect(await screen.findByText(/^Tomato sauce · 120 g ✓ Added$/)).toBeTruthy();
    expect(screen.queryByText(/^Pasta .*✓ Added$/)).toBeNull();
  });

  it("marks the food that was saved, and leaves the next one's form open, when a save ends late", async () => {
    const { saves, logMeal } = lateSaves();
    await recognised(withPhoto({ logMeal }, true));
    await press("Type in values for Tomato sauce");
    await fireEvent.changeText(screen.getByLabelText("Calories (kcal)"), "60");
    await press(/^Add to /);
    await press("Type in values for Pasta");
    await fireEvent.changeText(screen.getByLabelText("Calories (kcal)"), "250");
    await act(async () => saves[0]!.resolve(meal("Tomato sauce")));
    expect(await screen.findByText(/^Tomato sauce · 120 g ✓ Added$/)).toBeTruthy();
    expect(screen.queryByText(/^Pasta .*✓ Added$/)).toBeNull();
    expect(screen.getByLabelText("Calories (kcal)").props.value).toBe("250");
  });

  it("marks nothing in a panel opened after the hand-over", async () => {
    const { saves, logMeal } = lateSaves();
    await recognised(withPhoto({ logMeal }, true));
    await press("Type in values for Tomato sauce");
    await fireEvent.changeText(screen.getByLabelText("Calories (kcal)"), "60");
    await press(/^Add to /);
    await press("Close");
    await press(RECOGNISE);
    await screen.findByText("Pasta with tomato sauce");
    await act(async () => saves[0]!.resolve(meal("Tomato sauce")));
    expect(await screen.findByText("1 food added.")).toBeTruthy();
    expect(screen.queryByText(/✓ Added$/)).toBeNull();
  });

  it("marks no row when a barcode was scanned after a hand-over", async () => {
    const product = { code: "4000417025005", product_name: "Oat flakes", nutriments: { "energy-kcal_100g": 375 } };
    globalThis.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ status: 1, product, products: [] }) })) as unknown as typeof fetch;
    const api = withPhoto({}, true);
    await recognised(api);
    await press("Find Tomato sauce in Open Food Facts");
    await screen.findByText("Choose"); // the common food; not taken
    await press("Scan a barcode");
    await press("Fake camera");
    await fireEvent.press(await screen.findByRole("button", { name: /^Add to / }));
    expect(api.logMeal).toHaveBeenCalledWith(expect.objectContaining({ name: "Oat flakes" }));
    expect(await screen.findByText("1 food added.")).toBeTruthy();
    expect(screen.queryByText(/✓ Added$/)).toBeNull();
  });

  it("moves the screen reader to what replaced the button, but not away from someone typing", async () => {
    const focus = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => undefined);
    await recognised(withPhoto({}, true));
    focus.mockClear();
    await press(/^Add Pasta to/);
    await screen.findByText(/✓ Added$/);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledWith(expect.anything(), "focus");

    jest.spyOn(TextInput.State, "currentlyFocusedInput").mockReturnValue({} as never);
    await press(/^Add 1 food to/);
    await waitFor(() => expect(screen.getAllByText(/✓ Added$/)).toHaveLength(2));
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("shows foods, estimates and buttons in Macedonian, and logs the Macedonian name", async () => {
    jest.requireMock("expo-localization").getLocales.mockReturnValueOnce([{ languageTag: "mk-MK", languageCode: "mk" }]);
    const api = withPhoto({}, true);
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("tab", { name: "Исхрана" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Препознај ја храната на фотографијата од оброк 1" }));
    expect(await screen.findByText("Околу 254 ккал · протеини 9 г · јаглехидрати 51,5 г · масти 1,3 г")).toBeTruthy();
    expect(screen.queryByText("Pasta with tomato sauce")).toBeNull(); // the model's English is not shown
    await press(/^Додади ги сите 2 во /);
    expect(await screen.findAllByText(/✓ Додадено$/)).toHaveLength(2);
    expect(await screen.findByText("2 намирници се додадени.")).toBeTruthy();
    expect(api.logMeal.mock.calls[0]![0].name).toMatch(/^[А-Яа-я ]+$/);
  });
});

// The switch moved from the profile form to Settings (#77).
describe("Food-photo switch in Settings", () => {
  async function openSettings(api: ReturnType<typeof fakeApi>) {
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Settings" }));
  }

  it("turns food recognition on and names the recipient where the server offers it", async () => {
    const api = fakeApi({
      getProfile: jest.fn().mockResolvedValue(profile()),
      recognitionStatus: jest.fn().mockResolvedValue({ enabled: true, provider_label: "vision.example.com" }),
    });
    await openSettings(api);

    const toggle = await screen.findByRole("switch", { name: "Allow food recognition on meal photos" });
    expect(
      screen.getByText("Off: no meal photo is sent for recognition. Meal photos you choose go to: vision.example.com."),
    ).toBeTruthy();
    await fireEvent(toggle, "valueChange", true);

    expect(api.setConsent).toHaveBeenCalledWith("food_photos_ai", true);
    expect(await screen.findByText(/^Allowed on .*Meal photos you choose go to: vision\.example\.com\.$/)).toBeTruthy();
  });

  it("has no switch where the server does not recognise food and the consent is not given", async () => {
    const api = fakeApi({ getProfile: jest.fn().mockResolvedValue(profile()) });
    await openSettings(api);
    await screen.findByRole("switch", { name: "Allow the AI coach" }); // the consents are loaded
    await waitFor(() => expect(api.recognitionStatus).toHaveBeenCalled());
    expect(screen.queryByRole("switch", { name: "Allow food recognition on meal photos" })).toBeNull();
  });

  it("can withdraw a given consent even where the server has recognition off", async () => {
    const api = fakeApi({
      getProfile: jest.fn().mockResolvedValue(profile()),
      getConsents: jest.fn().mockResolvedValue(consents(true, "Anthropic (USA)", true)),
    });
    await openSettings(api);
    await fireEvent(await screen.findByRole("switch", { name: "Allow food recognition on meal photos" }), "valueChange", false);
    expect(api.setConsent).toHaveBeenCalledWith("food_photos_ai", false);
  });
});
