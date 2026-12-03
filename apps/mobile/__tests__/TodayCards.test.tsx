import { fireEvent, render, screen, within } from "@testing-library/react-native";

import App from "../App";
import { appProps, checkin, fakeApi, profile, trainingLoad, weight, workout } from "../test/fakeApi";

const { pickPhoto } = jest.requireMock("../src/lib/photos");

const TODAY = { day: "2026-11-19", load: 180, fitness: 30, fatigue: 40, form: -10 };

async function quickActions(api: ReturnType<typeof fakeApi>) {
  await render(<App {...appProps(api, true)} />);
  return screen.findByLabelText("Quick actions");
}

describe("Today: quick actions", () => {
  it("offers check-in and weight until they are done today", async () => {
    const group = await quickActions(fakeApi({ getProfile: jest.fn().mockResolvedValue(profile()) }));
    for (const name of ["Check in", "Meal photo", "Search food", "Scan barcode", "Log weight", "Ask your coach"]) {
      expect(await within(group).findByRole("button", { name })).toBeTruthy();
    }
  });

  it("leaves out check-in and weight once done on the server's today", async () => {
    const api = fakeApi({
      getTodayCheckin: jest.fn().mockResolvedValue(checkin("2026-11-19", { sleep_quality: 4, soreness: 4, mood: 4 })),
      listWeights: jest.fn().mockResolvedValue({ weights: [weight(77.6)], trend: [] }),
      getTrainingLoad: jest.fn().mockResolvedValue(trainingLoad([TODAY])),
    });
    const group = await quickActions(api);
    await screen.findByText(/Readiness 81\/100/);
    await screen.findByText("No workout today yet. Workouts synced from your health app show up here.");
    expect(within(group).queryByRole("button", { name: "Check in" })).toBeNull();
    expect(within(group).queryByRole("button", { name: "Log weight" })).toBeNull();
    expect(within(group).getByRole("button", { name: "Meal photo" })).toBeTruthy();
  });

  it("opens the barcode scanner on the Food tab", async () => {
    const group = await quickActions(fakeApi());
    await fireEvent.press(within(group).getByRole("button", { name: "Scan barcode" }));
    expect(screen.getByRole("tab", { name: "Food", selected: true })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Fake camera" })).toBeTruthy();
  });

  it("opens the food search with the keyboard", async () => {
    const group = await quickActions(fakeApi());
    await fireEvent.press(within(group).getByRole("button", { name: "Search food" }));
    expect(screen.getByRole("tab", { name: "Food", selected: true })).toBeTruthy();
    expect((await screen.findByPlaceholderText("e.g. oat flakes")).props.autoFocus).toBe(true);
  });

  it("takes a meal photo with the camera and uploads it", async () => {
    const api = fakeApi();
    const group = await quickActions(api);
    pickPhoto.mockClear();
    await fireEvent.press(within(group).getByRole("button", { name: "Meal photo" }));
    expect(screen.getByRole("tab", { name: "Food", selected: true })).toBeTruthy();
    await screen.findByText("Meal photos");
    expect(pickPhoto).toHaveBeenCalledTimes(1);
    expect(pickPhoto).toHaveBeenCalledWith("camera");
    expect(api.uploadPhoto).toHaveBeenCalledWith("meal", expect.any(Blob));
  });
});

describe("Today: today's training", () => {
  it("lists only today's workouts and this week's ramp check", async () => {
    const api = fakeApi({
      getTrainingLoad: jest.fn().mockResolvedValue({
        ...trainingLoad([TODAY]),
        ramp: { last_week_load: 1000, this_week_load: 1600, max_allowed_load: 1300, verdict: "too_steep" },
      }),
      listWorkouts: jest.fn().mockResolvedValue([
        workout({ id: "a", activity: "cycling", duration_min: 45.4, load: 180.2 }),
        workout({ id: "b", activity: "yoga", duration_min: 30, load: 0 }),
        workout({ id: "c", day: "2026-11-18" }),
      ]),
    });
    await render(<App {...appProps(api, true)} />);
    const list = await screen.findByLabelText("Workouts today");
    expect(within(list).getByText("Cycling · 45 min · load 180")).toBeTruthy();
    expect(within(list).getByText("Yoga · 30 min")).toBeTruthy();
    expect(within(list).queryByText(/Running/)).toBeNull();
    expect(screen.getByText(/rising faster than is safe \(up to 1300\)/)).toBeTruthy();
    expect(api.getTrainingLoad).toHaveBeenCalledWith(7);
  });

  it("shows an error when the training cannot be loaded", async () => {
    const api = fakeApi({ getTrainingLoad: jest.fn().mockRejectedValue(new Error("Server unavailable")) });
    await render(<App {...appProps(api, true)} />);
    expect(await screen.findByText("Server unavailable")).toBeTruthy();
  });
});
