import AsyncStorage from "@react-native-async-storage/async-storage";
import { ConsentRequiredError } from "@buddy/api-client";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { getLocales } from "expo-localization";

import App from "../App";
import { appProps, fakeApi, goal, profile } from "../test/fakeApi";

const deviceLocales = getLocales as jest.Mock;

function refusedUntilGiven<T>(value: T) {
  const state = { given: false };
  const call = jest.fn(async () => {
    if (!state.given) throw new ConsentRequiredError("This needs your consent for 'health_data'.", "health_data");
    return value;
  });
  return { state, call };
}

afterEach(async () => {
  await AsyncStorage.clear();
  deviceLocales.mockImplementation(() => [{ languageTag: "en-US", languageCode: "en" }]);
});

describe("ConsentScreen", () => {
  it("takes over when a call is refused for the health-data consent, and loads again after agreeing", async () => {
    const goals = refusedUntilGiven([goal()]);
    const api = fakeApi({
      listGoals: goals.call,
      setConsent: jest.fn(async (purpose: string, granted: boolean) => {
        goals.state.given = granted;
        return { purpose, granted, current: granted, changed_at: "2026-11-24T09:00:00Z" };
      }),
    });
    await render(<App {...appProps(api, true)} />);

    expect(await screen.findByRole("header", { name: "Your consent is needed" })).toBeTruthy();
    expect(screen.queryByText(/^You agreed before/)).toBeNull();
    expect(screen.getByText(/In Settings you can download your data, delete your account/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open Settings" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Food" })).toBeNull();
    const calls = goals.call.mock.calls.length;

    await fireEvent.press(screen.getByRole("button", { name: "I agree" }));

    expect(api.setConsent).toHaveBeenCalledWith("health_data", true);
    expect(await screen.findByText("Zurich Marathon")).toBeTruthy();
    expect(goals.call.mock.calls.length).toBeGreaterThan(calls);
    expect(screen.getByRole("tab", { name: "Food" })).toBeTruthy();
  });

  it.each([
    ["en", /^You agreed before\. .* health check .* your allergies, and what the AI coach gets of them\.$/],
    ["mk", /^Веќе се согласи порано\. .*здравствената проверка .* алергиите, и што од нив добива AI-тренерот/],
  ])("tells who agreed to the earlier text what is new in it (%s)", async (languageCode, said) => {
    deviceLocales.mockImplementation(() => [{ languageTag: languageCode, languageCode }]);
    const health = { purpose: "health_data", granted: true, current: false, changed_at: "2026-11-24T09:00:00Z" };
    const api = fakeApi({
      listGoals: refusedUntilGiven([]).call,
      getConsents: jest.fn(async () => ({ consents: [health], ai_recipient: "" })),
    });
    await render(<App {...appProps(api, true)} />);
    expect(await screen.findByText(said)).toBeTruthy();
  });

  it("logs out from the consent screen", async () => {
    const api = fakeApi({ listGoals: refusedUntilGiven([]).call });
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Log out" }));
    expect(await screen.findByRole("button", { name: "Log in" })).toBeTruthy();
    expect(api.logout).toHaveBeenCalled();
  });

  it("is not shown for another purpose's refusal", async () => {
    const api = fakeApi({
      listGoals: jest.fn(async () => {
        throw new ConsentRequiredError("This needs your consent for 'ai_coach'.", "ai_coach");
      }),
    });
    await render(<App {...appProps(api, true)} />);
    await screen.findByRole("header", { name: "Today" });
    expect(screen.queryByRole("header", { name: "Your consent is needed" })).toBeNull();
  });

  it("saves the phone's language in the profile once the consent is given again", async () => {
    deviceLocales.mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
    const goals = refusedUntilGiven([goal()]);
    const api = fakeApi({
      listGoals: goals.call,
      getProfile: jest.fn().mockResolvedValue(profile({ locale: "en" })),
      setConsent: jest.fn(async (purpose: string, granted: boolean) => {
        goals.state.given = granted;
        return { purpose, granted, current: granted, changed_at: "2026-11-24T09:00:00Z" };
      }),
    });
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Се согласувам" }));
    await screen.findByText("Zurich Marathon");
    expect(api.updateProfile).toHaveBeenCalledWith({ locale: "mk" });
  });

  it("speaks Macedonian", async () => {
    deviceLocales.mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
    const api = fakeApi({ listGoals: refusedUntilGiven([]).call });
    await render(<App {...appProps(api, true)} />);
    expect(await screen.findByRole("header", { name: "Потребна е твоја согласност" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Се согласувам" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Одјави се" })).toBeTruthy();
  });
});
