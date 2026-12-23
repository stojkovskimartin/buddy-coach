import type { NutritionTargets } from "@buddy/api-client";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import AsyncStorage from "@react-native-async-storage/async-storage";
import { getLocales } from "expo-localization";
import { Alert } from "react-native";

import App from "../App";
import { appProps, fakeApi, goal, profile } from "../test/fakeApi";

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
    expect(await screen.findByText("Set up your profile")).toBeTruthy();
    expect(screen.queryByText("Today's food targets")).toBeNull();
    expect(api.getTodayTargets).not.toHaveBeenCalled();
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

  it("shows the error when loading fails, and can try again", async () => {
    const getTodayTargets = jest.fn().mockRejectedValueOnce(new Error("Network error")).mockResolvedValueOnce(TARGETS);
    await render(<App {...appProps(fakeApi({ getTodayTargets }), true)} />);
    expect(await screen.findByText("Network error")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/3,120/)).toBeTruthy();
  });
});
