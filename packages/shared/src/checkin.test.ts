import { describe, expect, it } from "vitest";

import { MAX_LATE_DAYS, checkinEditable, limitingText, parseHrv, parseRestingHr, parseSleepHours, scaleOptionLabel } from "./checkin";
import { SHARED_TEXT } from "./i18n";

describe("parseSleepHours", () => {
  it.each([
    ["", null],
    ["  ", null],
    ["7", 7],
    ["7.5", 7.5],
    ["7,5", 7.5],
    ["0", 0],
    ["16", 16],
    ["16.5", "invalid"],
    ["-1", "invalid"],
    ["abc", "invalid"],
    ["7,5,1", "invalid"],
  ])("%j -> %j", (input, expected) => {
    expect(parseSleepHours(input)).toBe(expected);
  });
});

describe("parseHrv and parseRestingHr", () => {
  it("keep the server's limits", () => {
    expect(["", "62", "61,5", "1", "300", "0", "301"].map(parseHrv)).toEqual([
      null, 62, 61.5, 1, 300, "invalid", "invalid",
    ]);
    expect(["", "48", "25", "150", "24", "151", "x"].map(parseRestingHr)).toEqual([
      null, 48, 25, 150, "invalid", "invalid", "invalid",
    ]);
  });
});

describe("labels", () => {
  it("asks about sore muscles in every language, not about exhaustion", () => {
    const low = (texts: typeof SHARED_TEXT.en) => texts.checkinQuestions.find((q) => q.key === "soreness")!.low;
    expect(low(SHARED_TEXT.en)).toBe("Very sore");
    expect(low(SHARED_TEXT.de)).toBe("Starker Muskelkater");
    expect(low(SHARED_TEXT.mk)).toBe("Многу болни");
  });

  it("names the ends of the scale", () => {
    const q = { low: "Very badly", high: "Great" };
    expect(scaleOptionLabel(1, q)).toBe("1 of 5 (Very badly)");
    expect(scaleOptionLabel(3, q)).toBe("3 of 5");
    expect(scaleOptionLabel(5, q)).toBe("5 of 5 (Great)");
  });

  it("explains what held readiness back", () => {
    expect(limitingText([])).toBeNull();
    expect(limitingText(["sleep", "hrv", "new_factor"])).toBe(
      "Held back by: sleep, heart rate variability, new_factor.",
    );
  });
});

describe("checkinEditable", () => {
  it("allows today and the 7 days before, nothing older or ahead", () => {
    expect(MAX_LATE_DAYS).toBe(7);
    expect(checkinEditable("2026-12-02", "2026-12-02")).toBe(true);
    expect(checkinEditable("2026-11-25", "2026-12-02")).toBe(true);
    expect(checkinEditable("2026-11-24", "2026-12-02")).toBe(false);
    expect(checkinEditable("2026-12-03", "2026-12-02")).toBe(false);
  });
});
