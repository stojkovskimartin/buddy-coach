import { describe, expect, it } from "vitest";

import { SHARED_TEXT } from "./i18n";
import { reviewAnchorDay, summarizeWindow } from "./review";

const EMPTY = {
  weights: { trend: [] },
  food: [],
  load: { days: [] },
  checkins: [],
  today: "2026-11-20",
};

describe("weekly and monthly review", () => {
  it("marks an empty window cleanly without inventing zeros or null averages", () => {
    const win = summarizeWindow(EMPTY, "2026-11-19", 7);
    expect(win.isEmpty).toBe(true);
    expect(win.avgKcal).toBeNull();
    expect(win.avgProteinG).toBeNull();
    expect(win.avgReadiness).toBeNull();
    expect(win.trend).toEqual([]);
    expect(SHARED_TEXT.en.reviewSummary(win)).toBe("No entries in this window yet.");
    expect(SHARED_TEXT.mk.reviewSummary(win)).toBe("Сè уште нема записи во овој период.");
  });

  it("leaves today's unfinished diary out of the averages", () => {
    const input = {
      ...EMPTY,
      today: "2026-11-19",
      food: [
        { day: "2026-11-17", kcal: 2400, protein_g: 140 },
        { day: "2026-11-18", kcal: 2600, protein_g: 160 },
        { day: "2026-11-19", kcal: 400, protein_g: 20 },
      ],
      checkins: [{ day: "2026-11-19", readiness: { score: 82 } }],
    };
    const win = summarizeWindow(input, "2026-11-19", 7);
    expect(win).toMatchObject({ foodDays: 2, avgKcal: 2500, avgProteinG: 150, checkinCount: 1 });
    // The next day it counts.
    expect(summarizeWindow({ ...input, today: "2026-11-20" }, "2026-11-20", 7).foodDays).toBe(3);
  });

  it("sorts trend points ascending and ignores fewer than 2 points", () => {
    const single = summarizeWindow(
      { ...EMPTY, weights: { trend: [{ day: "2026-11-19", weight_kg: 79.0 }] } },
      "2026-11-19",
      7,
    );
    expect(single.isEmpty).toBe(true);

    const unsorted = summarizeWindow(
      {
        ...EMPTY,
        weights: {
          trend: [
            { day: "2026-11-19", weight_kg: 78.2 },
            { day: "2026-11-13", weight_kg: 78.8 },
            { day: "2026-11-10", weight_kg: 80.0 }, // outside 7-day window
          ],
        },
      },
      "2026-11-19",
      7,
    );
    expect(unsorted.trend.map((p) => p.day)).toEqual(["2026-11-13", "2026-11-19"]);
    expect(SHARED_TEXT.en.reviewSummary(unsorted)).toBe("−0.6 kg since 13 Nov");
    expect(SHARED_TEXT.mk.reviewSummary(unsorted)).toBe("−0,6 кг од 13 ное");
  });

  it("rounds tiny weight deltas to steady without negative zero", () => {
    const steady = summarizeWindow(
      {
        ...EMPTY,
        weights: {
          trend: [
            { day: "2026-11-14", weight_kg: 78.04 },
            { day: "2026-11-19", weight_kg: 78.0 },
          ],
        },
      },
      "2026-11-19",
      7,
    );
    expect(SHARED_TEXT.en.reviewSummary(steady)).toMatch(/Steady since 14 Nov/);
    expect(SHARED_TEXT.mk.reviewSummary(steady)).toBe("Стабилно од 14 ное");
  });

  it("uses exact ramp load totals when provided and sums load.days otherwise", () => {
    const input = {
      ...EMPTY,
      load: {
        days: [
          { day: "2026-11-18", load: 120.4 },
          { day: "2026-11-19", load: 180.4 },
        ],
      },
    };
    const exact = summarizeWindow(input, "2026-11-19", 7, { exactTotalLoad: 300.2 });
    expect(exact.totalLoad).toBe(300);
    expect(exact.trainingLoadDays).toBe(2);

    const summed = summarizeWindow(input, "2026-11-19", 30);
    expect(summed.totalLoad).toBe(301);
  });

  it("anchors on server load.today.day with fallback", () => {
    expect(reviewAnchorDay("2026-11-20", "2026-11-19")).toBe("2026-11-20");
    expect(reviewAnchorDay(undefined, "2026-11-19")).toBe("2026-11-19");
    expect(reviewAnchorDay("", "2026-11-19")).toBe("2026-11-19");
  });

  it("slices accurately across year boundaries and omits absent sections", () => {
    const win = summarizeWindow(
      {
        ...EMPTY,
        food: [
          { day: "2025-12-31", kcal: 2200, protein_g: 130 },
          { day: "2026-01-02", kcal: 2600, protein_g: 150 },
          { day: "2025-12-20", kcal: 3000, protein_g: 180 }, // outside 7-day window ending 2026-01-03
        ],
      },
      "2026-01-03",
      7,
    );
    expect(win.from).toBe("2025-12-28");
    expect(win.foodDays).toBe(2);
    expect(win.avgKcal).toBe(2400);
    expect(win.avgProteinG).toBe(140);
    const text = SHARED_TEXT.en.reviewSummary(win);
    expect(text).toBe("2 days logged (avg 2,400 kcal, 140 g protein)");
    expect(text).not.toMatch(/readiness|target/i);
  });

  it("formats EN and MK review summaries with load comparison and plurals", () => {
    const win = summarizeWindow(
      {
        weights: { trend: [] },
        food: [{ day: "2026-11-19", kcal: 2350, protein_g: 145 }],
        load: { days: [{ day: "2026-11-19", load: 320 }] },
        checkins: [{ day: "2026-11-19", readiness: { score: 82 } }],
        today: "2026-11-20",
      },
      "2026-11-19",
      7,
    );
    expect(SHARED_TEXT.en.reviewSummary(win, 280)).toBe(
      "1 day with load (320), prev. 280 (+40) · 1 check-in (avg readiness 82) · 1 day logged (avg 2,350 kcal, 145 g protein)",
    );
    expect(SHARED_TEXT.mk.reviewSummary(win, 360)).toBe(
      "1 ден со оптоварување (320), претх. 360 (−40) · 1 проверка (просек 82) · внесено 1 ден (просек 2.350 ккал, 145 г протеини)",
    );
    expect(SHARED_TEXT.en.reviewTitle(false)).toBe("Weekly review");
    expect(SHARED_TEXT.en.reviewTitle(true)).toBe("Weekly & monthly review");
    expect(SHARED_TEXT.mk.reviewTitle(true)).toBe("Неделен и месечен преглед");
  });
});
