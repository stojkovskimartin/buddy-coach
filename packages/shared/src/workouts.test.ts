import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { MAX_WORKOUT_MINUTES, localStartedAt, parseWorkoutMinutes } from "./workouts";

describe("workout minutes", () => {
  it("reads whole and decimal minutes from 1 to 1440", () => {
    expect(parseWorkoutMinutes("45")).toBe(45);
    expect(parseWorkoutMinutes(" 45,5 ")).toBe(45.5);
    expect(parseWorkoutMinutes("1")).toBe(1);
    expect(parseWorkoutMinutes(String(MAX_WORKOUT_MINUTES))).toBe(1440);
  });

  it("refuses empty, zero, too long and non-numbers", () => {
    for (const text of ["", "  ", "0", "0.5", "1441", "abc", "-5"]) {
      expect(parseWorkoutMinutes(text)).toBeNull();
    }
  });
});

describe("workout start time", () => {
  it("builds the start time with this device's offset on that date", () => {
    const iso = localStartedAt("2026-07-01", "06:05");
    expect(iso).toMatch(/^2026-07-01T06:05:00[+-]\d\d:\d\d$/);
    expect(Date.parse(iso)).toBe(new Date(2026, 6, 1, 6, 5).getTime());
  });
});

describe("workout start time in Zurich", () => {
  let previous: string | undefined;
  beforeAll(() => {
    previous = process.env.TZ;
    process.env.TZ = "Europe/Zurich";
  });
  afterAll(() => {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  });

  it("uses the summer and winter offsets of that date", () => {
    expect(localStartedAt("2027-07-01", "08:00")).toBe("2027-07-01T08:00:00+02:00");
    expect(localStartedAt("2027-01-15", "08:00")).toBe("2027-01-15T08:00:00+01:00");
  });

  it("moves a time skipped by the clock change to the time that exists", () => {
    const iso = localStartedAt("2027-03-28", "02:30");
    expect(iso).toBe("2027-03-28T03:30:00+02:00");
    expect(Date.parse(iso)).toBe(new Date(2027, 2, 28, 2, 30).getTime());
  });
});
