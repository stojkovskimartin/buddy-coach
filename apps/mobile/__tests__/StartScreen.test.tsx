import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { AccessibilityInfo, BackHandler } from "react-native";
import { getLocales } from "expo-localization";

import App from "../App";
import type { HealthSource } from "../src/health/types";
import { watchForeground } from "../test/foreground";
import { appProps, checkin, goal, profile, rememberingApi } from "../test/fakeApi";

// The phone's health store, with nothing new in it.
const mockSource: HealthSource = {
  platform: "apple_health",
  availability: jest.fn(async () => "available" as const),
  connect: jest.fn(async () => true),
  readSince: jest.fn(async () => ({ workouts: [], nextCursor: null })),
  readWeightsSince: jest.fn(async () => ({ weights: [], nextCursor: null })),
  needsWeightAccess: jest.fn(async () => false),
  connectRecovery: jest.fn(async () => true),
  readRecoverySince: jest.fn(async () => ({ asleep: [], hrv: [], resting: [] })),
};
jest.mock("../src/health/sync", () => ({
  ...jest.requireActual("../src/health/sync"),
  phoneHealthSource: () => mockSource,
}));

const title = (name: string) => screen.findByRole("header", { name });
const press = async (name: string) => fireEvent.press(await screen.findByRole("button", { name }));
const choose = (name: RegExp) => fireEvent.press(screen.getByRole("radio", { name }));
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);
const start = (api: ReturnType<typeof rememberingApi>) => render(<App {...appProps(api, true)} />);

async function fillProfile() {
  await screen.findByLabelText("Birth year");
  await type("Birth year", "1998");
  await choose(/^Male$/);
  await type("Height (cm)", "182");
  await type("Weight (kg)", "79");
  await press("Save and continue");
}

/** Android's back button; true when the app handled it (else Android leaves the app). */
function watchBackButton(): () => Promise<boolean> {
  const handlers: Parameters<typeof BackHandler.addEventListener>[1][] = [];
  jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, handler) => {
    handlers.push(handler);
    return { remove: () => void handlers.splice(handlers.indexOf(handler), 1) };
  });
  return async () => {
    let handled = false;
    await act(async () => {
      handled = [...handlers].reverse().some((handler) => handler({} as never));
    });
    return handled;
  };
}

afterEach(async () => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  await AsyncStorage.clear();
  (getLocales as jest.Mock).mockImplementation(() => [{ languageTag: "en-US", languageCode: "en" }]);
});

