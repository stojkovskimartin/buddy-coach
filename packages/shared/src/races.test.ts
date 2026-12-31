import { describe, expect, it } from "vitest";

import { monthName } from "./format";
import { GOAL_LIMITS } from "./rules";
import { RACES, filterRaces, raceGoalPrefill, racePlace } from "./races";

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

  it("holds the months and distances of the last check", () => {
    const race = (id: string) => RACES.find((r) => r.id === id)!;
    expect(race("cape-town-marathon").typicalMonth).toBe(5);
    expect(race("cape-town-marathon").notes.en).toContain("World Marathon Major");
    expect(race("ohrid-ultra-trail").distanceKm).toBe(105);
    expect(race("the-championship-samorin").distanceKm).toBe(100);
    expect(race("ironman-south-africa")).toMatchObject({ city: "Mossel Bay", typicalMonth: 4 });
    expect(race("ironman-brazil").typicalMonth).toBe(6);
    expect(race("wtcs-hamburg").typicalMonth).toBe(9);
    expect(race("noosa-triathlon").typicalMonth).toBe(10);
  });

  it("names every place in German and Macedonian", () => {
    for (const race of RACES) expect(racePlace(race, "mk")).not.toMatch(/[a-z]/i);
    const cape = RACES.find((r) => r.id === "cape-town-marathon")!;
    expect(racePlace(cape, "en")).toBe("Cape Town, South Africa");
    expect(racePlace(cape, "de")).toBe("Kapstadt, Südafrika");
    expect(racePlace(cape, "mk")).toBe("Кејптаун, Јужна Африка");
    const utmb = RACES.find((r) => r.id === "utmb-mont-blanc")!;
    expect(racePlace(utmb, "de")).toBe("Chamonix, Frankreich / Italien / Schweiz");
  });

  it.each(["Germany", "Deutschland", "германија"])("finds the races of a country by its name: %s", (query) => {
    const german = RACES.filter((r) => r.country === "Germany").map((r) => r.id);
    expect(german.length).toBeGreaterThan(3);
    expect(filterRaces(RACES, { query }).map((r) => r.id)).toEqual(german);
  });

  it("prefills trail races as endurance_event with sport running and metric km, and leaves the date open", () => {
    const utmb = RACES.find((r) => r.id === "utmb-mont-blanc")!;
    const prefill = raceGoalPrefill(utmb);
    expect(prefill).toEqual({
      goal_type: "endurance_event",
      title: "UTMB Mont-Blanc",
      sport: "running",
      event_distance_km: 171,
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
    for (const [query, name] of [
      ["bogota", "Bogotá"],
      ["Samorin", "Šamorín"],
      ["florianopolis", "Florianópolis"],
      ["Sudafrika", "Südafrika"],
      ["Osterreich", "Österreich"],
    ] as const) {
      expect(filterRaces(RACES, { query }).length).toBeGreaterThan(0);
      expect(filterRaces(RACES, { query })).toEqual(filterRaces(RACES, { query: name }));
    }
    expect(filterRaces(RACES, { query: "охрид" }).map((r) => r.id)).toEqual(["ohrid-ultra-trail"]);
    expect(filterRaces(RACES, { query: "tafelberg" }).map((r) => r.id)).toEqual([
      "cape-town-marathon",
      "ultra-trail-cape-town",
    ]);
    expect(filterRaces(RACES, { category: "half_ironman", region: "other" })).toEqual([]);
  });
});
