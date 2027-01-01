import type { NutritionTargets } from "@buddy/api-client";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import App from "../App";
import { appProps, fakeApi, goal, reply, weight } from "../test/fakeApi";

const QUIET = "Some numbers are not shown for now. Everything you log is kept.";
const TARGETS = {
  day: "2026-11-19", kcal: 2400, protein_g: 150, carbs_g: 280, fat_g: 75, goal: "maintain", reasons: [],
} as unknown as NutritionTargets;
const OATS = {
  id: "m1", meal: "breakfast", name: "Oat flakes", grams: 80, kcal: 300, protein_g: 10.4, carbs_g: 47.2, fat_g: 5.6,
  day: "2026-11-19", eaten_at: "2026-11-19T07:00:00Z", source: "manual", barcode: null,
};
const DAY = {
  day: "2026-11-19", entries: [OATS], totals: { kcal: 300, protein_g: 10.4, carbs_g: 47.2, fat_g: 5.6 },
};
const FLAG = { turn_id: "turn-1", safety_category: "mental_health" as const, also: ["eating_disorder" as const] };

const openTab = (name: string) => fireEvent.press(screen.getByRole("tab", { name }));
/** The tabs stay mounted, so this looks at all of them. */
const numbers = () => screen.queryAllByText(/kcal|2,400|\b300\b/, { includeHiddenElements: true });

afterEach(() => jest.restoreAllMocks());

/** As the server answers: no targets, no daily totals, no target weight or date of a weight goal. */
const WEIGHTS = {
  weights: [weight(78.4)],
  trend: [{ day: "2026-11-01", weight_kg: 79.5 }, { day: "2026-11-19", weight_kg: 78.4 }],
  numbers_paused: true,
};

describe("while the app hides food numbers", () => {
  it("shows one quiet sentence on Today, no weight, and the kind of a weight goal only", async () => {
    const api = fakeApi({
      getTodayTargets: jest.fn().mockResolvedValue("paused"),
      listWeights: jest.fn().mockResolvedValue(WEIGHTS),
      listGoals: jest.fn().mockResolvedValue([
        goal({ title: "Lose 5 kg", goal_type: "lose_weight", sport: null, numbers_paused: true }),
        goal({ id: "g2", title: "Down to 68 kg", goal_type: "recomposition", priority: "secondary", numbers_paused: true }),
      ]),
    });
    await render(<App {...appProps(api, true)} />);
    expect(await screen.findByText(QUIET)).toBeTruthy();
    expect(await screen.findByText("Lose weight")).toBeTruthy();
    expect(screen.getByText("Recomposition")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("header", { name: "Weight" })).toBeNull());
    expect(screen.queryByRole("button", { name: "Log weight" })).toBeNull();
    expect(screen.queryByText(/\d kg|78\.4|79\.5|eating|because/i)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Help and contacts" }));
    expect(screen.getByRole("tab", { name: "Coach" })).toBeSelected();
  });

  it("leaves food and weight out of Progress, and keeps the training", async () => {
    const api = fakeApi({
      getTodayTargets: jest.fn().mockResolvedValue("paused"),
      listWeights: jest.fn().mockResolvedValue(WEIGHTS),
      // Even if the server still sent them.
      listDailyTotals: jest.fn().mockResolvedValue([{ day: "2026-11-18", kcal: 300, protein_g: 9, carbs_g: 9, fat_g: 9 }]),
    });
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("tab", { name: "Progress" }));
    expect(await screen.findByText(QUIET)).toBeTruthy();
    expect(await screen.findByRole("header", { name: "Training" })).toBeTruthy();
    expect(screen.queryByText(/Food logging/)).toBeNull();
    expect(screen.queryByText(/78\.4|79\.5|since 1 Nov/)).toBeNull();
    expect(numbers()).toHaveLength(0);
  });

  it("logs and corrects food without a number of it", async () => {
    const api = fakeApi({
      getTodayTargets: jest.fn().mockResolvedValue("paused"),
      getMealDay: jest.fn().mockResolvedValue({ ...DAY, numbers_paused: true }),
    });
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("tab", { name: "Food" }));
    expect(await screen.findByText(/Oat flakes/)).toBeTruthy();
    expect(screen.getByText(QUIET)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Type in a food instead" })).toBeNull();
    expect(numbers()).toHaveLength(0);

    await fireEvent.press(screen.getByRole("button", { name: "Edit Oat flakes" }));
    expect(screen.queryByLabelText("Calories (kcal)")).toBeNull();
    await fireEvent.changeText(screen.getAllByLabelText("Grams eaten")[0]!, "100");
    await fireEvent.press(screen.getByRole("button", { name: "Save changes" }));
    expect(api.editMeal).toHaveBeenCalledWith("m1", { grams: 100 });

    await fireEvent.press(screen.getByRole("button", { name: "Help and contacts" }));
    expect(screen.getByRole("tab", { name: "Coach" })).toBeSelected();
  });

  it("does not open the camera again by itself", async () => {
    const api = fakeApi({ chat: jest.fn().mockResolvedValue(reply({ escalated: true, flag: FLAG })) });
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Scan barcode" })); // on Today
    expect(await screen.findByRole("button", { name: "Fake camera" })).toBeTruthy();
    await openTab("Coach");
    await fireEvent.changeText(screen.getByLabelText("Your message"), "a message");
    await act(async () => fireEvent.press(screen.getByRole("button", { name: "Send" })));
    expect(await screen.findByRole("button", { name: "I am safe now" })).toBeTruthy(); // the flag is there
    await openTab("Food");
    expect(await screen.findByLabelText("Search food")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Fake camera" })).toBeNull();
  });

  it("drops what the other tabs loaded before, also when they cannot load again", async () => {
    const api = fakeApi({
      getTodayTargets: jest.fn().mockResolvedValue(TARGETS),
      getMealDay: jest.fn().mockResolvedValue(DAY),
      chat: jest.fn().mockResolvedValue(reply({ escalated: true, flag: FLAG })),
    });
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("tab", { name: "Food" }));
    expect(await screen.findByLabelText("Calories: 300 of 2,400 kcal")).toBeTruthy();
    expect(numbers().length).toBeGreaterThan(0);

    await fireEvent.press(screen.getByRole("button", { name: "Type in a food instead" }));
    await fireEvent.changeText(screen.getByLabelText("Calories (kcal)"), "999");

    for (const load of [api.getTodayTargets, api.getMealDay, api.listWeights, api.listGoals]) {
      load.mockRejectedValue(new Error("offline"));
    }
    await openTab("Coach");
    await fireEvent.changeText(screen.getByLabelText("Your message"), "a message");
    await act(async () => fireEvent.press(screen.getByRole("button", { name: "Send" })));
    await waitFor(() => expect(numbers()).toHaveLength(0));
    await openTab("Food");
    expect((await screen.findAllByText("offline")).length).toBeGreaterThan(0);
    expect(screen.queryByLabelText("Calories (kcal)")).toBeNull();
    expect(numbers()).toHaveLength(0);
  });
});
