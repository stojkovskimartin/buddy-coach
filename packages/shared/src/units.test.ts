import { describe, expect, it } from "vitest";

import { SHARED_TEXT } from "./i18n";
import {
  displayDistance,
  displayWeight,
  distanceUnitLabel,
  formatDistance,
  formatWeight,
  weightUnitLabel,
} from "./units";
import { trendChangeText } from "./weight";

describe("units", () => {
  it("converts weight and distance cleanly with rounded display precision", () => {
    expect(displayWeight(78, "metric")).toBe(78);
    expect(displayWeight(78, "imperial")).toBe(172);
    expect(displayWeight(77.4, "imperial")).toBe(170.6);
    expect(displayDistance(10, "metric")).toBe(10);
    expect(displayDistance(10, "imperial")).toBe(6.21);
    expect(displayDistance(21.0975, "imperial")).toBe(13.11);
  });

  it("formats compact values and labels in English and Macedonian", () => {
    expect(formatWeight(77.4, "en", "imperial")).toBe("170.6");
    expect(formatWeight(77.4, "mk", "imperial")).toBe("170,6");
    expect(formatDistance(10, "en", "imperial")).toBe("6.21 mi");
    expect(formatDistance(10, "mk", "imperial")).toBe("6,21 mi");
    expect(formatDistance(10, "mk", "metric")).toBe("10 км");
    expect(weightUnitLabel("metric", "mk")).toBe("кг");
    expect(weightUnitLabel("imperial", "mk")).toBe("lb");
    expect(distanceUnitLabel("metric", "en")).toBe("km");
    expect(distanceUnitLabel("imperial", "en")).toBe("mi");
  });

  it("keeps trendChangeText backward-compatible in metric and converts in imperial", () => {
    const trend = [
      { day: "2026-08-21", weight_kg: 80.0 },
      { day: "2026-09-21", weight_kg: 78.8 },
    ];
    expect(trendChangeText(trend)).toBe("−1.2 kg since 21 Aug");
    expect(trendChangeText(trend, "imperial")).toBe("−2.7 lb since 21 Aug");
    expect(SHARED_TEXT.mk.trendChangeText(trend, "imperial")).toBe("−2,7 lb од 21 авг");
  });

  it("threads units into reviewSummary so Progress never mixes units", () => {
    const window = {
      from: "2026-08-22",
      to: "2026-08-28",
      windowDays: 7,
      isEmpty: false,
      totalLoad: 120,
      trainingLoadDays: 3,
      checkinCount: 2,
      avgReadiness: 75,
      foodDays: 0,
      avgKcal: null,
      avgProteinG: null,
      trend: [
        { day: "2026-08-21", weight_kg: 80.0 },
        { day: "2026-08-28", weight_kg: 79.0 },
      ],
    };
    expect(SHARED_TEXT.en.reviewSummary(window, 100, "imperial")).toContain("−2.2 lb since 21 Aug");
    expect(SHARED_TEXT.mk.reviewSummary(window, 100, "imperial")).toContain("−2,2 lb од 21 авг");
    expect(SHARED_TEXT.en.reviewSummary(window, 100)).toContain("−1.0 kg since 21 Aug");
  });
});
