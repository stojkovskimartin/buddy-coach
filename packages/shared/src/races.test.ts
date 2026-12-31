import { describe, expect, it } from "vitest";

import { monthName } from "./format";
import { GOAL_LIMITS, goalDateBounds } from "./rules";
import { RACES, filterRaces, nextRaceDate, raceGoalPrefill } from "./races";

describe("RACES catalogue", () => {
  it("contains valid, unique, schema-safe endurance events", () => {
    expect(RACES.length).toBeGreaterThanOrEqual(40);
    const ids = new Set<string>();
    for (const race of RACES) {
      expect(ids.has(race.id)).toBe(false);
      ids.add(race.id);
      expect(race.name.length).toBeGreaterThan(0);
      expect(race.name.length).toBeLessThanOrEqual(GOAL_LIMITS.titleMax);
      expect(["running", "triathlon"]).toContain(race.sport);
      expect(race.distanceKm).toBeGreaterThanOrEqual(GOAL_LIMITS.distanceKm.min);
      expect(race.distanceKm).toBeLessThanOrEqual(GOAL_LIMITS.distanceKm.max);
      expect(race.typicalMonth).toBeGreaterThanOrEqual(1);
      expect(race.typicalMonth).toBeLessThanOrEqual(12);
      expect(Number.isInteger(race.typicalMonth)).toBe(true);
      expect(race.website.startsWith("https://")).toBe(true);
      expect(race.notes.en.trim().length).toBeGreaterThan(0);
      expect(race.notes.de.trim().length).toBeGreaterThan(0);
      expect(race.notes.mk.trim().length).toBeGreaterThan(0);
    }
  });

  it("never labels Challenge Family races as Ironman", () => {
    const roth = RACES.find((r) => r.id === "challenge-roth");
    expect(roth).toBeDefined();
    expect(roth!.name).toBe("Challenge Roth");
    expect(roth!.notes.en.toLowerCase()).toContain("challenge family");
    expect(roth!.notes.en.toLowerCase()).toContain("not ironman");
  });

  it("always computes a strictly future placeholder date inside goalDateBounds", () => {
    const today = new Date(2026, 5, 20); // June 20, 2026
    const bounds = goalDateBounds(today);
    for (let month = 1; month <= 12; month++) {
      const target = nextRaceDate(month, today);
      expect(target >= bounds.min).toBe(true);
      expect(target <= bounds.max).toBe(true);
      if (month <= 6) {
        expect(target.startsWith("2027-")).toBe(true);
      } else {
        expect(target.startsWith("2026-")).toBe(true);
      }
    }
  });

  it("prefills trail races as endurance_event with sport running and metric km", () => {
    const utmb = RACES.find((r) => r.id === "utmb-mont-blanc")!;
    const prefill = raceGoalPrefill(utmb, new Date(2026, 11, 30));
    expect(prefill).toEqual({
      goal_type: "endurance_event",
      title: "UTMB Mont-Blanc",
      sport: "running",
      event_distance_km: 171,
      target_date: "2027-08-15",
    });
  });

  it("formats typical month names without attaching a year", () => {
    expect(monthName(1, "en")).toBe("January");
    expect(monthName(10, "mk")).toBe("октомври");
    expect(monthName(0, "en")).toBe("");
    expect(monthName(13, "en")).toBe("");
  });

  it("filters by category, region, and case-insensitive search query", () => {
    expect(filterRaces(RACES, { category: "ironman" }).every((r) => r.category === "ironman")).toBe(true);
    expect(filterRaces(RACES, { region: "asia_pacific" }).every((r) => r.region === "asia_pacific")).toBe(true);
    expect(filterRaces(RACES, { query: "skopje" }).map((r) => r.id)).toEqual(["skopje-marathon"]);
    expect(filterRaces(RACES, { query: "охрид" }).map((r) => r.id)).toEqual(["ohrid-ultra-trail"]);
    expect(filterRaces(RACES, { query: "tafelberg" }).map((r) => r.id)).toEqual([
      "cape-town-marathon",
      "ultra-trail-cape-town",
    ]);
    expect(filterRaces(RACES, { category: "half_ironman", region: "other" })).toEqual([]);
  });
});
