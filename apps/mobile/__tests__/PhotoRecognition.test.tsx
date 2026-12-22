import { ApiError, NetworkError, type Consent, type NutritionTargets, type Photo, type Recognition } from "@buddy/api-client";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { AccessibilityInfo, Platform } from "react-native";

import App from "../App";
import { appProps, consents, fakeApi, profile } from "../test/fakeApi";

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

  it("offers no Recognise button on an earlier day, and does not recognise again on coming back", async () => {
    const api = withPhoto({}, true);
    await recognise(api);
    await screen.findByText("Pasta with tomato sauce");
    await fireEvent.press(screen.getByRole("button", { name: "Previous day" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: RECOGNISE })).toBeNull());
    expect(screen.queryByText("Pasta with tomato sauce")).toBeNull();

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
    expect(screen.getByLabelText("Food 1").props.value).toBe("pasta");
    expect(screen.getByLabelText("Grams of food 1 (estimate — check it)").props.value).toBe("180");
    expect(screen.getByLabelText("Food 2").props.value).toBe("tomato sauce");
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
    await fireEvent.press(await screen.findByRole("button", { name: "Type in values for tomato sauce" }));

    expect(screen.getByLabelText("Calories (kcal)")).toBeTruthy();
    const names = screen.getAllByLabelText("Food").map((f) => f.props.value);
    expect(names).toContain("tomato sauce");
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
    await fireEvent.press(await screen.findByRole("button", { name: "Type in values for tomato sauce" }));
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
    await fireEvent.press(await screen.findByRole("button", { name: "Find tomato sauce in Open Food Facts" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Choose Spaghetti" }));
    expect(screen.getByLabelText("Grams eaten").props.value).toBe("120");

    await fireEvent.changeText(screen.getByLabelText("Grams of food 1 (estimate — check it)"), "lots");
    await fireEvent.press(screen.getByRole("button", { name: "Find pasta in Open Food Facts" }));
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
