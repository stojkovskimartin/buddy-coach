import { fireEvent, render, screen } from "@testing-library/react-native";

import App from "../App";
import type { HealthSource } from "../src/health/types";
import { appProps, fakeApi, trainingLoad, workout } from "../test/fakeApi";

// The phone's health store, replaced by one with a single new workout.
const mockSource: HealthSource = {
  platform: "apple_health",
  availability: async () => "available",
  connect: jest.fn().mockResolvedValue(true),
  readSince: jest.fn().mockResolvedValue({
    workouts: [{ external_id: "1", activity: "running", started_at: "2026-11-19T06:30:00.000Z", duration_min: 50 }],
    nextCursor: "anchor",
  }),
  readWeightsSince: jest.fn().mockResolvedValue({ weights: [], nextCursor: null }),
  needsWeightAccess: jest.fn().mockResolvedValue(false),
  connectRecovery: jest.fn().mockResolvedValue(true),
  readRecoverySince: jest.fn().mockResolvedValue({ asleep: [], hrv: [], resting: [] }),
  allowBackground: jest.fn(async () => true),
  canReadInBackground: jest.fn(async () => true),
  watch: jest.fn(async () => undefined),
  unwatch: jest.fn(async () => undefined),
};
jest.mock("../src/health/sync", () => ({
  ...jest.requireActual("../src/health/sync"),
  phoneHealthSource: () => mockSource,
}));

it("refreshes today's training after a sync that brought only workouts", async () => {
  const api = fakeApi({
    getTrainingLoad: jest.fn().mockResolvedValue(trainingLoad([{ day: "2026-11-19", load: 0, fitness: 0, fatigue: 0, form: 0 }])),
    listWorkouts: jest.fn().mockResolvedValueOnce([]).mockResolvedValue([workout()]),
    importWorkouts: jest.fn().mockResolvedValue({ created: 1, updated: 0 }),
  });
  await render(<App {...appProps(api, true)} />);
  expect(await screen.findByText(/^No workout today yet\./)).toBeTruthy();

  await fireEvent.press(await screen.findByRole("button", { name: "Connect Apple Health" }));

  expect(await screen.findByText("Running · 50 min · load 312")).toBeTruthy();
  expect(screen.queryByText(/^No workout today yet\./)).toBeNull();
});
