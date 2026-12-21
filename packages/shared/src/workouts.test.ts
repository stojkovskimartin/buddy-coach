import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  AVG_HR_RANGE,
  DISTANCE_KM_RANGE,
  MAX_WORKOUT_MINUTES,
  feedbackChanges,
  localStartedAt,
  parseOptionalNumber,
  parseWorkoutDay,
  parseWorkoutMinutes,
  parseWorkoutTime,
  workoutChanges,
} from "./workouts";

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

describe("corrected workout minutes", () => {
  it("accepts any duration above 0 the API accepts", () => {
    expect(parseWorkoutMinutes("0,5", { anyPositive: true })).toBe(0.5);
    expect(parseWorkoutMinutes("1440", { anyPositive: true })).toBe(1440);
  });

  it("still refuses zero, negative, too long and empty", () => {
    for (const text of ["", "0", "-1", "1441", "abc"]) {
      expect(parseWorkoutMinutes(text, { anyPositive: true })).toBeNull();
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

describe("optional workout numbers", () => {
  it("reads decimal commas and points within the range", () => {
    expect(parseOptionalNumber("20,25", DISTANCE_KM_RANGE)).toBe(20.25);
    expect(parseOptionalNumber(" 0 ", DISTANCE_KM_RANGE)).toBe(0);
    expect(parseOptionalNumber("1000", DISTANCE_KM_RANGE)).toBe(1000);
    expect(parseOptionalNumber("142", AVG_HR_RANGE)).toBe(142);
  });

  it("is undefined when empty and null when invalid or outside the range", () => {
    expect(parseOptionalNumber("  ", DISTANCE_KM_RANGE)).toBeUndefined();
    for (const text of ["1000.5", "-1", "abc", "1,2,3"]) expect(parseOptionalNumber(text, DISTANCE_KM_RANGE)).toBeNull();
    for (const text of ["29", "231"]) expect(parseOptionalNumber(text, AVG_HR_RANGE)).toBeNull();
  });
});

describe("typed workout day and time", () => {
  it("accepts real days only", () => {
    expect(parseWorkoutDay(" 2028-02-29 ")).toBe("2028-02-29");
    for (const text of ["2026-02-30", "2026-13-01", "19.11.2026", ""]) expect(parseWorkoutDay(text)).toBeNull();
  });

  it("accepts times of day and pads the hour", () => {
    expect(parseWorkoutTime("7:30")).toBe("07:30");
    expect(parseWorkoutTime("23.59")).toBe("23:59");
    for (const text of ["24:00", "12:60", "730", ""]) expect(parseWorkoutTime(text)).toBeNull();
  });
});

describe("workout feedback changes", () => {
  const device = { rpe: 6.5, feeling: 3, pain: false };

  it("sends nothing when the answers are what was shown", () => {
    expect(feedbackChanges(device, { effort: 7, feeling: 3, pain: false })).toEqual({});
  });

  it("sends only the changed answers", () => {
    expect(feedbackChanges(device, { effort: 7, feeling: 4, pain: true })).toEqual({ feeling: 4, pain: true });
    expect(feedbackChanges({ rpe: null, pain: false }, { effort: 5, feeling: null, pain: false })).toEqual({ rpe: 5 });
  });
});

describe("workout edit changes", () => {
  const typed = {
    activity: "running",
    started_at: "2026-11-18T07:00:20+01:00",
    duration_min: 40,
    distance_km: 8,
    avg_hr: null,
  };
  const same = { activity: "running", started_at: "2026-11-18T06:00:00Z", duration_min: 40, distance_km: 8 };

  it("sends nothing when the form shows what is stored (seconds are kept)", () => {
    expect(workoutChanges(typed, same)).toEqual({});
  });

  it("sends only the changed fields and null for a cleared one", () => {
    expect(
      workoutChanges(typed, { ...same, activity: "cycling", started_at: "2026-11-18T07:30:00+01:00", avg_hr: 150 }),
    ).toEqual({ activity: "cycling", started_at: "2026-11-18T07:30:00+01:00", avg_hr: 150 });
    const { distance_km: _, ...withoutDistance } = same;
    expect(workoutChanges(typed, { ...withoutDistance, duration_min: 45 })).toEqual({
      duration_min: 45,
      distance_km: null,
    });
  });
});
