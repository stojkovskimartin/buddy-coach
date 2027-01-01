import { describe, expect, it } from "vitest";

import {
  ALLERGENS,
  BODY_AREAS,
  HEALTH_POINTS,
  HEALTH_TEXT,
  asksClearance,
  healthAnswers,
  healthForm,
  needsDoctor,
  togglePoint,
  toggled,
  type HealthForm,
} from "./health";

const EMPTY = healthForm(null);

describe("toggled", () => {
  it("adds, removes and leaves the question open after the last one", () => {
    expect(toggled(null, "a")).toEqual(["a"]);
    expect(toggled([], "a")).toEqual(["a"]);
    expect(toggled(["a", "b"], "a")).toEqual(["b"]);
    expect(toggled(["a"], "a")).toBeNull();
  });
});

describe("the form of the health check", () => {
  it("tells not asked from nothing applies", () => {
    expect(healthAnswers(EMPTY)).toEqual({ health_points: null, injury_areas: null, cleared_points: null });
    expect(healthAnswers({ ...EMPTY, points: [] }).health_points).toEqual([]);
    expect(healthForm({ health_points: [] }).points).toEqual([]);
  });

  it("keeps an area only with an injury", () => {
    const form: HealthForm = { points: ["injury"], areas: ["knee"], cleared: false };
    expect(healthAnswers(form).injury_areas).toEqual(["knee"]);
    expect(healthAnswers(togglePoint(form, "injury")).injury_areas).toBeNull();
  });

  it("clears every point a doctor can clear, and takes that back when a point is added", () => {
    const form: HealthForm = { points: ["heart_condition", "supervised_only"], areas: [], cleared: true };
    expect(healthAnswers(form).cleared_points).toEqual(["heart_condition"]);
    expect(togglePoint(form, "chest_pain").cleared).toBe(false);
    expect(togglePoint(form, "supervised_only").cleared).toBe(true);
    expect(togglePoint(form, "heart_condition").cleared).toBe(false); // nothing left to clear
  });

  it("does not offer a clearance while training is only allowed under supervision", () => {
    const form: HealthForm = { points: ["heart_condition", "supervised_only"], areas: [], cleared: true };
    expect(asksClearance(form.points)).toBe(false);
    expect(needsDoctor(form)).toBe(true);
    const alone = togglePoint(form, "supervised_only");
    expect(asksClearance(alone.points)).toBe(true);
    expect(needsDoctor(alone)).toBe(false);
    expect(needsDoctor({ ...alone, cleared: false })).toBe(true);
    expect(needsDoctor({ points: [], areas: [], cleared: false })).toBe(false);
  });

  it("shows a stored clearance only when it covers all points", () => {
    const points = ["heart_condition", "injury"] as const;
    expect(healthForm({ health_points: [...points], cleared_points: [...points] }).cleared).toBe(true);
    expect(healthForm({ health_points: [...points], cleared_points: ["injury"] }).cleared).toBe(false);
    expect(healthForm({ health_points: [], cleared_points: null }).cleared).toBe(false);
  });
});

describe.each(Object.entries(HEALTH_TEXT))("the texts in %s", (locale, text) => {
  it("name every choice and the areas to spare", () => {
    for (const point of HEALTH_POINTS) expect(text.points[point].label).not.toBe("");
    for (const area of BODY_AREAS) expect(text.areas[area]).not.toBe("");
    for (const allergen of ALLERGENS) expect(text.allergens[allergen]).not.toBe("");
    expect(text.safeStart(["knee", "other"]).toLowerCase()).toContain(text.areas.knee.toLowerCase());
    expect(text.safeStart(["other"])).toBe(text.safeStart([]));
    expect(text.allergyReminder(["gluten", "milk"])).not.toContain("(");
    expect(JSON.stringify(text)).not.toContain("ß");
    if (locale === "de") expect(text.safeStart(["knee"])).toContain("Bitte schonen: Knie.");
  });
});
