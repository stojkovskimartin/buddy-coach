import { describe, expect, it } from "vitest";

import { firstOpenStep, touchedFields, unsureFields } from "./start";

describe("firstOpenStep", () => {
  it.each([
    ["about you without a profile", null, false, 1],
    ["the ordinary day", {}, false, 2],
    ["the ordinary day, also with a goal", { daily_movement: null }, true, 2],
    ["the health check, also with a goal", { daily_movement: "mostly_sitting" }, true, 3],
    ["how you eat, when nothing applies", { daily_movement: "mostly_sitting", health_points: [] }, true, 4],
    ["the goal", { daily_movement: "mostly_sitting", health_points: [], allergies: [] }, false, 5],
    ["the connection", { daily_movement: "mostly_sitting", health_points: [], meals_per_day: 3 }, true, 6],
  ])("is %s", (_, profile, hasMainGoal, step) => {
    expect(firstOpenStep(profile, hasMainGoal)).toBe(step);
  });
});

describe("unsureFields", () => {
  it("counts what a failed save sent as touched, also with the old text back in the field", () => {
    const shown = { weight_kg: "79", height_cm: "182" };
    const after = unsureFields(shown, { weight_kg: 78 });
    expect(touchedFields({ weight_kg: 79, height_cm: 182 }, after, shown)).toEqual({ weight_kg: 79 });
  });
});

describe("touchedFields", () => {
  const shown = { weight_kg: "79.5", sex: "male", daily_movement: "" };
  const profile = { weight_kg: 78, sex: "male", daily_movement: null, timezone: "Europe/Zurich" };

  it("keeps the fields whose text changed, as they are sent", () => {
    expect(touchedFields(profile, shown, { ...shown, weight_kg: "78" })).toEqual({ weight_kg: 78 });
    expect(touchedFields(profile, { ...shown, daily_movement: "physical_work" }, shown)).toEqual({ daily_movement: null });
  });

  it("is empty when nothing was touched", () => {
    expect(touchedFields(profile, shown, { ...shown })).toEqual({});
  });
});
