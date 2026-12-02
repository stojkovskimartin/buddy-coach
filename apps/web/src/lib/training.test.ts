import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { localStartedAt, localTime, monthOf, monthRange, shiftMonth } from "./training";

describe("training dates", () => {
  it("builds the start time with this device's offset on that date", () => {
    const iso = localStartedAt("2026-07-01", "06:05");
    expect(iso).toMatch(/^2026-07-01T06:05:00[+-]\d\d:\d\d$/);
    expect(Date.parse(iso)).toBe(new Date(2026, 6, 1, 6, 5).getTime());
  });

  it("reads the local time and month", () => {
    const now = new Date(2026, 0, 9, 7, 3);
    expect(localTime(now)).toBe("07:03");
    expect(monthOf(now)).toBe("2026-01");
  });

  it("steps through months across a year and knows their last day", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(monthRange("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(monthRange("2026-11")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
  });
});

describe("training dates in Zurich", () => {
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
