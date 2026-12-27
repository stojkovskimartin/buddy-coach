import { setAthleteZone } from "@buddy/shared";
import { fireEvent, render, screen } from "@testing-library/react-native";

import App from "../App";
import { watchForeground } from "../test/foreground";
import { appProps, checkin, fakeApi, profile, trainingLoad, weight } from "../test/fakeApi";

async function openProgress(api: ReturnType<typeof fakeApi>) {
  await render(<App {...appProps(api, true)} />);
  await fireEvent.press(await screen.findByRole("tab", { name: "Progress" }));
}

describe("ProgressScreen", () => {
  it("shows weight, food, training and readiness with charts described in words", async () => {
    const api = fakeApi({
      listWeights: jest.fn().mockResolvedValue({
        weights: [weight(78.0, { day: "2026-11-19" }), weight(79.2, { id: "w0", day: "2026-11-01" })],
        trend: [
          { day: "2026-11-01", weight_kg: 79.2 },
          { day: "2026-11-19", weight_kg: 78.0 },
        ],
      }),
      listDailyTotals: jest.fn().mockResolvedValue([
        { day: "2026-11-18", kcal: 2400, protein_g: 140, carbs_g: 280, fat_g: 70 },
      ]),
      getTrainingLoad: jest.fn().mockResolvedValue(
        trainingLoad([{ day: "2026-11-19", load: 300, fitness: 42, fatigue: 55, form: -13 }]),
      ),
      listCheckins: jest
        .fn()
        .mockResolvedValue([checkin("2026-11-19", { sleep_quality: 4, soreness: 2, mood: 4 })]),
    });
    await openProgress(api);

    expect(await screen.findByText("−1.2 kg since 1 Nov")).toBeTruthy();
    expect(screen.getByLabelText("Weight over 28 days, 7-day trend and measurements")).toBeTruthy();
    expect(screen.getByText("1 day logged · on average 2,400 kcal and 140 g protein")).toBeTruthy();
    expect(screen.getByText("Fitness 42 · fatigue 55 · form −13")).toBeTruthy();
    expect(screen.getByText("1 check-in · on average 81 of 100")).toBeTruthy();
  });

  it("loads only when shown, and loads a longer period on request", async () => {
    const api = fakeApi();
    await render(<App {...appProps(api, true)} />);
    await screen.findByRole("tab", { name: "Progress" });
    await screen.findByText("No training load this week yet."); // Today's training card has loaded
    expect(api.getTrainingLoad.mock.calls).toEqual([[7]]); // Today's week only; Progress waits

    await fireEvent.press(screen.getByRole("tab", { name: "Progress" }));
    expect(await screen.findByText("No weights in this period yet.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: "1 year" }));

    expect(api.getTrainingLoad).toHaveBeenLastCalledWith(365);
    expect(await screen.findByText("No workouts in this period yet.")).toBeTruthy();
  });

  it("reloads each time the tab is shown again", async () => {
    const api = fakeApi();
    await openProgress(api);
    await screen.findByText("No weights in this period yet.");
    await fireEvent.press(screen.getByRole("tab", { name: "Food" }));
    await fireEvent.press(screen.getByRole("tab", { name: "Progress" }));
    expect(api.getTrainingLoad.mock.calls.filter(([days]) => days === 28)).toHaveLength(2);
  });

  it("reloads when the app comes back, only while it is shown", async () => {
    const back = watchForeground();
    const api = fakeApi();
    await openProgress(api);
    await screen.findByText("No weights in this period yet.");
    const loads = () => api.getTrainingLoad.mock.calls.filter(([days]) => days === 28).length;
    await back();
    expect(loads()).toBe(2);
    await fireEvent.press(screen.getByRole("tab", { name: "Food" }));
    await back();
    expect(loads()).toBe(2);
  });

  it("never shows an older period's answer after a newer one", async () => {
    let answerFirst: (value: unknown) => void = () => undefined;
    const api = fakeApi({
      listDailyTotals: jest
        .fn()
        .mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
        .mockResolvedValue([{ day: "2026-11-18", kcal: 2000, protein_g: 100, carbs_g: 200, fat_g: 60 }]),
    });
    await openProgress(api);
    await fireEvent.press(screen.getByRole("radio", { name: "1 year" }));
    expect(await screen.findByText(/on average 2,000 kcal/)).toBeTruthy();

    answerFirst([{ day: "2026-11-18", kcal: 3000, protein_g: 100, carbs_g: 200, fat_g: 60 }]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByText(/on average 3000 kcal/)).toBeNull();
  });

  it("ends the period on the profile's day, not the device's", async () => {
    jest.useFakeTimers({ now: new Date("2026-11-19T12:00:00Z") });
    try {
      const api = fakeApi({
        getProfile: jest.fn().mockResolvedValue(profile({ timezone: "Pacific/Auckland" })),
      });
      await openProgress(api);
      await screen.findByText("No weights in this period yet.");
      // 2026-11-19T12:00:00Z is 2026-11-20 in Auckland (UTC+13), still 2026-11-19 in UTC and Zurich.
      expect(api.listWeights).toHaveBeenCalledWith({ from: "2026-10-24", to: "2026-11-20" });
      expect(api.listDailyTotals).toHaveBeenCalledWith({ from: "2026-10-24", to: "2026-11-20" });
      expect(api.listCheckins).toHaveBeenCalledWith({ from: "2026-10-24", to: "2026-11-20" });
    } finally {
      setAthleteZone(null);
      jest.useRealTimers();
    }
  });

  it("shows consistency runs, training load day count, and the 92-day check-in cap", async () => {
    jest.useFakeTimers({ now: new Date("2026-11-19T12:00:00Z") });
    try {
      const api = fakeApi({
        listCheckins: jest.fn().mockResolvedValue([
          checkin("2026-11-19", { sleep_quality: 4, soreness: 3, mood: 4 }),
          checkin("2026-11-18", { sleep_quality: 4, soreness: 3, mood: 4 }),
          checkin("2026-11-17", { sleep_quality: 4, soreness: 3, mood: 4 }),
        ]),
        listDailyTotals: jest.fn().mockResolvedValue([
          { day: "2026-11-18", kcal: 2300, protein_g: 130, carbs_g: 260, fat_g: 65 },
        ]),
        getTrainingLoad: jest.fn().mockResolvedValue(
          trainingLoad([
            { day: "2026-11-18", load: 0, fitness: 40, fatigue: 35, form: 5 },
            { day: "2026-11-19", load: 250, fitness: 42, fatigue: 50, form: -8 },
          ]),
        ),
      });
      await openProgress(api);

      expect(await screen.findByText("Consistency & milestones")).toBeTruthy();
      expect(screen.getByText(/3 days in a row · best in this period: 3 days · 3 days reached · next: 7 days/)).toBeTruthy();
      expect(screen.getByText(/1 day in a row · best in this period: 1 day · next: 3 days/)).toBeTruthy();
      expect(screen.getByText(/1 of 28 days with training load/)).toBeTruthy();

      await fireEvent.press(screen.getByRole("radio", { name: "1 year" }));
      expect(await screen.findByText(/^Check-ins:.*\(last 92 days\)/)).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it("shows weekly review on 4 weeks and adds Last 30 days on 1 year", async () => {
    jest.useFakeTimers({ now: new Date("2026-11-19T12:00:00Z") });
    try {
      const api = fakeApi({
        getTrainingLoad: jest.fn().mockResolvedValue(
          trainingLoad([{ day: "2026-11-19", load: 200, fitness: 42, fatigue: 50, form: -8 }]),
        ),
        listDailyTotals: jest.fn().mockResolvedValue([
          { day: "2026-11-18", kcal: 2400, protein_g: 140, carbs_g: 280, fat_g: 70 },
        ]),
      });
      await openProgress(api);

      expect(await screen.findByText("Weekly review")).toBeTruthy();
      expect(screen.getByText(/^Last 7 days:/)).toBeTruthy();
      expect(screen.getByText(/^Previous 7 days:/)).toBeTruthy();
      expect(screen.queryByText(/^Last 30 days:/)).toBeNull();

      await fireEvent.press(screen.getByRole("radio", { name: "1 year" }));
      expect(await screen.findByText("Weekly & monthly review")).toBeTruthy();
      expect(screen.getByText(/^Last 30 days:/)).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });
});
