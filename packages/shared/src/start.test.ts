import { describe, expect, it, vi } from "vitest";

import { changeProfile, firstOpenStep } from "./start";

describe("firstOpenStep", () => {
  it.each([
    ["about you without a profile", null, false, 1],
    ["the ordinary day", {}, false, 2],
    ["the ordinary day, also with a goal", { daily_movement: null }, true, 2],
    ["the goal", { daily_movement: "mostly_sitting" }, false, 3],
    ["the connection", { daily_movement: "mostly_sitting" }, true, 4],
  ])("is %s", (_, profile, hasMainGoal, step) => {
    expect(firstOpenStep(profile, hasMainGoal)).toBe(step);
  });
});

describe("changeProfile", () => {
  const stored = { user_id: "u1", updated_at: "2026-12-25T08:00:00Z", locale: "mk", weight_kg: 78.4, setup_open: true };

  it("changes only the given fields of what is stored now", async () => {
    const saveProfile = vi.fn(async () => stored);
    await changeProfile({ getProfile: async () => stored, saveProfile }, { setup_open: false });
    expect(saveProfile).toHaveBeenCalledWith({ locale: "mk", weight_kg: 78.4, setup_open: false });
  });

  it("saves nothing without a profile", async () => {
    const saveProfile = vi.fn(async () => stored);
    expect(await changeProfile({ getProfile: async () => null, saveProfile }, { setup_open: false })).toBeNull();
    expect(saveProfile).not.toHaveBeenCalled();
  });
});
