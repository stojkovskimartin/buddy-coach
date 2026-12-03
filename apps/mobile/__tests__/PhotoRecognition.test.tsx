import { ApiError, type NutritionTargets, type Photo } from "@buddy/api-client";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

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

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("Food recognition on meal photos", () => {
  it("offers no Recognise button when the server has it off", async () => {
    const api = withPhoto({ recognitionStatus: jest.fn().mockResolvedValue({ enabled: false, provider_label: null }) });
    await openFood(api);
    await screen.findByRole("button", { name: "Open meal photo from 2026-11-19" });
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

  it("cancels the wait: the request is aborted and the panel closes", async () => {
    let signal: AbortSignal | undefined;
    const recognisePhoto = jest.fn((_id: string, s?: AbortSignal) => {
      signal = s;
      return new Promise(() => undefined);
    });
    const api = withPhoto({ recognisePhoto }, true);
    await recognise(api);

    expect(await screen.findByText("Recognising the food…")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByText("Recognising the food…")).toBeNull();
  });

  it.each([
    [new ApiError(429, "recognition_busy", "Busy."), "A photo is already being recognised"],
    [new ApiError(503, "recognition_unavailable", "Unavailable."), "Food recognition is busy right now"],
    [new ApiError(502, "provider_error", "Bad answer."), "Could not recognise the photo. Try again"],
    [new TypeError("Network request failed"), "The server cannot be reached"],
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

describe("Food-photo switch in the profile", () => {
  async function editProfile(api: ReturnType<typeof fakeApi>) {
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Edit profile" }));
  }

  it("turns food recognition on and names the recipient where the server offers it", async () => {
    const api = fakeApi({
      getProfile: jest.fn().mockResolvedValue(profile()),
      recognitionStatus: jest.fn().mockResolvedValue({ enabled: true, provider_label: "vision.example.com" }),
    });
    await editProfile(api);

    const toggle = await screen.findByRole("switch", { name: "Allow food recognition on meal photos" });
    expect(
      screen.getByText("Off: no meal photo is sent for recognition. Meal photos you choose go to: vision.example.com."),
    ).toBeTruthy();
    await fireEvent(toggle, "valueChange", true);

    expect(api.setConsent).toHaveBeenCalledWith("food_photos_ai", true);
    expect(await screen.findByText(/^Allowed on /)).toBeTruthy();
  });

  it("has no switch where the server does not recognise food and the consent is not given", async () => {
    const api = fakeApi({ getProfile: jest.fn().mockResolvedValue(profile()) });
    await editProfile(api);
    await screen.findByText("Your profile");
    await waitFor(() => expect(api.recognitionStatus).toHaveBeenCalled());
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("can withdraw a given consent even where the server has recognition off", async () => {
    const api = fakeApi({
      getProfile: jest.fn().mockResolvedValue(profile()),
      getConsents: jest.fn().mockResolvedValue(consents(true, "Anthropic (USA)", true)),
    });
    await editProfile(api);
    await fireEvent(await screen.findByRole("switch", { name: "Allow food recognition on meal photos" }), "valueChange", false);
    expect(api.setConsent).toHaveBeenCalledWith("food_photos_ai", false);
  });
});
