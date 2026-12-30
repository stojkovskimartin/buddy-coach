import { describe, expect, it } from "vitest";

import { briefMode, buildDailyBrief } from "./brief";
import { SHARED_TEXT } from "./i18n";
import { hourIn } from "./progress";

describe("daily brief", () => {
  it("resolves hourIn with h23 so midnight is 0 and aligns briefMode at 18:00", () => {
    expect(hourIn("UTC", new Date("2026-11-19T00:15:00Z"))).toBe(0);
    expect(hourIn("Europe/Zurich", new Date("2026-11-19T17:30:00Z"))).toBe(18);
    expect(hourIn("Invalid/Zone", new Date("2026-11-19T12:00:00Z"))).toBe(new Date("2026-11-19T12:00:00Z").getHours());
    expect(briefMode(17)).toBe("morning");
    expect(briefMode(18)).toBe("evening");
  });

  it("returns null when nothing is loaded and never invents calories or rest days", () => {
    expect(buildDailyBrief({ mode: "morning" })).toBeNull();
    expect(
      buildDailyBrief({
        mode: "evening",
        workoutsCount: 0,
        eatenKcal: null,
        targetKcal: 2400,
      }),
    ).toBeNull();
  });

  it("suppresses calories when suppressCalories is true and formats EN/MK calmly", () => {
    const brief = buildDailyBrief({
      mode: "morning",
      readinessScore: 78,
      plannedSession: { kind: "easy", duration_min: 45 },
      eatenKcal: 650,
      targetKcal: 2400,
      suppressCalories: true,
    });
    expect(brief).not.toBeNull();
    expect(SHARED_TEXT.en.briefSummary(brief!)).toBe("Readiness 78 · Easy session (45 min)");
    expect(SHARED_TEXT.mk.briefSummary(brief!)).toBe("Подготвеност 78 · Лесен тренинг (45 мин)");
  });

  it("orders evening wrap-up with workouts and calories first", () => {
    const brief = buildDailyBrief({
      mode: "evening",
      readinessScore: 81,
      workoutsCount: 1,
      workoutsMinutes: 50,
      eatenKcal: 2150,
      targetKcal: 2400,
    });
    expect(SHARED_TEXT.en.briefSummary(brief!)).toBe("1 workout (50 min) · 2,150 / 2,400 kcal · Readiness 81");
    expect(SHARED_TEXT.mk.briefSummary(brief!)).toBe("1 тренинг (50 мин) · 2.150 / 2.400 ккал · Подготвеност 81");
  });
});
