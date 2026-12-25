import type { CheckinIn, NutritionTargets } from "@buddy/api-client";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import AsyncStorage from "@react-native-async-storage/async-storage";
import { getLocales } from "expo-localization";
import { Alert } from "react-native";

import App from "../App";
import { appProps, checkin, fakeApi, goal, profile, trainingLoad } from "../test/fakeApi";
import { setPhoneDate, watchForeground } from "../test/foreground";

const TARGETS: NutritionTargets = {
  day: "2026-11-19",
  goal: "gain",
  kcal: 3120,
  protein_g: 158,
  carbs_g: 410,
  fat_g: 90,
  maintenance_kcal: 2900,
  floor_applied: false,
  training_kcal_estimated: true,
  reasons: [{ code: "training_planned", kcal: 222, minutes: 43 }],
};

afterEach(async () => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  await AsyncStorage.clear();
  (getLocales as jest.Mock).mockImplementation(() => [{ languageTag: "en-US", languageCode: "en" }]);
});

describe("TargetsCard", () => {
  it("shows calories, macros and why", async () => {
    await render(<App {...appProps(fakeApi({ getTodayTargets: jest.fn().mockResolvedValue(TARGETS) }), true)} />);
    expect(await screen.findByText("Today's food targets")).toBeTruthy();
    expect(await screen.findByText(/3,120/)).toBeTruthy();
    expect(screen.getByText("Gaining weight")).toBeTruthy();
    expect(screen.getByLabelText("Protein 158 grams")).toBeTruthy();
    expect(screen.getByLabelText("Carbs 410 grams")).toBeTruthy();
    expect(screen.getByLabelText("Fat 90 grams")).toBeTruthy();
    expect(screen.getByText(/about 222 kcal for it, estimated from your available time/)).toBeTruthy();
  });

  it("gives the reasons in Macedonian", async () => {
    (getLocales as jest.Mock).mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
    const targets = { ...TARGETS, reasons: [{ code: "training_logged" as const, kcal: 516, minutes: 60 }] };
    await render(<App {...appProps(fakeApi({ getTodayTargets: jest.fn().mockResolvedValue(targets) }), true)} />);
    expect(await screen.findByText(/околу 516 ккал за 60 мин тренинг внесен денес/)).toBeTruthy();
  });

  it("is hidden until there is a profile", async () => {
    const api = fakeApi({ getProfile: jest.fn().mockResolvedValue(null) });
    await render(<App {...appProps(api, true)} />);
    expect(await screen.findByRole("header", { name: "About you" })).toBeTruthy();
    expect(screen.queryByText("Today's food targets")).toBeNull();
    expect(api.getTodayTargets).not.toHaveBeenCalled();
  });

  it("leads to daily movement until that is answered", async () => {
    const reasons = (code: "movement_assumed" | "movement_mostly_sitting") => ({ ...TARGETS, reasons: [{ code }] });
    const api = fakeApi({
      getProfile: jest.fn().mockResolvedValue(profile()),
      getTodayTargets: jest.fn().mockResolvedValue(reasons("movement_assumed")),
    });
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Say how much you move on an ordinary day" }));
    await fireEvent.press(screen.getByRole("radio", { name: /^Mostly sitting/ }));
    api.getTodayTargets.mockResolvedValue(reasons("movement_mostly_sitting"));
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/ordinary day outside training: mostly sitting\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /ordinary day/ })).toBeNull();
  });

  describe("after a change on the same screen", () => {
    const withProfile = (overrides: Parameters<typeof fakeApi>[0] = {}) =>
      fakeApi({ getProfile: jest.fn().mockResolvedValue(profile()), ...overrides });

    it("follows a weight, and ignores an older answer that arrives late", async () => {
      let late: (targets: NutritionTargets) => void = () => undefined;
      const getTodayTargets = jest
        .fn()
        .mockImplementationOnce(() => new Promise((resolve) => (late = resolve)))
        .mockResolvedValue({ ...TARGETS, kcal: 3050 });
      await render(<App {...appProps(withProfile({ getTodayTargets }), true)} />);
      await fireEvent.changeText(await screen.findByLabelText("Weight now (kg)"), "77,6");
      await fireEvent.press(screen.getByRole("button", { name: "Save weight" }));
      expect(await screen.findByText(/3,050/)).toBeTruthy();
      await act(async () => late(TARGETS));
      expect(screen.queryByText(/3,120/)).toBeNull();
      expect(getTodayTargets).toHaveBeenCalledTimes(2);
    });

    it("opens the profile form with the new weight, and never saves an older one back", async () => {
      const getProfile = jest
        .fn()
        .mockResolvedValueOnce(profile())
        .mockResolvedValue(profile({ weight_kg: 77.6 }));
      const api = withProfile({ getProfile });
      await render(<App {...appProps(api, true)} />);
      await fireEvent.changeText(await screen.findByLabelText("Weight now (kg)"), "77,6");
      await fireEvent.press(screen.getByRole("button", { name: "Save weight" }));
      await waitFor(() => expect(getProfile).toHaveBeenCalledTimes(2));
      await fireEvent.press(screen.getByRole("button", { name: "Edit profile" }));
      expect(screen.getByLabelText("Weight (kg)").props.value).toBe("77.6");
      await fireEvent.changeText(screen.getByLabelText("Height (cm)"), "183");
      await fireEvent.press(screen.getByRole("button", { name: "Save" }));
      // Only the height: a scale may have synced a newer weight while the form was open.
      await waitFor(() => expect(api.updateProfile).toHaveBeenCalledWith({ height_cm: 183 }));
    });

    it("keeps the new weight when the profile arrives while the form is open", async () => {
      let late: (p: unknown) => void = () => undefined;
      const getProfile = jest
        .fn()
        .mockResolvedValueOnce(profile())
        .mockImplementationOnce(() => new Promise((resolve) => (late = resolve)))
        .mockResolvedValue(profile({ weight_kg: 77.6 }));
      const api = withProfile({ getProfile });
      await render(<App {...appProps(api, true)} />);
      await fireEvent.changeText(await screen.findByLabelText("Weight now (kg)"), "77,6");
      await fireEvent.press(screen.getByRole("button", { name: "Save weight" }));
      await waitFor(() => expect(getProfile).toHaveBeenCalledTimes(2));
      await fireEvent.press(screen.getByRole("button", { name: "Edit profile" }));
      expect(screen.getByLabelText("Weight (kg)").props.value).toBe("79.5"); // still the old one
      await act(async () => late(profile({ weight_kg: 77.6 })));
      await fireEvent.press(screen.getByRole("button", { name: "Save" }));
      expect(await screen.findByRole("button", { name: "Edit profile" })).toBeTruthy();
      expect(api.updateProfile).not.toHaveBeenCalled(); // nothing was touched
      expect(api.saveProfile).not.toHaveBeenCalled();
    });

    it("saves the weight typed in the profile form as it is", async () => {
      const api = withProfile();
      await render(<App {...appProps(api, true)} />);
      await fireEvent.press(await screen.findByRole("button", { name: "Edit profile" }));
      await fireEvent.changeText(screen.getByLabelText("Weight (kg)"), "76");
      await fireEvent.press(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(api.updateProfile).toHaveBeenCalledWith({ weight_kg: 76 }));
    });

    it("stays when the weight was refused", async () => {
      const api = withProfile({
        getTodayTargets: jest.fn().mockResolvedValue(TARGETS),
        logWeight: jest.fn().mockRejectedValue(new Error("Refused.")),
      });
      await render(<App {...appProps(api, true)} />);
      await fireEvent.changeText(await screen.findByLabelText("Weight now (kg)"), "77,6");
      await fireEvent.press(screen.getByRole("button", { name: "Save weight" }));
      expect(await screen.findByText("Refused.")).toBeTruthy();
      expect(api.getTodayTargets).toHaveBeenCalledTimes(1);
    });

    it("follows a goal that is achieved", async () => {
      const alert = jest.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => buttons?.[1]?.onPress?.());
      const api = withProfile({
        getTodayTargets: jest.fn().mockResolvedValue(TARGETS),
        listGoals: jest.fn().mockResolvedValue([goal()]),
      });
      await render(<App {...appProps(api, true)} />);
      await fireEvent.press(await screen.findByRole("button", { name: /^Mark Zurich Marathon/ }));
      await waitFor(() => expect(api.getTodayTargets).toHaveBeenCalledTimes(2));
      expect(api.updateGoalStatus).toHaveBeenCalledWith("g1", "achieved");
      alert.mockRestore();
    });
  });

  it("never shows yesterday's targets as today's when the morning's load fails", async () => {
    setPhoneDate(new Date(2026, 10, 19, 21, 0));
    const back = watchForeground();
    const getTodayTargets = jest.fn().mockResolvedValueOnce(TARGETS).mockRejectedValue(new Error("offline"));
    await render(<App {...appProps(fakeApi({ getTodayTargets }), true)} />);
    expect(await screen.findByText(/3,120/)).toBeTruthy();
    await back(); // the same evening: a failed refresh keeps them
    expect(screen.getByText(/3,120/)).toBeTruthy();
    jest.setSystemTime(new Date(2026, 10, 20, 7, 30));
    await back();
    expect(screen.queryByText(/3,120/)).toBeNull();
    expect(screen.getByText("offline")).toBeTruthy();
    getTodayTargets.mockResolvedValue({ ...TARGETS, kcal: 2900 });
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/2,900/)).toBeTruthy();
  });

  it.each([
    ["Zurich", -60, "Pacific/Auckland", "2026-11-19T10:50:00Z", "2026-11-19T11:05:00Z"],
    ["Auckland", -780, "Europe/Zurich", "2026-11-19T22:50:00Z", "2026-11-19T23:05:00Z"],
  ])("are yesterday's from the profile's midnight on, on a phone in %s", async (_, offset, timezone, before, after) => {
    jest.spyOn(Date.prototype, "getTimezoneOffset").mockReturnValue(offset);
    setPhoneDate(new Date(before));
    const back = watchForeground();
    const getTodayTargets = jest.fn().mockResolvedValueOnce(TARGETS).mockRejectedValue(new Error("offline"));
    const saveCheckin = jest.fn(async (day: string, c: CheckinIn) => checkin(day, c));
    const api = fakeApi({
      getTodayTargets,
      saveCheckin,
      getProfile: jest.fn(async () => profile({ timezone })),
      getTrainingLoad: jest.fn(async () => trainingLoad([{ day: "2026-11-19", load: 0, fitness: 0, fatigue: 0, form: 0 }])),
    });
    await render(<App {...appProps(api, true)} />);
    expect(await screen.findByText(/3,120/)).toBeTruthy();
    await screen.findByText("No training load this week yet."); // the server's day is known
    const answers = screen.getAllByRole("radio", { name: / 4 of 5/ });
    await fireEvent.press(answers[0]!);
    jest.setSystemTime(new Date(after));
    await back();
    expect(screen.queryByText(/3,120/)).toBeNull();
    // A check-in begun before it stays that day's.
    for (const answer of answers.slice(1)) await fireEvent.press(answer);
    expect(screen.getByText("These answers are for 19 Nov 2026, the day you began.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Save check-in" }));
    expect(saveCheckin).toHaveBeenCalledWith("2026-11-19", expect.objectContaining({ mood: 4 }));
  });

  it("shows the error when loading fails, and can try again", async () => {
    const getTodayTargets = jest.fn().mockRejectedValueOnce(new Error("Network error")).mockResolvedValueOnce(TARGETS);
    await render(<App {...appProps(fakeApi({ getTodayTargets }), true)} />);
    expect(await screen.findByText("Network error")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/3,120/)).toBeTruthy();
  });
});
