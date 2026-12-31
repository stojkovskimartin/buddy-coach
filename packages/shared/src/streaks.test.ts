import { describe, expect, it } from "vitest";

import { SHARED_TEXT } from "./i18n";
import {
  currentStreak,
  longestStreak,
  nextMilestone,
  reachedMilestones,
  trainingLoadDaysCount,
} from "./streaks";

describe("streaks", () => {
  it("returns 0 when empty or when the last entry is two or more days old", () => {
    expect(currentStreak([], "2026-11-19")).toBe(0);
    expect(currentStreak(["2026-11-17"], "2026-11-19")).toBe(0);
    expect(longestStreak([])).toBe(0);
  });

  it("counts consecutive days ending today or yesterday (morning-friendly)", () => {
    expect(currentStreak(["2026-11-19"], "2026-11-19")).toBe(1);
    expect(currentStreak(["2026-11-18"], "2026-11-19")).toBe(1);
    expect(currentStreak(["2026-11-16", "2026-11-17", "2026-11-18"], "2026-11-19")).toBe(3);
    expect(currentStreak(["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19"], "2026-11-19")).toBe(4);
  });

  it("handles duplicates, unsorted dates, and ignores future dates", () => {
    const days = ["2026-11-19", "2026-11-17", "2026-11-18", "2026-11-18", "2026-11-25"];
    expect(currentStreak(days, "2026-11-19")).toBe(3);
    expect(longestStreak(days, "2026-11-19")).toBe(3);
  });

  it("crosses month, year, and DST boundaries accurately", () => {
    const yearEnd = ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"];
    expect(currentStreak(yearEnd, "2027-01-02")).toBe(4);
    expect(longestStreak(yearEnd)).toBe(4);

    const dst = ["2026-10-24", "2026-10-25", "2026-10-26"];
    expect(currentStreak(dst, "2026-10-26")).toBe(3);
    expect(longestStreak(["2026-01-01", "2026-01-02", "2026-01-05", "2026-01-06", "2026-01-07"])).toBe(3);
  });

  it("computes reached and window-capped next milestones", () => {
    expect(reachedMilestones(2)).toEqual([]);
    expect(reachedMilestones(14)).toEqual([3, 7, 14]);
    expect(nextMilestone(0, 28)).toBe(3);
    expect(nextMilestone(14, 28)).toBeNull(); // 30 is unreachable in 28-day window
    expect(nextMilestone(14, 92)).toBe(30);
    expect(nextMilestone(60, 92)).toBeNull(); // 100 is unreachable in 92-day check-in cap
    expect(nextMilestone(365, 365)).toBeNull();
  });

  it("counts only days with positive training load", () => {
    expect(trainingLoadDaysCount([{ load: 0 }, { load: 42 }, { load: 0 }, { load: 120.5 }])).toBe(2);
    expect(trainingLoadDaysCount([])).toBe(0);
  });

  it("formats calm, truthful EN and MK streak summaries including 92-day cap and plurals", () => {
    expect(SHARED_TEXT.en.streakSummary(0, 0, 28)).toBe("No days logged in this period yet.");
    expect(SHARED_TEXT.en.streakSummary(1, 1, 28)).toBe("1 day in a row · best in this period: 1 day · next: 3 days");
    expect(SHARED_TEXT.en.streakSummary(4, 9, 92, true)).toBe(
      "4 days in a row · best in this period: 9 days · 7 days reached · next: 14 days (last 92 days)",
    );
    expect(SHARED_TEXT.en.trainingDaysSummary(12, 28)).toBe("12 of 28 days with training load");

    expect(SHARED_TEXT.mk.streakSummary(0, 0, 92, true)).toBe(
      "Сè уште нема внесени денови во овој период. (последните 92 дена)",
    );
    expect(SHARED_TEXT.mk.streakSummary(1, 11, 28)).toBe(
      "1 ден по ред · најдобро во овој период: 11 дена · достигнати 7 дена · следно: 14 дена",
    );
    expect(SHARED_TEXT.mk.streakSummary(21, 21, 28)).toBe(
      "21 ден по ред · најдобро во овој период: 21 ден · достигнати 14 дена",
    );
    expect(SHARED_TEXT.mk.trainingDaysSummary(12, 28)).toBe("12 од 28 дена со оптоварување");
    expect(SHARED_TEXT.de.trainingDaysSummary(19, 28)).toBe("19 von 28 Tagen mit Trainingsbelastung");
    expect(SHARED_TEXT.de.trainingDaysSummary(1, 1)).toBe("1 von 1 Tag mit Trainingsbelastung");
  });
});