describe("The guided start on the phone", () => {
  it("leads a new athlete through all steps to Today with the check-in first", async () => {
    const focus = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent");
    const api = rememberingApi(null);
    await start(api);
    expect(await title("About you")).toBeTruthy();
    expect(screen.getByText("Step 1 of 4")).toBeTruthy();
    // The profile is needed, and daily movement has a step of its own.
    expect(screen.queryByRole("button", { name: "Skip this step" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    expect(screen.queryByRole("radio", { name: /^Mostly sitting/ })).toBeNull();
    await fillProfile();

    expect((await title("Your ordinary day")).props.accessibilityHint).toBe("Step 2 of 4");
    expect(focus).toHaveBeenCalledTimes(1);
    expect(api.saveProfile.mock.calls[0]![0]).toMatchObject({ setup_open: true });
    expect(api.saveProfile.mock.calls[0]![0]).not.toHaveProperty("daily_movement");
    await choose(/^On your feet most of the day/);
    await press("Save and continue");

    await title("Your main goal");
    expect(focus).toHaveBeenCalledTimes(2);
    expect(api.saveProfile.mock.calls[1]![0]).toMatchObject({
      daily_movement: "mostly_on_feet",
      setup_open: true,
      weight_kg: 79,
    });
    expect(screen.queryByRole("switch", { name: /main goal/ })).toBeNull();
    await choose(/^Strength$/);
    await press("Save and continue"); // the title may stay empty

    await title("Connect your health app");
    expect(api.createGoal).toHaveBeenCalledWith({ goal_type: "strength", title: "Strength", priority: "primary" });
    expect(await screen.findByRole("button", { name: "Connect Apple Health" })).toBeTruthy();
    await press("Go to Today");

    expect(await title("First: how are you today?")).toBeTruthy();
    expect(screen.getByRole("header", { name: "Today" })).toBeTruthy();
    expect(api.saveProfile.mock.calls.at(-1)![0]).toMatchObject({ setup_open: false, daily_movement: "mostly_on_feet" });
    await waitFor(() => expect(focus).toHaveBeenCalledTimes(4)); // Today's heading
    await press("Start the check-in");
    expect(focus).toHaveBeenCalledTimes(5); // the check-in's
  });

  it("no longer puts the check-in first once it is saved", async () => {
    const api = rememberingApi({ setup_open: true, daily_movement: "mostly_sitting" }, [goal()]);
    await start(api);
    await press("Go to Today");
    await title("First: how are you today?");
    api.getTodayCheckin.mockResolvedValue(checkin("2026-11-19", { sleep_quality: 4, soreness: 4, mood: 4 }));
    for (const question of await screen.findAllByRole("radio", { name: /4 of 5$/ })) await fireEvent.press(question);
    await press("Save check-in");
    await waitFor(() => expect(screen.queryByRole("header", { name: "First: how are you today?" })).toBeNull());
  });

  it("skips every step the server does not need and saves nothing for them", async () => {
    const api = rememberingApi(null);
    await start(api);
    await fillProfile();
    await title("Your ordinary day");
    await press("Skip this step");
    await title("Your main goal");
    await press("Skip this step");
    await title("Connect your health app");
    expect(api.saveProfile).toHaveBeenCalledTimes(1);
    await press("Go to Today");
    await title("First: how are you today?");
    expect(api.createGoal).not.toHaveBeenCalled();
    expect(mockSource.connect).not.toHaveBeenCalled();
    expect(api.saveProfile.mock.calls.at(-1)![0].daily_movement).toBeUndefined();
  });

  it("goes back without losing what was typed or chosen, also with Android's back button", async () => {
    const back = watchBackButton();
    await start(rememberingApi(null));
    await screen.findByLabelText("Birth year");
    expect(await back()).toBe(false); // the first step: Android leaves the app
    await fillProfile();
    await title("Your ordinary day");
    await choose(/^Physical work/);
    await press("Skip this step");
    await title("Your main goal");
    await type("Title – optional", "Get stronger");
    expect(await back()).toBe(true);
    await title("Your ordinary day");
    expect(screen.getByRole("radio", { name: /^Physical work/, checked: true })).toBeTruthy();
    await press("Back");
    await title("About you");
    expect(screen.getByLabelText("Weight (kg)").props.value).toBe("79");
    await press("Save and continue");
    await title("Your ordinary day");
    await press("Skip this step");
    await title("Your main goal");
    expect(screen.getByLabelText("Title – optional").props.value).toBe("Get stronger");
  });

  it("leaves Android's back button to the tab that is shown", async () => {
    const back = watchBackButton();
    await start(rememberingApi({ setup_open: true }));
    await title("Your ordinary day");
    await fireEvent.press(screen.getByRole("tab", { name: "Food" }));
    expect(await back()).toBe(false);
    await fireEvent.press(screen.getByRole("tab", { name: "Today" }));
    expect(await title("Your ordinary day")).toBeTruthy();
  });

  it("does not create a second goal after going back", async () => {
    const api = rememberingApi({ setup_open: true, daily_movement: "physical_work" });
    await start(api);
    await title("Your main goal");
    await press("Save and continue");
    await title("Connect your health app");
    await press("Back");
    expect(await screen.findByText(/^Your main goal: General fitness\./)).toBeTruthy();
    await press("Continue");
    await title("Connect your health app");
    expect(api.createGoal).toHaveBeenCalledTimes(1);
  });

  it("checks a target weight against the weight just saved", async () => {
    const api = rememberingApi(null);
    await start(api);
    await fillProfile();
    await title("Your ordinary day");
    await press("Skip this step");
    await title("Your main goal");
    await choose(/^Lose weight$/);
    await type("Target weight (kg)", "85");
    await press("Save and continue");
    expect(screen.getByRole("alert")).toHaveTextContent(/below your current weight/);
    expect(api.createGoal).not.toHaveBeenCalled();
  });

  it.each([
    ["the ordinary day", {}, [], "Your ordinary day"],
    ["the goal", { daily_movement: "mostly_sitting" as const }, [], "Your main goal"],
    ["the goal, with another goal only", { daily_movement: "mostly_sitting" as const }, [goal({ priority: "secondary" })], "Your main goal"],
    ["the connection", { daily_movement: "mostly_sitting" as const }, [goal()], "Connect your health app"],
  ])("goes on at %s when that is the first open step, also when begun on the web", async (_, saved, goals, name) => {
    await start(rememberingApi({ ...saved, setup_open: true }, goals));
    expect(await title(name)).toBeTruthy();
  });

  it("needs a choice to save the ordinary day", async () => {
    const api = rememberingApi({ setup_open: true });
    await start(api);
    await title("Your ordinary day");
    await press("Save and continue");
    expect(screen.getByRole("alert")).toHaveTextContent("Choose what fits best, or skip this step.");
    expect(api.saveProfile).not.toHaveBeenCalled();
  });

  it("stays on the step and says so when saving fails", async () => {
    const api = rememberingApi({ setup_open: true, daily_movement: "mostly_sitting" }, [goal()]);
    await start(api);
    await title("Connect your health app");
    api.saveProfile.mockRejectedValueOnce(new Error("Server unavailable"));
    await press("Go to Today");
    expect(await screen.findByRole("alert")).toHaveTextContent("Server unavailable");
    await press("Go to Today");
    expect(await title("First: how are you today?")).toBeTruthy();
  });

  it("keeps a language and a weight saved elsewhere meanwhile", async () => {
    const api = rememberingApi(null);
    await start(api);
    await fillProfile();
    await title("Your ordinary day");
    await api.saveProfile({ ...(await api.getProfile())!, locale: "mk", weight_kg: 78.4 }); // a scale, the web
    await press("Back");
    await press("Save and continue");
    await title("Your ordinary day");
    expect(api.saveProfile.mock.calls.at(-1)![0]).toMatchObject({ locale: "mk", weight_kg: 78.4 });
    await press("Back");
    expect(screen.getByLabelText("Weight (kg)").props.value).toBe("78.4");
    await type("Weight (kg)", "80");
    await press("Save and continue");
    await title("Your ordinary day");
    expect(api.saveProfile.mock.calls.at(-1)![0]).toMatchObject({ weight_kg: 80 });
  });

  it("does not open again when it was finished on the web meanwhile", async () => {
    const api = rememberingApi(null);
    await start(api);
    await screen.findByLabelText("Birth year");
    await api.saveProfile(profile({ setup_open: false }));
    await fillProfile();
    expect(await screen.findByRole("button", { name: "Edit profile" })).toBeTruthy();
    expect(api.saveProfile.mock.calls.at(-1)![0]).not.toHaveProperty("setup_open");
    expect((await api.getProfile())?.setup_open).toBe(false);
  });

  it("knows a goal saved on the web when the app comes back", async () => {
    const comeBack = watchForeground();
    const goals = [] as ReturnType<typeof goal>[];
    await start(rememberingApi({ setup_open: true, daily_movement: "mostly_sitting" }, goals));
    await title("Your main goal");
    goals.push(goal());
    await comeBack();
    expect(await screen.findByText(/^Your main goal: Zurich Marathon\./)).toBeTruthy();
    expect(screen.queryByLabelText("Title – optional")).toBeNull();
  });

  it("stays where the athlete went when a slow save answers late", async () => {
    const back = watchBackButton();
    const api = rememberingApi({ setup_open: true });
    await start(api);
    await title("Your ordinary day");
    let answer!: () => void;
    api.saveProfile.mockImplementationOnce(
      (p) => new Promise((resolve) => (answer = () => resolve({ ...profile(), ...p }))),
    );
    await choose(/^Mostly sitting/);
    await press("Save and continue");
    await waitFor(() => expect(answer).toBeDefined());
    await back();
    await title("About you");
    await act(async () => answer());
    expect(screen.getByRole("header", { name: "About you" })).toBeTruthy();
  });

  it("is not reopened by an older answer that arrives after the end", async () => {
    const comeBack = watchForeground();
    const api = rememberingApi({ setup_open: true, daily_movement: "mostly_sitting" }, [goal()]);
    await start(api);
    await title("Connect your health app");
    let late!: () => void;
    const before = await api.getProfile();
    api.getProfile.mockImplementationOnce(() => new Promise((resolve) => (late = () => resolve(before))));
    await comeBack();
    await press("Go to Today");
    await title("First: how are you today?");
    await act(async () => late());
    expect(screen.getByRole("header", { name: "Today" })).toBeTruthy();
  });

  it("offers sleep and recovery as a choice of its own after connecting, never switched on", async () => {
    const api = rememberingApi({ setup_open: true, daily_movement: "mostly_sitting" }, [goal()]);
    await start(api);
    await press("Connect Apple Health");
    const recovery = await screen.findByRole("switch", { name: "Sleep and recovery" });
    expect(recovery.props.value).toBe(false);
    expect(mockSource.connectRecovery).not.toHaveBeenCalled();
    await fireEvent(recovery, "valueChange", true);
    await waitFor(() => expect(mockSource.connectRecovery).toHaveBeenCalledTimes(1));
  });

  it("keeps settings and logging out in reach, and what was typed", async () => {
    await start(rememberingApi(null));
    await screen.findByLabelText("Birth year");
    await type("Birth year", "1998");
    await press("Settings");
    await title("Security");
    await press("Back");
    expect(await title("About you")).toBeTruthy();
    expect(screen.getByLabelText("Birth year").props.value).toBe("1998");
    await press("Log out");
    expect(await screen.findByRole("button", { name: "Log in" })).toBeTruthy();
  });

  it("never sends an existing athlete into it, whatever is missing", async () => {
    await start(rememberingApi({})); // no daily movement, no goal
    expect(await screen.findByRole("button", { name: "Edit profile" })).toBeTruthy();
    expect(screen.queryByText(/^Step/)).toBeNull();
    expect(screen.queryByRole("header", { name: "First: how are you today?" })).toBeNull();
  });

  it("does not take a failed load for a new athlete", async () => {
    const api = rememberingApi(null);
    api.getProfile.mockRejectedValue(new Error("Server unavailable"));
    await start(api);
    expect(await screen.findByText("Server unavailable")).toBeTruthy();
    expect(screen.getByRole("header", { name: "Today" })).toBeTruthy();
    expect(screen.queryByRole("header", { name: "About you" })).toBeNull();
  });

  it("stores nothing about the athlete on the phone", async () => {
    await start(rememberingApi(null));
    await fillProfile();
    await title("Your ordinary day");
    expect(await AsyncStorage.getAllKeys()).toEqual([]);
  });

  it("is in Macedonian with the web's words", async () => {
    (getLocales as jest.Mock).mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
    await start(rememberingApi({ setup_open: true }));
    expect(await title("Твојот обичен ден")).toBeTruthy();
    expect(screen.getByText("Чекор 2 од 4")).toBeTruthy();
    expect(screen.getByRole("radio", { name: /^Поголемиот дел од денот на нозе\. На пример продавница/ })).toBeTruthy();
    await press("Прескокни го чекорот");
    await title("Твојата главна цел");
    await press("Прескокни го чекорот");
    await title("Поврзи ја здравствената апликација");
    await press("Оди на Денес");
    expect(await title("Прво: како си денес?")).toBeTruthy();
  });
});
