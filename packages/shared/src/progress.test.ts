import { afterEach, describe, expect, it, vi } from "vitest";

import { athleteDay, average, dayMark, daysBefore, foodSummary, localToday, readinessSummary, setAthleteZone, todayIn, trainingSummary } from "./progress";

describe("progress helpers", () => {
  it("gives today in the profile's time zone, or the device's day without one", () => {
    const now = new Date("2026-11-19T23:30:00Z");
    expect(todayIn("Europe/Zurich", now)).toBe("2026-11-20");
    expect(todayIn("America/New_York", now)).toBe("2026-11-19");
    expect(todayIn(null, now)).toBe(localToday(now));
    expect(todayIn("Not/AZone", now)).toBe(localToday(now));
  });

  it("counts days back over month and year ends", () => {
    expect(daysBefore("2026-03-01", 1)).toBe("2026-02-28");
    expect(daysBefore("2026-01-10", 27)).toBe("2025-12-14");
  });

  it("gives today in the device's time zone", () => {
    const at = (iso: string, offsetMinutes: number) => {
      const date = new Date(iso);
      date.getTimezoneOffset = () => offsetMinutes; // minutes behind UTC, as the browser reports
      return date;
    };
    expect(localToday(at("2026-11-18T23:30:00Z", -60))).toBe("2026-11-19"); // Zurich, after midnight
    expect(localToday(at("2026-11-19T03:00:00Z", 300))).toBe("2026-11-18"); // New York, before
  });

  it("averages, or returns null for no values", () => {
    expect(average([2400, 2601])).toBe(2501);
    expect(average([])).toBeNull();
  });

  it("summarises food, training and readiness in words", () => {
    const days = [
      { kcal: 2400, protein_g: 140 },
      { kcal: 2200, protein_g: 120 },
    ];
    expect(foodSummary(days, { kcal: 2500, protein_g: 150 })).toBe(
      "2 days logged · on average 2,300 kcal and 130 g protein (today's target: 2,500 kcal, 150 g protein)",
    );
    expect(foodSummary(days.slice(0, 1), null)).toBe("1 day logged · on average 2,400 kcal and 140 g protein");
    expect(trainingSummary({ fitness: 42, fatigue: 55, form: -13 }, 1.2)).toBe(
      "Fitness 42 · fatigue 55 · form −13 · load ratio 1.2",
    );
    expect(readinessSummary([70, 81], 365)).toBe("2 check-ins · on average 76 of 100 (last 92 days)");
    expect(readinessSummary([70], 28)).toBe("1 check-in · on average 70 of 100");
  });
});

it("tells whether what was loaded is of another day by now", () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 10, 19, 23, 50) });
  try {
    const loaded = dayMark();
    expect(loaded.past()).toBe(false); // nothing loaded yet
    loaded.set();
    expect(loaded.past()).toBe(false);
    vi.setSystemTime(new Date(2026, 10, 20, 0, 5));
    expect(loaded.past()).toBe(true);
    loaded.set();
    expect(loaded.past()).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

describe("the athlete's day", () => {
  /** This device's zone: the offset is all `localToday` asks for. */
  const device = (minutes: number) => vi.spyOn(Date.prototype, "getTimezoneOffset").mockReturnValue(minutes);
  const ZURICH = -60;
  const AUCKLAND = -780;
  const midnightInAuckland = ["2026-11-19T10:50:00Z", "2026-11-19T11:05:00Z"] as const;
  const midnightInZurich = ["2026-11-19T22:50:00Z", "2026-11-19T23:05:00Z"] as const;

  afterEach(() => {
    setAthleteZone(null);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([
    ["in Zurich, profile in Auckland", ZURICH, "Pacific/Auckland", midnightInAuckland, midnightInZurich],
    ["in Auckland, profile in Zurich", AUCKLAND, "Europe/Zurich", midnightInZurich, midnightInAuckland],
  ])("changes at the profile's midnight, not at the device's: device %s", (_, offset, zone, profiles, devices) => {
    device(offset);
    setAthleteZone(zone);
    vi.useFakeTimers({ toFake: ["Date"] });
    for (const [[before, after], past] of [[profiles, true], [devices, false]] as const) {
      vi.setSystemTime(new Date(before));
      const loaded = dayMark();
      loaded.set();
      expect(loaded.past()).toBe(false);
      vi.setSystemTime(new Date(after));
      expect(loaded.past()).toBe(past);
      expect(athleteDay()).toBe(todayIn(zone));
    }
  });

  it("is an ISO day however the engine writes dates", () => {
    vi.spyOn(Intl.DateTimeFormat.prototype as unknown as { format: object }, "format", "get").mockReturnValue(() => "11/20/2026");
    setAthleteZone("Pacific/Auckland");
    expect(athleteDay(new Date("2026-11-19T12:00:00Z"))).toBe("2026-11-20");
    vi.spyOn(Intl.DateTimeFormat.prototype, "formatToParts").mockImplementation(() => {
      throw new TypeError("not a function");
    });
    device(ZURICH);
    expect(todayIn("Pacific/Auckland", new Date("2026-11-19T12:00:00Z"))).toBe("2026-11-19"); // the device's
  });

  it("counts right when the zone becomes known only after something was loaded", () => {
    device(ZURICH);
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-19T12:00:00Z") }); // the 20th in Auckland
    const loaded = dayMark();
    loaded.set();
    setAthleteZone("Pacific/Auckland");
    expect(loaded.past()).toBe(false);
  });
});
